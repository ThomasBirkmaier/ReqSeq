// The workspace of a server started without a fixed one (SR-266): `reqseq mcp --search`, `--search-from-env
// <name>` and `--recent`. `searchStart` and `searchWorkspace` look from a folder, upwards as every command does
// (`findWorkspaceRoot`) and then one level down; `recentWorkspace` takes the first entry of the list of recently
// opened workspaces (SR-250) and no other, and never changes the list. `WorkspaceSource` holds what a server
// found for as long as it runs: its workspace, or the refusal of every command that needs one; with `again`
// (`--recent`) it looks once more at each such command and keeps the first workspace it takes. `tool.guide` looks
// as well, and without a workspace runs on one whose workspace file reads as that refusal, so the guide names it
// as the reason (SR-229 AK2) and writes no skill file. The source also keeps where its workspace comes from, which
// `tool.info` names over the MCP server (SR-161 AK5).
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { CommandErrorDetails, WorkspaceOrigin } from "../catalog.js";
import { CommandError } from "../catalog.js";
import type { WorkspaceState } from "../runtime/workspace.js";
import { Workspace } from "../runtime/workspace.js";
import type { CacheEnvironment } from "./cache.js";
import { readWorkspaceFile } from "./config.js";
import type { ExistenceChecker, RecentWorkspace } from "./recent.js";
import { EXISTS_TIMEOUT_MS, createExistenceChecker, namedBy, readRecentWorkspaces } from "./recent.js";
import { MAX_PATH_LENGTH, isNetworkPlace, isPathText } from "./path-text.js";
import { workspaceLayoutState } from "./layout.js";
import { findWorkspaceRoot } from "./root.js";
import { PRACTICES_FOLDER, WORKSPACE_FILE } from "./workspace-file.js";

/** With more folders than this directly below the search start, the search takes none of them (SR-266 AK1). */
export const MAX_FOLDERS_BELOW = 200;

/** How long the look one level below the search start may take (SR-266 AK1). */
export const BELOW_TIMEOUT_MS = EXISTS_TIMEOUT_MS;

export { PRACTICES_FOLDER };

/**
 * The commands that run while a server has no workspace, on its placeholder, and look for none (SR-266 AK2): they
 * read the list of recently opened workspaces only (`workspace.recent`, SR-131; `workspace.forget`, SR-256 AK1).
 */
export const WORKSPACE_FREE_COMMANDS: readonly string[] = ["workspace.forget", "workspace.recent"];

/**
 * The commands that use a workspace when there is one and also run without (SR-229 AK2): they look again like a
 * command that needs one, and without a workspace they run on one that reads as the refusal (`RefusedWorkspace`).
 */
export const WORKSPACE_OPTIONAL_COMMANDS: readonly string[] = ["tool.guide"];

/**
 * A workspace that holds none: its workspace file reads as the refusal of its source, so every state built on it
 * (layout, metamodel, elements) fails with it, and a command that writes into a workspace writes nothing.
 */
class RefusedWorkspace extends Workspace {
  /** The refusal of the source now; the source sets it after each look. */
  refusal: CommandError;

  constructor(root: string, refusal: CommandError) {
    super(root);
    this.refusal = refusal;
  }

  override get<T>(key: WorkspaceState<T>): T {
    if ((key as WorkspaceState<unknown>) !== workspaceLayoutState) {
      return super.get(key);
    }
    const refused = Promise.reject(this.refusal);
    // Handled where it is awaited; a caller that drops it leaves no unhandled rejection.
    refused.catch(() => undefined);
    return refused as T;
  }
}

/**
 * The refusal of a server that took no workspace (SR-266 AK1, AK2), with the next step the agent guide names in
 * place of the call that creates one (SR-229 AK2): `web-ui` after `--recent`, to open or create one in the web UI;
 * `none` after a search that took none, which names no call. Its JSON is that of any `CommandError`.
 */
export class NoWorkspaceTaken extends CommandError {
  readonly step: "web-ui" | "none";

  constructor(step: "web-ui" | "none", message: string, details?: CommandErrorDetails) {
    super("workspace.not-found", message, details);
    this.step = step;
  }
}

/** What a search found: the root to open (a workspace, or the folder that counts as one), or why it took none. */
export type WorkspaceChoice = { readonly root: string } | { readonly refusal: CommandError };

export interface SearchStartOptions {
  /** The working folder of the process. */
  readonly cwd: string;
  /** `--search-from-env <name>`: the name of the environment variable; left out for `--search`. */
  readonly variable?: string;
  /** Default: `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The system the process runs on, which decides what is a network path. Default: `process.platform`. */
  readonly platform?: NodeJS.Platform;
}

/** `promise`, or `"timeout"` when it has not settled `ms` after the call; a late answer is dropped. */
const within = async <T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      resolve("timeout");
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Whether `value` names a folder the search may start in: absolute, no network path (on Windows also `/\` and
 * `\/`, SR-078), readable (SR-266 AK1).
 */
const usableStart = async (value: string, platform: NodeJS.Platform): Promise<boolean> => {
  if (!path.isAbsolute(value) || isNetworkPlace({ platform }, value)) {
    return false;
  }
  const opening = fs.opendir(value);
  try {
    // A folder that does not answer in time (a mount that hangs) cannot be read now.
    const dir = await within(opening, BELOW_TIMEOUT_MS);
    if (dir === "timeout") {
      void opening.then((late) => late.close()).catch(() => undefined);
      return false;
    }
    await dir.close();
    return true;
  } catch {
    // Missing, a file, or not readable.
    return false;
  }
};

/**
 * Where the search starts (SR-266 AK1): the working folder, or with `variable` the folder its value names when
 * that is an absolute path of a readable folder that does not begin with `//` or `\\` (on Windows any two of `/`
 * and `\`), else the working folder.
 */
export async function searchStart(options: SearchStartOptions): Promise<string> {
  const cwd = path.resolve(options.cwd);
  if (options.variable === undefined) {
    return cwd;
  }
  const value = (options.env ?? process.env)[options.variable];
  return value !== undefined && (await usableStart(value, options.platform ?? process.platform))
    ? path.resolve(value)
    : cwd;
}

/** The file system calls of the look below the start; tests pass their own. */
export interface BelowFileSystem {
  readonly readdir: (folder: string) => Promise<readonly Dirent[]>;
  readonly stat: (file: string) => Promise<{ isFile(): boolean }>;
}

const nodeFileSystem: BelowFileSystem = {
  readdir: (folder) => fs.readdir(folder, { withFileTypes: true }),
  stat: (file) => fs.stat(file),
};

export interface SearchOptions {
  readonly fileSystem?: BelowFileSystem;
  /** Default `BELOW_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
}

type Below = { readonly found: readonly string[] } | { readonly folders: number };

const holdsWorkspaceFile = async (fileSystem: BelowFileSystem, folder: string): Promise<boolean> =>
  fileSystem.stat(path.join(folder, WORKSPACE_FILE)).then(
    (stat) => stat.isFile(),
    () => false,
  );

/**
 * The folders directly below `start` that hold a workspace file, by name and sorted, links and the practices
 * folder left out; `{ folders }` when more than MAX_FOLDERS_BELOW folders lie there. A start that cannot be
 * read has none.
 */
const lookBelow = async (start: string, fileSystem: BelowFileSystem): Promise<Below> => {
  const entries = await fileSystem.readdir(start).catch(() => []);
  // A link to a folder is not a folder here (`isDirectory` of the entry itself, not of its target).
  const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  if (folders.length > MAX_FOLDERS_BELOW) {
    return { folders: folders.length };
  }
  const candidates = folders.filter((name) => name !== PRACTICES_FOLDER);
  const holds = await Promise.all(
    candidates.map((name) => holdsWorkspaceFile(fileSystem, path.join(start, name))),
  );
  return { found: candidates.filter((_, index) => holds[index] === true).sort() };
};

const NAME_ONE = "name one with --workspace";

/** The refusal of a search that took no workspace below `start` (SR-266 AK1). */
const undecided = (message: string, below?: readonly string[]): { readonly refusal: CommandError } => ({
  refusal: new NoWorkspaceTaken("none", message, {
    file: WORKSPACE_FILE,
    ...(below === undefined ? {} : { below }),
  }),
});

/**
 * The workspace a server takes from `start` (SR-266 AK1): the nearest one upwards, as without `--workspace`;
 * else the one folder directly below `start` with a workspace file, not a link and not `reqseq-practices`;
 * else `start` itself, which then counts as a folder without `--workspace` (SR-004 AK5, SR-226 AK1). With
 * several such folders, more than MAX_FOLDERS_BELOW folders, or no answer from `start` within the timeout,
 * it takes none, and the refusal names the folders found or the cause.
 */
export async function searchWorkspace(start: string, options: SearchOptions = {}): Promise<WorkspaceChoice> {
  const root = path.resolve(start);
  const above = await findWorkspaceRoot(root);
  if (above !== undefined) {
    return { root: above };
  }
  const timeoutMs = options.timeoutMs ?? BELOW_TIMEOUT_MS;
  const below = await within(lookBelow(root, options.fileSystem ?? nodeFileSystem), timeoutMs);
  if (below === "timeout") {
    return undecided(
      `No workspace taken: ${root} did not answer within ${String(timeoutMs / 1000)} s; ${NAME_ONE}`,
    );
  }
  if ("folders" in below) {
    return undecided(
      `No workspace taken: ${String(below.folders)} folders lie directly below ${root}, more than ${String(MAX_FOLDERS_BELOW)} are not searched; ${NAME_ONE}`,
    );
  }
  const [only, ...more] = below.found;
  if (only === undefined) {
    return { root };
  }
  if (more.length === 0) {
    return { root: path.join(root, only) };
  }
  return undecided(
    `No workspace taken: several folders directly below ${root} hold ${WORKSPACE_FILE}: ${below.found.join(", ")}; ${NAME_ONE}`,
    below.found,
  );
}

export interface RecentOptions {
  readonly environment?: CacheEnvironment;
  /** Default: a check of its own, with EXISTS_TIMEOUT_MS. */
  readonly check?: ExistenceChecker;
}

/** The next step of a refusal without a workspace from the list (SR-266 AK2). */
const OPEN_IN_UI = "open or create a workspace in the web UI, then call again";

/** The check of the first entry: bounded as the list's own (`createExistenceChecker`). */
const firstCheck: ExistenceChecker = createExistenceChecker();

/**
 * The workspace a server takes with `--recent` (SR-266 AK2): the root of the first entry of the list of
 * recently opened workspaces when it holds a workspace file and answers within EXISTS_TIMEOUT_MS, and no other
 * entry. Without the list, with none in it, with a list that cannot be read, or with a first entry that holds
 * none or does not answer, the refusal names the path of the first entry, if there is one, and as the next step
 * to open or create a workspace in the web UI. Reads the list only.
 */
export async function recentWorkspace(options: RecentOptions = {}): Promise<WorkspaceChoice> {
  const [first] = await readRecentWorkspaces(options.environment);
  if (first === undefined) {
    return {
      refusal: new NoWorkspaceTaken(
        "web-ui",
        `No workspace is open: the list of recently opened workspaces has no entry or cannot be read; ${OPEN_IN_UI}`,
      ),
    };
  }
  const [answer] = await (options.check ?? firstCheck)([first.root]);
  if (answer === true) {
    return { root: first.root };
  }
  const why =
    answer === "timeout"
      ? `did not answer within ${String(EXISTS_TIMEOUT_MS / 1000)} s`
      : `holds no ${WORKSPACE_FILE}`;
  return {
    refusal: new NoWorkspaceTaken(
      "web-ui",
      `No workspace is open: ${first.root}, the first entry of the list of recently opened workspaces, ${why}; ${OPEN_IN_UI}`,
      { file: WORKSPACE_FILE },
    ),
  };
}

/**
 * How the server was started (SR-271 AK5, SR-161 AK5): with `--workspace`, `--search`, `--search-from-env` or
 * `--recent`, or with none of them (`folder`: found from the working folder, as every command finds it).
 */
export type ServerStart = "workspace" | "search" | "search-from-env" | "recent" | "folder";

/** The reason of a refusal of `workspace_switch` on a server with another start option (SR-271 AK5). */
const STARTED: Readonly<Record<Exclude<ServerStart, "recent">, string>> = {
  workspace: "started with --workspace",
  search: "started with --search",
  "search-from-env": "started with --search-from-env",
  folder: "started without --workspace, --search, --search-from-env or --recent",
};

/** The origin of a workspace a server has from its start on (SR-161 AK5), by its start option. */
const ORIGIN_AT_START: Readonly<Record<ServerStart, Exclude<WorkspaceOrigin, { readonly at: string }>>> = {
  workspace: { kind: "workspace-option" },
  folder: { kind: "working-folder" },
  search: { kind: "search" },
  "search-from-env": { kind: "search-from-env" },
  recent: { kind: "recent-at-start" },
};

/** A workspace the source has, with where it comes from (SR-161 AK5), kept together so no call pairs them wrong. */
interface Taken {
  readonly workspace: Workspace;
  readonly origin: WorkspaceOrigin;
}

/** Opens the workspace a switch takes: watched, loading in the background (SR-271 AK1). */
export type OpenWorkspace = (root: string) => Promise<Workspace>;

/** The name in the workspace file of `root`; rejects as `readWorkspaceFile` does. */
export type ReadWorkspaceName = (root: string) => Promise<string>;

const workspaceName: ReadWorkspaceName = async (root) => (await readWorkspaceFile(root)).data.name;

/** What every source may have besides its workspace. */
export interface SourceStartOptions {
  /** Default `folder`. */
  readonly start?: ServerStart;
  /** How a switch opens the workspace it takes; without it, a `--recent` source does not switch either. */
  readonly open?: OpenWorkspace;
  /** Reads the name of a workspace; default from its workspace file (tests pass their own). */
  readonly readName?: ReadWorkspaceName;
  /** Where the list of recently opened workspaces lies; default this process's (tests pass their own). */
  readonly environment?: CacheEnvironment;
  /** The check of the chosen entry; default the bounded one of `recentWorkspace`. */
  readonly check?: ExistenceChecker;
  /** The clock of the origin's time (SR-161 AK5); default the system's (tests pass their own). */
  readonly now?: () => Date;
}

/** A source without a workspace yet. */
export interface WorkspaceSourceOptions extends SourceStartOptions {
  /** Why there is none: the error of every command that needs one, until one is taken. */
  readonly refusal: CommandError;
  /** Where the commands that need none run (`WORKSPACE_FREE_COMMANDS`), and the MCP instructions are made. */
  readonly placeholder: Workspace;
  /** Looks again (`--recent`): the workspace to keep, opened, or why there is none. Without it, none is taken. */
  readonly again?: () => Promise<Workspace | CommandError>;
}

/**
 * The MCP tool that switches the workspace of a `--recent` server (SR-271): no command of the catalog, so the
 * command line, the API and the web UI do not know it (SR-271 AK9, SR-080 AK1). Every MCP server lists it.
 */
export const WORKSPACE_SWITCH_TOOL = {
  name: "workspace_switch",
  title: "Switch the workspace",
  description:
    "Makes this MCP server work in another workspace of the list of recently opened workspaces (`workspace_recent`) without a restart: the first entry, or the one `path` names. Only a server started with --recent switches; the list stays as it is. Call it only to carry out a person's explicit decision, then read the agent guide again (`tool_guide`).",
  inputSchema: {
    type: "object",
    properties: {
      path: {
        type: "string",
        maxLength: 4096,
        description:
          "The absolute path of an entry as `workspace_recent` gives it, or the path with links resolved that the list holds for it, with or without one separator at the end. Left out: the first entry.",
      },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
} as const;

/** A workspace as the answer of a switch names it: its root and, when its workspace file gave one, its name. */
export interface NamedWorkspace {
  readonly path: string;
  readonly name?: string;
}

/** The output of `workspace_switch` (SR-271 AK1, AK4). */
export interface SwitchOutput {
  readonly answer: string;
  /** False when the server already ran on the chosen workspace (AK4). */
  readonly switched: boolean;
  /** The workspace the server runs on now. */
  readonly workspace: NamedWorkspace;
  /** With `switched`: the workspace before, or null when none was open. */
  readonly previous?: NamedWorkspace | null;
}

const shown = ({ path: root, name }: NamedWorkspace): string =>
  name === undefined ? root : `${root} (${name})`;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The path the input names, or undefined for none. Refuses an input of another shape, and a path that is not
 * absolute, longer than MAX_PATH_LENGTH or holds NUL (SR-271 AK3), by its text alone.
 */
const switchPath = (input: unknown): string | undefined => {
  const given = isRecord(input) ? input["path"] : undefined;
  if (
    !isRecord(input) ||
    Object.keys(input).some((key) => key !== "path") ||
    !["string", "undefined"].includes(typeof given)
  ) {
    throw new CommandError(
      "input.invalid",
      `The input of ${WORKSPACE_SWITCH_TOOL.name} is { "path"?: "<absolute path>" }`,
      { field: "path", reason: "shape" },
    );
  }
  if (typeof given === "string" && !(isPathText(given) && path.isAbsolute(given))) {
    // Named in the message where it is path text; a path with NUL or over the bound only in details (SR-271 AK3).
    const what = isPathText(given)
      ? `${given} is not absolute`
      : `the path is longer than ${String(MAX_PATH_LENGTH)} characters or holds NUL`;
    throw new CommandError(
      "input.invalid",
      `Not switched: ${what}; name an entry as workspace_recent gives it`,
      { field: "path", reason: "not-absolute", path: given },
    );
  }
  return given as string | undefined;
};

/** The refusal of a switch to `root`: the reason of `cause`, with the root. */
const notSwitched = (root: string, cause: unknown): CommandError => {
  const error =
    cause instanceof CommandError
      ? cause
      : new CommandError("workspace.not-found", `${WORKSPACE_FILE} cannot be read`, { file: WORKSPACE_FILE });
  return new CommandError(error.code, `Not switched to ${root}: ${error.message}`, error.details);
};

/**
 * The next step when the list holds no entry to take (SR-271 AK3, SR-226): the web UI records the folder it opens
 * as opened (SR-250), and only an entry of the list can be taken.
 */
const OPEN_ONCE =
  "open the folder once in the ReqSeq web UI, which records it as opened, then call workspace_switch again";

/** The refusal of a list without an entry to take, with the path given, if any (SR-271 AK3). */
const noEntry = (given: string | undefined): CommandError => {
  const why = `the list of recently opened workspaces has no entry or cannot be read; ${OPEN_ONCE}`;
  return given === undefined
    ? new CommandError("workspace.not-found", `Not switched: ${why}`)
    : new CommandError("workspace.not-found", `Not switched: ${given}: ${why}`, { path: given });
};

/**
 * The workspace of a server for as long as it runs: fixed (`WorkspaceSource.of`), or none yet, with the refusal
 * of each command that needs one. With `again` it looks once more at each such command, one look at a time,
 * and keeps the workspace it takes (SR-266 AK2); `onTaken` hears of it. A source of a `--recent` server with
 * `open` switches on `switchTo` (SR-271). Calls run through `run`: calls and switches take effect in the order
 * they arrive. `close` closes what it holds.
 */
export class WorkspaceSource {
  /** The workspace, or the refusal while there is none. */
  #state: Taken | { readonly refusal: CommandError };
  /** Where a command that needs no workspace runs while there is none; the workspace of `of`. */
  readonly #placeholder: Workspace;
  /** Where a command of WORKSPACE_OPTIONAL_COMMANDS runs while there is none. */
  readonly #refused: RefusedWorkspace;
  readonly #again: (() => Promise<Workspace | CommandError>) | undefined;
  readonly #open: OpenWorkspace | undefined;
  readonly #readName: ReadWorkspaceName;
  readonly #environment: CacheEnvironment | undefined;
  /** How the server was started (SR-271 AK5). */
  readonly start: ServerStart;
  #looking: Promise<void> | undefined;
  /** The switch that runs or ran last: calls wait for it, and a switch for the one before. */
  #switching: Promise<unknown> = Promise.resolve();
  /** The calls that run or wait for a switch; a switch lets those that arrived before it end first (SR-271 AK6). */
  readonly #running = new Set<Promise<unknown>>();
  /** The closes of the workspaces a switch left that run; each leaves the set when it settled. */
  readonly #closing = new Set<Promise<void>>();
  /** Whether a switch left the placeholder (the workspace of `of`), so `close` does not close it again. */
  #placeholderLeft = false;
  /** The key of the entry the last switch took. */
  #key: string | undefined;
  readonly #check: ExistenceChecker;
  readonly #now: () => Date;
  #closed = false;
  readonly #listeners: ((workspace: Workspace, at: Date) => void)[] = [];

  /** A source of `workspace`; closing the source closes it. */
  static of(workspace: Workspace, options: SourceStartOptions = {}): WorkspaceSource {
    return new WorkspaceSource({ ...options, workspace });
  }

  constructor(options: WorkspaceSourceOptions | (SourceStartOptions & { readonly workspace: Workspace })) {
    this.start = options.start ?? "folder";
    this.#open = options.open;
    this.#readName = options.readName ?? workspaceName;
    this.#environment = options.environment;
    this.#check = options.check ?? firstCheck;
    this.#now = options.now ?? (() => new Date());
    if ("workspace" in options) {
      this.#state = { workspace: options.workspace, origin: ORIGIN_AT_START[this.start] };
      this.#placeholder = options.workspace;
      // Never used: a fixed source always has its workspace.
      this.#refused = new RefusedWorkspace(
        options.workspace.root,
        new CommandError("workspace.not-found", ""),
      );
      this.#again = undefined;
      return;
    }
    this.#state = { refusal: options.refusal };
    this.#placeholder = options.placeholder;
    this.#refused = new RefusedWorkspace(options.placeholder.root, options.refusal);
    this.#again = options.again;
  }

  /** The workspace, once there is one. */
  get workspace(): Workspace | undefined {
    return "workspace" in this.#state ? this.#state.workspace : undefined;
  }

  /**
   * Where the workspace comes from (SR-161 AK5): by the start option when the server had it from its start on,
   * `recent-after-start` with the time `again` took it, or `switched` with the time of the last switch that took
   * another workspace or one while there was none. Undefined while there is none.
   */
  get origin(): WorkspaceOrigin | undefined {
    return "origin" in this.#state ? this.#state.origin : undefined;
  }

  /**
   * Keeps `workspace`, taken now as `kind`, and tells the listeners the same instant, so the origin's time and
   * the begin of the connection the MCP server records are one (SR-161 AK5, SR-271 AK7, SR-266 AK2).
   */
  #take(workspace: Workspace, kind: "recent-after-start" | "switched"): void {
    const at = this.#now();
    this.#state = { workspace, origin: { kind, at: at.toISOString() } };
    this.#tell(workspace, at);
  }

  /** The workspace, else the placeholder: where a call that needs none runs. */
  get current(): Workspace {
    return this.workspace ?? this.#placeholder;
  }

  /** Calls `listener` with the workspace and the time it was taken, once `again` or a switch took one. */
  onTaken(listener: (workspace: Workspace, at: Date) => void): void {
    this.#listeners.push(listener);
  }

  /**
   * The workspace `command` runs on: the workspace, the placeholder for a command that needs none, or, with
   * `again`, the workspace a new look takes. Without one, a command of WORKSPACE_OPTIONAL_COMMANDS runs on a
   * workspace that reads as the refusal, and every other command rejects with the refusal.
   */
  async forCommand(command: string): Promise<Workspace> {
    return (await this.#forCommand(command)).workspace;
  }

  /** `forCommand` with the origin of the workspace, read in one step; none for the placeholder and the refused. */
  async #forCommand(
    command: string,
  ): Promise<{ readonly workspace: Workspace; readonly origin?: WorkspaceOrigin }> {
    const free = WORKSPACE_FREE_COMMANDS.includes(command);
    if (this.workspace === undefined && !free) {
      await this.#look();
    }
    const state = this.#state;
    if ("workspace" in state) {
      return state;
    }
    if (free) {
      return { workspace: this.#placeholder };
    }
    if (WORKSPACE_OPTIONAL_COMMANDS.includes(command)) {
      return { workspace: this.#refused };
    }
    throw state.refusal;
  }

  /**
   * Runs `call` on the workspace of `command` (`forCommand`, also its look), with the origin of that workspace
   * (undefined on the placeholder and the refused workspace), after the switches that arrived before it; a switch
   * that arrives after it waits until the call settles (SR-271 AK6).
   */
  async run<T>(
    command: string,
    call: (workspace: Workspace, origin: WorkspaceOrigin | undefined) => Promise<T>,
  ): Promise<T> {
    // Registered before the first await, so a switch that arrives next already waits for it.
    const running = this.#switching
      .catch(() => undefined)
      .then(() => this.#forCommand(command))
      .then(({ workspace, origin }) => call(workspace, origin));
    this.#running.add(running);
    try {
      return await running;
    } finally {
      this.#running.delete(running);
    }
  }

  /**
   * `workspace_switch` (SR-271): takes the first entry of the list of recently opened workspaces, or the one
   * `input.path` names (`namedBy`, by its text alone), when its folder holds a workspace file that can be read
   * within EXISTS_TIMEOUT_MS. Refuses a wrong input before it reads the list, and every call on a server not
   * started with `--recent`, whatever its input. One switch at a time, after the calls that arrived before it; it
   * closes the old workspace and never changes the list. Rejects with the refusal and keeps what it had.
   */
  async switchTo(input: unknown): Promise<SwitchOutput> {
    const open = this.#open;
    if (this.start !== "recent" || open === undefined) {
      const why = this.start === "recent" ? "started without a way to open a workspace" : STARTED[this.start];
      throw new CommandError(
        "workspace.fixed",
        `Not switched: this MCP server was ${why}; only a server started with --recent switches its workspace`,
        { start: this.start },
      );
    }
    const given = switchPath(input);
    // Only the calls that arrived before: a later one waits for this switch.
    const before = [...this.#running];
    const switching = this.#switching
      .catch(() => undefined)
      .then(() => Promise.allSettled(before))
      .then(() => this.#switch(given, open));
    this.#switching = switching;
    return switching;
  }

  /** The entry a switch takes, with the name in its workspace file; rejects with the refusal. */
  async #choose(given: string | undefined): Promise<{
    readonly entry: RecentWorkspace;
    readonly name: string;
    readonly entries: readonly RecentWorkspace[];
  }> {
    const entries = await readRecentWorkspaces(this.#environment);
    if (entries.length === 0) {
      throw noEntry(given);
    }
    const [entry, ...more] =
      given === undefined ? entries : namedBy(given, entries, this.#environment?.platform);
    if (entry === undefined) {
      throw new CommandError(
        "workspace.not-found",
        `Not switched: ${String(given)} names no entry of the list of recently opened workspaces; name one as workspace_recent gives it, or ${OPEN_ONCE}`,
        { path: String(given) },
      );
    }
    if (given !== undefined && more.length > 0) {
      throw new CommandError(
        "ref.ambiguous",
        `Not switched: ${given} names several entries of the list of recently opened workspaces; name one exactly as workspace_recent gives it`,
        { path: given },
      );
    }
    // The bounded check first, so a folder that does not answer holds no more threads than the list's (SR-271 AK3).
    const [answer] = await this.#check([entry.root]);
    // Wrapped, so a workspace named "timeout" is no timeout.
    let read: { readonly name: string } | "timeout" = "timeout";
    try {
      if (answer !== "timeout") {
        read = await within(
          this.#readName(entry.root).then((name) => ({ name })),
          EXISTS_TIMEOUT_MS,
        );
      }
    } catch (error) {
      throw notSwitched(entry.root, error);
    }
    if (read === "timeout") {
      throw new CommandError(
        "workspace.not-found",
        `Not switched to ${entry.root}: it did not answer within ${String(EXISTS_TIMEOUT_MS / 1000)} s`,
        { file: WORKSPACE_FILE },
      );
    }
    return { entry, name: read.name, entries };
  }

  /**
   * The name of the workspace at `root`, or undefined when its folder does not answer the bounded check or its
   * workspace file cannot be read within EXISTS_TIMEOUT_MS.
   */
  async #nameOf(root: string): Promise<string | undefined> {
    const [answer] = await this.#check([root]);
    if (answer === "timeout") {
      return undefined;
    }
    const read = await within(
      this.#readName(root).then(
        (name) => ({ name }),
        () => ({ name: undefined }),
      ),
      EXISTS_TIMEOUT_MS,
    );
    return read === "timeout" ? undefined : read.name;
  }

  /** One switch; `switchTo` starts it after the switches and calls that arrived before it (SR-271 AK6). */
  async #switch(given: string | undefined, open: OpenWorkspace): Promise<SwitchOutput> {
    const { entry, name, entries } = await this.#choose(given);
    const old = this.workspace;
    const target: NamedWorkspace = { path: entry.root, name };
    // The key of the entry it took last, else of the entry its root is; never a look at the old root's folder.
    const oldKey = this.#key ?? entries.find(({ root }) => root === old?.root)?.key;
    if (old !== undefined && (old.root === entry.root || oldKey === entry.key)) {
      return { answer: `The server already runs on ${shown(target)}.`, switched: false, workspace: target };
    }
    const oldName = old === undefined ? undefined : await this.#nameOf(old.root);
    const previous: NamedWorkspace | null =
      old === undefined ? null : { path: old.root, ...(oldName === undefined ? {} : { name: oldName }) };
    const taken = await open(entry.root);
    if (this.#closed) {
      // Taken while the server stops: nobody serves it any more.
      await taken.close();
      throw new CommandError("internal", "Not switched: the server is stopping", { aborted: true });
    }
    this.#take(taken, "switched");
    this.#key = entry.key;
    // Not awaited: its close waits for its load. A failed close is no failed switch; `close` waits for it.
    if (old !== undefined) {
      this.#placeholderLeft ||= old === this.#placeholder;
      const closing: Promise<void> = old
        .close()
        .catch(() => undefined)
        .then(() => {
          this.#closing.delete(closing);
        });
      this.#closing.add(closing);
    }
    return {
      answer: `Switched from ${previous === null ? "no workspace" : shown(previous)} to ${shown(target)}. Read the agent guide again with tool_guide.`,
      switched: true,
      workspace: target,
      previous,
    };
  }

  #tell(workspace: Workspace, at: Date): void {
    for (const listener of this.#listeners) {
      try {
        listener(workspace, at);
      } catch {
        // A listener never fails the call that took the workspace.
      }
    }
  }

  /** One look of `again` at a time; a call during a look waits for that one. */
  async #look(): Promise<void> {
    const again = this.#again;
    if (again === undefined || this.#closed) {
      return;
    }
    this.#looking ??= (async () => {
      try {
        const found = await again();
        if (found instanceof CommandError) {
          this.#state = { refusal: found };
          this.#refused.refusal = found;
          return;
        }
        // Taken after `close`: nobody serves it any more, so it is closed, not kept.
        if (this.#closed) {
          await found.close();
          return;
        }
        this.#take(found, "recent-after-start");
      } finally {
        this.#looking = undefined;
      }
    })();
    await this.#looking;
  }

  /**
   * Closes the workspace, the placeholder and the refused workspace, after a running look and switch, and takes
   * no workspace after them; rejects with the first failure after all were closed.
   */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#looking?.catch(() => undefined);
    await this.#switching.catch(() => undefined);
    await Promise.all(this.#closing);
    const closing = [...new Set([this.workspace, this.#placeholder, this.#refused])]
      .filter((w): w is Workspace => w !== undefined && !(w === this.#placeholder && this.#placeholderLeft))
      .map((w) => w.close());
    const settled = await Promise.allSettled(closing);
    const failed = settled.find((result) => result.status === "rejected");
    if (failed !== undefined) {
      throw failed.reason;
    }
  }
}
