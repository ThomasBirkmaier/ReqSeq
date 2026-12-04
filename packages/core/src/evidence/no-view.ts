// `evidence.counts-in-no-view` (warning, SR-047 AK5) for `workspace.check`: a verification record that counts in
// no view. Its view is its variant, or the core without one; it counts nowhere when that view does not
// hold its element (`recordOutOfView`: not valid there, excluded or replaced) and, for a record of the
// core of an element of a repository marked `variant-independent`, no variant's view holds it either
// (SR-173 AK1). A record is not reported while another record of the same execution (a JUnit test
// case for several views, SR-093 AK5, SR-029 AK11) counts for the same element, since CI writes the
// core and one variant per test case.
//
// `evidence.criteria-not-applying` (warning, SR-047 AK8): a verification record of the current version
// that counts in a view but names only acceptance criteria that do not hold there, and counts for none
// of them in a variant through SR-173 (`criteriaOutOfView`), so it counts for no criterion. Not while
// another record of the same execution counts for one of them. A criterion the current version does
// not have is `evidence.unknown-criterion` (`match.ts`) and left out here; a record that names only
// such criteria is not checked.
//
// Only a verification record whose element has one copy of a type with the meaning `requirement`, and
// whose variant (when it names one) is one element of a type with the meaning `variant`: the other
// cases have their own findings (`evidence.unknown-element`, `evidence.ambiguous-element`,
// `evidence.kind-mismatch`) or count for no status anyway. A validation counts per element, in no view
// (SR-038 AK4). None while the metamodel is not valid, since the views need the meanings.
import type { Problem } from "../catalog.js";
import { typesWithMeaning } from "../metamodel/index.js";
import type { ElementRecord } from "../model/index.js";
import { criteriaItemsOf, resolveCriterionRefs } from "../model/index.js";
import type { ResolvedView } from "../variants/index.js";
import { variantTypes } from "../variants/index.js";
import type { OutOfView, RecordViewContext } from "./in-variant.js";
import { recordOutOfView } from "./in-variant.js";
import type { CriteriaOutOfView } from "./criteria-out-of-view.js";
import { criteriaOutOfView, viewText } from "./criteria-out-of-view.js";
import { executionOf } from "./holds.js";
import type { EvidenceRecord } from "./record.js";

/** The one copy of `id` in the store, or undefined. */
const onlyCopy = (context: RecordViewContext, id: string): ElementRecord | undefined => {
  const [element, ...others] = context.store.byId.get(id) ?? [];
  return others.length > 0 ? undefined : element;
};

/**
 * A checked record: its element, its view, why it counts nowhere (undefined: it counts), and, where it
 * counts, why it counts for none of the criteria it names (undefined: it counts for one, or is not checked).
 */
interface Checked {
  readonly record: EvidenceRecord;
  readonly element: ElementRecord;
  readonly view: ResolvedView;
  readonly out: OutOfView | undefined;
  readonly criteriaOut: CriteriaOutOfView | undefined;
}

/**
 * The records of the current version of their element that name criteria, and the key of the
 * acceptance criteria (`acceptanceCriteriaKeyOf`); those of an older version are not checked by SR-047 AK8.
 */
export interface CurrentCriteriaRecords {
  readonly records: ReadonlySet<EvidenceRecord>;
  readonly key: string | undefined;
}

/** Why `record` of `element`, counting in a view, counts for none of its criteria (SR-047 AK8), or undefined. */
const criteriaOutOf = (
  context: RecordViewContext,
  record: EvidenceRecord,
  element: ElementRecord,
  view: ResolvedView,
  current: CurrentCriteriaRecords | undefined,
): CriteriaOutOfView | undefined => {
  if (current === undefined || record.criteria === undefined || !current.records.has(record)) {
    return undefined;
  }
  const items = criteriaItemsOf(element.data, current.key);
  const positions = [
    ...new Set(
      resolveCriterionRefs(record.criteria, items, items).flatMap((one) =>
        "position" in one ? [one.position] : [],
      ),
    ),
  ].sort((a, b) => a - b);
  return positions.length === 0 ? undefined : criteriaOutOfView(context, element, view, items, positions);
};

/** The place and target of a finding about `record` of `element`. */
const placeOf = (
  record: EvidenceRecord,
  element: ElementRecord,
): Omit<Problem, "code" | "severity" | "message"> => ({
  ...(record.repository === undefined ? {} : { repository: record.repository }),
  ...(record.file === undefined ? {} : { file: record.file }),
  ...(record.line === undefined ? {} : { line: record.line }),
  targetId: record.element,
  targetRepository: element.repository,
});

/** The finding of one checked record, if any; `counting`: the executions with a record that counts. */
const findingOf = (
  context: RecordViewContext,
  { record, element, view, out, criteriaOut }: Checked,
  counting: { readonly inView: ReadonlySet<string>; readonly forCriteria: ReadonlySet<string> },
): Problem[] => {
  const { shortIds } = context;
  const execution = executionOf(record);
  if (out !== undefined) {
    return counting.inView.has(execution)
      ? []
      : [
          {
            code: "evidence.counts-in-no-view",
            severity: "warning",
            message: `The verification record of ${shortIds.of(element)} for ${viewText(context, view)} counts in no view: ${shortIds.of(element)} ${out.why}`,
            ...placeOf(record, element),
          },
        ];
  }
  return criteriaOut === undefined || counting.forCriteria.has(execution)
    ? []
    : [
        {
          code: "evidence.criteria-not-applying",
          severity: "warning",
          message: `The verification record of ${shortIds.of(element)} for ${viewText(context, view)} counts for no acceptance criterion: ${shortIds.of(element)} ${criteriaOut.why}`,
          ...placeOf(record, element),
          view: view.kind === "core" ? "core" : view.variant.id,
          criteria: [...criteriaOut.criteria],
        },
      ];
};

/** `evidence.counts-in-no-view` and `evidence.criteria-not-applying` of `records`, in their order (see the file comment). */
export const noViewProblems = (
  context: RecordViewContext,
  records: readonly EvidenceRecord[],
  current?: CurrentCriteriaRecords,
): Problem[] => {
  const { metamodel } = context;
  if (!metamodel.valid) {
    return [];
  }
  const requirements = new Set(typesWithMeaning(metamodel, "requirement").map((t) => t.key));
  const variants = variantTypes(metamodel);
  const checked: Checked[] = [];
  for (const record of records) {
    const element = record.kind === "verification" ? onlyCopy(context, record.element) : undefined;
    if (element === undefined || !requirements.has(element.type)) {
      continue;
    }
    const variant = record.variant === undefined ? undefined : onlyCopy(context, record.variant);
    if (record.variant !== undefined && (variant === undefined || !variants.has(variant.type))) {
      continue;
    }
    const view: ResolvedView = variant === undefined ? { kind: "core" } : { kind: "variant", variant };
    const out = recordOutOfView(context, element, view);
    const criteriaOut =
      out === undefined ? criteriaOutOf(context, record, element, view, current) : undefined;
    checked.push({ record, element, view, out, criteriaOut });
  }
  const counts = checked.filter((c) => c.out === undefined);
  const counting = {
    inView: new Set(counts.map((c) => executionOf(c.record))),
    forCriteria: new Set(counts.filter((c) => c.criteriaOut === undefined).map((c) => executionOf(c.record))),
  };
  return checked.flatMap((one) => findingOf(context, one, counting));
};
