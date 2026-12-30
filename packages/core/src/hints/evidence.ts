// Outdated evidence (SR-025 AK4, D-013): an element whose evidence records (Datensätze) of one kind
// and variant all belong to older versions than its current one. The records come from `evidenceRecordsState` of the
// evidence block (ADR-0012): the Markdown records since SR-028 (ThomasBirkmaier/ReqSeq-archive#40), the JUnit records with SR-093
// (ThomasBirkmaier/ReqSeq-archive#105). The check of AK4 is tested at core level with records given through it (decision on ThomasBirkmaier/ReqSeq-archive#127,
// option 1) and end to end on record files (`packages/cli/test/e2e/evidence-records.test.ts`).
//
// - Per element, kind (verification, validation) and variant (none: the core, SR-047) of its records,
//   the evidence is outdated when the status of that kind in that view is `outdated` (SR-025 AK4:
//   „dessen Nachweisstatus im Kern oder in einer Variante veraltet ist (SR-031)“; #201:
//   the hint follows the status). The status is that of
//   evidence/status.ts over the element's records: `verificationStatusOf` with its acceptance
//   criteria, so one criterion with records of older versions only and the others verified is
//   outdated too (SR-031 AK8), and `recordStatusOf` for validation. A newer record of an older
//   version next to one of the current version gives no hint when the status follows the current one.
//   A requirement has no verification status in the view of a variant with an invalid status (SR-047
//   AK6), nor in a view that does not hold it (SR-047 AK3: its own validity, an exclusion, a
//   replacement), so no hint there either (`statusViewsOf`, the views of `verificationOf`). A variant
//   that is not in the store has no such view to ask: its records keep their hint (#2527).
// - The hint names the newest record (by `date`) of an older version (`sameVersion`, so a record of
//   the current version is never named, also an inconclusive one) among the records of the kind that
//   count in the view (`holdsIn`). When none of them is of the current version (`ofVersion`, as the
//   status counts them), the message says the newest record is for an older version; otherwise it
//   names the criteria whose status is outdated (SR-031 AK8), and the record is the newest of those
//   that name one of them or no criterion.
// - For an element whose repository the workspace file marks `variant-independent` (SR-173) the
//   records without variant hold in every variant too (`holdsIn`), as the status pools them: a
//   variant's group is outdated when the pooled status is (spec question #817 Q10, assumption), and
//   its hint names the variant also when the record it names has none. When such an element is not
//   in the core, its records without variant give the hint of each variant that holds it.
// - Problem `evidence.outdated`, severity `warning` (as `relation.outdated`: SR-019 AK2 ends the
//   check with exit code 1 for it), with the record's repository, file and line when it has them,
//   `elementId` with the element's own repository and file (`elementRepository`, `elementFile`:
//   `repository` and `file` are the record's, and a UUID may have several copies, SR-088), the
//   record's version as `storedVersion` and the current one as `currentVersion`, and the view whose
//   status is outdated as `view` (`core` or the variant's UUID, a technical field; SR-026). The message
//   names the variant by its short ID, with its identifier where it has one (`VAR-3c90b0 (VAR-001)`,
//   SR-224 AK3: UUIDs only in the technical fields, #2527), and by its UUID only when the store does
//   not hold it.
//   No hint ID: such a hint is not confirmed, a new record settles it (ADR-0012).
// - Records of elements that are not in the store, or whose current version is unknown, are left
//   out (an unknown element is `evidence.unknown-element` of `evidence/match.ts`, SR-028 AK3).
// - Order: by element in store order, then kind, then variant as the records give them.
import type { Problem } from "../catalog.js";
import type { DataExportCriterionName } from "../generated/types.js";
import type { ElementCriteria, EvidenceRecord } from "../evidence/index.js";
import {
  criterionLabel,
  criterionNameAt,
  elementCriteria,
  olderCriteriaState,
  olderCriteriaWith,
  plainCriteria,
  criterionStatusesOf,
  positionsInView,
  holdsIn,
  evidenceIndexState,
  evidenceRecordsState,
  instantOf,
  ofVersion,
  recordStatusOf,
  verificationStatusOf,
} from "../evidence/index.js";
import type { Metamodel } from "../metamodel/index.js";
import { metamodelState } from "../metamodel/index.js";
import type {
  ElementRecord,
  ElementStore,
  LocatableFinding,
  ShortIds,
  VersionForms,
} from "../model/index.js";
import {
  acceptanceCriteriaKeyOf,
  criteriaItemsOf,
  criterionEntryTargetFor,
  currentFormsOf,
  currentVersionsOf,
  currentVersionsState,
  elementLabel,
  invalidStatuses,
  sameVersion,
  shortIdState,
  NORMAL_FORM,
} from "../model/index.js";
import { settledValue } from "../runtime/settled.js";
import type { View } from "../variants/index.js";
import { variantsOf, viewRuleIn, viewRuleIndexOf, viewRuleIndexState } from "../variants/index.js";
import type { Workspace } from "../runtime/workspace.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import type { WorkspaceLayout } from "../workspace/index.js";
import { variantIndependentOf, workspaceLayoutState } from "../workspace/index.js";

/** The records of one element, kind and variant, in the order the records give them. */
interface RecordGroup {
  readonly kind: EvidenceRecord["kind"];
  readonly variant: string | undefined;
  readonly records: EvidenceRecord[];
}

/** The records of each element by UUID, and their groups by kind and variant in the order the records give them. */
const recordGroups = (
  records: readonly EvidenceRecord[],
): Map<string, { readonly records: EvidenceRecord[]; readonly groups: RecordGroup[] }> => {
  const groups = new Map<string, RecordGroup>();
  const byElement = new Map<string, { records: EvidenceRecord[]; groups: RecordGroup[] }>();
  for (const record of records) {
    const ofElement = byElement.get(record.element) ?? { records: [], groups: [] };
    byElement.set(record.element, ofElement);
    ofElement.records.push(record);
    const key = `${record.element}\n${record.kind}\n${record.variant ?? ""}`;
    const group = groups.get(key);
    if (group === undefined) {
      const created: RecordGroup = { kind: record.kind, variant: record.variant, records: [record] };
      groups.set(key, created);
      ofElement.groups.push(created);
      continue;
    }
    group.records.push(record);
  }
  return byElement;
};

/** The newest of `records` (`date` compared as an instant; the first on a tie), undefined for none. */
const newestOf = (records: readonly EvidenceRecord[]): EvidenceRecord | undefined =>
  records.reduce<EvidenceRecord | undefined>(
    (newest, record) =>
      newest === undefined || instantOf(record.date) > instantOf(newest.date) ? record : newest,
    undefined,
  );

const CORE: View = { kind: "core" };

/** The view of the variant `id` as records name it (undefined: the core), in the repository of `element`. */
const viewNamed = (element: ElementRecord, id: string | undefined): View =>
  id === undefined ? CORE : { kind: "variant", variant: { id, repository: element.repository } };

/** The views in which elements have a verification status (`statusViewsOf`). */
interface StatusViews {
  /** The view of the variant `id` (undefined: the core) when `element` has a status there. */
  readonly viewOf: (element: ElementRecord, id: string | undefined) => View | undefined;
  /** The view of every variant in which `element` has a status, in store order. */
  readonly inVariants: (element: ElementRecord) => readonly (View & { readonly kind: "variant" })[];
}

/**
 * The views in which the elements of `store` have a verification status, as `verificationOf` gives them (see the
 * file comment); a variant the store does not hold has the view its records name (`viewNamed`).
 */
const statusViewsOf = (
  workspace: Workspace,
  { store, metamodel }: { readonly store: ElementStore; readonly metamodel: Metamodel },
): StatusViews => {
  const rules = viewRuleIndexOf(workspace, store, metamodel);
  const invalid = invalidStatuses(metamodel);
  const variants = variantsOf(store, metamodel);
  const holding = (element: ElementRecord, among: readonly ElementRecord[]) =>
    among
      .filter((variant) => !invalid.has(String(variant.data["status"])))
      .map((variant) => ({ kind: "variant", variant }) as const)
      .filter((view) => viewRuleIn(rules, view).includes(element));
  return {
    viewOf: (element, id) => {
      if (id === undefined) {
        return viewRuleIn(rules, CORE).includes(element) ? CORE : undefined;
      }
      const known = variants.filter((variant) => variant.id === id);
      return known.length === 0 ? viewNamed(element, id) : holding(element, known)[0];
    },
    inVariants: (element) => holding(element, variants),
  };
};

/**
 * How the message names a variant by its UUID: by the short ID of its first element in store order,
 * with its identifier where it has one, as `namesOf` names it; the UUID when the store
 * does not hold it.
 */
export const variantLabelOf =
  (store: Pick<ElementStore, "byId">, shortIds: ShortIds): ((id: string) => string) =>
  (id) => {
    const variant = store.byId.get(id)?.[0];
    if (variant === undefined) {
      return id;
    }
    // As `shownId` of graph/words.ts, a higher layer (docs/architecture/README.md section 5).
    const identifier = shortIds.identifierOf(variant)?.trim() ?? "";
    return identifier === "" ? shortIds.of(variant) : `${shortIds.of(variant)} (${identifier})`;
  };

/**
 * The message of an outdated status in the view of `inVariant` (the core: undefined; the variant as
 * the message names it, `variantLabelOf`) named by `record`: with `criteria` (the view has a record
 * of the current version) the criteria whose status is outdated (SR-031 AK8), else that the newest
 * record is for an older version.
 */
const messageOf = (
  record: EvidenceRecord,
  label: string,
  inVariant: string | undefined,
  criteria: readonly string[] | undefined,
): string => {
  const variant = inVariant === undefined ? "" : ` for variant ${inVariant}`;
  return criteria === undefined
    ? `The newest ${record.kind} record of ${label}${variant}, from ${record.date}, is for an older version`
    : `The ${record.kind} of ${label}${variant} is outdated: ${criteria.join(", ")} only ${criteria.length === 1 ? "has" : "have"} records of older versions, the newest from ${record.date}`;
};

/**
 * The `evidence.outdated` problem of `element` named by its newest older `record` in the view of
 * `variant` (the core: undefined; named in the message by `variantLabel`), with the outdated criteria `names` when the view has a record of
 * the current `version` (`messageOf`).
 */
const outdatedProblem = (
  record: EvidenceRecord,
  element: ElementRecord,
  label: string,
  variant: string | undefined,
  variantLabel: (id: string) => string,
  version: VersionForms,
  { names }: { readonly names: readonly DataExportCriterionName[] | undefined },
): Problem => ({
  code: "evidence.outdated",
  severity: "warning",
  message: messageOf(
    record,
    label,
    variant === undefined ? undefined : variantLabel(variant),
    names?.map(criterionLabel),
  ),
  ...(record.repository === undefined ? {} : { repository: record.repository }),
  ...(record.file === undefined ? {} : { file: record.file }),
  ...(record.line === undefined ? {} : { line: record.line }),
  elementId: element.id,
  elementRepository: element.repository,
  elementFile: element.file,
  view: variant ?? "core",
  storedVersion: record.version,
  currentVersion: version[NORMAL_FORM],
  ...(names === undefined || names.length === 0 ? {} : { criteria: [...names] }),
});

/** What one hint is about: a kind of record in a view. */
interface Asked extends Pick<RecordGroup, "kind" | "variant"> {
  readonly view: View;
}

/**
 * What the record groups of `element` ask: each its view, a verification group only one that gives the element a
 * status. The records without variant of an element of a marked repository (`pooled`, SR-173) that is not in the
 * core count in every variant that holds it, so they ask about those variants without records of their own.
 */
const askedOf = (
  groups: readonly RecordGroup[],
  element: ElementRecord,
  pooled: boolean,
  views: StatusViews | undefined,
): readonly Asked[] =>
  groups.flatMap(({ kind, variant }): readonly Asked[] => {
    if (kind !== "verification" || views === undefined) {
      return [{ kind, variant, view: viewNamed(element, variant) }];
    }
    const view = views.viewOf(element, variant);
    if (view !== undefined) {
      return [{ kind, variant, view }];
    }
    return variant === undefined && pooled
      ? views
          .inVariants(element)
          .filter((v) => !groups.some((g) => g.kind === kind && g.variant === v.variant.id))
          .map((v) => ({ kind, variant: v.variant.id, view: v }))
      : [];
  });

/**
 * The outdated evidence of `elements` (SR-025 AK4): for each element in the given order, per kind
 * and variant of its records whose status in that view is `outdated` against the version `currentOf`
 * gives for that element (each copy of a UUID against its own, SR-088), the newest record of the
 * group of an older version. `independent` names the elements whose repository is marked
 * `variant-independent` (SR-173), `criteriaOf` gives an element's acceptance criteria (SR-031 AK5
 * to AK8, AK11, AK12; none without), `variantLabel` names a variant by its UUID in the message
 * (`variantLabelOf`; the UUID itself without), `views` gives the views in which an element
 * has a verification status (`statusViewsOf`; every view its records name without).
 */
export const outdatedEvidenceFindings = (
  elements: readonly ElementRecord[],
  records: readonly EvidenceRecord[],
  currentOf: (element: ElementRecord) => VersionForms | undefined,
  label: (element: ElementRecord) => string,
  independent: (element: ElementRecord) => boolean,
  criteriaOf: (element: ElementRecord) => ElementCriteria = () => plainCriteria(0),
  variantLabel: (id: string) => string = (id) => id,
  views?: StatusViews,
): Problem[] => {
  const byElement = recordGroups(records);
  const problems: Problem[] = [];
  for (const element of elements) {
    const version = currentOf(element);
    const own = byElement.get(element.id);
    if (version === undefined || own === undefined) {
      continue;
    }
    const pooled = independent(element);
    const criteriaOfElement = criteriaOf(element);
    for (const group of askedOf(own.groups, element, pooled, views)) {
      const { view } = group;
      const status =
        group.kind === "verification"
          ? verificationStatusOf(own.records, version, view, pooled, criteriaOfElement)
          : recordStatusOf(own.records, group.kind, version, view, pooled);
      if (status !== "outdated") {
        continue;
      }
      // The records that count in the view: of a verification record, only one that counts for a
      // criterion that holds there (SR-031 AK14, AK15).
      const inView = criteriaOfElement.inView(view);
      const positions = (r: EvidenceRecord) =>
        group.kind === "verification" ? positionsInView(r, version, criteriaOfElement, inView) : undefined;
      const counted = own.records.filter(
        (r) => r.kind === group.kind && holdsIn(r, view, pooled) && positions(r) !== null,
      );
      // With a record of the current version the status is outdated by its criteria (SR-031 AK8).
      const criteria =
        counted.some((r) => ofVersion(r, group.kind, version)) &&
        (criteriaOfElement.count === 0 || inView.count > 0)
          ? criterionStatusesOf(own.records, version, view, pooled, criteriaOfElement).flatMap((s, i) =>
              s === "outdated" ? [i + 1] : [],
            )
          : undefined;
      const record = newestOf(
        counted.filter(
          (r) =>
            !sameVersion(r.version, version) &&
            (criteria === undefined || (positions(r)?.some((n) => criteria.includes(n)) ?? true)),
        ),
      );
      // None only when every counted record is of the current version but none decides (a
      // verification record that is inconclusive, which the record format refuses): nothing to name.
      if (record === undefined) {
        continue;
      }
      problems.push(
        outdatedProblem(record, element, label(element), group.variant, variantLabel, version, {
          // The criteria named with number, key and text (SR-205 AK2); the message names them by label.
          names: criteria?.map((n) => criterionNameAt(criteriaOfElement.items, n)),
        }),
      );
    }
  }
  return problems;
};

/** Every outdated evidence of the workspace (SR-025 AK4) for `workspace.check`; nothing against an invalid metamodel. */
export const outdatedEvidenceProblemsState = defineWorkspaceState(
  "outdated-evidence",
  async (workspace): Promise<readonly Problem[]> => {
    const metamodel = await workspace.get(metamodelState);
    const records = await workspace.get(evidenceRecordsState);
    // Nothing to compare (stage 2 has no records): the versions are not built for it.
    if (!metamodel.valid || records.length === 0) {
      return [];
    }
    const versions = await workspace.get(currentVersionsState);
    const shortIds: ShortIds = await workspace.get(shortIdState);
    const marked = variantIndependentOf(await workspace.get(workspaceLayoutState));
    const criteriaKey = acceptanceCriteriaKeyOf(metamodel);
    const older = await workspace.get(olderCriteriaState);
    const layout = await workspace.get(workspaceLayoutState);
    const targetOf = criterionEntryTargetFor({ layout, store: versions.store, metamodel });
    return outdatedEvidenceFindings(
      versions.store.elements,
      records,
      (element) => currentFormsOf(versions, element),
      (element) => elementLabel({ metamodel, shortIds }, element),
      (element) => marked.has(element.repository),
      (element) =>
        elementCriteria(
          element.id,
          criteriaItemsOf(element.data, criteriaKey),
          older,
          element,
          targetOf(element),
        ),
      variantLabelOf(versions.store, shortIds),
      statusViewsOf(workspace, { store: versions.store, metamodel }),
    );
  },
  {
    dependsOn: [
      evidenceRecordsState,
      metamodelState,
      shortIdState,
      currentVersionsState,
      workspaceLayoutState,
      olderCriteriaState,
      viewRuleIndexState,
    ],
  },
);

/** What the outdated evidence of one element reads: the states `element.get` works on. */
export interface ElementEvidenceContext {
  readonly workspace: Workspace;
  readonly layout: WorkspaceLayout;
  readonly metamodel: Metamodel;
  readonly store: ElementStore;
  readonly shortIds: ShortIds;
  /** The versions of the element as written or planned (`ShowContext`). */
  readonly written?: { readonly forms: VersionForms | undefined };
}

/**
 * The hints `evidence.outdated` of one element shown (SR-026 AK3), as
 * `outdatedEvidenceProblemsState` has them: from that state when its build has ended
 * (`settledValue`), else from the records and the current version of this element alone
 * (`currentVersionsOf`; ADR-0008). Its records are those of its UUID in the evidence index
 * (`byElement`), put back into the order of `evidenceRecordsState` (`positionOf`), so a tie of dates
 * picks the same record as the state, and no other element's records are looked at (ThomasBirkmaier/ReqSeq-archive#698: grouping
 * every record of the workspace cost about 170 ms per open at N-036). Called only against a valid
 * metamodel (`getElement`, the write path). `element.get` builds the index anyway for the
 * verification status; `element.update` and `element.create` (`model/write.ts`) build it for this
 * hint alone when it is not built (about 0.28 s at N-036 after `evidence.record` reset it, where the
 * grouping cost about 0.17 s), until the index is carried over a new record (ThomasBirkmaier/ReqSeq-archive#698 PR D, ThomasBirkmaier/ReqSeq-archive#713).
 * `element` may be the element as its file holds it now; it is looked up in the store by
 * repository and file. Each problem keeps the line in its record file. For two copies of one UUID
 * (SR-088) each copy is compared with its own version, here as in the state (#201). For an element
 * just written or planned (`written`) neither the state nor the store has it yet: its own criteria
 * and versions count, and the version it had until now is an older one (SR-246 AK3).
 */
export const elementEvidenceFindings = async (
  context: ElementEvidenceContext,
  element: ElementRecord,
): Promise<LocatableFinding[]> => {
  const { workspace, layout, metamodel, store, shortIds, written } = context;
  const own = (p: Problem): boolean =>
    p.elementId === element.id &&
    p.elementRepository === element.repository &&
    p.elementFile === element.file;
  const toFinding = (problem: Problem): LocatableFinding => ({ element, path: [], at: "line", problem });
  const kept =
    written === undefined ? await settledValue(workspace.peek(outdatedEvidenceProblemsState)) : undefined;
  if (kept !== undefined) {
    return kept.filter(own).map(toFinding);
  }
  // None for an element the store does not hold yet (one just created).
  const record = (store.byId.get(element.id) ?? []).find(
    (r) => r.repository === element.repository && r.file === element.file,
  );
  if (record === undefined) {
    return [];
  }
  const index = await workspace.get(evidenceIndexState);
  const ofElement = index.byElement.get(element.id);
  if (ofElement === undefined) {
    return [];
  }
  const records = [...ofElement].sort((a, b) => index.positionOf(a) - index.positionOf(b));
  const versions =
    written === undefined
      ? { store, layout, metamodel, byRecord: await currentVersionsOf(workspace, [record]) }
      : undefined;
  const criteriaKey = acceptanceCriteriaKeyOf(metamodel);
  const older =
    written === undefined
      ? await workspace.get(olderCriteriaState)
      : await olderCriteriaWith(workspace, context, records, element, written.forms);
  return outdatedEvidenceFindings(
    [written === undefined ? record : element],
    records,
    (r) => (versions === undefined ? written?.forms : currentFormsOf(versions, r)),
    (r) => elementLabel({ metamodel, shortIds }, r),
    (r) => variantIndependentOf(layout).has(r.repository),
    (r) =>
      elementCriteria(
        r.id,
        criteriaItemsOf(r.data, criteriaKey),
        older,
        r,
        criterionEntryTargetFor({ layout, store, metamodel })(r),
      ),
    variantLabelOf(store, shortIds),
    statusViewsOf(workspace, context),
  ).map(toFinding);
};
