// The verification status (SR-031, SR-034) and the validation status (SR-038) of a workspace's
// elements (ADR-0012 "Status rules"), as evidence.status, element.get, element.resolve and the filter
// (`query/evidence.ts`) show them: one memoised workspace state (`verificationState`) with the
// status source (`status.ts`), the variants, the child rules of the trace block and the evaluator
// (`indirect.ts`), so all of them give the same status by construction (SR-080 AK2). The validation
// status needs no walk: one pass over the element's own records (`validate`), never inherited.
//
// Current versions are read lazily and kept for the life of the state: `prepare` walks down from the
// elements shown through their counted children, down to the children with an own record in every
// view they apply in, and reads the versions of those with records that are not known yet, in one
// batch (`currentVersionsOf` with `build: false`: the kept versions of the whole store when they are
// built, else their files only, also when they are a large share of the store: building the whole
// store's would double the first open after the start, #1662; only after a metamodel change it is
// built, to learn the versions again, #755). A page or a leaf reads only what it needs; a repeated
// element.get of the same parent reads nothing (plan review B1, SR-082 AK3). A new state (a reset)
// reads its batch again unless another command built the versions of the whole store. Below an
// element marked emergent nothing is walked (SR-035). The walk
// is iterative, so a deep chain cannot overflow the stack.
// With `own`, `prepare` also reads the versions of the elements themselves that have validation
// records; the walk below them stays on verification. The element shown is measured against the
// version it is shown with (`Shown`), which is never kept. Children are measured against the versions
// of the store as read: a change made outside ReqSeq shows once the watcher's batch carries the state
// over (the changed elements, those that embed images or had no version, and their ancestors are
// read and computed again; `carriedStatus`) or resets it.
// The views are those of the view rule of the store (`ruleScope`, `variants/view-rule.ts`): a
// requirement has no entry for a variant that excludes or replaces it (SR-047 AK3), and a parent
// counts no such child there (SR-043 AK7). A change of a rule item (a `replaces` added or removed, or
// the validity of its source changed) moves the core requirements it names in or out of a view, so
// the carry takes them, with their ancestors, as affected. A change of the workspace file (the mark
// `variant-independent`, SR-173, which the status source takes from the layout) resets the state.
// The state never reads or changes the element's `status` beyond the invalid flag (D-030).
import type { DataExportCriterionName, DataExportElement } from "../generated/types.js";
import type { Metamodel } from "../metamodel/index.js";
import { metamodelState } from "../metamodel/index.js";
import type {
  CurrentVersion,
  ElementRecord,
  VersionForms,
  ElementStore,
  IncomingIndex,
  StoreUpdate,
} from "../model/index.js";
import {
  CARRY_LIMIT,
  LayeredMap,
  carryStoreUpdate,
  criterionEntryTargetFor,
  currentVersionsOf,
  elementStoreState,
  formsOfEntry,
  storedForms,
  hasId,
  incomingFor,
  incomingIn,
  incomingState,
} from "../model/index.js";
import type { StateChange, Workspace } from "../runtime/workspace.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import { derivationKinds } from "../trace/index.js";
import type { View, ViewRuleIndex } from "../variants/index.js";
import {
  ruleTargetsOf,
  variantsOf,
  viewRuleIndexIn,
  viewRuleIndexOf,
  viewRuleIndexState,
} from "../variants/index.js";
import type { WorkspaceLayout } from "../workspace/index.js";
import { variantIndependentOf, workspaceLayoutState } from "../workspace/index.js";
import type { EvidenceIndex } from "./by-element.js";
import { evidenceIndexState } from "./by-element.js";
import type { ChildRules, Shown, VerificationEvaluator, VerificationResult, ViewScope } from "./indirect.js";
import {
  carriedEvaluator,
  childRulesOf,
  hasOwnRecordIn,
  nodeKey,
  ruleScope,
  verificationEvaluator,
} from "./indirect.js";
import type { EvidenceRecord } from "./record.js";
import type { OlderCriteria } from "./criteria.js";
import { changedOlderIds, olderCriteriaState, olderCriteriaWith } from "./older-criteria.js";
import { evidenceRecordsState, insertionOf } from "./state.js";
import type {
  CriteriaCount,
  RecordVerificationStatus,
  StatusSource,
  Validation,
  VerificationEntries,
} from "./status.js";
import {
  criterionStatusesOf,
  hasValidationRecord,
  hasValidationStatus,
  statusSource,
  validatesType,
  validationOf,
} from "./status.js";

/**
 * The verification entries of `element` (`$defs/element` `verification`): the core and each variant
 * it applies in, in that order, with its status there and the children that are missing (SR-034);
 * none for a variant with an invalid status (SR-047 AK6); undefined for an element that is no
 * requirement. `shown`: see `VerificationEvaluator`.
 */
export const verificationOf = (
  status: Pick<WorkspaceStatus, "source" | "holders" | "evaluate">,
  element: ElementRecord,
  shown?: Shown,
): VerificationEntries | undefined => {
  if (!status.source.requirements.has(element.type)) {
    return undefined;
  }
  const criteria = status.source.criteriaOf(element);
  return status.holders.flatMap(({ view, invalid }) => {
    const result = invalid ? undefined : status.evaluate(element, view, shown);
    if (result === undefined) {
      return [];
    }
    return [
      entryOf(view.kind === "core" ? "core" : view.variant.id, result, criteria.inView(view).notApplying),
    ];
  });
};

/** The status of each acceptance criterion of an element in one view (`criterionStatusesByView`). */
export interface ViewCriterionStatuses {
  /** `core`, or the UUID of the variant, as in `verification`. */
  readonly view: string;
  /** Criterion n at position n - 1; undefined where it does not hold in the view (SR-031 AK16). */
  readonly statuses: readonly (RecordVerificationStatus | undefined)[];
}

/**
 * The views the acceptance criterion at `position` (from 1) of `element` holds in (D-020, SR-261 AK2),
 * each `core` or a variant's UUID: of the views the element is in by the view rule (the core first,
 * then each variant in store order, also one whose status the metamodel marks invalid, whose view
 * stays selectable, SR-047 AK6), those its own validity leaves in. The views are read once per call.
 */
export const criterionViewsOf = (
  status: Pick<WorkspaceStatus, "source" | "holders">,
  element: ElementRecord,
): ((position: number) => string[]) => {
  const criteria = status.source.criteriaOf(element);
  const views = status.holders
    .filter(({ includes }) => includes(element))
    .map(({ view }) => ({
      id: view.kind === "core" ? "core" : view.variant.id,
      holding: criteria.inView(view).holding,
    }));
  return (position) =>
    views.flatMap(({ id, holding }) => (holding === undefined || holding[position - 1] === true ? [id] : []));
};

/**
 * The status of each acceptance criterion of `element` in each view of `verificationOf` (the core and
 * each variant it applies in, none whose status is invalid), from its own records measured against
 * `current` (`criterionStatusesOf`, SR-031; the rule of the rows of `evidence.list`'s `display`); a
 * criterion without record is open, also when children decide the status of the element (SR-034).
 * Undefined for an element that is no requirement or has no acceptance criteria.
 */
export const criterionStatusesByView = (
  status: Pick<WorkspaceStatus, "source" | "holders">,
  element: ElementRecord,
  current: VersionForms | undefined,
): ViewCriterionStatuses[] | undefined => {
  const { source } = status;
  const criteria = source.criteriaOf(element);
  if (!source.requirements.has(element.type) || criteria.count === 0) {
    return undefined;
  }
  const records = source.recordsOf(element.id);
  const independent = source.independent(element);
  return status.holders
    .filter((holder) => !holder.invalid && holder.includes(element))
    .map(({ view }) => ({
      view: view.kind === "core" ? "core" : view.variant.id,
      statuses: criterionStatusesOf(records, current, view, independent, criteria),
    }));
};

/**
 * The verification entry of a view (`$defs/verificationEntry`) from an evaluation: the status, the
 * children that are missing (SR-034) and the criteria counted from own records (SR-031 AK5).
 */
export const entryOf = (
  view: string,
  result: VerificationResult,
  notApplying?: readonly DataExportCriterionName[],
): VerificationEntries[number] => {
  const { missingChildren, criteria } = result;
  return {
    view,
    status: result.status,
    ...(missingChildren === undefined ? {} : { missingChildren: [...missingChildren] }),
    ...(criteria === undefined ? {} : { criteria: criteriaEntry(criteria) }),
    ...(notApplying === undefined ? {} : { notApplying: [...notApplying] }),
  };
};

/**
 * The criteria of `element` that do not hold in `view` by their own validity (SR-031 AK16), for its
 * entry there whatever decides its status (own records or children); undefined when all hold.
 */
export const notApplyingIn = (
  source: Pick<StatusSource, "criteriaOf">,
  element: ElementRecord,
  view: View,
): readonly DataExportCriterionName[] | undefined => source.criteriaOf(element).inView(view).notApplying;

/** `criteria` of a verification entry, a copy of the count. */
export const criteriaEntry = ({ verified, total, notVerified }: CriteriaCount): CriteriaCount => ({
  verified,
  total,
  ...(notVerified === undefined ? {} : { notVerified: [...notVerified] }),
});

/** A view of a status with what it holds (the view rule of the status's store, `ruleScope`). */
export interface ViewHolder {
  readonly view: View;
  readonly includes: (element: ElementRecord) => boolean;
  /**
   * The view is that of a variant whose status the metamodel marks invalid (D-044): it gets no entry
   * where the status of every view is shown (SR-047 AK6), but stays selectable, and a baseline over
   * it keeps its rows (SR-094 AK5).
   */
  readonly invalid: boolean;
}

/**
 * The verification status of a workspace's elements (`verificationState`): the status source, the
 * variants, the evaluator of SR-031 and SR-034, and the current versions it needs, read lazily.
 */
export interface WorkspaceStatus {
  readonly source: StatusSource;
  /** The variants of the workspace in store order (`variantsOf`). */
  readonly variants: readonly ElementRecord[];
  /**
   * The views, the core first, then each variant in store order, with what each holds: the views of
   * `verificationOf` and of a baseline's evidence (SR-094), so both give the same rows (SR-080).
   */
  readonly holders: readonly ViewHolder[];
  /**
   * Reads the current versions that the status of `elements` needs and that were not read before:
   * those of the counted children below them, down to the children with an own record in every view
   * they apply in, and with `own` those of `elements` too. One batch per call; call it before
   * `evaluate` asks about these elements.
   */
  readonly prepare: (
    elements: readonly ElementRecord[],
    options?: { readonly own?: boolean },
  ) => Promise<void>;
  readonly evaluate: VerificationEvaluator;
  /**
   * The validation status of `element` (SR-038): for a need, and for a requirement with a counted
   * validation record; undefined otherwise (AK5). Measured against `shown.current`
   * when given (also when that is undefined, ThomasBirkmaier/ReqSeq-archive#276), else against the version read by `prepare`
   * (`own`); `shown` is never kept. `inconclusive` comes with its reason (SR-172 AK2).
   */
  readonly validate: (element: ElementRecord, shown?: Shown) => Validation | undefined;
  /** How many batches of current versions were read so far (tests and measurements, B1 of the plan review). */
  readonly versionBatches: () => number;
}

/** Reads the current versions of some elements (`currentVersionsOf`). */
export type VersionReader = (
  records: readonly ElementRecord[],
) => Promise<ReadonlyMap<ElementRecord, CurrentVersion>>;

/**
 * The verification status of `source` with the variants, the child rules (undefined: no element has
 * children) and a reader of current versions. The versions read are kept for its life, so build one
 * per state of store, metamodel and records (`verificationState`). `scope` gives the views
 * (`ruleScope`).
 */
export const workspaceStatusOf = (
  source: StatusSource,
  variants: readonly ElementRecord[],
  children: ChildRules | undefined,
  read: VersionReader,
  scope: ViewScope,
): WorkspaceStatus =>
  statusWith(source, variants, children, read, scope, freshCaches(), freshEvaluator(source, children, scope));

/** The caches of a status that has read and walked nothing yet. */
const freshCaches = (): StatusCaches => ({
  versions: new LayeredMap(),
  walked: new LayeredMap(),
  volatile: new Set(),
  batches: 0,
});

/** Builds the evaluator of a status over its versions (`currentOf`). */
type EvaluatorOf = (currentOf: (element: ElementRecord) => VersionForms | undefined) => VerificationEvaluator;

/** A new evaluator of `source` with `children` and `scope`. */
const freshEvaluator =
  (source: StatusSource, children: ChildRules | undefined, scope: ViewScope): EvaluatorOf =>
  (currentOf) =>
    verificationEvaluator(source, children, currentOf, scope);

/** What a status has read and walked (`workspaceStatusOf`), to start a status carried over a store change. */
interface StatusCaches {
  /**
   * The current versions read, by record (none for a record whose read gave none); forked over a
   * store change (`LayeredMap`, #215).
   */
  readonly versions: LayeredMap<ElementRecord, VersionForms | undefined>;
  /** Elements whose children were walked by an earlier `prepare`, by repository and UUID (`nodeKey`). */
  readonly walked: LayeredMap<string, true>;
  /**
   * The records read whose version may change while their file does not: one that embeds images
   * (the watcher does not report images, ADR-0008) or one whose read gave no version.
   */
  readonly volatile: Set<ElementRecord>;
  /** The batches read before (`versionBatches` goes on counting). */
  readonly batches: number;
}

/**
 * A status with its caches, so that `verificationState` can carry it (`carriedStatus`). It holds no
 * reference to the status it was carried from, so a chain of saves keeps only the newest.
 */
export interface KeptStatus extends WorkspaceStatus {
  readonly children: ChildRules | undefined;
  readonly caches: StatusCaches;
}

const statusWith = (
  source: StatusSource,
  variants: readonly ElementRecord[],
  children: ChildRules | undefined,
  read: VersionReader,
  scope: ViewScope,
  caches: StatusCaches,
  evaluatorOf: EvaluatorOf,
): KeptStatus => {
  const { versions, walked, volatile } = caches;
  const hasRecords = (element: ElementRecord): boolean =>
    source.recordsOf(element.id).some((r) => r.kind === "verification");
  /** A requirement with verification records, or a need or requirement with a counted validation record (SR-038 AK5). */
  const hasOwnStatusRecords = (element: ElementRecord): boolean =>
    (source.requirements.has(element.type) && hasRecords(element)) ||
    (validatesType(source, element.type) && hasValidationRecord(source.recordsOf(element.id)));
  // Below an element with an own record in every view it applies in, or one marked emergent (SR-035),
  // its children decide nothing.
  const holderOf = (view: View, invalid: boolean): ViewHolder => ({
    view,
    includes: scope.includesIn(view),
    invalid,
  });
  const holders = [
    holderOf({ kind: "core" }, false),
    ...variants.map((variant) =>
      holderOf({ kind: "variant", variant }, source.invalid.has(String(variant.data["status"]))),
    ),
  ];
  const decidedByChildren = (element: ElementRecord): boolean =>
    !source.emergent(element) &&
    holders.some(({ view, includes }) => includes(element) && !hasOwnRecordIn(source, element, view));
  let { batches } = caches;

  /**
   * The elements below `elements` whose version is needed and not known, and the elements walked
   * for that (see `prepare`); with `own` `elements` themselves too.
   */
  const needed = (elements: readonly ElementRecord[], own: boolean) => {
    const wanted = new Set<ElementRecord>();
    const want = (element: ElementRecord): void => {
      if (!versions.has(element) && hasRecords(element)) {
        wanted.add(element);
      }
    };
    if (own) {
      // Their own versions: requirements with verification records, needs and requirements with a
      // counted validation record (SR-038, AK5). The walk below stays on verification (S4 of the SR-038 plan review).
      for (const element of elements) {
        if (!versions.has(element) && hasOwnStatusRecords(element)) {
          wanted.add(element);
        }
      }
    }
    const stack = elements.filter((e) => source.requirements.has(e.type));
    const done = new Set<string>();
    for (let element = stack.pop(); element !== undefined; element = stack.pop()) {
      const key = nodeKey(element);
      if (children === undefined || walked.has(key) || done.has(key) || !decidedByChildren(element)) {
        continue;
      }
      done.add(key);
      for (const child of children.childrenOf(element)) {
        if (source.requirements.has(child.type) && children.counts(child)) {
          want(child);
          stack.push(child);
        }
      }
    }
    return { wanted, done };
  };

  const fill = async (elements: readonly ElementRecord[], own: boolean): Promise<void> => {
    const { wanted, done } = needed(elements, own);
    if (wanted.size > 0) {
      batches += 1;
      const found = await read([...wanted]);
      for (const element of wanted) {
        const entry = found.get(element);
        versions.set(element, formsOfEntry(entry));
        if (entry?.kind !== "version" || entry.images.length > 0) {
          volatile.add(element);
        }
      }
    }
    // Only once the versions are in: a failed read walks again next time.
    for (const key of done) {
      walked.set(key, true);
    }
  };

  // One `prepare` at a time, so a second never evaluates before the versions of the first are in.
  let queue: Promise<void> = Promise.resolve();
  return {
    source,
    variants,
    holders,
    children,
    caches: {
      versions,
      walked,
      volatile,
      get batches() {
        return batches;
      },
    },
    prepare: (elements, options = {}) => {
      const run = queue.then(() => fill(elements, options.own === true));
      queue = run.catch(() => undefined);
      return run;
    },
    evaluate: evaluatorOf((element) => versions.get(element)),
    validate: (element, shown) => {
      const records = source.recordsOf(element.id);
      if (!hasValidationStatus(source, element, records)) {
        return undefined;
      }
      return validationOf(records, shown === undefined ? versions.get(element) : shown.current);
    },
    versionBatches: () => batches,
  };
};

/** What the verification status of one store is built from (`verificationState`). */
export interface StatusInputs {
  readonly metamodel: Metamodel;
  readonly layout: WorkspaceLayout;
  readonly store: ElementStore;
  /** The records; none while the metamodel is not valid. */
  readonly index: EvidenceIndex | undefined;
  /** The incoming relation index of `store`, for the children; none while the metamodel is not valid. */
  readonly incoming: IncomingIndex | undefined;
  /** The view rule index of `store` (`viewRuleIndexOf`), for the views. */
  readonly rules: ViewRuleIndex;
  /** The criteria of older versions the records name (`olderCriteriaState`, SR-031 AK11). */
  readonly older: OlderCriteria;
}

/** The status of `verificationState`: one built from `inputs`, which a store change can carry. */
export interface StateStatus extends KeptStatus {
  readonly inputs: StatusInputs;
}

/**
 * The status source of `inputs`: its records and the criteria of older versions, with the holding
 * rule reading the criterion validities against its store and layout (`criterionEntryTargetFor`,
 * SR-261 AK4). Every status of this file takes its source from here.
 */
const sourceOfInputs = (inputs: StatusInputs): StatusSource =>
  statusSource(
    inputs.metamodel,
    inputs.index,
    variantIndependentOf(inputs.layout),
    inputs.older,
    criterionEntryTargetFor(inputs),
  );

const statusOfInputs = (inputs: StatusInputs, read: VersionReader): StateStatus => {
  const { metamodel, layout, store, incoming } = inputs;
  const children = incoming === undefined ? undefined : childRulesOf({ layout, metamodel, store, incoming });
  const source = sourceOfInputs(inputs);
  const scope = ruleScope(inputs.rules);
  const status = statusWith(
    source,
    variantsOf(store, metamodel),
    children,
    read,
    scope,
    freshCaches(),
    freshEvaluator(source, children, scope),
  );
  return { ...status, inputs };
};

/**
 * The records of `store` under the UUIDs `ids` and the records whose derivation relations name them,
 * recursively: everything whose status may depend on them, as far as `store` tells. A relation item
 * counts for every record of its UUID, in every repository, so this holds the derivation parents
 * the trace block resolves (`parentsOf`, `childrenOf`), and possibly more.
 */
const upwardsFrom = (
  store: ElementStore,
  starts: Iterable<ElementRecord>,
  keys: readonly string[],
  into: Set<string>,
): void => {
  const seen = new Set<ElementRecord>();
  const stack = [...starts];
  for (let record = stack.pop(); record !== undefined; record = stack.pop()) {
    if (seen.has(record)) {
      continue;
    }
    seen.add(record);
    into.add(nodeKey(record));
    for (const key of keys) {
      const value: unknown = record.data[key];
      if (!Array.isArray(value)) {
        continue;
      }
      for (const item of value as readonly unknown[]) {
        if (hasId(item)) {
          stack.push(...(store.byId.get(item.id) ?? []));
        }
      }
    }
  }
};

/**
 * The verification status of the store after `update`, carried over from `old`, the status of the
 * store before it (ADR-0008, ThomasBirkmaier/ReqSeq-archive#184, ThomasBirkmaier/ReqSeq-archive#698): the versions read, the walks of `prepare` and the results
 * of the evaluator are kept for every element that the change cannot reach. Affected are the
 * records of the changed UUIDs (`update.ids`, before and after: a twin that comes or goes changes
 * the children of its UUID, SR-088) and the records whose version may have changed without their
 * file (`volatile`: images, no version), with their ancestors before the change (in the old store)
 * and after it (in the new one); a child stores its derivation (ADR-0004), so the old and the new
 * parents of a changed element are among them. The new store's status is built afresh (no versions
 * kept) when the metamodel is not valid or has no derivation, or the variants changed (the views
 * change), or the change names the UUID of a variant (the entries of criterion validities may name
 * something else, SR-261 AK4). `memo` is the incoming index memo and `ruleMemo` the view rule index memo as the hook took
 * them, so no `get` runs later (review B5 of the ThomasBirkmaier/ReqSeq-archive#698 plan): a second change before this one resolved
 * pairs its own store and indexes.
 */
const carriedStatus = (
  old: StateStatus,
  update: StoreUpdate,
  memo: WeakMap<ElementStore, IncomingIndex>,
  ruleMemo: WeakMap<ElementStore, ViewRuleIndex>,
  read: VersionReader,
): StateStatus => {
  const { metamodel } = old.inputs;
  const rules = viewRuleIndexIn(ruleMemo, update.to, metamodel);
  const variants = variantsOf(update.to, metamodel);
  const sameViews =
    variants.length === old.variants.length && variants.every((v, i) => v === old.variants[i]);
  // The holding rule of the criteria reads the entries of their validities against the store
  // (SR-261 AK4): a changed UUID of a variant, before or after (a twin, another type), may change
  // what an entry names, so the source is not kept.
  const variantIds = new Set([...variants, ...old.variants].map((v) => v.id));
  const sameEntries = ![...update.ids].some((id) => variantIds.has(id));
  // Without children (an invalid metamodel, no derivation) nothing was walked; other variants
  // change the views; a status of another store than the one changed (the store is replaced by
  // compare and set, so only a value put in place by hand) cannot be carried by the change. Built
  // afresh from the values of the change, still without any `get`.
  if (old.children === undefined || !sameViews || !sameEntries || old.inputs.store !== update.from) {
    const incoming = old.inputs.incoming === undefined ? undefined : incomingIn(memo, update.to, metamodel);
    return statusOfInputs({ ...old.inputs, store: update.to, incoming, rules }, read);
  }
  const incoming = incomingIn(memo, update.to, metamodel);
  const inputs: StatusInputs = { ...old.inputs, store: update.to, incoming, rules };
  const children = childRulesOf({ ...inputs, incoming });
  return keptOver(old, update, { inputs, source: old.source, children, versionsOfChanged: false }, read);
};

/** The change a status is carried over (`keptOver`): the stores before and after, the UUIDs it names. */
interface Reach {
  readonly from: ElementStore;
  readonly to: ElementStore;
  readonly ids: ReadonlySet<string>;
}

/** What the carried status is built of. */
interface Next {
  readonly inputs: StatusInputs;
  readonly source: StatusSource;
  readonly children: ChildRules | undefined;
  /** Keep the versions of the records of `ids` (their files did not change). */
  readonly versionsOfChanged: boolean;
}

/**
 * The status `next` from `old`, which has children, keeping what the change `reach` cannot reach
 * (see `carriedStatus`): the records of `reach.ids` in both stores, the elements their rule items
 * name in that store (`ruleTargetsOf`) and the volatile records, with their ancestors in both stores,
 * lose their walks and results, and the old records among them their versions (the volatile ones
 * always, those of `ids` unless `versionsOfChanged`).
 */
const keptOver = (old: StateStatus, reach: Reach, next: Next, read: VersionReader): StateStatus => {
  const keys = derivationKinds(next.inputs.metamodel, "evidence.status").map((kind) => kind.key);
  const { versions, walked, volatile } = old.caches;
  const ofIds = (store: ElementStore): ElementRecord[] =>
    [...reach.ids].flatMap((id) => store.byId.get(id) ?? []);
  const { metamodel } = next.inputs;
  const targetsIn = (store: ElementStore, changed: readonly ElementRecord[]): ElementRecord[] =>
    ruleTargetsOf({ store, metamodel }, changed);
  const changedBefore = ofIds(reach.from);
  const before = [...changedBefore, ...volatile];
  const affected = new Set<string>();
  upwardsFrom(reach.from, [...before, ...targetsIn(reach.from, changedBefore)], keys, affected);
  if (reach.to !== reach.from) {
    const changedAfter = ofIds(reach.to);
    upwardsFrom(
      reach.to,
      [...changedAfter, ...volatile, ...targetsIn(reach.to, changedAfter)],
      keys,
      affected,
    );
  }
  // Forks, not copies (#215): what `old` read and walked stays shared, and `old` goes on with its own.
  const keptVersions = versions.fork(next.versionsOfChanged ? volatile : before);
  const keptWalked = walked.fork(affected);
  // The records of both stores that `affected` names, for the memos by record: the old ones go,
  // so a memo keeps no record of an earlier store (review B1), the new ones are computed again.
  const records = [...affected].flatMap((key) => {
    const id = key.slice(key.indexOf("\0") + 1);
    const of = (store: ElementStore): ElementRecord[] =>
      (store.byId.get(id) ?? []).filter((record) => nodeKey(record) === key);
    return reach.to === reach.from ? of(reach.to) : [...of(reach.from), ...of(reach.to)];
  });
  const evaluate = old.evaluate;
  const { source, children } = next;
  const scope = ruleScope(next.inputs.rules);
  const status = statusWith(
    source,
    old.variants,
    children,
    read,
    scope,
    { versions: keptVersions, walked: keptWalked, volatile: new Set(), batches: old.caches.batches },
    (currentOf) => carriedEvaluator(evaluate, source, children, currentOf, affected, records, scope),
  );
  return { ...status, inputs: next.inputs };
};

/**
 * The status after `evidence.record` wrote `record`, carried over from `old`, the status of the
 * records before it (#278, plan §3.4): `index` is the carried index with the record (taken inside
 * the hook, review B5). The source is new (its records changed: the evaluator must not keep the own
 * views of the old one, review S1 of ThomasBirkmaier/ReqSeq-archive#714); the records of the element's UUID and their ancestors
 * lose their walks and results, so a first record for a variant reaches the seeds of its ancestors.
 * The versions are kept but those of the volatile records (as over a store change). Unchanged while
 * the metamodel is not valid (the records are not compared then); built afresh without children.
 */
const recordedStatus = (
  old: StateStatus,
  record: EvidenceRecord,
  index: EvidenceIndex,
  read: VersionReader,
): StateStatus => {
  if (old.inputs.index === undefined) {
    return old;
  }
  const inputs: StatusInputs = { ...old.inputs, index };
  if (old.children === undefined) {
    return statusOfInputs(inputs, read);
  }
  const { store } = inputs;
  return keptOver(
    old,
    { from: store, to: store, ids: new Set([record.element]) },
    {
      inputs,
      source: sourceOfInputs(inputs),
      children: old.children,
      versionsOfChanged: true,
    },
    read,
  );
};

/**
 * Reads current versions from the workspace's files (`currentVersionsOf`), never building the versions of
 * the whole store for a large batch: the status keeps what it reads (#1662).
 */
const readerOf =
  (workspace: Workspace): VersionReader =>
  (records) =>
    currentVersionsOf(workspace, records, { build: false });

/** The carry of `verificationState` over a change of the element store (`carriedStatus`). */
const carryStore = carryStoreUpdate((value: Promise<StateStatus>, update, workspace) => {
  // Not over a large change (the bound of the incoming index); the memo was carried first (a
  // dependency): it holds the index of the new store only when it held one of the old store.
  if (update.ids.size > CARRY_LIMIT) {
    return undefined;
  }
  const memo = workspace.get(incomingState);
  if (memo.get(update.to) === undefined) {
    return undefined;
  }
  const ruleMemo = workspace.get(viewRuleIndexState);
  const read = readerOf(workspace);
  const older = workspace.get(olderCriteriaState);
  return value.then(async (old) =>
    withOlder(carriedStatus(old, update, memo, ruleMemo, read), await older, read),
  );
});

/**
 * `status` as carried, while the criteria of older versions are those it was built with. Else (a
 * changed element made records of its old version older ones, SR-031 AK11) the elements whose
 * entries differ (`changedOlderIds`) and their ancestors are computed again with a source of
 * `older`, and the rest is kept, as after `evidence.record` (#1418: a save of an element whose
 * records name numbers no longer rebuilds the whole status, N-036); built afresh without children.
 * `planned` names an element to compute again in any case (`plannedStatus`), so the result is then
 * never `status` itself.
 */
const withOlder = (
  status: StateStatus,
  older: OlderCriteria,
  read: VersionReader,
  planned: readonly string[] = [],
): StateStatus => {
  const ids = new Set([...changedOlderIds(status.inputs.older, older), ...planned]);
  if (ids.size === 0) {
    return status;
  }
  const inputs: StatusInputs = { ...status.inputs, older };
  if (status.children === undefined) {
    return statusOfInputs(inputs, read);
  }
  const { store } = inputs;
  return keptOver(
    status,
    { from: store, to: store, ids },
    {
      inputs,
      source: sourceOfInputs(inputs),
      children: status.children,
      versionsOfChanged: true,
    },
    read,
  );
};

/**
 * The carry of `verificationState` over the read after `evidence.record` (`recordedStatus`): the
 * record and the carried index are taken here, inside `Workspace.replace` (review B5); the index
 * state was carried first (a dependency), else this hook does not run.
 */
const carryRecord = (
  value: Promise<StateStatus>,
  change: StateChange,
  workspace: Workspace,
): Promise<StateStatus> | undefined => {
  const record = insertionOf(change);
  if (record === undefined) {
    return undefined;
  }
  const index = workspace.get(evidenceIndexState);
  const read = readerOf(workspace);
  const older = workspace.get(olderCriteriaState);
  return value.then(async (old) =>
    withOlder(recordedStatus(old, record, await index, read), await older, read),
  );
};

/**
 * The verification status of a workspace (see the file comment): the records of `evidenceIndexState`
 * while the metamodel is valid, none otherwise; children through the trace block. Shared by
 * `evidence.status`, `element.get`, `element.resolve` and the filter (`query/evidence.ts`), so all of
 * them give the same status (SR-080 AK2) and a repeated call reads no version again (SR-082). Reset
 * with the metamodel and the evidence records; carried over a change of the element store
 * (`carriedStatus`) while the incoming relation index was carried with it (`incomingState`, at most
 * `CARRY_LIMIT` UUIDs), reset otherwise.
 */
export const verificationState = defineWorkspaceState(
  "verification",
  async (workspace): Promise<StateStatus> => {
    const [metamodel, store, layout] = await Promise.all([
      workspace.get(metamodelState),
      workspace.get(elementStoreState),
      workspace.get(workspaceLayoutState),
    ]);
    // While the metamodel is not valid the records are not compared and no element has children.
    const valid = metamodel.valid;
    const index = valid ? await workspace.get(evidenceIndexState) : undefined;
    const incoming = valid ? incomingFor(workspace, store, metamodel) : undefined;
    const rules = viewRuleIndexOf(workspace, store, metamodel);
    // Built also while the metamodel is not valid (it is empty then): a state the status depends on
    // must be built to be carried with it (`Workspace.replace`).
    const older = await workspace.get(olderCriteriaState);
    return statusOfInputs({ metamodel, layout, store, index, incoming, rules, older }, readerOf(workspace));
  },
  {
    dependsOn: [
      metamodelState,
      elementStoreState,
      evidenceIndexState,
      incomingState,
      viewRuleIndexState,
      workspaceLayoutState,
      olderCriteriaState,
    ],
    carry: (value, change, workspace) =>
      change.key === elementStoreState
        ? carryStore(value, change, workspace)
        : carryRecord(value, change, workspace),
  },
);

/**
 * The verification status of `workspace` (`verificationState`), prepared for the elements `shown`
 * (a page, or the one element of element.get), whose own versions come from what is shown.
 */
export const workspaceStatus = async (
  workspace: Workspace,
  shown: readonly ElementRecord[],
): Promise<WorkspaceStatus> => {
  const status = await workspace.get(verificationState);
  await status.prepare(shown);
  return status;
};

/**
 * The verification status of `workspace` for the element a dry run would write (SR-246 AK3), `planned` with its
 * versions `forms`: as `workspaceStatus` gives it after the write, when records of the version the element has now
 * are of an older one (`olderCriteriaWith`). Always computed on a fork of `verificationState` without what that
 * found for the element and its ancestors: its results are kept by repository and UUID, so on the state itself the
 * element as stored and as planned would take each other's.
 */
export const plannedStatus = async (
  workspace: Workspace,
  planned: ElementRecord,
  forms: VersionForms | undefined,
): Promise<WorkspaceStatus> => {
  const kept = await workspace.get(verificationState);
  const records = await workspace.get(evidenceRecordsState);
  const older = await olderCriteriaWith(workspace, kept.inputs, records, planned, forms);
  const status = withOlder(kept, older, readerOf(workspace), [planned.id]);
  await status.prepare([planned]);
  return status;
};

/**
 * `element` with its verification entries (`verificationOf`, SR-031, SR-034) and its validation status
 * (`validate`, SR-038), each when it has one, both measured against the `version` it shows, in
 * every normal form when `forms` are of that version (ADR-0005 "Normal form 2"); an
 * `inconclusive` validation with its `validationReason` (SR-172 AK2).
 */
export const withEvidenceStatus = (
  status: WorkspaceStatus,
  record: ElementRecord,
  element: DataExportElement,
  forms: VersionForms | undefined,
): DataExportElement => {
  // A record of the other normal form counts when `forms` are of the version shown (`storedForms`).
  const shown: Shown = {
    current: element.version === undefined ? undefined : storedForms(element.version, forms),
  };
  const verification = verificationOf(status, record, shown);
  const validation = status.validate(record, shown);
  return {
    ...element,
    ...(verification === undefined ? {} : { verification }),
    ...(validation === undefined ? {} : { validation: validation.status }),
    ...(validation?.reason === undefined ? {} : { validationReason: validation.reason }),
  };
};
