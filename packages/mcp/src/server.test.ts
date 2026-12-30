import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { CommandRuntime } from "@reqseq/core";
import {
  CommandError,
  PRODUCT_VERSION,
  Workspace,
  WORKSPACE_SWITCH_TOOL,
  WorkspaceSource,
  createCommandRuntime,
  defineTestCommand,
  getCommandRuntime,
  loadContracts,
  rememberWorkspace,
} from "@reqseq/core";
import { Client } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { MAX_TEXT_BYTES, callSwitch, callTool, largeOutputNote, serveMcp } from "./server.js";
import { MAX_MESSAGE_BYTES } from "./transport.js";
import { FILTER_GRAMMAR_TOOL, toolName } from "./tools.js";
import { LineTransport } from "./transport.js";

const entry = (name: string, effect = "read", input: Record<string, unknown> = {}) => ({
  name,
  title: `Title of ${name.replace(".", " ")}`,
  summary: `Test command ${name}.`,
  effect,
  ...(effect === "write-files"
    ? { whileReadOnly: "refuse", whileReadOnlyReason: "A test write command." }
    : {}),
  stage: 1,
  implements: ["SR-080"],
  arguments: [],
  input: { type: "object", additionalProperties: false, ...input },
  output: { type: "object" },
});

const catalog = {
  "reqseq-catalog": 1,
  commands: [
    entry("test.echo", "read", { properties: { text: { type: "string" } }, required: ["text"] }),
    entry("test.fail"),
    entry("test.wait"),
    entry("test.later", "write-files"),
    entry("tool.guide", "read", {
      properties: { names: { enum: ["cli", "mcp"] }, instructions: { type: "boolean" } },
    }),
  ],
};

/**
 * Upper bounds of the product `tools/list` result, in bytes of JSON (ThomasBirkmaier/ReqSeq-archive#303, ThomasBirkmaier/ReqSeq-archive#336; ADR-0009). An agent puts the
 * whole list into its context, so raise them only on purpose, with the reason in the PR.
 *
 * The selection part of a tool is the `$defs` its input schema reaches from `common.selection` or, in a tool
 * that takes a condition without a selection (`filter.save`), from `filter.condition`: the selection, the filter
 * condition and the definitions they use. MCP has no `$defs` shared across tools and ADR-0009 makes each input
 * schema self-contained, so only `FILTER_GRAMMAR_TOOL` carries the recursive condition with the short semantics
 * of each operator (agents learn them from these descriptions only); every other selection tool carries a stub
 * that names it (#1927). Each kind of selection part has its own bound (the full one 6.6 KB with
 * ThomasBirkmaier/ReqSeq-archive#336, 8 KB since #1249, 8.5 KB since #1873, 9.5 KB since #1915, 705 bytes more since
 * #2024; ADR-0009), and the rest of each tool keeps the bound of
 * ThomasBirkmaier/ReqSeq-archive#303. The rest of a selection tool leaves out every definition the full grammar
 * reaches, as before the stub: a definition it reaches also outside its selection (`common.key` from a sort key
 * of `element_list`) is bounded once, in the selection part of `FILTER_GRAMMAR_TOOL`, and the stub moves no
 * definition into the rest of a tool.
 */
// 9.5 KB and 705 bytes: raised by the measured size of `selection.inRepository` (#2024); 9.5 KB for
// `selection.output.count` (#1915), 8.5 KB for the selection kind `output` (#1873), 8 KB for
// the field descriptions of the reference (#1249).
const SELECTION_MAX_BYTES = 9.5 * 1024 + 705;
/**
 * The selection part with the stub of the filter condition (#1927); 705 bytes more for `selection.inRepository`
 * (#2024), 2.75 KB for `selection.output.count` (#1915), 2 KB for the selection kind `output` (#1873).
 */
const STUB_SELECTION_MAX_BYTES = 2.75 * 1024 + 705;
/** Where the selection part starts (see above). */
const SELECTION_ROOTS = ["common.selection", "filter.condition"];
/**
 * Each tool without its selection part; 1,081 bytes more since the own validity of an acceptance criterion
 * (SR-261 AK1, AK8; #2770) added 1,084 bytes to `element_update` (6,140 to 7,224): the bound is that size + 1.
 */
const TOOL_MAX_BYTES = 6 * 1024 + 1081;
/**
 * The tools that carry the selection part, exactly. A new selection tool fails the test until it is named
 * here, which raises the bound of the whole list by one stub selection part: the deliberate raise (ADR-0009).
 */
const SELECTION_TOOLS: readonly string[] = [
  "element_list",
  "element_facets",
  "element_bulkUpdate",
  // Assigns the missing criterion keys of a selection (SR-204 AK3).
  "element_assignCriterionKeys",
  "trace_matrix",
  "element_search",
  "filter_save",
  // Saves the conditions of a perspective, a filter condition (SR-213 AK1).
  "perspective_save",
  "evidence_status",
  "evidence_coverage",
  "evidence_degree",
  "data_export",
  "data_store",
  "baseline_create",
  // Takes the selection of the baseline it prepares (SR-242).
  "baseline_prepare",
  // Export profiles of a mapping hold a selection (SR-059 AK3); ADR-0009 counted it in.
  "reqif_saveMapping",
  // Listed since it is implemented (SR-052): it exports a selection (SR-101).
  "reqif_export",
];
/**
 * What each listed tool brings to the bound of the whole list (ThomasBirkmaier/ReqSeq-archive#496). The tools average 1.85 KB without their
 * selection part; a tool above 2 KB spends the allowance of the others, so it must shorten once that is used up.
 */
// 2.125 KB: raised for the field descriptions of the reference (#1249).
const TOOL_ALLOWANCE_BYTES = 2.125 * 1024;
/**
 * The whole list: 2.125 KB per listed tool, one full selection part for `FILTER_GRAMMAR_TOOL` and one stub
 * selection part per other selection tool (ThomasBirkmaier/ReqSeq-archive#496, #1927; ADR-0009). It grows with
 * the commands, because the context an agent loads grows with the commands it is meant to call.
 * ThomasBirkmaier/ReqSeq-archive#303's risk, whole schema files repeated in every tool, is caught per tool by
 * `TOOL_MAX_BYTES`, and per selection part by `selectionMaxBytes`.
 */
const toolsListMaxBytes = (tools: number): number =>
  tools * TOOL_ALLOWANCE_BYTES +
  SELECTION_MAX_BYTES +
  (SELECTION_TOOLS.length - 1) * STUB_SELECTION_MAX_BYTES;

/** The bound of the selection part of a tool: the full grammar in one tool only. */
const selectionMaxBytes = (tool: string): number =>
  tool === FILTER_GRAMMAR_TOOL ? SELECTION_MAX_BYTES : STUB_SELECTION_MAX_BYTES;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

/** Names of the `$defs` of `defs` that `start` reaches, `start` included (flat `#/$defs/<name>` refs). */
const reached = (defs: Readonly<Record<string, unknown>>, start: string): Set<string> => {
  const names = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (isObject(node)) {
      for (const [key, value] of Object.entries(node)) {
        const name =
          key === "$ref" && typeof value === "string" ? /^#\/\$defs\/(.+)$/.exec(value)?.[1] : undefined;
        if (name !== undefined && !names.has(name)) {
          names.add(name);
          visit(defs[name]);
        }
        visit(value);
      }
    }
  };
  visit({ $ref: `#/$defs/${start}` });
  return names;
};

/** The definitions of the full selection part: those `FILTER_GRAMMAR_TOOL` reaches from its selection roots. */
const grammarOf = (listed: Listed): Set<string> => {
  const carrier = listed.tools.find((tool) => tool.name === FILTER_GRAMMAR_TOOL);
  const schema = isObject(carrier?.inputSchema) ? carrier.inputSchema : {};
  const defs = isObject(schema["$defs"]) ? schema["$defs"] : {};
  return new Set(SELECTION_ROOTS.filter((name) => name in defs).flatMap((root) => [...reached(defs, root)]));
};

/**
 * A listed tool split into its selection part (empty without a selection) and the rest, which leaves out the
 * definitions of `grammar` too (see above). The rest leaves out `_meta` (#1926): the bound of a tool is about
 * the schema and description an agent reads to call it, and the `_meta` key is no part of that; it would push
 * `element_update` (6,121 of 6,144) over by its 38 bytes. The whole list (`overBounds`) counts `_meta`, since a
 * client receives it.
 */
const sizesOf = (
  {
    _meta: _load,
    ...tool
  }: {
    readonly inputSchema: unknown;
    readonly _meta?: unknown;
  },
  grammar: ReadonlySet<string>,
): { selection: number; rest: number } => {
  const schema = isObject(tool.inputSchema) ? tool.inputSchema : {};
  const defs = isObject(schema["$defs"]) ? schema["$defs"] : {};
  const roots = SELECTION_ROOTS.filter((name) => name in defs);
  if (roots.length === 0) {
    return { selection: 0, rest: bytes(tool) };
  }
  const part = new Set(roots.flatMap((root) => [...reached(defs, root)]));
  const kept = Object.entries(defs).filter(([name]) => !part.has(name) && !grammar.has(name));
  const selection = bytes(Object.fromEntries(Object.entries(defs).filter(([name]) => part.has(name))));
  return { selection, rest: bytes({ ...tool, inputSchema: { ...schema, $defs: Object.fromEntries(kept) } }) };
};

interface Listed {
  readonly tools: readonly { readonly name: string; readonly inputSchema: unknown }[];
}

/** The bounds above that `listed` breaks, as `<what>: <bytes> of <bound>`; empty when it keeps them all. */
const overBounds = (listed: Listed): string[] => {
  const max = toolsListMaxBytes(listed.tools.length);
  const over = bytes(listed) < max ? [] : [`list: ${String(bytes(listed))} of ${String(max)}`];
  const grammar = grammarOf(listed);
  for (const tool of listed.tools) {
    const { selection, rest } = sizesOf(tool, grammar);
    const bound = selectionMaxBytes(tool.name);
    if (selection >= bound) {
      over.push(`${tool.name} selection: ${String(selection)} of ${String(bound)}`);
    }
    if (rest >= TOOL_MAX_BYTES) {
      over.push(`${tool.name}: ${String(rest)} of ${String(TOOL_MAX_BYTES)}`);
    }
  }
  return over;
};

/** A tool of pure filler that is exactly `size` bytes of JSON. */
const filler = (name: string, size: number): { name: string; description: string; inputSchema: unknown } => {
  const tool = { name, description: "", inputSchema: { type: "object" } };
  return { ...tool, description: "x".repeat(size - bytes(tool)) };
};

let waitAborted: (() => void) | undefined;
let waitStarted: (() => void) | undefined;
let waitRelease: (() => void) | undefined;

/** The error object of a tool error: the JSON text of its only content. */
const errorOf = (result: Awaited<ReturnType<Client["callTool"]>>): unknown => {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  const [content] = result.content as { type: string; text: string }[];
  expect(content?.type).toBe("text");
  return JSON.parse(content?.text ?? "") as unknown;
};

const runtime = createCommandRuntime({
  contracts: loadContracts({ catalog }),
  validateOutput: true,
  commands: [
    defineTestCommand({
      name: "test.echo",
      run: (ctx, input: { text: string }) => Promise.resolve({ text: input.text, root: ctx.workspace.root }),
    }),
    defineTestCommand({
      name: "tool.guide",
      run: (ctx, input: { names?: string; instructions?: boolean }) =>
        Promise.resolve({
          guide: `Guide for ${ctx.workspace.root} with ${String(input.names)} names, instructions ${String(input.instructions)}`,
        }),
    }),
    defineTestCommand({
      name: "test.fail",
      run: () => Promise.reject(new CommandError("element.read-only", "Read-only element", { id: "x" })),
    }),
    defineTestCommand({
      name: "test.wait",
      run: (ctx) =>
        new Promise((resolve, reject) => {
          waitRelease = () => {
            resolve({ root: ctx.workspace.root });
          };
          ctx.signal.addEventListener("abort", () => {
            waitAborted?.();
            reject(new Error("stopped"));
          });
          waitStarted?.();
        }),
    }),
  ],
});

interface Session {
  readonly client: Client;
  readonly served: Promise<void>;
  /** Ends the client's side of the pipe, like an agent that exits. */
  end(): void;
}

let dir: string;
let workspace: Workspace;
const sessions: Session[] = [];

/** A client and `serveMcp` connected by two pipes with the stdio framing, as `reqseq mcp` runs. */
const open = async (
  signal?: AbortSignal,
  rt: CommandRuntime = runtime,
  maxTextBytes?: number,
): Promise<Session> => {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const served = serveMcp({
    runtime: rt,
    workspace,
    input: toServer,
    output: { write: (text) => toClient.write(text) },
    ...(signal === undefined ? {} : { signal }),
    ...(maxTextBytes === undefined ? {} : { maxTextBytes }),
  });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new LineTransport(toClient, { write: (text) => toServer.write(text) }));
  const session = { client, served, end: () => toServer.end() };
  sessions.push(session);
  return session;
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-mcp-"));
  workspace = new Workspace(dir);
  waitAborted = undefined;
  waitStarted = undefined;
});

afterEach(async () => {
  for (const session of sessions.splice(0)) {
    session.end();
    await session.served;
    await session.client.close();
  }
  await workspace.close();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("serveMcp", () => {
  it("lists one tool per implemented catalog command with the catalog's schemas, and workspace_switch", async () => {
    const { client } = await open();
    expect(client.getServerVersion()).toMatchObject({ name: "reqseq", version: PRODUCT_VERSION });
    const { tools } = await client.listTools();
    expect(tools.map((t) => [t.name, t.title, t.annotations?.readOnlyHint, t.description])).toEqual([
      ["test_echo", "Title of test echo", true, "Test command test.echo."],
      ["test_fail", "Title of test fail", true, "Test command test.fail."],
      ["test_wait", "Title of test wait", true, "Test command test.wait."],
      ["tool_guide", "Title of tool guide", true, "Test command tool.guide."],
      [WORKSPACE_SWITCH_TOOL.name, WORKSPACE_SWITCH_TOOL.title, false, WORKSPACE_SWITCH_TOOL.description],
    ]);
    expect(tools[0]?.inputSchema).toEqual(catalog.commands[0]?.input);
    expect(tools[4]?.inputSchema).toEqual(WORKSPACE_SWITCH_TOOL.inputSchema);
    // No output schemas: MCP does not need them for structured content, and they made up most of the list.
    expect(tools.map((t) => t.outputSchema)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("[SR-079/AK-g12j] opens no network socket: no network module, and no socket while a session runs", async () => {
    const files = (await fs.readdir(import.meta.dirname)).filter(
      (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const code = await fs.readFile(path.join(import.meta.dirname, file), "utf8");
      expect([file, code.match(/["'](node:)?(net|http|https|http2|dgram|tls)["']/g)]).toEqual([file, null]);
    }
    const network = (): string[] =>
      process.getActiveResourcesInfo().filter((name) => /^(TCP|UDP)|PipeServer/.test(name));
    const before = network();
    const { client } = await open();
    await client.callTool({ name: "test_echo", arguments: { text: "x" } });
    expect(network()).toEqual(before);
  });

  it("passes its access to core, which records the element of an MCP call (SR-117)", async () => {
    const spy = vi.spyOn(runtime, "invoke");
    onTestFinished(() => {
      spy.mockRestore();
    });
    const { client } = await open();
    await client.callTool({ name: "test_echo", arguments: { text: "x" } });
    expect(spy.mock.calls.at(-1)?.[2]).toMatchObject({ access: "mcp" });
  });

  it("[SR-161/AK-gdzf] passes the origin of its source's workspace to core, and none without a workspace", async () => {
    const spy = vi.spyOn(runtime, "invoke");
    onTestFinished(() => {
      spy.mockRestore();
    });
    const { client } = await open();
    await client.callTool({ name: "test_echo", arguments: { text: "x" } });
    // A bare workspace is one found from the working folder.
    expect(spy.mock.calls.at(-1)?.[2]).toMatchObject({ access: "mcp", origin: { kind: "working-folder" } });
    const signal = new AbortController().signal;
    const recent = WorkspaceSource.of(new Workspace(dir), { start: "recent" });
    onTestFinished(() => recent.close());
    await callTool(runtime, recent, "test.echo", { text: "x" }, signal);
    expect(spy.mock.calls.at(-1)?.[2]).toMatchObject({ origin: { kind: "recent-at-start" } });
    const none = new WorkspaceSource({
      refusal: new CommandError("workspace.not-found", "none"),
      placeholder: new Workspace(dir),
    });
    onTestFinished(() => none.close());
    await callTool(runtime, none, "workspace.recent", {}, signal);
    expect(spy.mock.calls.at(-1)?.[2]).not.toHaveProperty("origin");
  });

  it("answers a call with the command output as structured content and as JSON text", async () => {
    const { client } = await open();
    const result = await client.callTool({ name: "test_echo", arguments: { text: "Größe" } });
    const output = { text: "Größe", root: workspace.root };
    expect(result).toEqual({
      content: [{ type: "text", text: JSON.stringify(output) }],
      structuredContent: output,
    });
  });

  it("answers a CommandError with a tool error that carries the error object as JSON text only", async () => {
    const { client } = await open();
    const failed = await client.callTool({ name: "test_fail", arguments: {} });
    const error = { code: "element.read-only", message: "Read-only element", details: { id: "x" } };
    // No structuredContent: it would have to match the output schema of the tool.
    expect(failed).toEqual({ isError: true, content: [{ type: "text", text: JSON.stringify(error) }] });
  });

  it("leaves input checks to core: same input.invalid as on every access", async () => {
    const { client } = await open();
    const invalid = await client.callTool({ name: "test_echo", arguments: { text: 1 } });
    expect(errorOf(invalid)).toMatchObject({
      code: "input.invalid",
      details: { command: "test.echo" },
    });
    const missing = await client.callTool({ name: "test_echo" });
    expect(errorOf(missing)).toMatchObject({ code: "input.invalid" });
  });

  it("answers a call to a catalog command it does not list with command.not-implemented, as every access", async () => {
    const { client } = await open();
    const later = await client.callTool({ name: "test_later", arguments: {} });
    expect(errorOf(later)).toEqual({
      code: "command.not-implemented",
      message: "Command test.later is not implemented yet",
      details: { command: "test.later" },
    });
    // A name outside the catalog is no tool at all: a protocol error, as the SDK gives it.
    await expect(client.callTool({ name: "test_nope", arguments: {} })).rejects.toThrow(
      "Tool test_nope not found",
    );
  });

  it("sends the output of tool.guide with instructions as the instructions of its initialize result", async () => {
    const { client } = await open();
    expect(client.getInstructions()).toBe(
      `Guide for ${workspace.root} with undefined names, instructions true`,
    );
  });

  it("ends when the input ends", async () => {
    const session = await open();
    session.end();
    await expect(session.served).resolves.toBeUndefined();
  });

  it("ends when its signal aborts, and aborts running calls", async () => {
    const controller = new AbortController();
    const { client, served } = await open(controller.signal);
    const started = new Promise<void>((resolve) => {
      waitStarted = resolve;
    });
    const aborted = new Promise<void>((resolve) => {
      waitAborted = resolve;
    });
    const call = client.callTool({ name: "test_wait", arguments: {} }).catch((error: unknown) => error);
    await started;
    controller.abort();
    await expect(served).resolves.toBeUndefined();
    await aborted;
    await client.close();
    await expect(call).resolves.toBeInstanceOf(Error);
  });

  it("does not start a session when the signal has aborted already", async () => {
    const controller = new AbortController();
    controller.abort();
    const toServer = new PassThrough();
    // It ends without waiting for the input to end.
    await expect(
      serveMcp({
        runtime,
        workspace,
        input: toServer,
        output: { write: () => true },
        signal: controller.signal,
      }),
    ).resolves.toBeUndefined();
    toServer.end();
  });
});

/** The `tools/list` result and the instructions of a server on the runtime of the process (the product catalog). */
const productList = async (
  servedWorkspace: Workspace = workspace,
): Promise<{
  listed: Awaited<ReturnType<Client["listTools"]>>;
  instructions: string | undefined;
}> => {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const served = serveMcp({
    workspace: servedWorkspace,
    input: toServer,
    output: { write: (text) => toClient.write(text) },
  });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new LineTransport(toClient, { write: (text) => toServer.write(text) }));
  const listed = await client.listTools();
  const instructions = client.getInstructions();
  toServer.end();
  await served;
  await client.close();
  return { listed, instructions };
};

describe("serveMcp without a workspace", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("[SR-131/AK-y2k4] workspace_recent lists the recent workspaces from a folder that holds no workspace", async () => {
    // The OS cache folder of this process (Linux, macOS, Windows) lies in the test folder.
    for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
      vi.stubEnv(name, path.join(dir, "home"));
    }
    const root = path.join(dir, "station");
    await fs.mkdir(root);
    await fs.writeFile(path.join(root, "reqseq-workspace.yaml"), "reqseq-workspace: 1\n");
    const opened = new Date(Date.UTC(2026, 9, 27, 10, 0));
    await rememberWorkspace(root, { now: opened });
    // `workspace` is the empty test folder: the product runtime serves the list all the same (ADR-0002 rule 7).
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const served = serveMcp({
      workspace,
      input: toServer,
      output: { write: (text) => toClient.write(text) },
    });
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new LineTransport(toClient, { write: (text) => toServer.write(text) }));
    const result = await client.callTool({ name: "workspace_recent", arguments: {} });
    toServer.end();
    await served;
    await client.close();
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      answer: "The list of recent workspaces holds 1 workspace.",
      workspaces: [{ root, opened: opened.toISOString(), exists: true }],
    });
  });
});

describe("serveMcp with a workspace source (SR-266)", () => {
  it("sends its instructions without a workspace, answers the refusal as a tool error, and serves the workspace it takes", async () => {
    const refusal = new CommandError("workspace.not-found", "No workspace is open");
    let found: Workspace | CommandError = refusal;
    const source = new WorkspaceSource({
      refusal,
      placeholder: workspace,
      again: () => Promise.resolve(found),
    });
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const served = serveMcp({
      runtime,
      workspace: source,
      input: toServer,
      output: { write: (text) => toClient.write(text) },
    });
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new LineTransport(toClient, { write: (text) => toServer.write(text) }));
    expect(client.getInstructions()).toBe(`Guide for ${dir} with undefined names, instructions true`);
    expect(errorOf(await client.callTool({ name: "test_echo", arguments: { text: "a" } }))).toEqual(
      refusal.toJSON(),
    );
    const taken = new Workspace(path.join(dir, "taken"));
    found = taken;
    const echoed = await client.callTool({ name: "test_echo", arguments: { text: "b" } });
    expect(echoed.structuredContent).toEqual({ text: "b", root: taken.root });
    expect(source.workspace).toBe(taken);
    toServer.end();
    await served;
    await client.close();
    await taken.close();
  });
});

describe("workspace_switch (SR-271)", () => {
  /** A session of `serveMcp` on `source`. */
  const sessionOf = async (source: WorkspaceSource): Promise<Session> => {
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const served = serveMcp({
      runtime,
      workspace: source,
      input: toServer,
      output: { write: (text) => toClient.write(text) },
    });
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new LineTransport(toClient, { write: (text) => toServer.write(text) }));
    const session = { client, served, end: () => toServer.end() };
    sessions.push(session);
    return session;
  };

  it("[SR-271/AK-wyc1] refuses on a server with a fixed workspace, naming how it was started", async () => {
    const { client } = await open();
    expect(
      errorOf(await client.callTool({ name: "workspace_switch", arguments: { path: "relative" } })),
    ).toEqual({
      code: "workspace.fixed",
      message:
        "Not switched: this MCP server was started without --workspace, --search, --search-from-env or --recent; only a server started with --recent switches its workspace",
      details: { start: "folder" },
    });
    // The calls go on in its workspace.
    const echoed = await client.callTool({ name: "test_echo", arguments: { text: "a" } });
    expect(echoed.structuredContent).toEqual({ text: "a", root: workspace.root });
  });

  it("[SR-271/AK-s2h8] lets a running call end on the old workspace and runs a call that comes meanwhile on the new one", async () => {
    vi.stubEnv("XDG_CACHE_HOME", path.join(dir, "cache"));
    vi.stubEnv("LOCALAPPDATA", path.join(dir, "cache"));
    vi.stubEnv("HOME", path.join(dir, "home"));
    vi.stubEnv("USERPROFILE", path.join(dir, "home"));
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const next = path.join(dir, "next");
    await fs.mkdir(next);
    await fs.writeFile(
      path.join(next, "reqseq-workspace.yaml"),
      'reqseq-workspace: 1\nname: Next\nrepositories:\n  - { name: s, url: "git@example.com:s.git", main: true }\nmetamodel: { repository: s, path: m }\n',
    );
    await rememberWorkspace(next);
    const source = WorkspaceSource.of(workspace, {
      start: "recent",
      open: (root) => Promise.resolve(new Workspace(root)),
    });
    const { client } = await sessionOf(source);
    onTestFinished(() => source.close());
    const started = new Promise<void>((resolve) => {
      waitStarted = resolve;
    });
    // Sent without waiting for the first call: the order the calls arrive in decides.
    const waiting = client.callTool({ name: "test_wait", arguments: {} });
    const switching = client.callTool({ name: "workspace_switch", arguments: {} });
    const meanwhile = client.callTool({ name: "test_echo", arguments: { text: "b" } });
    await started;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(source.workspace).toBe(workspace);
    waitRelease?.();
    expect((await waiting).structuredContent).toEqual({ root: workspace.root });
    const switched = await switching;
    expect(switched.structuredContent).toMatchObject({
      switched: true,
      workspace: { path: next, name: "Next" },
    });
    expect((await meanwhile).structuredContent).toEqual({ text: "b", root: next });
    expect(workspace.closed).toBe(true);
  });

  it("answers a failure that is no CommandError as internal", async () => {
    const source = WorkspaceSource.of(workspace, {
      start: "recent",
      open: () => Promise.reject(new Error("watch")),
    });
    source.switchTo = () => Promise.reject(new Error("broken"));
    expect(errorOf(await callSwitch(source, {}))).toMatchObject({ code: "internal" });
  });
});

describe("an output larger than the text bound (#277)", () => {
  it("sends the output as structuredContent on every size, and as text only up to the bound", async () => {
    expect(MAX_TEXT_BYTES).toBe(MAX_MESSAGE_BYTES);
    expect(MAX_TEXT_BYTES).toBe(32 * 1024 * 1024);
    const output = { text: "Größe", root: workspace.root };
    const size = Buffer.byteLength(JSON.stringify(output));
    const signal = new AbortController().signal;
    const fits = await callTool(runtime, workspace, "test.echo", { text: "Größe" }, signal, size);
    expect(fits).toEqual({
      content: [{ type: "text", text: JSON.stringify(output) }],
      structuredContent: output,
    });
    const over = await callTool(runtime, workspace, "test.echo", { text: "Größe" }, signal, size - 1);
    expect(over).toEqual({
      content: [{ type: "text", text: largeOutputNote(size - 1) }],
      structuredContent: output,
    });
    expect(largeOutputNote(size - 1)).toContain("data_store");
    expect(largeOutputNote(size - 1)).toContain(String(size - 1));
  });

  it("takes the bound of the server options over a session", async () => {
    const { client } = await open(undefined, runtime, 10);
    const result = await client.callTool({ name: "test_echo", arguments: { text: "Größe" } });
    expect(result).toEqual({
      content: [{ type: "text", text: largeOutputNote(10) }],
      structuredContent: { text: "Größe", root: workspace.root },
    });
  });
});

describe("callTool", () => {
  it("answers internal without the error text when the runtime fails outside of a CommandError", async () => {
    const broken: CommandRuntime = {
      ...runtime,
      invoke: () => Promise.reject(new TypeError(`bad ${path.join(workspace.root, "a.md")} /secret/path`)),
    };
    const result = await callTool(broken, workspace, "test.echo", {}, new AbortController().signal);
    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            code: "internal",
            message: "Internal error in the MCP server",
            details: { cause: { name: "TypeError", message: "bad <workspace>/a.md <path>" } },
          }),
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("runs on the runtime of the process by default", async () => {
    const { listed } = await productList();
    expect(listed.tools.some((t) => t.name === "workspace_status")).toBe(true);
    // ThomasBirkmaier/ReqSeq-archive#303: the list was 1 MB when every tool schema carried whole schema files; an agent puts all of it
    // into its context. Each tool now carries only the definitions it uses (bounds above, ThomasBirkmaier/ReqSeq-archive#336, ThomasBirkmaier/ReqSeq-archive#496).
    expect(overBounds(listed)).toEqual([]);
    const sizes = listed.tools.map((tool) => ({ name: tool.name, ...sizesOf(tool, grammarOf(listed)) }));
    expect(sizes.filter((tool) => tool.selection > 0).map((tool) => tool.name)).toEqual(SELECTION_TOOLS);
  });

  it("[SR-229/AK-gzbz] sends exactly the tool.guide output with instructions as its initialize instructions", async () => {
    const { instructions } = await productList();
    const guide = await getCommandRuntime().invoke("tool.guide", { instructions: true }, { workspace });
    expect(instructions).toBe((guide as { guide: string }).guide);
    expect(instructions).toContain('`tool_guide` with `{"names":"mcp"}`');
    expect(instructions).toContain("\n## Rules\n");
  });

  it("[SR-229/AK-gzbz] sends the same instructions with a workspace and without one, the rules without the guide's steps", async () => {
    const root = path.join(dir, "with-workspace");
    await fs.mkdir(root);
    const init = new Workspace(root);
    await getCommandRuntime().invoke("workspace.init", { path: root, name: "Station" }, { workspace: init });
    await init.close();
    const opened = new Workspace(root);
    onTestFinished(() => opened.close());
    const withWorkspace = (await productList(opened)).instructions ?? "";
    const without = (await productList()).instructions ?? "";
    expect(withWorkspace).toBe(without);
    expect(without.startsWith("# Working with ReqSeq\n")).toBe(true);
    expect(without).not.toContain("## Values from this workspace");
    expect(without).not.toContain("Reason:");
    expect(without).toContain("`element_setStatus`");
  });

  it("marks exactly the catalog entries with loadUpfront to load upfront, the commands of the agent guide and the instructions among them (#1926)", async () => {
    const { listed } = await productList();
    const upfront = listed.tools.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] === true);
    const marked = getCommandRuntime().contracts.commands.filter((entry) => entry.loadUpfront === true);
    expect(upfront.map((tool) => tool.name).sort()).toEqual(
      marked.map((entry) => toolName(entry.name)).sort(),
    );
    expect(upfront.map((tool) => tool._meta)).toEqual(upfront.map(() => ({ "anthropic/alwaysLoad": true })));
    // The server instructions point to the agent guide, so an agent must have the schemas of the tools both name
    // at once, and loadUpfront marks exactly those (#1926): the tools the guide names with a workspace, and tool_guide.
    await getCommandRuntime().invoke("workspace.init", { path: dir, name: "Station" }, { workspace });
    const guide = await getCommandRuntime().invoke("tool.guide", { names: "mcp" }, { workspace });
    const tools = new Set(listed.tools.map((tool) => tool.name));
    const named = [...(guide as { guide: string }).guide.matchAll(/`([a-z]+_[A-Za-z]+)`/g)]
      .map((match) => match[1] ?? "")
      .filter((name) => tools.has(name));
    expect(named).toEqual(expect.arrayContaining(["workspace_check", "element_create"]));
    // Without a workspace the guide also names tool_guide, to read it again.
    expect([...new Set([...named, "tool_guide"])].sort()).toEqual(upfront.map((tool) => tool.name).sort());
    // Every tool the instructions name is among them (SR-229).
    const { instructions } = await productList();
    const instructed = [...(instructions ?? "").matchAll(/`([a-z]+_[A-Za-z]+)`/g)].map((match) => match[1]);
    expect(instructed).toEqual(["tool_guide", "element_update", "element_setStatus", "element_supersede"]);
    expect(instructed.filter((name) => !upfront.some((tool) => tool.name === name))).toEqual([]);
    expect(listed.tools.filter((tool) => tool._meta !== undefined)).toHaveLength(upfront.length);
    // The other tools' stub points at the filter grammar in this tool, so a client must load it upfront (#1927).
    expect(upfront.map((tool) => tool.name)).toContain(FILTER_GRAMMAR_TOOL);
  });

  it("bounds the list by an allowance per tool, so a tool above that must shorten (ThomasBirkmaier/ReqSeq-archive#496)", async () => {
    const { listed } = await productList();
    const headroom = toolsListMaxBytes(listed.tools.length) - bytes(listed);
    expect(headroom).toBeGreaterThan(0);
    const adding = (tools: Listed["tools"]): string[] =>
      overBounds({ ...listed, tools: [...listed.tools, ...tools] });
    // New tools within their allowance fit, however many come: the bound grows with the catalog.
    const small = Array.from({ length: 50 }, (_, i) =>
      filler(`small_${String(i)}`, TOOL_ALLOWANCE_BYTES - 16),
    );
    expect(adding(small)).toEqual([]);
    // Tools of 1 KB above their allowance keep the bound of a tool, but they spend the allowance of the
    // others: once the headroom is used up, the list fails.
    const count = Math.ceil(headroom / 1024);
    const large = Array.from({ length: count }, (_, i) =>
      filler(`large_${String(i)}`, TOOL_ALLOWANCE_BYTES + 1024 - 1),
    );
    expect(adding(large.slice(1))).toEqual([]);
    expect(adding(large).map((over) => over.split(":")[0])).toEqual(["list"]);
    // ThomasBirkmaier/ReqSeq-archive#303: a tool that carries whole schema files (13 KB of common and filter $defs) fails its own bound.
    expect(adding([filler("whole", 13 * 1024)])).toContain(`whole: 13312 of ${String(TOOL_MAX_BYTES)}`);
    // #1927: a second tool with the whole filter grammar fails the bound of a stub selection part.
    const carrier = listed.tools.find((tool) => tool.name === FILTER_GRAMMAR_TOOL);
    expect(adding([{ inputSchema: carrier?.inputSchema, name: "copy" }])).toEqual(
      expect.arrayContaining([
        expect.stringMatching(new RegExp(`^copy selection: \\d+ of ${String(STUB_SELECTION_MAX_BYTES)}$`)),
      ]),
    );
  });
});
