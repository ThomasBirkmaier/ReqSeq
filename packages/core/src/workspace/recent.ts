// The workspaces opened last (SR-131): `<OS cache>/reqseq/recent-workspaces.json`
// (`schemas/recent-workspaces.schema.json`, ADR-0008 cache part), the most recent first, at most 20,
// one per folder. `workspace.markOpened` marks the root it runs on (`markWorkspace`, SR-250);
// `rememberWorkspace` is the form that skips instead of refusing, which tests and the command examples
// use to fill the list. `workspace.forget` takes entries off it (`forgetWorkspaces`, SR-256).
// `workspace.recent` reads the list and checks which roots still hold a workspace
// (`recentWorkspaceStates`).
//
// Reading the list never resolves a root again (the canonical `key` is stored), and the existence check
// is asynchronous and bounded (`createExistenceChecker`).
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parse } from "yaml";
import type { RecentWorkspacesFile } from "../generated/types.js";
import type { CacheEnvironment, PrivateLock } from "./cache.js";
import {
  canonicalRoot,
  lockCacheFile,
  osCacheFolder,
  readAtMost,
  readCacheFile,
  writeCacheFile,
} from "./cache.js";
import { MAX_PATH_LENGTH, isPathText, pathsOf } from "./path-text.js";
import { WORKSPACE_FILE } from "./workspace-file.js";

/** The file in `<OS cache>/reqseq/`. */
export const RECENT_WORKSPACES_FILE = "recent-workspaces.json";

/** How many workspaces the list keeps (a product choice of SR-131, named in its PR). */
export const RECENT_WORKSPACES_KEEP = 20;

/** A larger file is not ReqSeq's: it reads as an empty list, and the next open overwrites it. */
export const RECENT_WORKSPACES_MAX_BYTES = 64 * 1024;

/** The longest root the list holds, in characters. */
export const MAX_ROOT_LENGTH = MAX_PATH_LENGTH;

/** The name of a workspace is read from a workspace file up to this size only. */
export const NAME_MAX_BYTES = 64 * 1024;

/** An existence check that has no answer this long after it was asked counts as missing (`"timeout"`). */
export const EXISTS_TIMEOUT_MS = 1_000;

/** At most this many `stat`s of the existence check run at once (libuv has 4 threads). */
export const EXISTS_SLOTS = 2;

/** How long a record waits once for a lock that another process holds, before it skips. */
export const LOCK_RETRY_MS = 200;

const FORMAT = 1;

/** An RFC 3339 date and time (`common.schema.json#/$defs/dateTime`). */
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;

/** One entry of the list. */
export interface RecentWorkspace {
  /** The absolute root as it was opened last; shown, and opened as it is. */
  readonly root: string;
  /** The canonical root (`canonicalRoot`) when it was opened: two names of one folder are one entry. */
  readonly key: string;
  /** When it was opened last (RFC 3339). */
  readonly opened: string;
}

/** An entry with whether its root still holds `reqseq-workspace.yaml`, and the name that file gives. */
export interface RecentWorkspaceState extends RecentWorkspace {
  readonly exists: boolean;
  /** Absent when the file could not be read in time, is larger than NAME_MAX_BYTES or gives no name. */
  readonly name?: string;
}

/**
 * Whether `<root>/reqseq-workspace.yaml` is a file, or `"timeout"` when its check had no answer in time
 * (a share that does not answer). A timeout counts as missing wherever only existence matters.
 */
export type ExistenceAnswer = boolean | "timeout";

/** Answers, for each root, whether `<root>/reqseq-workspace.yaml` is a file (in the order of the roots). */
export type ExistenceChecker = (roots: readonly string[]) => Promise<readonly ExistenceAnswer[]>;

export interface ExistenceOptions {
  /** Default `fs.promises.stat`; tests inject one. */
  readonly stat?: (file: string) => Promise<{ isFile(): boolean }>;
  readonly timeoutMs?: number;
  readonly slots?: number;
  /** The runner to take the slots of (shared with other calls); `slots` is then unused. */
  readonly run?: BoundedRun;
}

const platformOf = (environment: CacheEnvironment | undefined): NodeJS.Platform =>
  environment?.platform ?? process.platform;

/** `<OS cache>/reqseq`, the folder of the list (next to the cache folders of the copies). */
export function recentWorkspacesFolder(environment?: CacheEnvironment): string {
  return pathsOf(platformOf(environment)).join(osCacheFolder(environment), "reqseq");
}

/** The key of a root: its canonical name (absolute, links resolved, lower case on Windows). */
export function workspaceKey(root: string, platform: NodeJS.Platform = process.platform): string {
  return canonicalRoot(root, platform);
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

const isRoot = (value: unknown, platform: NodeJS.Platform): value is string =>
  isPathText(value) && pathsOf(platform).isAbsolute(value);

const isEntry = (value: unknown, platform: NodeJS.Platform): value is RecentWorkspace =>
  isRecord(value) &&
  isRoot(value["root"], platform) &&
  isPathText(value["key"]) &&
  value["key"] !== "" &&
  typeof value["opened"] === "string" &&
  DATE_TIME.test(value["opened"]);

/** The entries of the text of the file as they stand; undefined for content that is not such a list. */
const entriesOf = (text: string, platform: NodeJS.Platform): readonly RecentWorkspace[] | undefined => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(data) || data["format"] !== FORMAT || !Array.isArray(data["workspaces"])) {
    return undefined;
  }
  const entries: readonly unknown[] = data["workspaces"];
  if (!entries.every((entry) => isEntry(entry, platform))) {
    return undefined;
  }
  return entries;
};

/** The entries with a key listed twice once (the first), at most RECENT_WORKSPACES_KEEP. */
const distinct = (entries: readonly RecentWorkspace[]): readonly RecentWorkspace[] => {
  const seen = new Set<string>();
  const list: RecentWorkspace[] = [];
  for (const { root, key, opened } of entries) {
    if (!seen.has(key)) {
      seen.add(key);
      list.push({ root, key, opened });
    }
  }
  return list.slice(0, RECENT_WORKSPACES_KEEP);
};

/**
 * The entries of the text of the file: none for no file, and for content that is not JSON, of another
 * format or with an entry of the wrong shape (the next record overwrites it). A key listed twice counts
 * once (the first), and at most RECENT_WORKSPACES_KEEP are kept.
 */
export function parseRecentWorkspaces(
  text: string | undefined,
  platform: NodeJS.Platform = process.platform,
): readonly RecentWorkspace[] {
  return distinct((text === undefined ? undefined : entriesOf(text, platform)) ?? []);
}

/** The text of the file for `workspaces`; the oldest are left out while it would be too large. */
const serialize = (workspaces: readonly RecentWorkspace[]): string => {
  let kept = workspaces.slice(0, RECENT_WORKSPACES_KEEP);
  const render = (): string =>
    `${JSON.stringify({ format: FORMAT, workspaces: kept } satisfies RecentWorkspacesFile, null, 2)}\n`;
  let text = render();
  // One entry is far below the bound (its root has at most MAX_ROOT_LENGTH characters).
  while (Buffer.byteLength(text, "utf8") > RECENT_WORKSPACES_MAX_BYTES) {
    kept = kept.slice(0, -1);
    text = render();
  }
  return text;
};

/** The list, the most recent first; empty when there is none or it cannot be read. Never rejects. */
export async function readRecentWorkspaces(
  environment?: CacheEnvironment,
): Promise<readonly RecentWorkspace[]> {
  try {
    const text = await readCacheFile(
      recentWorkspacesFolder(environment),
      RECENT_WORKSPACES_FILE,
      RECENT_WORKSPACES_MAX_BYTES,
    );
    return parseRecentWorkspaces(text, platformOf(environment));
  } catch {
    return [];
  }
}

export interface RememberOptions {
  readonly environment?: CacheEnvironment;
  /** The time of the open; default now. */
  readonly now?: Date;
  /** The key of the root when the caller computed it already (`workspaceKey`). */
  readonly key?: string;
}

/** The key of `root`, or undefined for a root or key the list cannot hold (see `rememberWorkspace`). */
const keyOf = (root: string, platform: NodeJS.Platform, given: string | undefined): string | undefined => {
  if (!isRoot(root, platform)) {
    return undefined;
  }
  const key = given ?? workspaceKey(root, platform);
  // Links resolved, the key can be longer than the root; a list with it would not read.
  return isPathText(key) && key !== "" ? key : undefined;
};

/** The lock of the list; while another process holds it, it waits once (LOCK_RETRY_MS). */
const lockList = async (folder: string): Promise<PrivateLock | undefined> => {
  const lock = await lockCacheFile(folder, RECENT_WORKSPACES_FILE);
  if (lock !== undefined) {
    return lock;
  }
  await sleep(LOCK_RETRY_MS);
  return lockCacheFile(folder, RECENT_WORKSPACES_FILE);
};

/** The text of the list with `entry` first: the entry with the same key goes, RECENT_WORKSPACES_KEEP stay. */
const withFirst = (entry: RecentWorkspace, entries: readonly RecentWorkspace[]): string =>
  serialize([entry, ...entries.filter(({ key }) => key !== entry.key)]);

/**
 * Puts `root` (absolute) first in the list, as opened now: the entry with the same key goes, and the
 * list keeps RECENT_WORKSPACES_KEEP. Read, change and write run under the lock of the file; while
 * another process holds it, the record waits once (LOCK_RETRY_MS) and then skips: the list is a
 * convenience. Resolves `true` when recorded, `false` when skipped (also for a root that is not absolute,
 * holds NUL or is longer than MAX_ROOT_LENGTH, and for a key that long); rejects with the Node error when
 * the file cannot be written.
 */
export async function rememberWorkspace(root: string, options: RememberOptions = {}): Promise<boolean> {
  const { environment } = options;
  const platform = platformOf(environment);
  const key = keyOf(root, platform, options.key);
  if (key === undefined) {
    return false;
  }
  const folder = recentWorkspacesFolder(environment);
  const lock = await lockList(folder);
  if (lock === undefined) {
    return false;
  }
  try {
    let text: string | undefined;
    try {
      text = await readCacheFile(folder, RECENT_WORKSPACES_FILE, RECENT_WORKSPACES_MAX_BYTES);
    } catch {
      // Unreadable (a folder in its place, no rights): it is replaced.
      text = undefined;
    }
    const opened = (options.now ?? new Date()).toISOString();
    const entry = { root, key, opened };
    await writeCacheFile(
      folder,
      RECENT_WORKSPACES_FILE,
      withFirst(entry, parseRecentWorkspaces(text, platform)),
    );
    return true;
  } finally {
    await lock.release();
  }
}

/**
 * Why `markWorkspace` changed nothing: `locked` (another process held the lock after the one wait),
 * `unreadable` (the file cannot be read, is larger than RECENT_WORKSPACES_MAX_BYTES, is not a file, or
 * holds no list of this format), `unwritable` (the lock or the file cannot be written) or `root-not-held`
 * (a root or key the list cannot hold, see `rememberWorkspace`); with the Node error, if any.
 */
export type MarkRefusal = "locked" | "unreadable" | "unwritable" | "root-not-held";

export type MarkOutcome =
  { readonly marked: RecentWorkspace } | { readonly refused: MarkRefusal; readonly cause?: unknown };

/** Read errors that mean "there is no list yet" (also a file on the path of its folder). */
const NO_LIST: readonly string[] = ["ENOENT", "ENOTDIR"];

/**
 * The text of the list, undefined when there is none; rejects when it cannot be read, and when something
 * other than a file of at most RECENT_WORKSPACES_MAX_BYTES bytes is at its path (for which `readCacheFile`
 * gives undefined, as for no file).
 */
const readListStrictly = async (folder: string): Promise<string | undefined> => {
  const text = await readCacheFile(folder, RECENT_WORKSPACES_FILE, RECENT_WORKSPACES_MAX_BYTES);
  if (text !== undefined) {
    return text;
  }
  try {
    await fs.lstat(path.join(folder, RECENT_WORKSPACES_FILE));
  } catch (error) {
    if (NO_LIST.includes(String((error as NodeJS.ErrnoException).code))) {
      return undefined;
    }
    throw error;
  }
  throw new Error("not a file of at most RECENT_WORKSPACES_MAX_BYTES bytes");
};

/**
 * Puts `root` (absolute) first in the list as opened now, as `rememberWorkspace` does, but strictly
 * (SR-250): it never skips quietly and never replaces a list it cannot read. A missing list is created
 * with this one entry. Under the lock of the file, read, change and write; any refusal (`MarkRefusal`)
 * leaves the list as it was, since the file is replaced in one rename (`writeCacheFile`). Never rejects.
 */
export async function markWorkspace(root: string, options: RememberOptions = {}): Promise<MarkOutcome> {
  const { environment } = options;
  const platform = platformOf(environment);
  const key = keyOf(root, platform, options.key);
  if (key === undefined) {
    return { refused: "root-not-held" };
  }
  const folder = recentWorkspacesFolder(environment);
  let lock: PrivateLock | undefined;
  try {
    lock = await lockList(folder);
  } catch (cause) {
    return { refused: "unwritable", cause };
  }
  if (lock === undefined) {
    return { refused: "locked" };
  }
  try {
    let text: string | undefined;
    try {
      text = await readListStrictly(folder);
    } catch (cause) {
      return { refused: "unreadable", cause };
    }
    const entries = text === undefined ? [] : entriesOf(text, platform);
    if (entries === undefined) {
      return { refused: "unreadable" };
    }
    const entry = { root, key, opened: (options.now ?? new Date()).toISOString() };
    try {
      await writeCacheFile(folder, RECENT_WORKSPACES_FILE, withFirst(entry, distinct(entries)));
    } catch (cause) {
      return { refused: "unwritable", cause };
    }
    return { marked: entry };
  } finally {
    await lock.release();
  }
}

/** Whether `<root>/reqseq-workspace.yaml` is a file; never rejects. The root itself, never a folder above. */
const holdsWorkspace = async (
  stat: NonNullable<ExistenceOptions["stat"]>,
  root: string,
): Promise<boolean> => {
  try {
    return (await stat(path.join(root, WORKSPACE_FILE))).isFile();
  } catch {
    return false;
  }
};

/**
 * Runs `job` in a slot of its runner and answers its result, or `"timeout"` when it has none `timeoutMs`
 * after the call. `expired` tells a running job that its answer is no longer awaited, so it can stop.
 */
export type BoundedRun = <T>(
  job: (expired: () => boolean) => Promise<T>,
  timeoutMs: number,
) => Promise<T | "timeout">;

/**
 * File-system calls with a bound on the threads they take and on the time they take. A call that hangs
 * (a share or an automount that does not answer) cannot be cancelled and keeps its libuv thread, so:
 * - at most `slots` jobs run at once, across all calls of this runner; a slot is freed only when its job
 *   settles, never at the timeout;
 * - `timeoutMs` counts from the call: a job without an answer by then gives `"timeout"`, and a job still
 *   waiting for a slot then never starts. A job that rejects in time rejects the call.
 */
export function createBoundedRunner(slots: number): BoundedRun {
  let running = 0;
  const queue: (() => Promise<void>)[] = [];
  const pump = (): void => {
    while (running < slots) {
      const next = queue.shift();
      if (next === undefined) {
        return;
      }
      running += 1;
      void next().finally(() => {
        running -= 1;
        pump();
      });
    }
  };
  return <T>(job: (expired: () => boolean) => Promise<T>, timeoutMs: number) =>
    new Promise<T | "timeout">((resolve) => {
      let done = false;
      const queued = async (): Promise<void> => {
        const outcome = job(() => done);
        // Settled either way; the call takes over its value or its rejection.
        await outcome.catch(() => undefined);
        if (!done) {
          resolve(outcome);
        }
        done = true;
        clearTimeout(timer);
      };
      const timer = setTimeout(() => {
        done = true;
        // A job still waiting for a slot never starts.
        const at = queue.indexOf(queued);
        if (at >= 0) {
          queue.splice(at, 1);
        }
        resolve("timeout");
      }, timeoutMs);
      queue.push(queued);
      pump();
    });
}

/**
 * An existence check with a bound on the threads it takes and on the time it takes
 * (`createBoundedRunner`): at most `slots` `stat`s at once across all calls of this checker, and a root
 * without an answer `timeoutMs` after the call is `"timeout"` (a root still waiting for a slot then gets
 * no `stat` at all).
 */
export function createExistenceChecker(options: ExistenceOptions = {}): ExistenceChecker {
  const stat = options.stat ?? fs.stat;
  const timeoutMs = options.timeoutMs ?? EXISTS_TIMEOUT_MS;
  const run = options.run ?? createBoundedRunner(options.slots ?? EXISTS_SLOTS);
  return (roots) => Promise.all(roots.map((root) => run(() => holdsWorkspace(stat, root), timeoutMs)));
}

/** The slots of this process for the `stat`s of the roots of the list: EXISTS_SLOTS at once. */
const listRun: BoundedRun = createBoundedRunner(EXISTS_SLOTS);

/** The existence check of this process for the roots of the list (`listRun`). */
const listCheck: ExistenceChecker = createExistenceChecker({ run: listRun });

/** The slots for reading the names: their own, so that a read that hangs never makes an existence check wait. */
const nameRun: BoundedRun = createBoundedRunner(EXISTS_SLOTS);

/** Waits for a read that runs already, without a slot. */
const waitRun: BoundedRun = createBoundedRunner(Number.POSITIVE_INFINITY);

/** The name the workspace file at `root` gives, else undefined; never rejects. The file is not checked otherwise. */
const nameAt = async (root: string): Promise<string | undefined> => {
  try {
    const text = await readAtMost(path.join(root, WORKSPACE_FILE), NAME_MAX_BYTES);
    const data = parse(text ?? "", { logLevel: "silent" }) as { readonly name?: unknown } | null;
    return typeof data?.name === "string" && data.name !== "" ? data.name : undefined;
  } catch {
    return undefined;
  }
};

/** The reads of names that run now, by root. */
const nameReads = new Map<string, Promise<string | undefined>>();

/**
 * The name at `root`, undefined without one and without an answer in time. A root whose read runs already is not
 * read a second time: one that hangs keeps one slot, and the names of the others come in the other one.
 */
const nameInTime = async (root: string): Promise<string | undefined> => {
  const running = nameReads.get(root);
  // In an object, so that a workspace named "timeout" is not taken for one.
  const outcome =
    running === undefined
      ? await nameRun(async () => {
          const read = nameAt(root);
          nameReads.set(root, read);
          const name = await read;
          nameReads.delete(root);
          return { name };
        }, EXISTS_TIMEOUT_MS)
      : await waitRun(async () => ({ name: await running }), EXISTS_TIMEOUT_MS);
  return outcome === "timeout" ? undefined : outcome.name;
};

/**
 * The list with whether each root still holds a workspace (`createExistenceChecker`) and the name of each that
 * does (`nameInTime`); never rejects.
 */
export async function recentWorkspaceStates(
  options: { readonly environment?: CacheEnvironment; readonly check?: ExistenceChecker } = {},
): Promise<readonly RecentWorkspaceState[]> {
  const list = await readRecentWorkspaces(options.environment);
  const exists = await (options.check ?? listCheck)(list.map((entry) => entry.root));
  return Promise.all(
    list.map(async (entry, index) => {
      if (exists[index] !== true) {
        return { ...entry, exists: false };
      }
      const name = await nameInTime(entry.root);
      return name === undefined ? { ...entry, exists: true } : { ...entry, exists: true, name };
    }),
  );
}

/**
 * What the check of `forgetWorkspaces` found at a root: `present` (`reqseq-workspace.yaml` is a file),
 * `missing` (there is no file of that name: the answer of `stat` is ENOENT or ENOTDIR, or something other
 * than a file is there), or `unchecked` (no answer in time, or any other failure, such as a folder that
 * cannot be read). Only `missing` takes an entry off (SR-256 AK2).
 */
export type PresenceAnswer = "present" | "missing" | "unchecked";

/** Answers, for each root, what is at `<root>/reqseq-workspace.yaml` (in the order of the roots). */
export type PresenceChecker = (roots: readonly string[]) => Promise<readonly PresenceAnswer[]>;

/** Errors of `stat` that show the file is not there; any other leaves it unknown. */
const ABSENT: readonly string[] = ["ENOENT", "ENOTDIR"];

const presenceOf = async (
  stat: NonNullable<ExistenceOptions["stat"]>,
  root: string,
): Promise<PresenceAnswer> => {
  try {
    return (await stat(path.join(root, WORKSPACE_FILE))).isFile() ? "present" : "missing";
  } catch (error) {
    return ABSENT.includes(String((error as NodeJS.ErrnoException).code)) ? "missing" : "unchecked";
  }
};

/**
 * The check of `forgetWorkspaces`, bounded like `createExistenceChecker`: a root without an answer
 * `timeoutMs` after the call is `unchecked`. By default it takes the slots of this process's list check.
 */
export function createPresenceChecker(options: ExistenceOptions = {}): PresenceChecker {
  // Looked up on each call, so a test of a command can stand in for `fs.stat`.
  const stat = options.stat ?? ((file: string) => fs.stat(file));
  const timeoutMs = options.timeoutMs ?? EXISTS_TIMEOUT_MS;
  const run = options.run ?? (options.slots === undefined ? listRun : createBoundedRunner(options.slots));
  return async (roots) =>
    (await Promise.all(roots.map((root) => run(() => presenceOf(stat, root), timeoutMs)))).map((answer) =>
      answer === "timeout" ? "unchecked" : answer,
    );
}

const presenceCheck: PresenceChecker = createPresenceChecker();

/** What `forgetWorkspaces` takes off. */
export interface ForgetRequest {
  /** Absolute paths, compared with the list as text (`namedBy`); never looked up on disk. */
  readonly roots: readonly string[];
  /** Also every entry whose `reqseq-workspace.yaml` the check finds missing. */
  readonly missing: boolean;
}

export interface ForgetResult {
  /** The roots of the entries taken off, as the list held them, in its order. */
  readonly removed: readonly string[];
  /** The named paths that name no entry, as given, each once. */
  readonly notInList: readonly string[];
  /** The roots of the entries that stay because their check was `unchecked`. */
  readonly notChecked: readonly string[];
}

/**
 * Why `forgetWorkspaces` changed nothing: as `MarkRefusal`, and `inside-repository` when `writable`
 * answered false; a list that cannot be read refuses even with nothing to take off.
 */
export type ForgetRefusal = "locked" | "unreadable" | "unwritable" | "inside-repository";

export type ForgetOutcome =
  { readonly forgot: ForgetResult } | { readonly refused: ForgetRefusal; readonly cause?: unknown };

export interface ForgetOptions {
  readonly environment?: CacheEnvironment;
  /** The check for `missing`; default `createPresenceChecker()` of this process. */
  readonly check?: PresenceChecker;
  /**
   * Asked only when there is something to take off: false when the list must not be written (it lies
   * inside a repository of the workspace of the call).
   */
  readonly writable?: () => Promise<boolean>;
}

/**
 * One trailing separator off (`/`, and `\` on Windows), also of a share root (`\\srv\share\`), but not of `/`
 * or a drive root (`C:\`), which need it; any case on Windows.
 */
const comparablePath = (text: string, platform: NodeJS.Platform): string => {
  const trailing = platform === "win32" ? /[\\/]$/ : /\/$/;
  const cut = text.replace(trailing, "");
  const trimmed = cut === "" || (platform === "win32" && /^[a-z]:$/i.test(cut)) ? text : cut;
  return platform === "win32" ? trimmed.toLowerCase() : trimmed;
};

/**
 * The entries `given` names (SR-256 AK1): by the root or by the key the list holds, each with or without
 * one trailing separator and in any case on Windows. When it names several, only those whose root is
 * exactly `given`, if any; else all of them.
 */
export function namedBy(
  given: string,
  entries: readonly RecentWorkspace[],
  platform: NodeJS.Platform = process.platform,
): readonly RecentWorkspace[] {
  const wanted = comparablePath(given, platform);
  const hits = entries.filter(
    ({ root, key }) => comparablePath(root, platform) === wanted || comparablePath(key, platform) === wanted,
  );
  const exact = hits.filter(({ root }) => root === given);
  return hits.length > 1 && exact.length > 0 ? exact : hits;
}

/** A found entry: its key and the time it had when it was checked. */
const stamp = ({ key, opened }: RecentWorkspace): string => `${opened}\u0000${key}`;

/** What `entries` lose: the named ones and those found missing with the same time (`stamp`). */
const forgetPlan = (
  entries: readonly RecentWorkspace[],
  request: ForgetRequest,
  missing: ReadonlySet<string>,
  unchecked: ReadonlySet<string>,
  platform: NodeJS.Platform,
): { readonly kept: readonly RecentWorkspace[]; readonly result: ForgetResult } => {
  const gone = new Set<RecentWorkspace>();
  const notInList: string[] = [];
  for (const given of request.roots) {
    const hits = namedBy(given, entries, platform);
    hits.forEach((entry) => gone.add(entry));
    if (hits.length === 0 && !notInList.includes(given)) {
      notInList.push(given);
    }
  }
  for (const entry of entries) {
    if (missing.has(stamp(entry))) {
      gone.add(entry);
    }
  }
  return {
    kept: entries.filter((entry) => !gone.has(entry)),
    result: {
      removed: entries.filter((entry) => gone.has(entry)).map(({ root }) => root),
      notInList,
      notChecked: entries
        .filter((entry) => !gone.has(entry) && unchecked.has(stamp(entry)))
        .map(({ root }) => root),
    },
  };
};

/** The entries of the list, strictly (`readListStrictly`): none for no list; undefined when it cannot be read. */
const readEntriesStrictly = async (
  folder: string,
  platform: NodeJS.Platform,
): Promise<{ readonly entries: readonly RecentWorkspace[] } | { readonly cause: unknown }> => {
  let text: string | undefined;
  try {
    text = await readListStrictly(folder);
  } catch (cause) {
    return { cause };
  }
  const entries = text === undefined ? [] : entriesOf(text, platform);
  return entries === undefined ? { cause: undefined } : { entries: distinct(entries) };
};

/**
 * Takes entries off the list (SR-256): those `request.roots` name (`namedBy`, no file-system call at
 * them) and, with `request.missing`, those whose `reqseq-workspace.yaml` the check finds missing. The
 * check runs on the list as read before the lock; under the lock the list is read again, and an entry
 * found missing goes only while it still has the time it had at its check (one marked again since stays).
 * With nothing to take off it writes nothing, creates no list and takes no lock; a list that cannot be
 * read refuses all the same. Any refusal (`ForgetRefusal`) leaves the list as it was. Rejects only with an
 * error of `options.writable`.
 */
export async function forgetWorkspaces(
  request: ForgetRequest,
  options: ForgetOptions = {},
): Promise<ForgetOutcome> {
  const { environment } = options;
  const platform = platformOf(environment);
  const folder = recentWorkspacesFolder(environment);
  const first = await readEntriesStrictly(folder, platform);
  if (!("entries" in first)) {
    return { refused: "unreadable", cause: first.cause };
  }
  const missing = new Set<string>();
  const unchecked = new Set<string>();
  if (request.missing && first.entries.length > 0) {
    const answers = await (options.check ?? presenceCheck)(first.entries.map(({ root }) => root));
    first.entries.forEach((entry, index) => {
      const answer = answers[index];
      if (answer === "missing") {
        missing.add(stamp(entry));
      } else if (answer !== "present") {
        unchecked.add(stamp(entry));
      }
    });
  }
  const planned = forgetPlan(first.entries, request, missing, unchecked, platform);
  if (planned.result.removed.length === 0) {
    return { forgot: planned.result };
  }
  if (options.writable !== undefined && !(await options.writable())) {
    return { refused: "inside-repository" };
  }
  let lock: PrivateLock | undefined;
  try {
    lock = await lockList(folder);
  } catch (cause) {
    return { refused: "unwritable", cause };
  }
  if (lock === undefined) {
    return { refused: "locked" };
  }
  try {
    const current = await readEntriesStrictly(folder, platform);
    if (!("entries" in current)) {
      return { refused: "unreadable", cause: current.cause };
    }
    const { kept, result } = forgetPlan(current.entries, request, missing, unchecked, platform);
    if (result.removed.length > 0) {
      try {
        await writeCacheFile(folder, RECENT_WORKSPACES_FILE, serialize(kept));
      } catch (cause) {
        return { refused: "unwritable", cause };
      }
    }
    return { forgot: result };
  } finally {
    await lock.release();
  }
}
