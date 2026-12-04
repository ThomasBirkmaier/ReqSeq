// The acceptance criteria of an element as the verification status counts them (D-072, SR-028 AK4,
// SR-031 AK11, AK12, SR-204, SR-205 AK2): the items of its current version, and for each record
// the current criteria its `criteria` count for (`resolveCriterionRefs`). A record of an older version
// that names a number counts through the key its criterion had in the newest commit with that version
// (`OlderCriteria`, `older-criteria.ts`); without Git that number counts for none
// (#1502). Every status path (`status.ts`, `display.ts`, `baseline.ts`,
// `hints/evidence.ts`) resolves through this file, so they agree (SR-080 AK2).
// A criterion with a validity of its own (`only-in`, `not-in`; D-020, SR-261) holds only in the views it
// leaves in (`criterionHoldsIn`); `ElementCriteria.inView` gives the criteria that hold in a view,
// memoised per element by the set that holds, and `positionsInView` (`status.ts`) what a record counts
// for there (SR-031 AK14, AK15).
import type { DataExportCriterionName } from "../generated/types.js";
import type { ElementRecord, ResolvedCriterion, VersionForms } from "../model/index.js";
import {
  criterionKey,
  criterionText,
  criterionValidity,
  criterionValidityField,
  isCriterionKey,
  resolveCriterionRefs,
  sameVersion,
} from "../model/index.js";
import type { ValidityTarget, View } from "../variants/index.js";
import { validityTarget } from "../variants/index.js";
export { criterionLabel } from "../model/criterion-items.js";
import type { EvidenceRecord } from "./record.js";

/**
 * The items of the acceptance criteria of an element's older version, those of the newest commit
 * with that version, by UUID and version; undefined where Git cannot tell or nobody asked.
 */
export type OlderCriteria = (id: string, version: string) => readonly unknown[] | undefined;

/** No older version is known (no Git, or nothing to look up). */
export const NO_OLDER_CRITERIA: OlderCriteria = () => undefined;

/** The owner of criteria without a repository (tests, counts): its entries name variants of the repository `""`. */
const NO_OWNER: Pick<ElementRecord, "repository"> = Object.freeze({ repository: "" });

/**
 * How the holding rule reads an entry of a criterion's validity: the variant it names, or undefined
 * when it names none in its form. The default reads it as the validity of a requirement does
 * (`validityTarget`: UUID, and the repository it names or the requirement's own, D-058); the status
 * passes `criterionEntryTargetFor` of its store (`model/criterion-entries.ts`), so an entry the
 * workspace check reports as an error names no view (SR-261 AK4).
 */
export type CriterionEntryTarget = (
  entry: unknown,
  owner: Pick<ElementRecord, "repository">,
) => (ValidityTarget & { readonly here?: false }) | undefined;

/**
 * A criterion's validity as the holding rule reads it: the kind and the UUIDs of the variants, which
 * name a view as a record names its variant (SR-047, `holdsIn`), so every path that knows a view only
 * by the variant of its records (hints, the bearing records) reads it alike.
 */
export interface ReadValidity {
  readonly only: boolean;
  readonly targets: ReadonlySet<string>;
  /** Whether an entry names a variant that is not accessible here (`here: false`): it names no view here (SR-261 AK6). */
  readonly remote: boolean;
}

/**
 * The validity of `item` as the holding rule reads it; undefined when it holds wherever the
 * requirement holds: without a validity, and with one of another form, until the workspace check's
 * error is fixed (SR-261 AK4): not exactly one of `only-in` and `not-in` with a list that is not
 * empty, or an entry that names no variant (`target`).
 */
export const readValidity = (
  item: unknown,
  owner: Pick<ElementRecord, "repository">,
  target: CriterionEntryTarget,
): ReadValidity | undefined => {
  const validity = criterionValidity(item);
  if (validity === undefined) {
    return undefined;
  }
  const targets = new Set<string>();
  let remote = false;
  for (const entry of validity.entries) {
    const named = target(entry, owner);
    if (named === undefined) {
      return undefined;
    }
    targets.add(named.id);
    remote ||= named.here === false;
  }
  return { only: validity.kind === "only-in", targets, remote };
};

/** Whether a criterion of the validity `read` holds in `view` (D-020; see `criterionHoldsIn`). */
export const holdsBy = (read: ReadValidity | undefined, view: View): boolean => {
  if (read === undefined) {
    return true;
  }
  if (view.kind === "core") {
    return !read.only;
  }
  return read.targets.has(view.variant.id) === read.only;
};

/**
 * Whether the acceptance criterion `item` of a requirement in the repository of `owner` holds in
 * `view` by its own validity (D-020): without one in every view; `only-in` in the views of the
 * variants it names and not in the core; `not-in` in the core and in the views of every other variant.
 * A validity of another form holds everywhere (SR-261 AK4). Whether the requirement stands in the
 * view is the view rule's (SR-040 to SR-043); this only narrows it.
 */
export const criterionHoldsIn = (
  item: unknown,
  owner: Pick<ElementRecord, "repository">,
  view: View,
  target: CriterionEntryTarget = validityTarget,
): boolean => holdsBy(readValidity(item, owner, target), view);

/**
 * The acceptance criteria of an element in one view (D-020, SR-031 AK14 to AK16): which hold there by
 * their own validity, and the names of the others. Frozen and shared: one object per element and set
 * of holding criteria, and one for "all hold" per criteria items.
 */
export interface ViewCriteria {
  /** Whether criterion n holds at n - 1; undefined when every criterion holds. */
  readonly holding: readonly boolean[] | undefined;
  /** The positions (from 1) that hold, ascending: the numbers of the requirement (SR-205 AK5). */
  readonly positions: readonly number[];
  /** How many hold. */
  readonly count: number;
  /** The criteria that do not hold, by number, each named with number, key, text and validity; undefined when all hold. */
  readonly notApplying: readonly DataExportCriterionName[] | undefined;
}

/** "Every criterion holds", one per criteria items. */
const allHolding = new WeakMap<readonly unknown[], ViewCriteria>();

const allHold = (items: readonly unknown[]): ViewCriteria => {
  let known = allHolding.get(items);
  if (known === undefined) {
    const positions = Object.freeze(Array.from({ length: items.length }, (_, i) => i + 1));
    known = Object.freeze({ holding: undefined, positions, count: items.length, notApplying: undefined });
    allHolding.set(items, known);
  }
  return known;
};

/** `items` in a view where `holding` says which hold (not all). */
const someHold = (items: readonly unknown[], holding: readonly boolean[]): ViewCriteria => {
  const positions: number[] = [];
  const notApplying: DataExportCriterionName[] = [];
  holding.forEach((holds, i) => {
    if (holds) {
      positions.push(i + 1);
    } else {
      notApplying.push(Object.freeze(criterionNameAt(items, i + 1)));
    }
  });
  return Object.freeze({
    holding: Object.freeze([...holding]),
    positions: Object.freeze(positions),
    count: positions.length,
    notApplying: Object.freeze(notApplying),
  });
};

/** The acceptance criteria of one element as the status counts them (see the file comment). */
export interface ElementCriteria {
  /** The items of the current version (the element file). */
  readonly items: readonly unknown[];
  /** How many there are. */
  readonly count: number;
  /**
   * The current positions (from 1) the `criteria` of `record` count for, ascending and each once;
   * undefined when it names none, so it counts for every criterion (SR-031 AK6). `current` is the
   * element's current version: a record of another version is an older one.
   */
  readonly positionsOf: (
    record: EvidenceRecord,
    current: VersionForms | undefined,
  ) => readonly number[] | undefined;
  /** Each criterion `record` names, resolved (`resolveCriterionRefs`); undefined when it names none. */
  readonly resolve: (
    record: EvidenceRecord,
    current: VersionForms | undefined,
  ) => readonly ResolvedCriterion[] | undefined;
  /** The items of the version `record` names: the current ones, or those of the older version. */
  readonly namedItems: (
    record: EvidenceRecord,
    current: VersionForms | undefined,
  ) => readonly unknown[] | undefined;
  /** The criteria in `view` by their own validity (`ViewCriteria`); the same object for every view without one. */
  readonly inView: (view: View) => ViewCriteria;
  /**
   * The UUIDs of the variants the well-formed validities of the criteria name, each once (D-020): the
   * views where the criteria that hold may differ from the core, so the status walk seeds them.
   */
  readonly validityVariants: () => ReadonlySet<string>;
}

const isCurrentRecord = (record: EvidenceRecord, current: VersionForms | undefined): boolean =>
  current !== undefined && sameVersion(record.version, current);

const NO_VARIANTS: ReadonlySet<string> = new Set();

/**
 * The criteria of `items` in a view, by their validities read once (`readValidity`): one shared object
 * per set of holding criteria (at most a few per element, whatever the number of views), and the
 * variants those validities name.
 */
const viewCriteriaOf = (
  items: readonly unknown[],
  owner: Pick<ElementRecord, "repository">,
  target: CriterionEntryTarget,
): Pick<ElementCriteria, "inView" | "validityVariants"> => {
  // Read once on the first ask; `null`: no criterion has a validity (the common case).
  let read: readonly (ReadValidity | undefined)[] | null | undefined;
  const reads = (): readonly (ReadValidity | undefined)[] | null => {
    if (read === undefined) {
      const all = items.map((item) => readValidity(item, owner, target));
      read = all.every((one) => one === undefined) ? null : all;
    }
    return read;
  };
  let bySet: Map<string, ViewCriteria> | undefined;
  let every: ViewCriteria | undefined;
  let variants: ReadonlySet<string> | undefined;
  return {
    inView: (view) => {
      const known = reads();
      if (known === null) {
        // No lookup per view in the common case.
        every ??= allHold(items);
        return every;
      }
      const holding = known.map((one) => holdsBy(one, view));
      if (holding.every(Boolean)) {
        return allHold(items);
      }
      bySet ??= new Map();
      const key = holding.map((holds) => (holds ? "1" : "0")).join("");
      let found = bySet.get(key);
      if (found === undefined) {
        found = someHold(items, holding);
        bySet.set(key, found);
      }
      return found;
    },
    validityVariants: () => {
      variants ??= new Set((reads() ?? []).flatMap((one) => (one === undefined ? [] : [...one.targets])));
      return variants.size === 0 ? NO_VARIANTS : variants;
    },
  };
};

/**
 * The criteria of the element `id` with the current items `items` (see the file comment), in the
 * repository `owner` (its validity entries without `repository` name variants there, D-058).
 */
export const elementCriteria = (
  id: string,
  items: readonly unknown[],
  older: OlderCriteria = NO_OLDER_CRITERIA,
  owner: Pick<ElementRecord, "repository"> = NO_OWNER,
  target: CriterionEntryTarget = validityTarget,
): ElementCriteria => {
  const count = items.length;
  // The positions of each record that takes the slow path, resolved once per current version (a
  // status asks per criterion and per view).
  const resolved = new WeakMap<
    EvidenceRecord,
    { readonly current: VersionForms | undefined; readonly positions: readonly number[] }
  >();
  const namedItems = (
    record: EvidenceRecord,
    current: VersionForms | undefined,
  ): readonly unknown[] | undefined => (isCurrentRecord(record, current) ? items : older(id, record.version));
  const resolve = (
    record: EvidenceRecord,
    current: VersionForms | undefined,
  ): readonly ResolvedCriterion[] | undefined =>
    record.criteria === undefined
      ? undefined
      : resolveCriterionRefs(record.criteria, namedItems(record, current), items);
  return {
    items,
    count,
    namedItems,
    resolve,
    ...viewCriteriaOf(items, owner, target),
    positionsOf: (record, current) => {
      const refs = record.criteria;
      if (refs === undefined) {
        return undefined;
      }
      // The common case: numbers of the current version, ascending (the readers sort them).
      if (isCurrentRecord(record, current) && refs.every((r) => typeof r === "number" && r <= count)) {
        return refs as readonly number[];
      }
      const known = resolved.get(record);
      if (known !== undefined && known.current === current) {
        return known.positions;
      }
      const set = new Set<number>();
      for (const one of resolveCriterionRefs(refs, namedItems(record, current), items)) {
        if ("position" in one) {
          set.add(one.position);
        }
      }
      const positions = [...set].sort((a, b) => a - b);
      resolved.set(record, { current, positions });
      return positions;
    },
  };
};

/** Criteria without keys and texts, by count: the status rule alone (tests, a version without its items). */
const plain = new Map<number, ElementCriteria>();

/** `count` criteria without key and text (see `plain`); one object per count. */
export const plainCriteria = (count: number): ElementCriteria => {
  const known = plain.get(count);
  if (known !== undefined) {
    return known;
  }
  const criteria = elementCriteria("", Object.freeze(new Array<unknown>(count).fill(null)));
  plain.set(count, criteria);
  return criteria;
};

/** `criteria` as given, or `plainCriteria` of a count. */
export const criteriaFrom = (criteria: ElementCriteria | number): ElementCriteria =>
  typeof criteria === "number" ? plainCriteria(criteria) : criteria;

/** The key of `item` in the form SR-204 AK5 allows; a key of another form is named as none. */
const namedKey = (item: unknown): string | undefined => {
  const key = criterionKey(item);
  return key !== undefined && isCriterionKey(key) ? key : undefined;
};

/**
 * The criterion at `position` (from 1) of `items` as an output names it (SR-205 AK2): its number, its
 * key and its text, each where it has one.
 */
export const criterionNameAt = (items: readonly unknown[], position: number): DataExportCriterionName => {
  const item = items[position - 1];
  const key = namedKey(item);
  const text = criterionText(item);
  return {
    criterion: position,
    ...(key === undefined ? {} : { key }),
    ...(typeof text === "string" ? { text } : {}),
    ...criterionValidityField(item),
  };
};

/**
 * A criterion a record names, as an output names it (SR-205 AK2): with the number of the current
 * version, whose criteria are counted, its key and text when it resolves there; a key the current
 * version lacks without number, with the text of the version the record names where it is known; a
 * number of that version whose criterion has no key with that number and that version's text.
 */
export const namedCriterion = (
  resolved: ResolvedCriterion,
  current: readonly unknown[],
  named: readonly unknown[] | undefined,
): DataExportCriterionName => {
  if ("position" in resolved) {
    return criterionNameAt(current, resolved.position);
  }
  if (typeof resolved.ref === "number") {
    const item = named?.[resolved.ref - 1];
    const key = namedKey(item);
    const text = criterionText(item);
    // A key gone from the current version (or carried twice there), else the number as named.
    return {
      ...(key === undefined ? { criterion: resolved.ref } : { key }),
      ...(typeof text === "string" ? { text } : {}),
      ...criterionValidityField(item),
    };
  }
  const index = named?.findIndex((item) => criterionKey(item) === resolved.ref) ?? -1;
  const item = index < 0 ? undefined : named?.[index];
  const text = criterionText(item);
  return {
    key: resolved.ref,
    ...(typeof text === "string" ? { text } : {}),
    ...criterionValidityField(item),
  };
};

/** The items of the older versions a lookup did not give, by version. */
export interface FetchedItems {
  readonly get: (version: string) => readonly unknown[] | undefined;
}

const NOTHING_FETCHED: FetchedItems = new Map();

/**
 * `record` with `criterionNames`: each criterion it names with number, key and text (`namedCriterion`),
 * the number that of `current`, the version whose criteria `criteria` counts; `fetched` gives the
 * items of the older versions `criteria` does not know. Unchanged for a record that names no criterion.
 */
export const withCriterionNames = (
  record: EvidenceRecord,
  criteria: ElementCriteria,
  current: VersionForms | undefined,
  fetched: FetchedItems = NOTHING_FETCHED,
): EvidenceRecord => {
  const resolved = criteria.resolve(record, current);
  if (resolved === undefined) {
    return record;
  }
  const named = criteria.namedItems(record, current) ?? fetched.get(record.version);
  return { ...record, criterionNames: resolved.map((r) => namedCriterion(r, criteria.items, named)) };
};
