// The hints on one element in its view (`element.get`, `element.resolve`, and the element
// `element.create` and `element.update` return) that come from blocks importing the model, which
// the model therefore cannot ask itself (`ElementHints`). SR-026 AK3: "Gegeben ein Element mit
// offenem Hinweis, wenn es angezeigt wird, dann ist der Hinweis am Element sichtbar." The model
// gives the element's own hints (SR-005 AK4, SR-015, SR-016, SR-072 AK2, SR-085, SR-086); these follow:
//
// - the validity entries that name a superseded variant (SR-040 AK3);
// - the validity entries of a variant (SR-039 AK3);
// - the replacements and exclusions that name no core requirement (SR-041 AK8);
// - the acceptance criteria that hold in no view, and the views where none holds (SR-261 AK6);
// - the cycle of derivations the element lies in (SR-090, `elementCycleFindings`);
// - a requirement without a parent (SR-022 AK6, `elementNoParentFindings`);
// - its outdated evidence (SR-025 AK4, `elementEvidenceFindings`);
// - its outdated relations and inline references (SR-025, `outdatedOfShown`);
// - its `reqseq:` links whose target is no UUID (#176) and its references outside links (#633,
//   `unresolvedLinkProblems`);
// - at a variant, the core requirements changed or new since its newest baseline (SR-103,
//   `sinceBaselineFindingsOf`).
//
// So every hint `hint.list` lists for an element is shown at it. Each is computed for this element
// alone unless the whole-workspace state is built already (ADR-0008). The messages of outdated
// relations name the dates of both versions (D-013) only when the caller asks for the version date
// (`versionDate`) or for the dates of these hints alone (`hintDates`, which the app asks for in a
// second call to show the version at the reference): without either no git runs, so
// opening an element stays fast (SR-082 AK3). `hint.list` always gives the dates.
import type { ElementHints, LocatableFinding } from "../model/index.js";
import { unresolvedLinkProblems } from "../model/index.js";
import { elementCycleFindings, elementNoParentFindings } from "../trace/index.js";
import {
  nestedVariantFindingsOf,
  supersededValidityFindingsOf,
  targetNotCoreFindingsOf,
} from "../variants/index.js";
import { criterionHoldingFindingsOf } from "../evidence/index.js";
import { elementEvidenceFindings } from "./evidence.js";
import { datedProblems, outdatedOfShown } from "./outdated.js";
import { sinceBaselineFindingsOf } from "./since-baseline.js";

/**
 * The hints of `record` from the variants, trace and hints blocks, before their lines are known
 * (`ElementHints`); `withSinceBaseline` false leaves out those since the newest baseline of a variant,
 * so no baseline is read (`hint.list` with filters that admit none, #145).
 */
export const elementHints = async (
  context: Parameters<ElementHints>[0],
  record: Parameters<ElementHints>[1],
  withDate: boolean,
  withSinceBaseline = true,
): ReturnType<ElementHints> => {
  const [cycles, evidence, outdated, sinceBaseline] = await Promise.all([
    elementCycleFindings(context, record),
    elementEvidenceFindings(context, record),
    outdatedOfShown(context, record),
    withSinceBaseline ? sinceBaselineFindingsOf(context, record) : [],
  ]);
  const dated = withDate
    ? await datedProblems(
        context.workspace,
        outdated.map((c) => c.finding),
      )
    : undefined;
  const hints = outdated.map(({ finding, path }, i): LocatableFinding => {
    const problem = dated?.[i] ?? finding.problem;
    // A link has its line in the file just read already; an item's line is looked up by its path.
    return path === undefined
      ? { element: record, path: [], at: "line", problem }
      : { element: record, path, problem };
  });
  return [
    ...supersededValidityFindingsOf(context, record),
    ...nestedVariantFindingsOf(context, record),
    ...targetNotCoreFindingsOf(context, record),
    ...criterionHoldingFindingsOf(context, record),
    ...cycles,
    ...elementNoParentFindings(context, record),
    ...evidence,
    ...sinceBaseline,
    ...hints,
    // A link has its line in the file just read already.
    ...unresolvedLinkProblems(record, context).map((problem): LocatableFinding => ({
      element: record,
      path: [],
      at: "line",
      problem,
    })),
  ];
};
