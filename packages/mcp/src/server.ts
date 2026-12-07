// `reqseq mcp` (ADR-0009): the MCP server over stdio, one tool per implemented catalog command, and core's
// `workspace_switch` (SR-271), the one tool outside the catalog. It has no network listener at all (SR-079).
// Every catalog call is one `invoke`; the result is the command output as structured content and as JSON text,
// a CommandError is a tool error with the error object as JSON text (SR-080 AK2).
import type { AgentRecording, CommandRuntime, Workspace } from "@reqseq/core";
import {
  CommandError,
  PRODUCT_NAME,
  PRODUCT_VERSION,
  WORKSPACE_SWITCH_TOOL,
  WorkspaceSource,
  getCommandRuntime,
  internalError,
  jsonByteLength,
  recordAgentConnection,
} from "@reqseq/core";
import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { McpServer, ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { ServerTool } from "./tools.js";
import { serverTools, toolName } from "./tools.js";
import type { InputStream, TextSink } from "./transport.js";
import { LineTransport, MAX_MESSAGE_BYTES } from "./transport.js";

export interface McpServerOptions {
  /**
   * The workspace every call runs on, or the source a server without a fixed workspace takes it from (SR-266);
   * the caller closes it after the session.
   */
  readonly workspace: Workspace | WorkspaceSource;
  /** Default: the runtime of this process (`getCommandRuntime()`). */
  readonly runtime?: CommandRuntime;
  /** Largest output also sent as JSON text; default `MAX_TEXT_BYTES` (tests take small ones). */
  readonly maxTextBytes?: number;
}

/** What `createMcpServer` sends in its `initialize` result. */
export interface McpServerStart extends McpServerOptions {
  /** The instructions: the output of `tool.guide` with `instructions` (`mcpInstructions`). */
  readonly instructions: string;
}

/**
 * The instructions of the `initialize` result: exactly the MCP server instructions of `tool.guide` with
 * `instructions` (SR-229), the rules and the call that reads the agent guide. The adapter adds no text
 * of its own.
 */
export async function mcpInstructions(runtime: CommandRuntime, workspace: Workspace): Promise<string> {
  const output = await runtime.invoke("tool.guide", { instructions: true }, { workspace });
  return (output as { readonly guide: string }).guide;
}

/**
 * Largest output whose JSON is also sent as text content: 32 MiB, the bound of an incoming message
 * (`MAX_MESSAGE_BYTES`). Above it the text is a note (`largeOutputNote`); `structuredContent` is the
 * output on every size (#277).
 */
export const MAX_TEXT_BYTES = MAX_MESSAGE_BYTES;

/** The text content of an output over `maxTextBytes` bytes of JSON. */
export const largeOutputNote = (maxTextBytes: number): string =>
  `The output is larger than ${String(maxTextBytes)} bytes of JSON, so it is only in structuredContent, not repeated as text. To get it as a file, call ${toolName("data.store")} with a folder.`;

/** A tool as `tools/list` sends it. */
const listed = (tool: ServerTool): Tool => ({
  name: tool.name,
  title: tool.title,
  description: tool.description,
  // Every catalog input schema has `type: "object"` at its root (catalog.meta.schema.json), as MCP requires.
  inputSchema: tool.inputSchema as Tool["inputSchema"],
  annotations: { ...tool.annotations },
  ...(tool._meta === undefined ? {} : { _meta: { ...tool._meta } }),
});

/** `workspace_switch` as `tools/list` sends it. */
const switchListed: Tool = {
  name: WORKSPACE_SWITCH_TOOL.name,
  title: WORKSPACE_SWITCH_TOOL.title,
  description: WORKSPACE_SWITCH_TOOL.description,
  inputSchema: structuredClone(WORKSPACE_SWITCH_TOOL.inputSchema),
  annotations: { ...WORKSPACE_SWITCH_TOOL.annotations },
};

/**
 * `workspace` as a source. A bare workspace counts as found from the working folder (the default start `folder`
 * of `WorkspaceSource`), so `tool.info` names its origin as `working-folder` (SR-161 AK5); `reqseq mcp` always
 * passes a source with its start option.
 */
const sourceOf = (workspace: Workspace | WorkspaceSource): WorkspaceSource =>
  workspace instanceof WorkspaceSource ? workspace : WorkspaceSource.of(workspace);

/** `run`'s output as a tool result; a CommandError, or any failure as `failure` makes it, as a tool error. */
async function answered(
  run: () => Promise<unknown>,
  failure: (error: unknown) => CommandError,
  maxTextBytes: number,
): Promise<CallToolResult> {
  try {
    const output = await run();
    // Catalog outputs are objects (catalog.meta.schema.json), checked in tests and debug builds.
    const structured = output as Record<string, unknown>;
    // Counted with an early stop, so a large output is never built as one string (#277).
    const text =
      jsonByteLength(output, maxTextBytes) <= maxTextBytes
        ? JSON.stringify(output)
        : largeOutputNote(maxTextBytes);
    return { content: [{ type: "text", text }], structuredContent: structured };
  } catch (error) {
    const object = (error instanceof CommandError ? error : failure(error)).toJSON();
    // Text only: `structuredContent` is always the command output (its schema is in mcp-tools.json).
    return { isError: true, content: [{ type: "text", text: JSON.stringify(object) }] };
  }
}

/**
 * One tool call: the command output, or the CommandError as a tool error, also the refusal of a source without
 * a workspace (SR-266). It runs through the source, so it waits for a switch that runs (SR-271 AK6). Never
 * rejects.
 */
export async function callTool(
  runtime: CommandRuntime,
  source: Workspace | WorkspaceSource,
  command: string,
  args: unknown,
  signal: AbortSignal,
  maxTextBytes: number = MAX_TEXT_BYTES,
): Promise<CallToolResult> {
  let workspace: Workspace | undefined;
  return answered(
    () =>
      sourceOf(source).run(command, (taken, origin) => {
        workspace = taken;
        // Where the workspace comes from, which core names in `tool.info` over MCP only (SR-161 AK5).
        return runtime.invoke(command, args, {
          workspace: taken,
          signal,
          access: "mcp",
          ...(origin === undefined ? {} : { origin }),
        });
      }),
    (error) =>
      internalError("Internal error in the MCP server", error, workspace === undefined ? {} : { workspace }),
    maxTextBytes,
  );
}

/** A call of `workspace_switch`: core switches the source (SR-271); the answer is as for a command. Never rejects. */
export const callSwitch = (
  source: WorkspaceSource,
  args: unknown,
  maxTextBytes: number = MAX_TEXT_BYTES,
): Promise<CallToolResult> =>
  answered(
    () => source.switchTo(args),
    (error) => internalError("Internal error in the MCP server", error, { workspace: source.current }),
    maxTextBytes,
  );

/**
 * An MCP server that lists one tool per implemented catalog command, all calling `invoke` on
 * `options.workspace`, with `options.instructions` in its `initialize` result. The tool handlers are set
 * on the protocol server directly, not with `registerTool` (which would make `McpServer` install its own,
 * and those answer every unregistered tool with a protocol error): a call to a catalog command that is not
 * listed (not implemented yet) must reach `invoke` and give `command.not-implemented`, as on every access
 * (SR-080 AK2). Input validation is core's alone.
 */
export function createMcpServer(options: McpServerStart): McpServer {
  const runtime = options.runtime ?? getCommandRuntime();
  const source = sourceOf(options.workspace);
  // Every server lists the switch, which refuses on a server not started with --recent (SR-271 AK5).
  const list = [...serverTools(runtime).map(listed), switchListed];
  const commands = new Map(runtime.contracts.commands.map((entry) => [toolName(entry.name), entry.name]));
  // No `tools` capability here: with it, McpServer installs its own tool handlers.
  const mcp = new McpServer(
    { name: PRODUCT_NAME.toLowerCase(), version: PRODUCT_VERSION },
    { capabilities: {}, instructions: options.instructions },
  );
  const server = mcp.server;
  server.registerCapabilities({ tools: { listChanged: false } });
  server.setRequestHandler("tools/list", () => ({ tools: list }));
  server.setRequestHandler("tools/call", async (request, ctx) => {
    const { name, arguments: args } = request.params;
    if (name === WORKSPACE_SWITCH_TOOL.name) {
      const switched = await callSwitch(source, args ?? {}, options.maxTextBytes);
      return server.projectCallToolResult(switched, undefined);
    }
    const command = commands.get(name);
    if (command === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Tool ${name} not found`);
    }
    const result = await callTool(
      runtime,
      source,
      command,
      args ?? {},
      ctx.mcpReq.signal,
      options.maxTextBytes,
    );
    // The era projection of the SDK, as McpServer does it. No output schema is advertised, and catalog outputs
    // are objects (catalog.meta.schema.json), so nothing is wrapped as `{ result }` (SR-080 AK2).
    return server.projectCallToolResult(result, undefined);
  });
  return mcp;
}

export interface ServeMcpOptions extends McpServerOptions {
  /** Messages from the client, one JSON-RPC message per line (standard input). */
  readonly input: InputStream;
  /** Messages to the client (standard output); nothing else may be written there. */
  readonly output: TextSink;
  /** Ends the session (Ctrl-C, SIGTERM). */
  readonly signal?: AbortSignal;
}

/**
 * Serve MCP over the stdio framing until the input ends or `signal` aborts; resolves when the session is
 * closed. The SDK picks the protocol era from the client's first message. Once the client is connected
 * (`LineTransportOptions.onConnect`), the connection is recorded in the cache folder of the copy with the
 * name the client gave, and it ends with the session (SR-228; only the MCP server records one, never the
 * API or the command line).
 */
export async function serveMcp(options: ServeMcpOptions): Promise<void> {
  const source = sourceOf(options.workspace);
  // The instructions come from no folder (SR-229 AK16), so a server without a workspace sends them too (SR-266 AK3).
  const instructions = await mcpInstructions(options.runtime ?? getCommandRuntime(), source.current);
  let connection: AgentRecording | undefined;
  let connected: { readonly client: unknown } | undefined;
  // A workspace taken later or by a switch counts from then on, as a connection that begins then (SR-266 AK2,
  // SR-271 AK7, SR-228 AK1); the source closes the old workspace, which ends its recording.
  source.onTaken((workspace, at) => {
    // The connection with the old workspace ends at the switch, the instant the new one begins, not once its
    // close is done (SR-271 AK7).
    void connection?.end(at);
    // It begins at the instant the source took the workspace, the time of its origin (SR-161 AK5).
    connection =
      connected === undefined ? undefined : recordAgentConnection(workspace, connected.client, { since: at });
  });
  const transport = new LineTransport(options.input, options.output, {
    onConnect: (client) => {
      connected = { client };
      if (source.workspace !== undefined) {
        connection = recordAgentConnection(source.workspace, client);
      }
    },
  });
  const handle = serveStdio(() => createMcpServer({ ...options, workspace: source, instructions }), {
    transport,
  });
  const stop = (): void => {
    void handle.close();
  };
  options.signal?.addEventListener("abort", stop, { once: true });
  if (options.signal?.aborted === true) {
    stop();
  }
  await transport.closed;
  options.signal?.removeEventListener("abort", stop);
  await handle.close();
  await connection?.end();
}
