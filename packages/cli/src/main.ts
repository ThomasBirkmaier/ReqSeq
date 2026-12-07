// `reqseq`: the command line adapter over the command catalog (ADR-0002, ADR-0009). It only translates
// transport: argv to a command input, the output to stdout, errors to stderr and an exit code.
import { existsSync } from "node:fs";
import path from "node:path";
import type { CommandErrorClass, CommandErrorCode, CommandRuntime, InvokeContext } from "@reqseq/core";
import {
  CommandError,
  PRODUCT_VERSION,
  Workspace,
  WorkspaceSource,
  cacheFolder,
  errorClass,
  findWorkspaceRoot,
  getCommandRuntime,
  internalError,
  jsonLines,
  recentWorkspace,
  searchStart,
  searchWorkspace,
  warmWorkspace,
  watchWorkspace,
} from "@reqseq/core";
import { CommanderError } from "commander";
import type { InputStream } from "./input.js";
import { buildInput, formNote } from "./input.js";
import { openAddress } from "./open-address.js";
import type { Invocation, ServeRequest } from "./program.js";
import { buildProgram } from "./program.js";
import { renderHuman } from "./present.js";
import type { CallSite } from "./present/next.js";
import type { Terminal } from "./style.js";
import {
  jsonOutput,
  outcomeExitCode,
  renderError,
  spelledMessage,
  textOutput,
  yamlOutput,
} from "./render.js";

/** Exit codes of `reqseq` (ADR-0009). */
export const EXIT = {
  /** Success without error findings. */
  ok: 0,
  /** A finding of severity error, or the command reports `ok: false`. */
  findings: 1,
  /** Usage or input error: every error class except `internal`. */
  usage: 2,
  /** Internal error. */
  internal: 3,
  /** A given commit is not available locally (SR-092 AK2: `git.commit-not-found`). */
  commitNotFound: 4,
  /** The call was aborted (Ctrl-C, SIGTERM): 128 + SIGINT, as shells report it. */
  aborted: 130,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** Exit code of each error class (ADR-0009 "Errors"). */
export const EXIT_BY_CLASS: Readonly<Record<CommandErrorClass, ExitCode>> = {
  input: EXIT.usage,
  "not-found": EXIT.usage,
  conflict: EXIT.usage,
  unavailable: EXIT.usage,
  "not-implemented": EXIT.usage,
  internal: EXIT.internal,
};

/** Error codes with an exit code of their own; all others get the one of their class. */
export const EXIT_BY_CODE: Readonly<Partial<Record<CommandErrorCode, ExitCode>>> = {
  "git.commit-not-found": EXIT.commitNotFound,
};

/** Exit code of a failed call: aborted, else by code, else by class. */
export const exitCodeFor = (
  error: CommandError,
  byCode: Readonly<Partial<Record<CommandErrorCode, ExitCode>>> = EXIT_BY_CODE,
): ExitCode =>
  error.details?.["aborted"] === true
    ? EXIT.aborted
    : (byCode[error.code] ?? EXIT_BY_CLASS[errorClass(error.code)]);

/** Where text goes; strings are written as UTF-8. */
export interface TextSink {
  /** `false` when the sink buffers more than it wants (then wait for `drained`) or is closed. */
  write(text: string): unknown;
  /**
   * After a write returned false: resolves true when the sink takes more, false when it is closed (the
   * rest of the output is dropped). A sink without it never pushes back.
   */
  drained?(): Promise<boolean>;
}

/**
 * Writes `pieces` to `sink` one by one, waiting for `drained` whenever a write returns false. Stops when
 * the sink is closed or `signal` aborts (Ctrl-C while a large output is written).
 */
/** `drained`, or false as soon as `signal` aborts (Ctrl-C while the reader does not read). */
const drainedOrAborted = (drained: Promise<boolean>, signal: AbortSignal | undefined): Promise<boolean> =>
  signal === undefined
    ? drained
    : new Promise((resolve) => {
        if (signal.aborted) {
          resolve(false);
          return;
        }
        const onAbort = (): void => {
          resolve(false);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        void drained.then((more) => {
          signal.removeEventListener("abort", onAbort);
          resolve(more);
        });
      });

export async function writePieces(
  sink: TextSink,
  pieces: Iterable<string>,
  signal?: AbortSignal,
): Promise<void> {
  for (const piece of pieces) {
    if (
      sink.write(piece) === false &&
      sink.drained !== undefined &&
      !(await drainedOrAborted(sink.drained(), signal))
    ) {
      return;
    }
    if (signal?.aborted === true) {
      return;
    }
  }
}

export interface RunCliOptions {
  /** Arguments after the program name. */
  readonly argv: readonly string[];
  /** Folder the command line runs in: start of the workspace discovery, base of relative paths. */
  readonly cwd: string;
  readonly stdin: InputStream;
  readonly stdout: TextSink;
  readonly stderr: TextSink;
  /** Default: the runtime of this process (`getCommandRuntime()`). Tests pass their own. */
  readonly runtime?: CommandRuntime;
  /** Aborts the running command and stops `serve api`, `serve docs`, `mcp` and `ui` (bin.ts: Ctrl-C, SIGTERM, SIGHUP). */
  readonly signal?: AbortSignal;
  /** The site `serve docs` serves. Default: DOCS_FOLDER. Tests pass a fixture site; the command line has no option for it. */
  readonly docsFolder?: string;
  /** The page files `ui` serves. Default: `webFolder()`. Tests pass their own; the command line has no option for it. */
  readonly webFolder?: string;
  /** Opens the address `ui` prints, without `--no-open`. Default: `openAddress` (the system's program). */
  readonly openAddress?: (url: string) => Promise<void>;
  /**
   * Starts reading standard input and resolves when it ends; `ui` then stops as on a signal. bin.ts passes it only
   * under `REQSEQ_UI_END_WITH_STDIN=1`, which the desktop shell sets (ADR-0021, End); other commands never call it.
   */
  readonly inputEnded?: () => Promise<void>;
  /**
   * The terminal stdout is, when the output for people is styled for one (bin.ts: `terminalOf`, #988);
   * plain text without it. `--json`, `--jsonl` and `--yaml` are never styled.
   */
  readonly terminal?: Terminal | undefined;
}

/** `--workspace`, else the nearest folder with reqseq-workspace.yaml, else the current folder (workspace init). */
const workspaceRoot = async (option: string | undefined, cwd: string): Promise<string> =>
  option === undefined ? ((await findWorkspaceRoot(cwd)) ?? cwd) : path.resolve(cwd, option);

/** Where the calls of next steps are typed: this catalog, the current folder and the system (SR-226). */
const callSite = (options: RunCliOptions, runtime: CommandRuntime): CallSite => ({
  commands: runtime.contracts.commands,
  cwd: options.cwd,
  platform: process.platform,
});

/** `error`, or the `internal` error for it with its cause named without absolute paths (#1794). */
const asCommandError = (error: unknown): CommandError =>
  error instanceof CommandError ? error : internalError("Internal error in the command line", error);

type Settled =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown };

const settle = (promise: Promise<unknown>): Promise<Settled> =>
  promise.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  );

/** The workspace at `root`, with the model cache in the cache folder of the copy (ADR-0008, SR-082). */
const openWorkspace = (root: string): Workspace => new Workspace(root, { cacheFolder: cacheFolder(root) });

/** Run the command; the workspace is closed afterwards, and a failing close never hides the command's error. */
async function call(
  invocation: Invocation,
  options: RunCliOptions,
  runtime: CommandRuntime,
): Promise<unknown> {
  const input = await buildInput(invocation, options.cwd, options.stdin);
  const workspace = openWorkspace(await workspaceRoot(invocation.workspace, options.cwd));
  const context: InvokeContext =
    options.signal === undefined
      ? { workspace, access: "cli" }
      : { workspace, signal: options.signal, access: "cli" };
  const result = await settle(runtime.invoke(invocation.entry.name, input, context));
  const closed = await settle(workspace.close());
  if (!result.ok) {
    throw result.error;
  }
  if (!closed.ok) {
    throw closed.error;
  }
  return result.value;
}

/**
 * What stdout gets of a successful call: `--json`, `--jsonl`, `--yaml`, the text of an entry with
 * `textOutput` (whose problems, and the answer when the output holds more than the text, go to stderr,
 * ADR-0009), or the readable output.
 */
function outputPieces(
  invocation: Invocation,
  output: unknown,
  options: RunCliOptions,
  site: CallSite,
): Iterable<string> {
  const { entry } = invocation;
  if (invocation.json) {
    return jsonOutput(output);
  }
  if (invocation.jsonl && entry.jsonLines !== undefined) {
    return jsonLines(output, entry.jsonLines);
  }
  if (invocation.yaml) {
    return yamlOutput(output);
  }
  if (entry.textOutput !== undefined) {
    const plain = textOutput(output, entry.textOutput);
    if (plain.problems !== "") {
      options.stderr.write(plain.problems);
    }
    return [plain.text];
  }
  return [renderHuman(output, entry.effect === "read", options.terminal, site)];
}

async function execute(
  invocation: Invocation,
  options: RunCliOptions,
  runtime: CommandRuntime,
): Promise<ExitCode> {
  const site = callSite(options, runtime);
  let output: unknown;
  try {
    output = await call(invocation, options, runtime);
  } catch (caught) {
    const error = asCommandError(caught);
    // The part flags given on the line: a violation below one came from it, not from --input.
    const given = new Set(
      invocation.flags.flatMap(({ part, value }) =>
        part === undefined || value === undefined ? [] : [part.flag],
      ),
    );
    options.stderr.write(
      renderError(
        error,
        invocation.json || invocation.jsonl,
        spelledMessage(error, invocation.entry, given) + formNote(invocation, error),
        site,
      ),
    );
    return options.signal?.aborted === true ? EXIT.aborted : exitCodeFor(error);
  }
  await writePieces(options.stdout, outputPieces(invocation, output, options, site), options.signal);
  return options.signal?.aborted === true ? EXIT.aborted : outcomeExitCode(output);
}

/** Resolves when `signal` aborts. */
const stopped = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
    }
    signal.addEventListener("abort", () => {
      resolve();
    });
  });

/** `--port` as a number when it is one; anything else is refused by the API (`input.invalid`). */
const portNumber = (value: string | undefined): number =>
  value === undefined ? 0 : /^\d+$/.test(value) ? Number(value) : Number.NaN;

/** The documentation site of a delivery: the `docs` folder of the CLI package, next to `dist` (ADR-0017). */
export const DOCS_FOLDER = path.join(import.meta.dirname, "..", "docs");

/** `reqseq serve docs` until it is stopped. Opens no workspace (SR-141). */
async function serveDocs(
  port: string | undefined,
  options: RunCliOptions,
  signal: AbortSignal,
): Promise<void> {
  const { checkPort, startDocsServer } = await import("@reqseq/api");
  const server = await startDocsServer({
    folder: options.docsFolder ?? DOCS_FOLDER,
    port: checkPort(portNumber(port)),
  });
  options.stdout.write(`ReqSeq documentation on ${server.url}\nStop with Ctrl-C.\n`);
  await stopped(signal);
  await server.close();
}

/**
 * The page files of the web UI: `web/` next to `dist/` in the delivery (ADR-0020 "Release": `lib/web/`), else
 * `packages/web/dist` of a checkout. The first that holds `index.html`, else the delivery's, which the UI server
 * then reports as missing (`file.folder-missing`).
 */
export const webFolder = (dist: string = import.meta.dirname): string => {
  const delivery = path.join(dist, "..", "web");
  const checkout = path.join(dist, "..", "..", "web", "dist");
  return [delivery, checkout].find((folder) => existsSync(path.join(folder, "index.html"))) ?? delivery;
};

/**
 * `reqseq ui` until it is stopped (SR-247, ADR-0020): the workspace named or found as for every command, or none
 * when none is found and none named; the address with the token on stdout, and to the browser unless `--no-open`.
 */
async function serveUi(
  request: Extract<ServeRequest, { readonly server: "ui" }>,
  options: RunCliOptions,
  runtime: CommandRuntime,
  signal: AbortSignal,
): Promise<void> {
  // Loaded only for the server (#178), as the API server is.
  const { checkPort, createUiServer } = await import("@reqseq/api");
  // `--port` names a port from 1 to 65535 (SR-247 AK3); without it the server takes a free one.
  const port = checkPort(request.port === undefined ? 0 : portNumber(request.port) || Number.NaN);
  const workspace =
    request.workspace === undefined
      ? await findWorkspaceRoot(options.cwd)
      : path.resolve(options.cwd, request.workspace);
  const server = await createUiServer({
    pages: options.webFolder ?? webFolder(),
    port,
    cwd: options.cwd,
    runner: runtime,
    ...(workspace === undefined ? {} : { workspace }),
    report: (message) => options.stderr.write(`${message}\n`),
  });
  options.stdout.write(`ReqSeq UI on ${server.url}\nStop with Ctrl-C.\n`);
  if (workspace === undefined) {
    options.stderr.write("No workspace found here: open or create one in the UI.\n");
  }
  if (request.open) {
    // The server keeps running whatever the opener does (SR-247 AK1).
    (options.openAddress ?? openAddress)(server.url).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      options.stderr.write(`No browser was opened (${reason}). Open the address above yourself.\n`);
    });
  }
  await Promise.race([stopped(signal), ...(options.inputEnded === undefined ? [] : [options.inputEnded()])]);
  await server.close();
}

/**
 * `workspace` watched, and loading in the background: a cold load (up to 30 s at 50,000 elements, SR-082 AK2)
 * must not hold up the MCP handshake; the first tool call waits for it. A server keeps its workspace open, so
 * files changed outside the tool show without a restart (SR-007); it loads only once the folders are watched,
 * so a change during the load is seen.
 */
const servedForMcp = async (workspace: Workspace): Promise<Workspace> => {
  try {
    await watchWorkspace(workspace).ready;
  } catch (error) {
    await workspace.close().catch(() => undefined);
    throw error;
  }
  void warmWorkspace(workspace);
  return workspace;
};

/**
 * Where `reqseq mcp` takes its workspace from (SR-266): `--workspace` or the search of every command; with
 * `--search` or `--search-from-env` the search from that start, also one level down; with `--recent` the first
 * entry of the list of recently opened workspaces, looked at again at each command that needs a workspace while
 * there is none, and another entry on `workspace_switch` (SR-271). A workspace taken is watched and loads in
 * the background. The source keeps the start option (SR-271 AK5).
 */
async function mcpWorkspace(
  request: Extract<ServeRequest, { readonly server: "mcp" }>,
  cwd: string,
): Promise<WorkspaceSource> {
  const { find } = request;
  if (find === undefined) {
    const start = request.workspace === undefined ? "folder" : "workspace";
    const root = await workspaceRoot(request.workspace, cwd);
    return WorkspaceSource.of(await servedForMcp(openWorkspace(root)), { start });
  }
  if (find === "recent") {
    const recent = { start: "recent", open: (root: string) => servedForMcp(openWorkspace(root)) } as const;
    const choice = await recentWorkspace();
    if ("root" in choice) {
      return WorkspaceSource.of(await servedForMcp(openWorkspace(choice.root)), recent);
    }
    return new WorkspaceSource({
      ...recent,
      refusal: choice.refusal,
      placeholder: new Workspace(cwd),
      again: async () => {
        const next = await recentWorkspace();
        return "root" in next ? servedForMcp(openWorkspace(next.root)) : next.refusal;
      },
    });
  }
  const how = find === "search" ? "search" : "search-from-env";
  const start = await searchStart(find === "search" ? { cwd } : { cwd, variable: find.variable });
  const choice = await searchWorkspace(start);
  return "root" in choice
    ? WorkspaceSource.of(await servedForMcp(openWorkspace(choice.root)), { start: how })
    : new WorkspaceSource({ start: how, refusal: choice.refusal, placeholder: new Workspace(start) });
}

/** `reqseq mcp` until the input ends or it is stopped; its workspace is closed afterwards. */
async function serveMcpUntilStopped(
  request: Extract<ServeRequest, { readonly server: "mcp" }>,
  options: RunCliOptions,
  runtime: CommandRuntime,
  signal: AbortSignal,
): Promise<void> {
  const source = await mcpWorkspace(request, options.cwd);
  const served = await settle(
    (async () => {
      // Loaded only for the server (#178): every other call starts without the MCP SDK.
      const { serveMcp } = await import("@reqseq/mcp");
      // Standard output carries the protocol: nothing else is written there.
      await serveMcp({ runtime, workspace: source, input: options.stdin, output: options.stdout, signal });
    })(),
  );
  const closed = await settle(source.close());
  if (!served.ok) {
    throw served.error;
  }
  if (!closed.ok) {
    throw closed.error;
  }
}

/** Run the API server on the workspace until it is stopped; the workspace is closed afterwards. */
async function serveUntilStopped(
  request: Extract<ServeRequest, { readonly server: "api" }>,
  options: RunCliOptions,
  runtime: CommandRuntime,
  signal: AbortSignal,
): Promise<void> {
  const workspace = openWorkspace(await workspaceRoot(request.workspace, options.cwd));
  const served = await settle(
    (async () => {
      // A server keeps its workspace open: files changed outside the tool show without a restart (SR-007).
      // The workspace loads only once the folders are watched, so a change during the load is seen.
      const watching = watchWorkspace(workspace).ready;
      // Loaded only for the server (#178), as the MCP server is.
      const { checkPort, refuseRunningApi, startApiServer } = await import("@reqseq/api");
      // A wrong port and a second API for the copy are refused before anything loads (ADR-0009).
      const port = checkPort(portNumber(request.port));
      await refuseRunningApi({ workspace });
      await watching;
      // The API listens once the workspace is loaded, so an answer means "usable" (SR-082 AK1, AK2).
      options.stderr.write("Loading the workspace...\n");
      await Promise.race([warmWorkspace(workspace), stopped(signal)]);
      if (signal.aborted) {
        return;
      }
      const server = await startApiServer({ runtime, workspace, port });
      options.stdout.write(
        `ReqSeq API on ${server.urls.join(" and ")}\nPort and token: ${server.endpointFile}\nStop with Ctrl-C.\n`,
      );
      await stopped(signal);
      await server.close();
    })(),
  );
  const closed = await settle(workspace.close());
  if (!served.ok) {
    throw served.error;
  }
  if (!closed.ok) {
    throw closed.error;
  }
}

/** A server ends with 0 when it is stopped (a signal, or the end of the MCP input); errors as for commands. */
async function serve(
  request: ServeRequest,
  options: RunCliOptions,
  runtime: CommandRuntime,
  signal: AbortSignal,
): Promise<ExitCode> {
  try {
    await (request.server === "docs"
      ? serveDocs(request.port, options, signal)
      : request.server === "ui"
        ? serveUi(request, options, runtime, signal)
        : request.server === "mcp"
          ? serveMcpUntilStopped(request, options, runtime, signal)
          : serveUntilStopped(request, options, runtime, signal));
  } catch (caught) {
    const error = asCommandError(caught);
    options.stderr.write(renderError(error, false));
    return exitCodeFor(error);
  }
  return EXIT.ok;
}

/** Run `reqseq` with these arguments and return the exit code. Never rejects. */
export async function runCli(options: RunCliOptions): Promise<ExitCode> {
  let exitCode: ExitCode = EXIT.ok;
  try {
    const runtime = options.runtime ?? getCommandRuntime();
    const program = buildProgram({
      runtime,
      version: PRODUCT_VERSION,
      writeOut: (text) => options.stdout.write(text),
      writeErr: (text) => options.stderr.write(text),
      jsonErrors: options.argv.includes("--json") || options.argv.includes("--jsonl"),
      run: async (invocation) => {
        exitCode = await execute(invocation, options, runtime);
      },
      serve: async (request) => {
        // Without a signal (in-process callers that never stop it) a server runs until the process ends.
        exitCode = await serve(request, options, runtime, options.signal ?? new AbortController().signal);
      },
    });
    await program.parseAsync([...options.argv], { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError) {
      // Help and version end with 0; every parse error (unknown command or option, missing group action) is usage.
      return error.exitCode === 0 ? EXIT.ok : EXIT.usage;
    }
    // A failure outside any command, e.g. writing the output failed: its cause without absolute paths.
    try {
      options.stderr.write(renderError(asCommandError(error), false));
    } catch {
      // stderr is gone too; the exit code is all that is left.
    }
    return EXIT.internal;
  }
  return exitCode;
}
