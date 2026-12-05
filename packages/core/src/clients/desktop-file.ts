// Adding and removing the entry `reqseq` in Claude Desktop's file (SR-265 AK5, AK6, AK7), the one file of another
// tool ReqSeq writes (ADR-0022). Read once into bytes; refused unless it is strict JSON with objects where AK5 needs
// them; the bytes are copied to `<file>.reqseq-backup` with the file's permission bits first (AK6); the new text is
// written through the files block (temp file, check of the bytes against the snapshot, rename, ADR-0007), so a
// change by another process since the read is never written over and a failed write leaves the file as it was.
import { sha256, writeFileAtomic } from "../files/index.js";
import type { FileSnapshot } from "../files/index.js";
import { CommandError } from "../catalog.js";
import type { Program } from "./entry.js";
import { ENTRY_NAME, parseDesktopFile, programOf, readClientFile } from "./entry.js";
import type { ClientPlace } from "./find.js";
import type { ClientSystem } from "./system.js";
import { bounded, pathsOf } from "./system.js";

/** The suffix of the backup next to the file (AK6). */
export const BACKUP_SUFFIX = ".reqseq-backup";

/** What a change of the file did, or why it changed nothing. */
export type DesktopOutcome =
  | {
      readonly done: true;
      /** Whether the file was written. */
      readonly changed: boolean;
      /** The backup written, if any. */
      readonly backup?: string;
      /** The entry `reqseq` there was before and is no more, with its program. */
      readonly previous?: { readonly command?: string; readonly args?: readonly string[] };
    }
  | { readonly done: false; readonly reason: string };

export interface DesktopChangeOptions {
  /** Runs after the backup is written and before the file is: tests change the file there. */
  readonly beforeWrite?: () => Promise<void>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `entry` is exactly `{ command, args }` of `expected` (AK5: then nothing is written). */
const isExactly = (entry: unknown, expected: Program): boolean =>
  isObject(entry) &&
  Object.keys(entry).length === 2 &&
  entry["command"] === expected.command &&
  Array.isArray(entry["args"]) &&
  entry["args"].length === expected.args.length &&
  expected.args.every((arg, index) => (entry["args"] as unknown[])[index] === arg);

/** The text of the file for `value`. */
const textOf = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** The reason of a refused write, from the error of the files block. */
const reasonOf = (error: unknown): string => {
  if (error instanceof CommandError) {
    return error.code === "file.changed-on-disk"
      ? "another process changed the file since ReqSeq read it, so ReqSeq left its content as it is"
      : error.message.replace(/^Not written: /, "not written: ");
  }
  return `not written (${String((error as NodeJS.ErrnoException | undefined)?.code)})`;
};

/** The snapshot of bytes as the files block takes it, for the file `name` in its folder. */
const snapshotOf = (name: string, bytes: Uint8Array): FileSnapshot => ({
  path: name,
  size: bytes.byteLength,
  mtimeMs: 0,
  sha256: sha256(bytes),
});

/**
 * Writes `bytes` to the backup next to the file with `mode` (AK6), over an earlier backup; undefined when written,
 * else the reason. A link or a folder at its place is refused.
 */
const writeBackup = async (
  system: ClientSystem,
  folder: string,
  name: string,
  bytes: Uint8Array,
  mode: number,
): Promise<string | undefined> => {
  const backup = pathsOf(system).join(folder, `${name}${BACKUP_SUFFIX}`);
  const before = await bounded(system, async () => {
    try {
      const facts = await system.files.lstat(backup);
      if (facts.isSymbolicLink() || !facts.isFile()) {
        return { reason: `the backup ${backup} is a symbolic link or no file` };
      }
      return { bytes: await system.files.read(backup, 64 * 1024 * 1024, true) };
    } catch (error) {
      return String((error as NodeJS.ErrnoException).code) === "ENOENT"
        ? { bytes: undefined }
        : {
            reason: `the backup ${backup} cannot be read (${String((error as NodeJS.ErrnoException).code)})`,
          };
    }
  });
  if (before === "timeout") {
    return `the backup ${backup} was not read within 1 s`;
  }
  if ("reason" in before) {
    return before.reason;
  }
  const backupName = `${name}${BACKUP_SUFFIX}`;
  try {
    await writeFileAtomic(
      folder,
      backupName,
      bytes,
      before.bytes === undefined ? null : snapshotOf(backupName, before.bytes),
      { kind: "copy", mode },
    );
  } catch (error) {
    return `the backup ${backup} cannot be written: ${reasonOf(error)}`;
  }
  return undefined;
};

/** Claude Desktop's file created with only the entry `expected` (AK5: a missing file). */
const createFile = async (
  file: string,
  folder: string,
  name: string,
  expected: Program,
): Promise<DesktopOutcome> => {
  try {
    await writeFileAtomic(folder, name, textOf({ mcpServers: { [ENTRY_NAME]: expected } }), null, {
      kind: "copy",
    });
  } catch (error) {
    return { done: false, reason: `The file ${file}: ${reasonOf(error)}` };
  }
  return { done: true, changed: true };
};

/** A new own key `key` of `target` with `value`, set as an assignment would set it. */
const setOwn = (target: object, key: string, value: unknown): void => {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
};

/**
 * Sets the entry `expected` in the parsed value `top`, or takes it out when undefined (only called with one there). The value is changed in place,
 * so every other key, `__proto__` too, stays an own key as it was.
 */
const setEntry = (
  top: Record<string, unknown>,
  servers: Record<string, unknown> | undefined,
  expected: Program | undefined,
): void => {
  const owner = servers ?? {};
  if (servers === undefined) {
    setOwn(top, "mcpServers", owner);
  }
  if (expected === undefined) {
    Reflect.deleteProperty(owner, ENTRY_NAME);
  } else {
    setOwn(owner, ENTRY_NAME, { command: expected.command, args: [...expected.args] });
  }
};

/** The parsed value and its `mcpServers`, or why the file is refused (AK5). */
const valueOf = (
  file: string,
  bytes: Uint8Array,
): { top: Record<string, unknown>; servers: Record<string, unknown> | undefined } | DesktopOutcome => {
  const parsed = parseDesktopFile(bytes);
  if ("reason" in parsed) {
    const where =
      parsed.line === undefined ? "" : ` (line ${String(parsed.line)}, column ${String(parsed.column)})`;
    return { done: false, reason: `The file ${file} ${parsed.reason}${where}` };
  }
  const top = ("none" in parsed ? {} : parsed.value) as Record<string, unknown>;
  const servers = Object.hasOwn(top, "mcpServers") ? top["mcpServers"] : undefined;
  if (servers !== undefined && !isObject(servers)) {
    return { done: false, reason: `The file ${file} has mcpServers that is no object` };
  }
  return { top, servers };
};

/** Writes `top` to the file read as `bytes`, after its backup (AK6, AK7). */
const writeChanged = async (
  system: ClientSystem,
  file: string,
  top: Record<string, unknown>,
  read: { readonly bytes: Uint8Array; readonly mode: number },
  options: DesktopChangeOptions,
): Promise<DesktopOutcome> => {
  const p = pathsOf(system);
  const folder = p.dirname(file);
  const name = p.basename(file);
  let text: string;
  try {
    text = textOf(top);
  } catch {
    // JSON.stringify recurses: a value nested deeper than its stack is refused, not written.
    return { done: false, reason: `The file ${file} is nested too deep to be written again` };
  }
  const refused = await writeBackup(system, folder, name, read.bytes, read.mode);
  if (refused !== undefined) {
    return { done: false, reason: `The file ${file} was left as it is: ${refused}` };
  }
  await options.beforeWrite?.();
  try {
    await writeFileAtomic(folder, name, text, snapshotOf(name, read.bytes), { kind: "copy" });
  } catch (error) {
    return { done: false, reason: `The file ${file}: ${reasonOf(error)}` };
  }
  return { done: true, changed: true, backup: p.join(folder, `${name}${BACKUP_SUFFIX}`) };
};

/**
 * Adds the entry `expected` to the file of `place` (AK5, AK7), or removes `reqseq` from it (`expected` undefined,
 * AK7, AK11), with the backup of AK6.
 */
export const changeDesktopFile = async (
  place: ClientPlace,
  system: ClientSystem,
  expected: Program | undefined,
  options: DesktopChangeOptions = {},
): Promise<DesktopOutcome> => {
  const read = await readClientFile(place, system);
  if ("reason" in read) {
    return { done: false, reason: `The file ${place.file} ${read.reason}` };
  }
  if ("missing" in read) {
    const p = pathsOf(system);
    return expected === undefined
      ? { done: true, changed: false }
      : createFile(place.file, p.dirname(place.file), p.basename(place.file), expected);
  }
  const value = valueOf(place.file, read.bytes);
  if ("done" in value) {
    return value;
  }
  const { top, servers } = value;
  const had = servers !== undefined && Object.hasOwn(servers, ENTRY_NAME);
  const previous = had ? programOf(servers[ENTRY_NAME]) : undefined;
  if (expected === undefined ? !had : had && isExactly(servers[ENTRY_NAME], expected)) {
    return { done: true, changed: false };
  }
  if ((read.mode & 0o200) === 0) {
    return { done: false, reason: `The file ${place.file} is read-only` };
  }
  setEntry(top, servers, expected);
  const written = await writeChanged(system, place.file, top, read, options);
  return written.done && previous !== undefined ? { ...written, previous } : written;
};
