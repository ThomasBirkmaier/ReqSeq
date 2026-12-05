// Adding and removing the entry `reqseq` of Claude Code and Codex CLI through their own commands (SR-265 AK8,
// AK11): the arguments of each client, the order (an entry of another program is removed first), and the check
// afterwards, which reads the entry again: adding is done when every started command exited with 0 and the entry is
// then the one of this installation (AK8), removing when no entry is left (AK11).
import type { ClientDone } from "./clients.js";
import type { EntryReading, Program } from "./entry.js";
import { ENTRY_NAME, readEntry } from "./entry.js";
import type { ClientPlace } from "./find.js";
import { CLIENT_COMMANDS, CLIENT_TITLES, findCommand } from "./find.js";
import type { RunOutcome } from "./run-command.js";
import { commandLineOf, runCommand } from "./run-command.js";
import type { ClientSystem } from "./system.js";
import { isNetworkPlace } from "../workspace/path-text.js";
import { bounded } from "./system.js";

/** The clients configured through their own command. */
export type CommandClient = "claude-code" | "codex-cli";

/** The arguments that add the entry, before the program (AK8). */
export const ADD_WORDS: Readonly<Record<CommandClient, readonly string[]>> = {
  "claude-code": ["mcp", "add", "--transport", "stdio", "--scope", "user", ENTRY_NAME, "--"],
  "codex-cli": ["mcp", "add", ENTRY_NAME, "--"],
};

/** The arguments that remove the entry (AK8, AK11). */
export const REMOVE_WORDS: Readonly<Record<CommandClient, readonly string[]>> = {
  "claude-code": ["mcp", "remove", "--scope", "user", ENTRY_NAME],
  "codex-cli": ["mcp", "remove", ENTRY_NAME],
};

/** The step after a change (AK13), and for Claude Code after removing what stays (AK11). */
export const NEXT_AFTER_CHANGE: Readonly<Record<CommandClient, string>> = {
  "claude-code": "Start a new Claude Code session.",
  "codex-cli": "Start a new Codex CLI session.",
};

/** What stays in Claude Code after removing (AK11). */
export const CLAUDE_CODE_FOLDER_ENTRIES =
  "Only the entry for the user is removed; the entries Claude Code keeps for single folders stay.";

/** The reason of an entry that cannot be read (AK2), with its file; `the file` inside a sentence. */
export const unreadableReason = (file: string, entry: EntryReading, inside = false): string => {
  const where =
    entry.line === undefined ? "" : ` (line ${String(entry.line)}, column ${String(entry.column)})`;
  return `${inside ? "the" : "The"} file ${file} ${String(entry.reason)}${where}`;
};

/** The command not found (AK3). */
const commandNotFound = (client: CommandClient): string =>
  `The command ${CLIENT_COMMANDS[client]} of ${CLIENT_TITLES[client]} was not found`;

/** Why the home folder cannot be the working folder of the command, or undefined (AK8, SR-078). */
const homeRefusal = async (system: ClientSystem): Promise<string | undefined> => {
  if (isNetworkPlace(system, system.home)) {
    return `The home folder ${system.home} lies on another computer (it starts with // or \\\\), so ReqSeq starts no command there`;
  }
  const answer = await bounded(system, async () => {
    try {
      return (await system.files.stat(system.home)).isDirectory();
    } catch {
      return false;
    }
  });
  if (answer === "timeout") {
    return `The home folder ${system.home} did not answer within 1 s, so ReqSeq starts no command`;
  }
  return answer ? undefined : `The home folder ${system.home} does not exist, so ReqSeq starts no command`;
};

/** The program and arguments of an entry, as the output names an earlier one. */
const previousOf = (entry: EntryReading): ClientDone["previous"] => ({
  ...(entry.command === undefined ? {} : { command: entry.command }),
  ...(entry.args === undefined ? {} : { args: entry.args }),
});

/** Whether two programs are the same, argument by argument. */
const sameProgram = (a: ClientDone["previous"], b: ClientDone["previous"]): boolean =>
  JSON.stringify([a?.command, a?.args]) === JSON.stringify([b?.command, b?.args]);

/** What is there after a failed step, against the earlier entry, for the reason. */
const afterwards = (entry: EntryReading, file: string, previous: ClientDone["previous"]): string => {
  switch (entry.kind) {
    case "none":
      return "; the earlier entry is gone";
    case "unreadable":
      return `; ${unreadableReason(file, entry, true)} afterwards`;
    case "this-installation":
      return "; the entry is now the one of this installation";
    case "other":
    case "program-missing":
      return sameProgram(previousOf(entry), previous)
        ? "; the earlier entry is still there"
        : "; another entry is there now";
  }
};

/** A failed result with the error output, when there is any. */
const failed = (
  client: CommandClient,
  reason: string,
  errorOutput: string,
  previous: ClientDone["previous"],
): ClientDone => ({
  client,
  done: false,
  ...(previous === undefined ? {} : { previous }),
  reason,
  ...(errorOutput === "" ? {} : { errorOutput }),
});

/** Runs the command `client` at `command` with `args` (AK9), or gives why it was not started. */
const run = (
  client: CommandClient,
  command: string,
  args: readonly string[],
  system: ClientSystem,
): Promise<RunOutcome> => {
  const line = commandLineOf(system, command, args);
  if ("refused" in line) {
    return Promise.resolve({ ok: false, reason: line.refused, errorOutput: "" });
  }
  const label = `The command ${[CLIENT_COMMANDS[client], ...args.slice(0, 2)].join(" ")}`;
  return runCommand(system, line.line, label);
};

/** What must hold before a command is started: the file readable, the command found, the home folder usable. */
const ready = async (
  client: CommandClient,
  place: ClientPlace,
  entry: EntryReading,
  system: ClientSystem,
): Promise<{ readonly command: string } | { readonly reason: string }> => {
  if (entry.kind === "unreadable") {
    return { reason: unreadableReason(place.file, entry) };
  }
  const command = await findCommand(CLIENT_COMMANDS[client], system);
  if (command === undefined) {
    return { reason: commandNotFound(client) };
  }
  const home = await homeRefusal(system);
  return home === undefined ? { command } : { reason: home };
};

/**
 * Adds the entry of this installation (`expected`) to a found Claude Code or Codex CLI (AK8): nothing is started for
 * an unreadable file or a command not found, nor when the entry is already exactly this one; an entry of another
 * program is removed first and named as `previous`.
 */
export const addByOwnCommand = async (
  client: CommandClient,
  place: ClientPlace,
  system: ClientSystem,
  expected: Program,
): Promise<ClientDone> => {
  const entry = await readEntry(place, system, expected);
  const start = await ready(client, place, entry, system);
  if ("reason" in start) {
    return { client, done: false, reason: start.reason };
  }
  if (entry.kind === "this-installation") {
    return { client, done: true, changed: false };
  }
  const previous = entry.kind === "none" ? undefined : previousOf(entry);
  if (previous !== undefined) {
    const removed = await run(client, start.command, REMOVE_WORDS[client], system);
    if (!removed.ok) {
      const now = await readEntry(place, system, expected);
      return failed(
        client,
        `${removed.reason}${afterwards(now, place.file, previous)}`,
        removed.errorOutput,
        previous,
      );
    }
  }
  const added = await run(
    client,
    start.command,
    [...ADD_WORDS[client], expected.command, ...expected.args],
    system,
  );
  const now = await readEntry(place, system, expected);
  if (!added.ok) {
    const left = previous === undefined ? "" : afterwards(now, place.file, previous);
    return failed(client, `${added.reason}${left}`, added.errorOutput, previous);
  }
  if (now.kind !== "this-installation") {
    return failed(
      client,
      `The command ${CLIENT_COMMANDS[client]} mcp add exited with 0, but the entry ${ENTRY_NAME} is not the one of this installation afterwards`,
      added.errorOutput,
      previous,
    );
  }
  return {
    client,
    done: true,
    changed: true,
    next: NEXT_AFTER_CHANGE[client],
    ...(previous === undefined ? {} : { previous }),
  };
};

/** The step after removing for `client`: for Claude Code what stays in any case (AK11). */
const nextAfterRemove = (client: CommandClient, changed: boolean): string | undefined => {
  if (client === "codex-cli") {
    return changed ? NEXT_AFTER_CHANGE[client] : undefined;
  }
  return changed ? `${NEXT_AFTER_CHANGE[client]} ${CLAUDE_CODE_FOLDER_ENTRIES}` : CLAUDE_CODE_FOLDER_ENTRIES;
};

/** A done removal, with the step after it. */
const removed = (client: CommandClient, changed: boolean, previous?: ClientDone["previous"]): ClientDone => {
  const next = nextAfterRemove(client, changed);
  return {
    client,
    done: true,
    changed,
    ...(next === undefined ? {} : { next }),
    ...(previous === undefined ? {} : { previous }),
  };
};

/** The removal from a client that is not found: nothing changes, and no error (AK11). */
export const notFoundRemoved = (client: CommandClient): ClientDone => removed(client, false);

/**
 * Removes the entry `reqseq` from a found Claude Code or Codex CLI, whatever program it names (AK11): without an
 * entry nothing is started; done when no entry is left afterwards.
 */
export const removeByOwnCommand = async (
  client: CommandClient,
  place: ClientPlace,
  system: ClientSystem,
  expected: Program | undefined,
): Promise<ClientDone> => {
  const entry = await readEntry(place, system, expected);
  if (entry.kind === "none") {
    return removed(client, false);
  }
  const start = await ready(client, place, entry, system);
  if ("reason" in start) {
    return { client, done: false, reason: start.reason };
  }
  const previous = previousOf(entry);
  const outcome = await run(client, start.command, REMOVE_WORDS[client], system);
  const now = await readEntry(place, system, expected);
  if (now.kind === "none") {
    return removed(client, true, previous);
  }
  const left =
    now.kind === "unreadable"
      ? `${unreadableReason(place.file, now, true)} afterwards`
      : `the entry ${ENTRY_NAME} is still there`;
  const reason = outcome.ok
    ? `The command ${CLIENT_COMMANDS[client]} mcp remove exited with 0, but ${left}`
    : `${outcome.reason}; ${left}`;
  return failed(client, reason, outcome.errorOutput, previous);
};
