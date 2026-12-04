// Acceptance criteria that hold nowhere (SR-261 AK6, D-020): when the workspace is checked, an
// acceptance criterion that holds in no view of its requirement is a warning at the criterion
// (`element.criterion-holds-nowhere`, a hint, also in `hint.list`), and the views the requirement
// stands in where none of its acceptance criteria holds are one info at the requirement
// (`element.criteria-hold-nowhere-in-views`, with `views`). Writes store both cases; they are findings,
// never a refusal.
//
// - Which elements: the sources of the criterion entry index (`criterionEntryIndexOf`) of a type with
//   the meaning `requirement` whose status the metamodel does not mark invalid (a superseded element
//   gets no hint, D-044), with at least one criterion whose validity the holding rule reads
//   (`readValidity` with `criterionEntryTargetFor`). Any other requirement has neither finding: all its
//   criteria hold wherever it holds. A requirement without criteria gets neither (assumption of the
//   PR); so does a criterion without a validity of its own in a requirement that stands in no view
//   (assumption of #2785, option 1).
// - The views of a requirement: those the view rule puts it in (`viewRuleIn`), the core first, then
//   each variant in store order, also one whose status is invalid (its view stays selectable, SR-047
//   AK6), as `criterionViewsOf` lists them.
// - A criterion with an entry that is not accessible here (a repository that is not on this machine
//   or that the workspace file does not list) counts as holding in that variant's view (AK6 sentence 3),
//   so it gets no warning; that view is no view here, so it is not in the info.
// - The restricted check (SR-092) keeps the warning only at a changed requirement and drops the info
//   (`workspace.check`).
// - Cost (N-036): the index is one pass; the view rule index is built only when some requirement has
//   a criterion with a validity the rule reads, and then only the views of those requirements are
//   asked. Not carried over a store change: the views of a requirement change with other elements (an
//   exclusion, a replacement), so the state is built again from the index.
import type { Problem } from "../catalog.js";
import type { Metamodel } from "../metamodel/index.js";
import { metamodelState, typesWithMeaning } from "../metamodel/index.js";
import type { CriterionValidity, ElementRecord, LocatableFinding, ShortIds } from "../model/index.js";
import {
  acceptanceCriteriaKeyOf,
  criteriaItemsOf,
  criterionEntryIndexOf,
  criterionEntryState,
  criterionEntryTargetFor,
  criterionValidity,
  elementLabel,
  elementStoreState,
  invalidStatuses,
  locateFindings,
  shortIdState,
} from "../model/index.js";
import type { ElementStore } from "../model/index.js";
import type { Workspace } from "../runtime/workspace.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import type { View, ViewRuleIndex } from "../variants/index.js";
import { variantsOf, viewRuleIn, viewRuleIndexOf } from "../variants/index.js";
import type { WorkspaceLayout } from "../workspace/index.js";
import { workspaceLayoutState } from "../workspace/index.js";
import type { ReadValidity } from "./criteria.js";
import { criterionNameAt, holdsBy, readValidity } from "./criteria.js";

/** What the findings read. */
export interface CriterionHoldingContext {
  readonly workspace: Workspace;
  readonly layout: Pick<WorkspaceLayout, "repositories">;
  readonly store: ElementStore;
  readonly metamodel: Metamodel;
  readonly shortIds: ShortIds;
}

/** One requirement's criteria as the holding rule reads them; undefined when none has a validity it reads. */
interface Read {
  readonly key: string;
  readonly items: readonly unknown[];
  readonly reads: readonly (ReadValidity | undefined)[];
}

/** What every element of one call reads alike: computed once (N-036). */
interface Scope {
  readonly context: CriterionHoldingContext;
  readonly key: string | undefined;
  /** The names of the types with the meaning `requirement`, by key. */
  readonly requirements: ReadonlyMap<string, string>;
  readonly invalid: ReadonlySet<string>;
  readonly targetOf: ReturnType<typeof criterionEntryTargetFor>;
}

const scopeOf = (context: CriterionHoldingContext): Scope => ({
  context,
  key: acceptanceCriteriaKeyOf(context.metamodel),
  requirements: new Map(typesWithMeaning(context.metamodel, "requirement").map((t) => [t.key, t.name])),
  invalid: new Set(invalidStatuses(context.metamodel).keys()),
  targetOf: criterionEntryTargetFor(context),
});

/** The criteria of `element` as the findings read them (see the file comment). */
const readOf = (scope: Scope, element: ElementRecord): Read | undefined => {
  const { key } = scope;
  if (
    key === undefined ||
    !scope.requirements.has(element.type) ||
    scope.invalid.has(String(element.data["status"]))
  ) {
    return undefined;
  }
  const items = criteriaItemsOf(element.data, key);
  const target = scope.targetOf(element);
  const reads = items.map((item) => readValidity(item, element, target));
  return reads.every((read) => read === undefined) ? undefined : { key, items, reads };
};

/** Whether the validity of a criterion the holding rule reads names a variant whose entry is not accessible here (AK6 sentence 3). */
const namesRemote = (context: CriterionHoldingContext, element: ElementRecord, item: unknown): boolean =>
  (criterionValidity(item) as CriterionValidity).entries.some((entry) => {
    const state = criterionEntryState(context, element, entry).kind;
    return state === "inaccessible" || state === "unknown-repository";
  });

/** A view a requirement may stand in, with its variant's record for the message. */
interface Candidate {
  readonly view: View;
  readonly variant?: ElementRecord;
}

/** The views of one store a requirement may stand in, and their rules. */
interface Views {
  readonly rules: ViewRuleIndex;
  /** The core, then each variant in store order. */
  readonly all: readonly Candidate[];
}

const viewsIn = (rules: ViewRuleIndex): Views => ({
  rules,
  all: [
    { view: { kind: "core" } },
    ...variantsOf(rules.store, rules.metamodel).map((variant): Candidate => ({
      view: { kind: "variant", variant },
      variant,
    })),
  ],
});

/** The views `element` stands in by the view rule: the core first, then each variant in store order. */
const viewsOf = (views: Views, element: ElementRecord): Candidate[] =>
  views.all.filter(({ view }) => viewRuleIn(views.rules, view).includes(element));

/** How a message names a view: `core`, or the variant's type name and short ID. */
const viewLabel = (context: CriterionHoldingContext, { variant }: Candidate): string =>
  variant === undefined ? "core" : elementLabel(context, variant);

/** The findings of `element` read as `read` with the views `rules` gives (see the file comment). */
const findingsOf = (
  scope: Scope,
  candidates: Views,
  element: ElementRecord,
  read: Read,
): LocatableFinding[] => {
  const { key, items, reads } = read;
  const views = viewsOf(candidates, element);
  const { context } = scope;
  // A requirement type (`readOf`).
  const typeName = scope.requirements.get(element.type) as string;
  const base = { repository: element.repository, file: element.file, elementId: element.id, key };
  const found: LocatableFinding[] = [];
  reads.forEach((one, index) => {
    if (
      one === undefined ||
      views.some(({ view }) => holdsBy(one, view)) ||
      namesRemote(context, element, items[index])
    ) {
      return;
    }
    const { validity: _validity, ...name } = criterionNameAt(items, index + 1);
    const kind = one.only ? "only-in" : "not-in";
    found.push({
      element,
      path: [key, index, kind],
      problem: {
        code: "element.criterion-holds-nowhere",
        severity: "warning",
        message: `Acceptance criterion ${String(index + 1)}${name.key === undefined ? "" : ` (${name.key})`} holds in no view of this ${typeName}: its ${kind} leaves out every view the ${typeName} is in`,
        ...base,
        criteria: [name],
      },
    });
  });
  const none = views.filter(({ view }) => reads.every((one) => !holdsBy(one, view)));
  if (none.length > 0) {
    found.push({
      element,
      path: [key],
      at: "key",
      problem: {
        code: "element.criteria-hold-nowhere-in-views",
        severity: "info",
        message: `No acceptance criterion of this ${typeName} holds in ${none.map((one) => viewLabel(context, one)).join(", ")}`,
        ...base,
        views: none.map(({ variant }) => variant?.id ?? "core"),
      },
    });
  }
  return found;
};

/** The findings of one element shown (`element.get`, the element a write returns); `record` as its file holds it now. */
export const criterionHoldingFindingsOf = (
  context: CriterionHoldingContext,
  record: ElementRecord,
): LocatableFinding[] => {
  const scope = scopeOf(context);
  const read = readOf(scope, record);
  return read === undefined
    ? []
    : findingsOf(
        scope,
        viewsIn(viewRuleIndexOf(context.workspace, context.store, context.metamodel)),
        record,
        read,
      );
};

/**
 * Every finding of SR-261 AK6 with repository, file and line, for `workspace.check` and (the warning)
 * `hint.list`; nothing against a metamodel that is not valid. Built again after every change of the
 * store (see the file comment).
 */
export const criterionHoldingProblemsState = defineWorkspaceState(
  "criterion-holding",
  async (workspace): Promise<readonly Problem[]> => {
    const metamodel = await workspace.get(metamodelState);
    if (!metamodel.valid) {
      return [];
    }
    const layout = await workspace.get(workspaceLayoutState);
    const store = await workspace.get(elementStoreState);
    const shortIds = await workspace.get(shortIdState);
    const context: CriterionHoldingContext = { workspace, layout, store, metamodel, shortIds };
    const scope = scopeOf(context);
    const read = criterionEntryIndexOf(store, metamodel).sources.flatMap((element) => {
      const one = readOf(scope, element);
      return one === undefined ? [] : [{ element, read: one }];
    });
    if (read.length === 0) {
      return [];
    }
    const views = viewsIn(viewRuleIndexOf(workspace, store, metamodel));
    return locateFindings(
      layout,
      read.flatMap(({ element, read: one }) => findingsOf(scope, views, element, one)),
    );
  },
  { dependsOn: [elementStoreState, metamodelState, shortIdState, workspaceLayoutState] },
);
