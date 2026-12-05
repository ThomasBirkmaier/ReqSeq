// The work of the client commands (SR-265): `surveyClients` for `tool.clients` (AK1 to AK4), and `addToClients`,
// `removeFromClients` and `declineClients` (AK5 to AK7, AK11 for Claude Desktop, AK12, AK13). They read no workspace
// and run outside its write queue (`userState`, ADR-0022); the three that write run one after the other in this
// process (`inTurn`), so two calls never refuse each other over the lock of the decisions.
import { translocationOf } from "../agent-setup.js";
import type { CacheEnvironment } from "../workspace/cache.js";
import type { Decisions, DecisionsRefusal } from "./decisions.js";
import { DECISIONS_REFUSALS, readDecisions, recordDecisions } from "./decisions.js";
import type { DesktopChangeOptions } from "./desktop-file.js";
import { changeDesktopFile } from "./desktop-file.js";
import type { EntryReading, Program } from "./entry.js";
import { readEntry } from "./entry.js";
import { expectedProgram } from "./expected.js";
import type { ClientName, ClientPlace } from "./find.js";
import { CLIENT_COMMANDS, CLIENT_TITLES, findClient, findCommand } from "./find.js";
import type { StartAction } from "./start-rule.js";
import { startAction } from "./start-rule.js";
import type { ClientSystem } from "./system.js";

/** What `tool.clients` says of one client (AK1 to AK4). */
export interface ClientSurvey {
  readonly client: ClientName;
  readonly found: boolean;
  readonly reason?: string;
  readonly folder?: string;
  readonly file?: string;
  readonly entry?: EntryReading;
  /** For Claude Code and Codex CLI when found (AK3). */
  readonly clientCommand?: {
    readonly name: "claude" | "codex";
    readonly found: boolean;
    readonly path?: string;
  };
  readonly decision: "agreed" | "declined" | "none";
  readonly onStart: { readonly action: StartAction; readonly reason?: string };
}

export interface Survey {
  readonly clients: readonly ClientSurvey[];
  /** Why the decisions cannot be read (AK4, AK12). */
  readonly decisionsUnreadable?: string;
  /** What SR-227 AK4 says, when the desktop shell runs from a temporary place (AK4). */
  readonly translocated?: string;
}

export interface ClientOptions {
  readonly system: ClientSystem;
  readonly environment?: CacheEnvironment;
  readonly now?: Date;
  /** False when the decisions must not be written (inside a repository of the open workspace). */
  readonly writable?: () => Promise<boolean>;
  readonly desktop?: DesktopChangeOptions;
}

/** The reason `explain` names (AK4): the file that cannot be read, else the command that was not found. */
const explanationOf = (client: ClientName, file: string, entry: EntryReading): string => {
  if (entry.kind !== "unreadable") {
    return `The command ${CLIENT_COMMANDS[client as "claude-code" | "codex-cli"]} of ${CLIENT_TITLES[client]} was not found`;
  }
  const where =
    entry.line === undefined ? "" : ` (line ${String(entry.line)}, column ${String(entry.column)})`;
  return `The file ${file} ${String(entry.reason)}${where}`;
};

/** The survey of one client (AK1 to AK4), with the decisions read once. */
const surveyOne = async (
  client: ClientName,
  system: ClientSystem,
  decisions: Decisions | undefined,
  quiet: boolean,
): Promise<ClientSurvey> => {
  const place = await findClient(client, system);
  const decision = decisions?.[client]?.decision ?? "none";
  const base = {
    client,
    found: place.found,
    ...(place.reason === undefined ? {} : { reason: place.reason }),
    ...(place.folder === undefined ? {} : { folder: place.folder }),
  };
  if (!place.found) {
    return { ...base, decision, onStart: { action: "nothing" } };
  }
  const [entry, command] = await Promise.all([
    readEntry(place, system, expectedProgram(client, system)),
    client === "claude-desktop" ? undefined : findCommand(CLIENT_COMMANDS[client], system),
  ]);
  const found: Omit<ClientSurvey, "onStart"> = {
    ...base,
    file: place.file,
    entry,
    ...(client === "claude-desktop"
      ? {}
      : {
          clientCommand: {
            name: CLIENT_COMMANDS[client],
            found: command !== undefined,
            ...(command === undefined ? {} : { path: command }),
          },
        }),
    decision,
  };
  const action = quiet
    ? "nothing"
    : startAction({
        found: true,
        kind: entry.kind,
        decision: decision === "none" ? undefined : decision,
        commandFound: found.clientCommand?.found ?? true,
      });
  return {
    ...found,
    onStart: action === "explain" ? { action, reason: explanationOf(client, place.file, entry) } : { action },
  };
};

/** What `tool.clients` says of each client (AK1 to AK4). */
export const surveyClients = async (
  clients: readonly ClientName[],
  options: ClientOptions,
): Promise<Survey> => {
  const { system } = options;
  const read = await readDecisions(options.environment);
  const translocated =
    system.installation === undefined ? undefined : translocationOf(system.installation, system.platform);
  const decisions = "decisions" in read ? read.decisions : undefined;
  return {
    clients: await Promise.all(
      clients.map((client) =>
        surveyOne(client, system, decisions, decisions === undefined || translocated !== undefined),
      ),
    ),
    ...(decisions === undefined ? { decisionsUnreadable: DECISIONS_REFUSALS.unreadable } : {}),
    ...(translocated === undefined ? {} : { translocated: translocated.message }),
  };
};

/** What a write command did for one client (AK13). */
export interface ClientDone {
  readonly client: ClientName;
  readonly done: boolean;
  /** Whether a file of the client was changed. */
  readonly changed?: boolean;
  /** What to do next after a change. */
  readonly next?: string;
  readonly backup?: string;
  /** The entry there was before and is no more. */
  readonly previous?: { readonly command?: string; readonly args?: readonly string[] };
  readonly reason?: string;
  /** Why the decision could not be recorded (AK12: the entry stays). */
  readonly warning?: string;
}

/** The decisions could not be recorded: the command refuses and changes nothing (AK11, AK12). */
export interface NotRecorded {
  readonly refused: DecisionsRefusal;
}

/** The step after a change of a client's file (AK13). */
export const NEXT_STEPS: Readonly<Record<ClientName, string>> = {
  "claude-desktop": "Quit Claude Desktop and open it again.",
  "claude-code": "Start a new Claude Code session.",
  "codex-cli": "Start a new Codex CLI session.",
};

/** A word of a command line to type, in double quotes when it holds a blank. */
const typed = (word: string): string => (/\s/.test(word) ? `"${word}"` : word);

/** The scope option of a client's own command: Claude Code keeps ReqSeq's entry in the user scope. */
const SCOPE: Readonly<Record<"claude-code" | "codex-cli", readonly string[]>> = {
  "claude-code": ["--scope", "user"],
  "codex-cli": [],
};

/**
 * Why Claude Code and Codex CLI are not changed by this version, with the command of the client to run instead: for
 * adding, the one that gives the entry of this installation (`expected`), so the survey then names it as such.
 */
const byOwnCommand = (client: "claude-code" | "codex-cli", expected: Program | undefined): string => {
  const words = [
    CLIENT_COMMANDS[client],
    "mcp",
    expected === undefined ? "remove" : "add",
    ...SCOPE[client],
    "reqseq",
  ];
  const program = expected === undefined ? [] : ["--", expected.command, ...expected.args];
  const command = [...words, ...program].map(typed).join(" ");
  return `ReqSeq does not ${expected === undefined ? "remove itself from" : "add itself to"} ${CLIENT_TITLES[client]} yet; run ${command} in a terminal instead`;
};

/** The write commands of this process, one after the other. */
let last: Promise<unknown> = Promise.resolve();

/** Runs `job` after every write command of this process that came before it. */
const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
  // `last` never rejects: it settles when the job before has settled, whatever its outcome.
  const run = last.then(job);
  last = Promise.allSettled([run]);
  return run;
};

const notFound = (client: ClientName, place: ClientPlace): ClientDone => ({
  client,
  done: false,
  reason: `${CLIENT_TITLES[client]} was not found: ${String(place.reason)}`,
});

/** Adds the entry of this installation to each of `clients` (AK5 to AK8, AK12, AK13). */
export const addToClients = (clients: readonly ClientName[], options: ClientOptions): Promise<ClientDone[]> =>
  inTurn(async () => {
    const { system } = options;
    const translocated =
      system.installation === undefined ? undefined : translocationOf(system.installation, system.platform);
    const results = await Promise.all(
      clients.map(async (client): Promise<ClientDone> => {
        if (translocated !== undefined) {
          return { client, done: false, reason: translocated.message };
        }
        const place = await findClient(client, system);
        if (!place.found) {
          return notFound(client, place);
        }
        const expected = expectedProgram(client, system);
        if (expected === undefined) {
          return {
            client,
            done: false,
            reason:
              "The command line of this installation (its bin.js) is missing, so no client could start it",
          };
        }
        if (client !== "claude-desktop") {
          return { client, done: false, reason: byOwnCommand(client, expected) };
        }
        const outcome = await changeDesktopFile(place, system, expected, options.desktop);
        if (!outcome.done) {
          return { client, done: false, reason: outcome.reason };
        }
        return {
          client,
          done: true,
          changed: outcome.changed,
          ...(outcome.changed ? { next: NEXT_STEPS[client] } : {}),
          ...(outcome.backup === undefined ? {} : { backup: outcome.backup }),
          ...(outcome.previous === undefined ? {} : { previous: outcome.previous }),
        };
      }),
    );
    const agreed = results.filter((result) => result.done).map((result) => result.client);
    const refused = await recordDecisions(agreed, "agreed", options);
    return refused === undefined
      ? results
      : results.map((result) =>
          result.done
            ? {
                ...result,
                warning: `The entry stays, but the decision was not recorded: ${DECISIONS_REFUSALS[refused]}`,
              }
            : result,
        );
  });

/**
 * Records `declined` for `clients` first and refuses (`NotRecorded`) when it cannot (AK11, AK12), then
 * removes the entry `reqseq` from Claude Desktop's file. Claude Code and Codex CLI are refused before anything is
 * recorded for them.
 */
export const removeFromClients = (
  clients: readonly ClientName[],
  options: ClientOptions,
): Promise<ClientDone[] | NotRecorded> =>
  inTurn(async () => {
    const { system } = options;
    const own = clients.filter((client) => client === "claude-desktop");
    const refused = await recordDecisions(own, "declined", options);
    if (refused !== undefined) {
      return { refused };
    }
    return Promise.all(
      clients.map(async (client): Promise<ClientDone> => {
        if (client !== "claude-desktop") {
          return { client, done: false, reason: byOwnCommand(client, undefined) };
        }
        const place = await findClient(client, system);
        if (!place.found) {
          return { client, done: true, changed: false };
        }
        const outcome = await changeDesktopFile(place, system, undefined, options.desktop);
        if (!outcome.done) {
          return { client, done: false, reason: outcome.reason };
        }
        return {
          client,
          done: true,
          changed: outcome.changed,
          ...(outcome.changed ? { next: NEXT_STEPS[client] } : {}),
          ...(outcome.backup === undefined ? {} : { backup: outcome.backup }),
          ...(outcome.previous === undefined ? {} : { previous: outcome.previous }),
        };
      }),
    );
  });

/** Records `declined` for `clients` and changes no file of theirs (AK12); refuses when it cannot. */
export const declineClients = (
  clients: readonly ClientName[],
  options: ClientOptions,
): Promise<ClientDone[] | NotRecorded> =>
  inTurn(async () => {
    const refused = await recordDecisions(clients, "declined", options);
    if (refused !== undefined) {
      return { refused };
    }
    return clients.map((client) => ({ client, done: true, changed: false }));
  });
