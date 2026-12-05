// The entry `reqseq` of a client (SR-265 AK2): read from Claude Desktop's file (strict JSON, AK5), from the top
// level of Claude Code's `.claude.json` (JSON) or from the table `mcp_servers.reqseq` of Codex CLI's `config.toml`
// (TOML, `smol-toml`), each read within 1 s and up to a size bound. The output names nothing of these files but the
// program and arguments of `reqseq`: every reason is a fixed text with a line and column, never a parser's message,
// which quotes the file (and with it tokens and secrets of other entries).
import path from "node:path";
import type { TomlError } from "smol-toml";
import { parse as parseToml } from "smol-toml";
import type { ClientName, ClientPlace } from "./find.js";
import { JSON_FAULT_TEXTS, strictJsonFault, syntaxPlaceOf } from "./strict-json.js";
import type { ClientSystem } from "./system.js";
import { isNetworkPlace } from "../workspace/path-text.js";
import { NOT_A_FILE, bounded, pathsOf } from "./system.js";

/** The bounds of the files (AK2): 1 MiB for Claude Desktop and Codex CLI, 64 MiB for Claude Code. */
export const MAX_FILE_BYTES: Readonly<Record<ClientName, number>> = {
  "claude-desktop": 1024 * 1024,
  "claude-code": 64 * 1024 * 1024,
  "codex-cli": 1024 * 1024,
};

/** The kinds of entry of AK2. */
export type EntryKind = "none" | "this-installation" | "program-missing" | "other" | "unreadable";

/** The program and arguments of an entry. */
export interface Program {
  readonly command: string;
  readonly args: readonly string[];
}

/** What a client's entry is (AK2): its kind, and its program for an entry with one, or the reason it is unreadable. */
export interface EntryReading {
  readonly kind: EntryKind;
  /** The program, for `this-installation`, `program-missing` and an `other` entry with one. */
  readonly command?: string;
  /** Its arguments, when they are a list of texts. */
  readonly args?: readonly string[];
  /** Why the file cannot be read, for `unreadable`. */
  readonly reason?: string;
  readonly line?: number;
  readonly column?: number;
}

/** The parsed file of a client, or why it is unreadable, or that there is none (missing, or empty for Desktop). */
export type ParsedFile =
  | { readonly value: Readonly<Record<string, unknown>> }
  | { readonly none: true }
  | { readonly reason: string; readonly line?: number; readonly column?: number };

/** The bytes of a client's file, or that there is none, or why it cannot be read. */
export type FileBytes =
  | { readonly bytes: Uint8Array; readonly mode: number; readonly size: number }
  | { readonly missing: true }
  | { readonly reason: string };

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Read errors that mean "there is no file". */
const MISSING: readonly string[] = ["ENOENT", "ENOTDIR"];

const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException | undefined)?.code);

/** What a failed read of a client's file means: missing, or why it cannot be read. */
const readRefusal = (code: string): FileBytes => {
  if (MISSING.includes(code)) {
    return { missing: true };
  }
  if (code === "ELOOP") {
    return { reason: "is a symbolic link; ReqSeq changes only a file" };
  }
  return code === NOT_A_FILE ? { reason: "is no file" } : { reason: `cannot be read (${code})` };
};

/** The size bound of a client for people. */
const boundText = (client: ClientName): string => (client === "claude-code" ? "64 MiB" : "1 MiB");

/**
 * The bytes of the file of `place` (AK2, AK5): missing, or read within 1 s and at most its bound. For Claude Desktop
 * a link or a folder at the path is refused (AK5); the other files are read through a link.
 */
export const readClientFile = async (place: ClientPlace, system: ClientSystem): Promise<FileBytes> => {
  const { client, file } = place;
  const limit = MAX_FILE_BYTES[client];
  const answer = await bounded(system, async (): Promise<FileBytes> => {
    let facts;
    try {
      facts = client === "claude-desktop" ? await system.files.lstat(file) : await system.files.stat(file);
    } catch (error) {
      return MISSING.includes(codeOf(error))
        ? { missing: true }
        : { reason: `cannot be read (${codeOf(error)})` };
    }
    if (facts.isSymbolicLink()) {
      return { reason: "is a symbolic link; ReqSeq changes only a file" };
    }
    if (!facts.isFile()) {
      return { reason: "is no file" };
    }
    let bytes: Uint8Array;
    try {
      // Claude Desktop's file is read without following a link, so none swapped in after the `lstat` is read (AK5).
      bytes = await system.files.read(file, limit, client === "claude-desktop");
    } catch (error) {
      return readRefusal(codeOf(error));
    }
    if (bytes.byteLength > limit) {
      return { reason: `is larger than ${boundText(client)}` };
    }
    return { bytes, mode: facts.mode & 0o777, size: bytes.byteLength };
  });
  return answer === "timeout" ? { reason: "was not read within 1 s" } : answer;
};

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** The text of the bytes, or undefined when they are no UTF-8. */
const textOf = (bytes: Uint8Array): string | undefined => {
  try {
    return UTF8.decode(bytes);
  } catch {
    return undefined;
  }
};

const startsWithBom = (bytes: Uint8Array): boolean =>
  bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

/** Claude Desktop's file (AK5): empty or only white space is none; else strict JSON with an object at the top. */
export const parseDesktopFile = (bytes: Uint8Array): ParsedFile => {
  if (startsWithBom(bytes)) {
    return { reason: "starts with a byte order mark" };
  }
  const text = textOf(bytes);
  if (text === undefined) {
    return { reason: "is no UTF-8 text" };
  }
  if (text.trim() === "") {
    return { none: true };
  }
  const fault = strictJsonFault(text);
  if (fault !== undefined) {
    return { reason: JSON_FAULT_TEXTS[fault.fault], line: fault.line, column: fault.column };
  }
  const value: unknown = JSON.parse(text);
  return isObject(value) ? { value } : { reason: "holds no JSON object" };
};

/** Claude Code's `.claude.json`: JSON with an object at the top; a fault gets its place from the strict scan. */
export const parseCodeFile = (bytes: Uint8Array): ParsedFile => {
  const text = textOf(bytes);
  if (text === undefined) {
    return { reason: "is no UTF-8 text" };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's message quotes the text around the fault, so only its place is kept.
    return { reason: JSON_FAULT_TEXTS.syntax, ...syntaxPlaceOf(text) };
  }
  return isObject(value) ? { value } : { reason: "holds no JSON object" };
};

/** Codex CLI's `config.toml` (TOML 1.0, a key twice is a fault). */
export const parseCodexFile = (bytes: Uint8Array): ParsedFile => {
  const text = textOf(bytes);
  if (text === undefined) {
    return { reason: "is no UTF-8 text" };
  }
  try {
    return { value: parseToml(text) };
  } catch (error) {
    // The parser's message quotes three lines of the file, so only its place is kept. It throws only TomlError,
    // also for a document nested too deep.
    const { line, column } = error as TomlError;
    return { reason: "is no valid TOML", line, column };
  }
};

const PARSERS: Readonly<Record<ClientName, (bytes: Uint8Array) => ParsedFile>> = {
  "claude-desktop": parseDesktopFile,
  "claude-code": parseCodeFile,
  "codex-cli": parseCodexFile,
};

/** The key of the servers in each client's file. */
export const SERVERS_KEY: Readonly<Record<ClientName, string>> = {
  "claude-desktop": "mcpServers",
  "claude-code": "mcpServers",
  "codex-cli": "mcp_servers",
};

/** The name of the entry. */
export const ENTRY_NAME = "reqseq";

/** The entry `reqseq` of a parsed file: none, its value, or why the file is unreadable (the servers no object). */
export const entryOf = (
  client: ClientName,
  value: Readonly<Record<string, unknown>>,
): { readonly none: true } | { readonly entry: unknown } | { readonly reason: string } => {
  const key = SERVERS_KEY[client];
  if (!Object.hasOwn(value, key)) {
    return { none: true };
  }
  const servers = value[key];
  if (!isObject(servers)) {
    return { reason: `has ${key} that is no ${client === "codex-cli" ? "table" : "object"}` };
  }
  return Object.hasOwn(servers, ENTRY_NAME) ? { entry: servers[ENTRY_NAME] } : { none: true };
};

/** The program of an entry: its `command` when it is a text, and its `args` when they are a list of texts. */
export const programOf = (
  entry: unknown,
): { readonly command?: string; readonly args?: readonly string[] } => {
  if (!isObject(entry)) {
    return {};
  }
  const { command, args } = entry;
  const argsOk = Array.isArray(args) && args.every((arg) => typeof arg === "string");
  return {
    ...(typeof command === "string" ? { command } : {}),
    ...(argsOk ? { args } : {}),
  };
};

/** Whether two paths name the same file; Windows and macOS compare names without case. */
export const samePath = (system: Pick<ClientSystem, "platform">, a: string, b: string): boolean => {
  if (system.platform === "win32") {
    return path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();
  }
  return system.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b;
};

/**
 * Whether `program` is exactly `expected` (AK2): the same program and the same arguments; on Windows the first
 * argument, `bin.js`, is a path compared as one.
 */
export const isExpected = (system: ClientSystem, program: Program, expected: Program): boolean =>
  samePath(system, program.command, expected.command) &&
  program.args.length === expected.args.length &&
  program.args.every((arg, index) => {
    const want = String(expected.args[index]);
    return arg === want || (index === 0 && system.platform === "win32" && samePath(system, arg, want));
  });

/** Whether a file lies at `program` within 1 s (links followed). */
const programExists = async (system: ClientSystem, program: string): Promise<boolean> =>
  (await bounded(system, async () => {
    try {
      return (await system.files.stat(program)).isFile();
    } catch {
      return false;
    }
  })) === true;

/** The kind of an entry with its program (AK2), against the program of this installation (`expected`). */
export const kindOfEntry = async (
  system: ClientSystem,
  entry: unknown,
  expected: Program | undefined,
): Promise<EntryReading> => {
  const { command, args } = programOf(entry);
  if (command === undefined) {
    return { kind: "other", ...(args === undefined ? {} : { args }) };
  }
  const program = { command, ...(args === undefined ? {} : { args }) };
  if (expected !== undefined && args !== undefined && isExpected(system, { command, args }, expected)) {
    return { kind: "this-installation", ...program };
  }
  if (
    pathsOf(system).isAbsolute(command) &&
    !isNetworkPlace(system, command) &&
    !(await programExists(system, command))
  ) {
    return { kind: "program-missing", ...program };
  }
  return { kind: "other", ...program };
};

/** The entry of a found client (AK2), against the program of this installation for it (`expected`). */
export const readEntry = async (
  place: ClientPlace,
  system: ClientSystem,
  expected: Program | undefined,
): Promise<EntryReading> => {
  const read = await readClientFile(place, system);
  if ("missing" in read) {
    return { kind: "none" };
  }
  if ("reason" in read) {
    return { kind: "unreadable", reason: read.reason };
  }
  const parsed = PARSERS[place.client](read.bytes);
  if ("none" in parsed) {
    return { kind: "none" };
  }
  if ("reason" in parsed) {
    return { kind: "unreadable", ...parsed };
  }
  const found = entryOf(place.client, parsed.value);
  if ("none" in found) {
    return { kind: "none" };
  }
  if ("reason" in found) {
    return { kind: "unreadable", reason: found.reason };
  }
  return kindOfEntry(system, found.entry, expected);
};
