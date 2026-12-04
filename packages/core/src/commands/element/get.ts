// element.get (SR-005, SR-006, SR-016, SR-040 AK3, SR-072 AK3, SR-084, SR-085, SR-086, SR-088, SR-091): one
// element with text, properties, version, relations, the successors of a superseded element and its
// hints, read from its file as it is now, with the SHA-256 of that file (`fileSha256`, the write
// precondition of element.update); `repository` and `file` pick one copy of a duplicate
// (ThomasBirkmaier/ReqSeq-archive#255). Its verification status in the core and each variant it applies in, with the children
// that are missing for an indirect verification, and its validation status come from the evidence
// block (SR-031, SR-034, SR-038, `withEvidenceStatus`), measured against the version shown. What
// stage 1 leaves out: see model/get.ts. `view` (SR-043, stage 5) is refused until variants exist, so a
// caller never takes the whole element for the view of a variant. `versionDate` dates the version of
// the element and its outdated relations (D-013, ADR-0005); `hintDates` only the outdated relations,
// which the app shows at the reference (ThomasBirkmaier/ReqSeq-archive#702): Git then reads only the histories of
// their targets, and nothing when the element has none. A core requirement names the variants that
// replace it (with the replacement) and those that exclude it (`replacedBy`, `excludedBy`, SR-046
// AK3), with `names` and `incomplete` (`shownWithNames` of `data/`, shared with element.resolve, #456).
// `next` names the neighbourhood downwards, the incoming relations (SR-226, #2547).
import type { CommandOutput } from "../../catalog.js";
import { CommandError, defineCommand } from "../../catalog.js";
import type { NextStep } from "../../generated/types.js";
import type { ElementHints } from "../../model/index.js";
import type { Workspace } from "../../runtime/workspace.js";
import { elementStoreState, getElement, resolveRef, shortIdState } from "../../model/index.js";
import { shownWithNames } from "../../data/index.js";
import { elementHints, withStatusDates } from "../../hints/index.js";
import { incompleteNote, named, problemsNote, sentence } from "../answer.js";
import { commandTitle } from "../../runtime/command-titles.js";
import { incomingStep } from "../../next-steps.js";

/** Whether the ref and repository of `step` name one element, as trace.neighbourhood resolves them. */
const resolvesAlone = async (workspace: Workspace, step: NextStep): Promise<boolean> => {
  const { ref, repository } = step.input as { readonly ref: string; readonly repository?: string };
  const store = await workspace.get(elementStoreState);
  const shortIds = await workspace.get(shortIdState);
  try {
    resolveRef(store, shortIds, ref, repository === undefined ? {} : { repository });
    return true;
  } catch {
    // ref.ambiguous: the only error left for a ref element.get has just resolved.
    return false;
  }
};

export default defineCommand({
  name: "element.get",
  answer: (output, _input, names) =>
    sentence(
      `${named(output.element)} is of type ${names.type(output.element.type)}${output.element.status === undefined ? " without status" : ` with status ${output.element.status}`}`,
      problemsNote(output.element.problems),
      incompleteNote(output.incomplete),
    ),
  run: async (ctx, input): Promise<CommandOutput<"element.get">> => {
    if (input.view !== undefined) {
      throw new CommandError(
        "input.invalid",
        `${commandTitle("element.get")} cannot show the view of a variant yet: leave out the view`,
        { command: "element.get", fields: ["view"] },
      );
    }
    // The variants and hints blocks import the model, so their hints are added here (SR-040 AK3, SR-026 AK3).
    const hints: ElementHints = (context, record, withDate) =>
      elementHints(context, record, withDate || input.hintDates);
    const read = await getElement(ctx.workspace, input.ref, hints, input.versionDate, {
      repository: input.repository,
      file: input.file,
    });
    // The hint of SR-175 AK4 with its dates, as the outdated relations get them.
    const shown = input.versionDate || input.hintDates ? await withStatusDates(ctx.workspace, read) : read;
    // Status, replacements, exclusions, names and incomplete as element.resolve gives them (#456).
    const { element, ...rest } = await shownWithNames(ctx.workspace, shown);
    // The incoming relations as the next step (SR-226, #2547); the repository only where the call picked a copy.
    // None when trace.neighbourhood cannot resolve the step's ref to this element: another file of its
    // repository shares its UUID (SR-088), and that command takes no file.
    const step = incomingStep(
      input.ref,
      input.repository === undefined && input.file === undefined ? undefined : element.repository,
    );
    const next = (await resolvesAlone(ctx.workspace, step)) ? [step] : [];
    return { element, fileSha256: shown.fileSha256, ...rest, next };
  },
});
