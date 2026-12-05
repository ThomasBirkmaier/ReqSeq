// What the four client commands of SR-265 share: the options from the call (this computer, and the rule that keeps
// the file of decisions out of the repositories of an open workspace, D-036), and the output of the write commands,
// which fails as a whole when one client failed (AK13, as SR-229 AK8).
import type { CommandContext, CommandErrorCode } from "../../../catalog.js";
import { CommandError } from "../../../catalog.js";
import type { ClientDone, ClientOptions, NotRecorded } from "../../../clients/clients.js";
import { DECISIONS_REFUSALS, decisionsFolder } from "../../../clients/decisions.js";
import type { DecisionsRefusal } from "../../../clients/decisions.js";
import { CLIENT_TITLES } from "../../../clients/find.js";
import { processSystem } from "../../../clients/system.js";
import { outsideRepositoriesOf } from "../../../model/recent-record.js";
import { counted, sentence } from "../../answer.js";

/** The options of a call: this computer, and no file of decisions inside a repository of the open workspace. */
export const optionsOf = async (ctx: CommandContext): Promise<ClientOptions> => ({
  system: await processSystem(),
  writable: () => outsideRepositoriesOf(ctx.workspace, decisionsFolder()),
});

/** One client of the output, as the catalog has it. */
export interface DoneOutput {
  client: ClientDone["client"];
  done: boolean;
  changed?: boolean;
  next?: string;
  backup?: string;
  previous?: { command?: string; args?: string[] };
  reason?: string;
  errorOutput?: string;
  warning?: string;
}

const outputOf = ({ previous, ...rest }: ClientDone): DoneOutput => ({
  ...rest,
  ...(previous === undefined
    ? {}
    : {
        previous: {
          ...(previous.command === undefined ? {} : { command: previous.command }),
          ...(previous.args === undefined ? {} : { args: [...previous.args] }),
        },
      }),
});

/** `text` as a sentence: with a full stop unless it ends with one. */
const fullStop = (text: string): string => (text.endsWith(".") ? text : `${text}.`);

/** What the message of a partly failed call says of one client, in sentences. */
const partOf = (result: ClientDone, done: string): string => {
  const title = CLIENT_TITLES[result.client];
  if (!result.done) {
    return `${title}: not done. ${fullStop(String(result.reason))}`;
  }
  const notes = [
    `${title}: ${result.changed === true ? done : "nothing to change"}`,
    result.backup === undefined ? "" : `Backup at ${result.backup}`,
    result.next ?? "",
    result.warning ?? "",
  ].filter((note) => note !== "");
  return notes.map(fullStop).join(" ");
};

/**
 * The clients of the output, or the error `clients.not-done` when the command failed for one (AK13): its message
 * names each client with its outcome, and `details.clients` holds them as the output would.
 */
export const doneOrThrow = (command: string, results: readonly ClientDone[], done: string): DoneOutput[] => {
  const clients = results.map(outputOf);
  if (results.every((result) => result.done)) {
    return clients;
  }
  const failed = results.filter((result) => !result.done).length;
  throw new CommandError(
    "clients.not-done",
    `Not done for ${counted(failed, "client")}. ${results.map((result) => partOf(result, done)).join(" ")}`,
    { command, clients },
  );
};

/** The code of each refusal to record the decisions. */
const CODES: Readonly<Record<DecisionsRefusal, CommandErrorCode>> = {
  locked: "file.changed-on-disk",
  unreadable: "file.faulty",
  unwritable: "file.read-only",
  "inside-repository": "file.read-only",
};

/** The results, or the error of a refusal to record the decisions, after which nothing changed (AK11, AK12). */
export const recordedOrThrow = (results: readonly ClientDone[] | NotRecorded): readonly ClientDone[] => {
  if ("refused" in results) {
    throw new CommandError(
      CODES[results.refused],
      `Nothing changed: ${DECISIONS_REFUSALS[results.refused]}`,
      {
        reason: results.refused,
      },
    );
  }
  return results;
};

/** The answer of a write command: how many clients it did its work for. */
export const doneAnswer = (verb: string, clients: readonly { readonly done: boolean }[]): string =>
  sentence(`${verb} ${counted(clients.filter((client) => client.done).length, "client")}`);
