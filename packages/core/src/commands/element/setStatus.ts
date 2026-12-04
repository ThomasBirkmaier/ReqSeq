// element.setStatus (SR-017, SR-087, SR-175): sets a status of the metamodel on elements, on explicit
// request of the caller, and records or removes their status version with it. Only the status and
// status version lines change; any value that is not a status of the metamodel is refused (D-030,
// ADR-0002 rule 6). See model/status.ts.
import type { CommandOutput } from "../../catalog.js";
import { defineCommand } from "../../catalog.js";
import { setElementStatus } from "../../model/index.js";
import { counted, problemsNote, sentence } from "../answer.js";

/** `text` with its first letter in upper case. */
const capitalized = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * What the call wrote, in parts: the status changes, then the elements that had the status already
 * and changed only their status version (SR-175 AK3, AK2).
 */
const changeParts = (output: CommandOutput<"element.setStatus">, status: string | null): string[] => {
  const changed = new Set(output.statusChanged);
  const only = (files: readonly string[]): number => files.filter((file) => !changed.has(file)).length;
  const recorded = only(output.statusVersions.recorded);
  const removed = only(output.statusVersions.removed);
  return [
    ...(changed.size === 0
      ? []
      : [
          status === null
            ? `removed the status of ${counted(changed.size, "element")}`
            : `set the status of ${counted(changed.size, "element")} to ${status}`,
        ]),
    ...(recorded === 0
      ? []
      : [`recorded the status version of ${counted(recorded, "element")} whose status did not change`]),
    ...(removed === 0
      ? []
      : [`removed the status version of ${counted(removed, "element")} whose status did not change`]),
  ];
};

export default defineCommand({
  name: "element.setStatus",
  answer: (output, input) => {
    const [first, ...rest] = changeParts(output, input.status);
    return sentence(
      first === undefined ? "No element changed its status or status version" : capitalized(first),
      ...rest,
      problemsNote(output.problems),
    );
  },
  run: async (ctx, input): Promise<CommandOutput<"element.setStatus">> => {
    const { files, statusChanged, statusVersions, problems } = await setElementStatus(ctx.workspace, input);
    return {
      files: [...files],
      statusChanged: [...statusChanged],
      statusVersions: { recorded: [...statusVersions.recorded], removed: [...statusVersions.removed] },
      problems: [...problems],
    };
  },
});
