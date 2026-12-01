// workspace.forget (SR-256): takes entries off the list of recent workspaces that workspace.recent reads
// (`<OS cache>/reqseq/recent-workspaces.json`, workspace/recent.ts): those named by their path, and with
// `missing` those whose reqseq-workspace.yaml is missing. Next to workspace.markOpened, the only command
// that changes the list (SR-250 AK4). A named path is compared with the list as text and never looked
// up on disk, so it is no local path to read or write and no access limits it (SR-256 AK1, SR-248 AK4).
// The input is checked before the list is read (AK5). `run` uses `ctx.workspace` only to keep the list
// out of its repositories, and runs without one (ADR-0002 rule 7).
import type { CommandInput, CommandOutput } from "../../catalog.js";
import { CommandError, defineCommand } from "../../catalog.js";
import { forgetRecentWorkspaces } from "../../model/recent-record.js";
import { isPathText, pathsOf } from "../../workspace/path-text.js";
import { counted, sentence } from "../answer.js";

/** The input, refused before the list is read (SR-256 AK5); the schema bounds the count and the length. */
const checked = (input: CommandInput<"workspace.forget">): void => {
  const roots = input.roots ?? [];
  if (roots.length === 0 && !input.missing) {
    throw new CommandError(
      "input.invalid",
      "Nothing to take off: name the paths of workspaces as workspace.recent gives them, or ask for those whose reqseq-workspace.yaml is missing",
      { field: "roots", reason: "nothing-named" },
    );
  }
  const paths = pathsOf(process.platform);
  const wrong = roots.findIndex((root) => !isPathText(root) || !paths.isAbsolute(root));
  if (wrong >= 0) {
    throw new CommandError(
      "input.invalid",
      `Path ${String(wrong + 1)} of roots is not an absolute path without NUL: name it as workspace.recent gives it`,
      { field: "roots", index: wrong, reason: "not-absolute" },
    );
  }
};

export default defineCommand({
  name: "workspace.forget",
  answer: ({ removed, notInList, notChecked }) =>
    sentence(
      `Took ${counted(removed.length, "workspace")} off the list of recent workspaces`,
      notInList.length === 0 ? "" : `${counted(notInList.length, "path")} not in the list`,
      notChecked.length === 0 ? "" : `${counted(notChecked.length, "workspace")} not checked`,
    ),
  run: async (ctx, input): Promise<CommandOutput<"workspace.forget">> => {
    checked(input);
    const { removed, notInList, notChecked } = await forgetRecentWorkspaces(ctx.workspace, {
      roots: input.roots ?? [],
      missing: input.missing,
    });
    return { removed: [...removed], notInList: [...notInList], notChecked: [...notChecked] };
  },
});
