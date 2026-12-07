// The workspace of a server started without a fixed one (SR-266): `reqseq mcp --search`, `--search-from-env
// <name>` and `--recent`. `searchStart` and `searchWorkspace` look from a folder, upwards as every command does
// (`findWorkspaceRoot`) and then one level down; `recentWorkspace` takes the first entry of the list of recently
// opened workspaces (SR-250) and no other, and never changes the list. `WorkspaceSource` holds what a server
// found for as long as it runs: its workspace, or the refusal of every command that needs one; with `again`
// (`--recent`) it looks once more at each such command and keeps the first workspace it takes. `tool.guide` looks
// as well, and without a workspace runs on one whose workspace file reads as that refusal, so the guide names it
// as the reason (SR-229 AK2) and writes no skill file.
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { CommandErrorDetails } from "../catalog.js";
import { CommandError } from "../catalog.js";
import type { WorkspaceState } from "../runtime/workspace.js";
import { Workspace } from "../runtime/workspace.js";
import type { CacheEnvironment } from "./cache.js";
import type { ExistenceChecker } from "./recent.js";
import { EXISTS_TIMEOUT_MS, createExistenceChecker, readRecentWorkspaces } from "./recent.js";
import { isNetworkPlace } from "./path-text.js";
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

/** A source without a workspace yet. */
export interface WorkspaceSourceOptions {
  /** Why there is none: the error of every command that needs one, until one is taken. */
  readonly refusal: CommandError;
  /** Where the commands that need none run (`WORKSPACE_FREE_COMMANDS`), and the MCP instructions are made. */
  readonly placeholder: Workspace;
  /** Looks again (`--recent`): the workspace to keep, opened, or why there is none. Without it, none is taken. */
  readonly again?: () => Promise<Workspace | CommandError>;
}

/**
 * The workspace of a server for as long as it runs: fixed (`WorkspaceSource.of`), or none yet, with the refusal
 * of each command that needs one. With `again` it looks once more at each such command, one look at a time,
 * and keeps the first workspace it takes (SR-266 AK2); `onTaken` hears of it. `close` closes what it holds.
 */
export class WorkspaceSource {
  /** The workspace, or the refusal while there is none. */
  #state: { readonly workspace: Workspace } | { readonly refusal: CommandError };
  /** Where a command that needs no workspace runs while there is none; the workspace of `of`. */
  readonly #placeholder: Workspace;
  /** Where a command of WORKSPACE_OPTIONAL_COMMANDS runs while there is none. */
  readonly #refused: RefusedWorkspace;
  readonly #again: (() => Promise<Workspace | CommandError>) | undefined;
  #looking: Promise<void> | undefined;
  #closed = false;
  readonly #listeners: ((workspace: Workspace) => void)[] = [];

  /** A source of `workspace`; closing the source closes it. */
  static of(workspace: Workspace): WorkspaceSource {
    return new WorkspaceSource({ workspace });
  }

  constructor(options: WorkspaceSourceOptions | { readonly workspace: Workspace }) {
    if ("workspace" in options) {
      this.#state = { workspace: options.workspace };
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

  /** The workspace, else the placeholder: where a call that needs none runs. */
  get current(): Workspace {
    return this.workspace ?? this.#placeholder;
  }

  /** Calls `listener` with the workspace once `again` took one. */
  onTaken(listener: (workspace: Workspace) => void): void {
    this.#listeners.push(listener);
  }

  /**
   * The workspace `command` runs on: the workspace, the placeholder for a command that needs none, or, with
   * `again`, the workspace a new look takes. Without one, a command of WORKSPACE_OPTIONAL_COMMANDS runs on a
   * workspace that reads as the refusal, and every other command rejects with the refusal.
   */
  async forCommand(command: string): Promise<Workspace> {
    const free = WORKSPACE_FREE_COMMANDS.includes(command);
    if (this.workspace === undefined && !free) {
      await this.#look();
    }
    const state = this.#state;
    if ("workspace" in state) {
      return state.workspace;
    }
    if (free) {
      return this.#placeholder;
    }
    if (WORKSPACE_OPTIONAL_COMMANDS.includes(command)) {
      return this.#refused;
    }
    throw state.refusal;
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
        this.#state = { workspace: found };
        for (const listener of this.#listeners) {
          try {
            listener(found);
          } catch {
            // A listener never fails the command that took the workspace.
          }
        }
      } finally {
        this.#looking = undefined;
      }
    })();
    await this.#looking;
  }

  /**
   * Closes the workspace, the placeholder and the refused workspace, after a running look, and takes no workspace after it; rejects
   * with the first failure after both were closed.
   */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#looking?.catch(() => undefined);
    const closing = [...new Set([this.workspace, this.#placeholder, this.#refused])]
      .filter((w) => w !== undefined)
      .map((w) => w.close());
    const settled = await Promise.allSettled(closing);
    const failed = settled.find((result) => result.status === "rejected");
    if (failed !== undefined) {
      throw failed.reason;
    }
  }
}
