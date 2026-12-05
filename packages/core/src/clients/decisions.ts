// The remembered decisions on the clients' entries (SR-265 AK12): `<OS cache>/reqseq/client-entries.json`
// (`schemas/client-entries.schema.json`, ADR-0008 cache part), next to the list of recent workspaces and read and
// written the same way (`workspace/recent.ts`): at most 64 KiB, a file it cannot read as its own is never
// overwritten, and every change is one read, change and write under the lock of the file. One call records the
// decisions of all its clients at once, so its clients never wait for each other's lock.
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CacheEnvironment, PrivateLock } from "../workspace/cache.js";
import { lockCacheFile, readCacheFile, writeCacheFile } from "../workspace/cache.js";
import { LOCK_RETRY_MS, recentWorkspacesFolder } from "../workspace/recent.js";
import type { ClientName } from "./find.js";
import { CLIENT_NAMES } from "./find.js";
import type { Decision } from "./start-rule.js";

/** The file in `<OS cache>/reqseq/`. */
export const CLIENT_ENTRIES_FILE = "client-entries.json";

/** A larger file is not ReqSeq's (AK12, as SR-250 AK3). */
export const CLIENT_ENTRIES_MAX_BYTES = 64 * 1024;

const FORMAT = 1;

/** An RFC 3339 date and time (`common.schema.json#/$defs/dateTime`). */
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;

/** The decision of one client and when it was made. */
export interface DecisionEntry {
  readonly decision: Decision;
  readonly decided: string;
}

export type Decisions = Readonly<Partial<Record<ClientName, DecisionEntry>>>;

/** Why the decisions cannot be read or written. */
export type DecisionsRefusal = "locked" | "unreadable" | "unwritable" | "inside-repository";

/** The reason of each refusal, for people; no absolute path. */
export const DECISIONS_REFUSALS: Readonly<Record<DecisionsRefusal, string>> = {
  locked: "another process is writing the file of decisions client-entries.json; run the command again",
  unreadable:
    "the file of decisions client-entries.json in the folder reqseq of the OS cache folder cannot be read as ReqSeq's own; move it away",
  unwritable:
    "the file of decisions client-entries.json cannot be written; check the permissions of the folder reqseq in the OS cache folder",
  "inside-repository":
    "the file of decisions client-entries.json would lie inside a repository of the open workspace, and ReqSeq never writes into a working tree; point XDG_CACHE_HOME or LOCALAPPDATA elsewhere",
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isEntry = (value: unknown): value is DecisionEntry =>
  isRecord(value) &&
  Object.keys(value).length === 2 &&
  (value["decision"] === "agreed" || value["decision"] === "declined") &&
  typeof value["decided"] === "string" &&
  DATE_TIME.test(value["decided"]);

/** The decisions of the text of the file; undefined for a text that is not such a file. */
export const parseDecisions = (text: string): Decisions | undefined => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(data) || data["format"] !== FORMAT || !isRecord(data["clients"])) {
    return undefined;
  }
  const clients = data["clients"];
  const known: readonly string[] = CLIENT_NAMES;
  const decisions: Partial<Record<ClientName, DecisionEntry>> = {};
  for (const [client, entry] of Object.entries(clients)) {
    if (!known.includes(client) || !isEntry(entry)) {
      return undefined;
    }
    decisions[client as ClientName] = { decision: entry.decision, decided: entry.decided };
  }
  return Object.keys(data).length === 2 ? decisions : undefined;
};

/** The text of the file, the clients in the order of CLIENT_NAMES. */
const serialize = (decisions: Decisions): string => {
  const clients = Object.fromEntries(
    CLIENT_NAMES.flatMap((client) => {
      const entry = decisions[client];
      return entry === undefined ? [] : [[client, { decision: entry.decision, decided: entry.decided }]];
    }),
  );
  return `${JSON.stringify({ format: FORMAT, clients }, null, 2)}\n`;
};

/** The folder of the file. */
export const decisionsFolder = (environment?: CacheEnvironment): string =>
  recentWorkspacesFolder(environment);

/**
 * The text of the file, undefined when there is none; rejects when it cannot be read or something other than a
 * file of at most CLIENT_ENTRIES_MAX_BYTES bytes is at its path.
 */
const readStrictly = async (folder: string): Promise<string | undefined> => {
  const text = await readCacheFile(folder, CLIENT_ENTRIES_FILE, CLIENT_ENTRIES_MAX_BYTES);
  if (text !== undefined) {
    return text;
  }
  try {
    await fs.lstat(path.join(folder, CLIENT_ENTRIES_FILE));
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(String((error as NodeJS.ErrnoException).code))) {
      return undefined;
    }
    throw error;
  }
  throw new Error("not a file of at most CLIENT_ENTRIES_MAX_BYTES bytes");
};

/** The decisions, none without a file; or why they cannot be read (AK12). Never rejects. */
export const readDecisions = async (
  environment?: CacheEnvironment,
): Promise<{ readonly decisions: Decisions } | { readonly refused: "unreadable" }> => {
  let text: string | undefined;
  try {
    text = await readStrictly(decisionsFolder(environment));
  } catch {
    return { refused: "unreadable" };
  }
  const decisions = text === undefined ? {} : parseDecisions(text);
  return decisions === undefined ? { refused: "unreadable" } : { decisions };
};

export interface RecordOptions {
  readonly environment?: CacheEnvironment;
  /** The time of the decisions; default now. */
  readonly now?: Date;
  /** False when the file must not be written (it lies inside a repository of the open workspace). */
  readonly writable?: () => Promise<boolean>;
}

/** The lock of the file; while another process holds it, it waits once (LOCK_RETRY_MS). */
const lockFile = async (folder: string): Promise<PrivateLock | undefined> => {
  const lock = await lockCacheFile(folder, CLIENT_ENTRIES_FILE);
  if (lock !== undefined) {
    return lock;
  }
  await sleep(LOCK_RETRY_MS);
  return lockCacheFile(folder, CLIENT_ENTRIES_FILE);
};

/**
 * Records `decision` for each of `clients` in one read, change and write under the lock of the file (AK12): a
 * missing file is created; a file that cannot be read as the decisions is left as it is. Resolves the refusal, or
 * undefined when recorded. Never rejects but with an error of `options.writable`.
 */
export const recordDecisions = async (
  clients: readonly ClientName[],
  decision: Decision,
  options: RecordOptions = {},
): Promise<DecisionsRefusal | undefined> => {
  if (clients.length === 0) {
    return undefined;
  }
  if (options.writable !== undefined && !(await options.writable())) {
    return "inside-repository";
  }
  const folder = decisionsFolder(options.environment);
  let lock: PrivateLock | undefined;
  try {
    lock = await lockFile(folder);
  } catch {
    return "unwritable";
  }
  if (lock === undefined) {
    return "locked";
  }
  try {
    let text: string | undefined;
    try {
      text = await readStrictly(folder);
    } catch {
      return "unreadable";
    }
    const before = text === undefined ? {} : parseDecisions(text);
    if (before === undefined) {
      return "unreadable";
    }
    const decided = (options.now ?? new Date()).toISOString();
    const after: Partial<Record<ClientName, DecisionEntry>> = { ...before };
    for (const client of clients) {
      after[client] = { decision, decided };
    }
    try {
      await writeCacheFile(folder, CLIENT_ENTRIES_FILE, serialize(after));
    } catch {
      return "unwritable";
    }
    return undefined;
  } finally {
    await lock.release();
  }
};
