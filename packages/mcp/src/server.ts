// `reqseq mcp` (ADR-0009): the MCP server over stdio, one tool per implemented catalog command. It has no
// network listener at all (SR-079). Every call is one `invoke`; the result is the command output as structured
// content and as JSON text, a CommandError is a tool error with the error object as JSON text (SR-080 AK2).
import type { AgentRecording, CommandRuntime, Workspace } from "@reqseq/core";
import {
  CommandError,
  PRODUCT_NAME,
  PRODUCT_VERSION,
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

/** `workspace` as a source. */
const sourceOf = (workspace: Workspace | WorkspaceSource): WorkspaceSource =>
  workspace instanceof WorkspaceSource ? workspace : WorkspaceSource.of(workspace);

/**
 * One tool call: the command output, or the CommandError as a tool error, also the refusal of a source without
 * a workspace (SR-266). Never rejects.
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
  try {
    workspace = await sourceOf(source).forCommand(command);
    const output = await runtime.invoke(command, args, { workspace, signal, access: "mcp" });
    // Catalog outputs are objects (catalog.meta.schema.json), checked in tests and debug builds.
    const structured = output as Record<string, unknown>;
    // Counted with an early stop, so a large output is never built as one string (#277).
    const text =
      jsonByteLength(output, maxTextBytes) <= maxTextBytes
        ? JSON.stringify(output)
        : largeOutputNote(maxTextBytes);
    return { content: [{ type: "text", text }], structuredContent: structured };
  } catch (error) {
    const object = (
      error instanceof CommandError
        ? error
        : internalError(
            "Internal error in the MCP server",
            error,
            workspace === undefined ? {} : { workspace },
          )
    ).toJSON();
    // Text only: `structuredContent` is always the command output (its schema is in mcp-tools.json).
    return { isError: true, content: [{ type: "text", text: JSON.stringify(object) }] };
  }
}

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
  const list = serverTools(runtime).map(listed);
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
    const command = commands.get(name);
    if (command === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Tool ${name} not found`);
    }
    const result = await callTool(
      runtime,
      options.workspace,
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
  // A workspace taken later counts from then on, as a connection that begins then (SR-266 AK2, SR-228 AK1).
  source.onTaken((workspace) => {
    if (connected !== undefined) {
      connection = recordAgentConnection(workspace, connected.client);
    }
  });
  const transport = new LineTransport(options.input, options.output, {
    onConnect: (client) => {
      connected = { client };
      if (source.workspace !== undefined) {
        connection = recordAgentConnection(source.workspace, client);
      }
    },
  });
  const handle = serveStdio(() => createMcpServer({ ...options, instructions }), { transport });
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
