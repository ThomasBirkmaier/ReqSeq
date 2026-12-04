// Whether a verification record that names acceptance criteria counts for one of them (SR-047 AK7, AK8,
// SR-029 AK14): `evidence.record` refuses one that counts for none, `evidence.enrichJunit` such a test
// case, and `workspace.check` reports such a read record (`no-view.ts`). A record counts in its view
// when that view holds its requirement, and a record of the core of a requirement of a repository
// marked `variant-independent` also in each variant whose view holds it (SR-173 AK1); there it counts
// for the named criteria that hold in that view (`criterionHoldsIn` with the context's entry reader, as
// the status counts, SR-031 AK14, SR-173 AK3). A
// record that counts in no view at all is the requirement's finding (`recordOutOfView`, SR-047 AK5),
// not this.
import type { DataExportCriterionName } from "../generated/types.js";
import type { ElementRecord } from "../model/index.js";
import { criterionValidity } from "../model/index.js";
import type { ResolvedView, View } from "../variants/index.js";
import { viewRuleOf } from "../variants/index.js";
import { criterionHoldsIn, criterionLabel, criterionNameAt } from "./criteria.js";
import type { RecordViewContext } from "./in-variant.js";

/** Why a record counts for none of the criteria it names (`criteriaOutOfView`). */
export interface CriteriaOutOfView {
  /** The named criteria, each with number, key, text and validity (SR-205 AK2, AK5). */
  readonly criteria: readonly DataExportCriterionName[];
  /** The text after the requirement's short ID, naming the view and the criteria. */
  readonly why: string;
}

/** The views a record of `element` for `view` counts in (see the file comment), the own one first. */
const countingViews = (context: RecordViewContext, element: ElementRecord, view: ResolvedView): View[] => {
  const own = viewRuleOf(context, view).includes(element) ? [view] : [];
  if (view.kind !== "core" || !context.independent.has(element.repository)) {
    return own;
  }
  const variants = context.variants.flatMap((variant): View[] => {
    const one: View = { kind: "variant", variant };
    return viewRuleOf(context, one).includes(element) ? [one] : [];
  });
  return [...own, ...variants];
};

/** `the core`, or `the variant <short ID>`. */
export const viewText = (context: RecordViewContext, view: ResolvedView): string =>
  view.kind === "core" ? "the core" : `the variant ${context.shortIds.of(view.variant)}`;

/**
 * Why a verification record of `element` for `view` that names the criteria at `positions` (from 1,
 * of the current `items`, at least one) counts for none of them (see the file comment); undefined
 * when it counts for one, and when it counts in no view at all.
 */
export const criteriaOutOfView = (
  context: RecordViewContext,
  element: ElementRecord,
  view: ResolvedView,
  items: readonly unknown[],
  positions: readonly number[],
): CriteriaOutOfView | undefined => {
  // The common case: a named criterion without a validity of its own holds wherever the requirement does.
  if (positions.some((p) => criterionValidity(items[p - 1]) === undefined)) {
    return undefined;
  }
  const views = countingViews(context, element, view);
  const target = context.criterionTargetOf(element);
  if (
    views.length === 0 ||
    views.some((one) => positions.some((p) => criterionHoldsIn(items[p - 1], element, one, target)))
  ) {
    return undefined;
  }
  const criteria = positions.map((p) => criterionNameAt(items, p));
  const names = criteria.map(criterionLabel).join(", ");
  // A record of the core of a variant-independent requirement counts in the variants that hold it too.
  const where =
    views.some((one) => one.kind === "variant") && view.kind === "core"
      ? "the core or any variant that holds it"
      : viewText(context, view);
  return {
    criteria,
    why: `names only acceptance criteria that do not hold in ${where} (${names}), so a record for them there would count for none of them`,
  };
};
