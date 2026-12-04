// The entries of the own validities of acceptance criteria (D-020, SR-261) as the checks, the hints
// and the holding rule read them. An entry names a variant like an entry of the validity of a
// requirement (ADR-0004: `{ id, version, title }`, `repository` across repositories, D-058), but it
// is no relation of the requirement (SR-261 AK5): it is not in the incoming relation index, so the
// relations of `element.get`, the chain, the graph and the matrix never show it.
//
// - Which items: an item of the property with the meaning `acceptance-criteria` that is a mapping and
//   has the key `only-in` or `not-in`, of any value (`namesCriterionValidity`), so a criterion with
//   another key beside them or without text is found and reported too (SR-261 AK4).
// - An entry is read (`readEntries`) only from a criterion mapping whose validity has its form
//   (`criterionValidity`): only there does the version count the entries by UUID alone (ADR-0005),
//   so only those entries get the hints of SR-261 AK5 (outdated, superseded variant, stored title).
// - The index (`criterionEntryIndexOf`): per store and metamodel, the sources with such an item, in
//   store order, and the entries with a text `id` by that UUID. One pass over the store with one key
//   test per criterion; memoised per store, so it is built again after every change of the store
//   (no carry): a store change carries no state that depends on it.
// - Where an entry points (`criterionEntryState`): `targetState` of the entry in its form (a UUID as
//   `id`, `repository` absent or text), else `form`; `variant` when it is `available` with a type
//   that has the meaning `variant`, `not-a-variant` for another type.
// - The reader of the holding rule (`criterionEntryTargetFor`): an entry names a view when it names
//   a variant here, or one in a repository that is not on this machine or that the workspace file
//   does not list (SR-006 AK2, SR-089 AK2; it names no view here, but counts as holding for SR-261
//   AK6). Any other entry (missing, ambiguous, no variant, another form), and every entry of an
//   element whose type has no property with the meaning `validity`, names none, so its criterion
//   holds wherever the requirement holds until the check's error is fixed (SR-261 AK4).
import type { Metamodel } from "../metamodel/index.js";
import { findType, propertyWithMeaning, typesWithMeaning } from "../metamodel/index.js";
import type { WorkspaceLayout } from "../workspace/index.js";
import { acceptanceCriteriaKeyOf } from "./acceptance-criteria.js";
import type { CriterionValidityKind } from "./criterion-items.js";
import {
  CRITERION_VALIDITY_KINDS,
  criterionValidity,
  isCriterionMapping,
  namesCriterionValidity,
} from "./criterion-items.js";
import type { ElementRecord } from "./elements.js";
import type { TargetState } from "./relations.js";
import { targetState } from "./relations.js";
import type { ElementStore } from "./store.js";
import { isUuid } from "./uuid.js";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** One entry of a criterion's validity with its place in the file. */
export interface CriterionEntry {
  /** The element that holds it. */
  readonly source: ElementRecord;
  /** The index of the criterion in the list (its number is `criterion + 1`). */
  readonly criterion: number;
  readonly kind: CriterionValidityKind;
  /** The index of the entry in the list of `kind`. */
  readonly index: number;
  /** The entry as stored. */
  readonly item: unknown;
  /** The path of the entry in the file: `[criteria key, criterion, kind, index]`. */
  readonly path: readonly [string, number, CriterionValidityKind, number];
}

/** The items of `element`'s acceptance criteria that name a validity (see the file comment), with their index. */
export const criterionValidityItems = (
  key: string,
  element: ElementRecord,
): readonly { readonly index: number; readonly item: Readonly<Record<string, unknown>> }[] => {
  const value = element.data[key];
  if (!Array.isArray(value)) {
    return [];
  }
  const out: { index: number; item: Readonly<Record<string, unknown>> }[] = [];
  (value as unknown[]).forEach((item, index) => {
    if (namesCriterionValidity(item)) {
      out.push({ index, item });
    }
  });
  return out;
};

/**
 * The entries `element` reads (see the file comment): those of the criterion mappings whose validity
 * has its form, in criterion order, then entry order.
 */
export const readEntries = (metamodel: Metamodel, element: ElementRecord): readonly CriterionEntry[] => {
  const key = acceptanceCriteriaKeyOf(metamodel);
  if (key === undefined) {
    return [];
  }
  return criterionValidityItems(key, element).flatMap(({ index: criterion, item }) => {
    const validity = isCriterionMapping(item) ? criterionValidity(item) : undefined;
    return validity === undefined
      ? []
      : validity.entries.map((entry, index): CriterionEntry => ({
          source: element,
          criterion,
          kind: validity.kind,
          index,
          item: entry,
          path: [key, criterion, validity.kind, index],
        }));
  });
};

/** Every entry of `element` with a text `id` under a list of `only-in` or `not-in`, whatever the form of the rest. */
const linkedEntries = (key: string, element: ElementRecord): readonly CriterionEntry[] =>
  criterionValidityItems(key, element).flatMap(({ index: criterion, item }) =>
    CRITERION_VALIDITY_KINDS.flatMap((kind) => {
      const list = item[kind];
      return Array.isArray(list)
        ? (list as unknown[]).flatMap((entry, index): CriterionEntry[] =>
            isRecord(entry) && typeof entry["id"] === "string"
              ? [
                  {
                    source: element,
                    criterion,
                    kind,
                    index,
                    item: entry,
                    path: [key, criterion, kind, index],
                  },
                ]
              : [],
          )
        : [];
    }),
  );

/** The criterion validities of one store (see the file comment). */
export interface CriterionEntryIndex {
  readonly metamodel: Metamodel;
  /** The elements with an item that names a validity, in store order. */
  readonly sources: readonly ElementRecord[];
  /** Every entry with a text `id` under a list (`linkedEntries`), by that `id` in lower case, in store order. */
  readonly byTarget: ReadonlyMap<string, readonly CriterionEntry[]>;
}

const indexes = new WeakMap<ElementStore, CriterionEntryIndex>();

/** The index of `store` read with `metamodel` (see the file comment): built once per store and metamodel. */
export const criterionEntryIndexOf = (store: ElementStore, metamodel: Metamodel): CriterionEntryIndex => {
  const known = indexes.get(store);
  if (known?.metamodel === metamodel) {
    return known;
  }
  const sources: ElementRecord[] = [];
  const byTarget = new Map<string, CriterionEntry[]>();
  const key = acceptanceCriteriaKeyOf(metamodel);
  if (key !== undefined) {
    for (const element of store.elements) {
      const value = element.data[key];
      if (!Array.isArray(value) || !(value as unknown[]).some(namesCriterionValidity)) {
        continue;
      }
      sources.push(element);
      for (const entry of linkedEntries(key, element)) {
        const id = (entry.item as { readonly id: string }).id.toLowerCase();
        const list = byTarget.get(id);
        if (list === undefined) {
          byTarget.set(id, [entry]);
        } else {
          list.push(entry);
        }
      }
    }
  }
  const index: CriterionEntryIndex = { metamodel, sources, byTarget };
  indexes.set(store, index);
  return index;
};

/** The sources whose entries name one of `ids` (any case), each once, in store order. */
export const criterionEntrySourcesOf = (
  index: CriterionEntryIndex,
  ids: Iterable<string>,
): ElementRecord[] => {
  const found = new Set<ElementRecord>();
  for (const id of ids) {
    for (const entry of index.byTarget.get(id.toLowerCase()) ?? []) {
      found.add(entry.source);
    }
  }
  return index.sources.filter((source) => found.has(source));
};

/** Where an entry points (see the file comment). */
export type CriterionEntryState =
  | { readonly kind: "form" }
  | { readonly kind: "variant"; readonly element: ElementRecord }
  | { readonly kind: "not-a-variant"; readonly element: ElementRecord }
  | Exclude<TargetState, { readonly kind: "available" }>;

/** What finding where an entry points reads. */
export interface CriterionEntryContext {
  readonly layout: Pick<WorkspaceLayout, "repositories">;
  readonly store: ElementStore;
  readonly metamodel: Metamodel;
}

const variantTypeKeys = new WeakMap<Metamodel, ReadonlySet<string>>();

/** The keys of the types with the meaning `variant`, memoised per metamodel. */
const variantTypesOf = (metamodel: Metamodel): ReadonlySet<string> => {
  let known = variantTypeKeys.get(metamodel);
  if (known === undefined) {
    known = new Set(typesWithMeaning(metamodel, "variant").map((t) => t.key));
    variantTypeKeys.set(metamodel, known);
  }
  return known;
};

/** Whether `entry` has the form of an entry: a mapping with a UUID as `id` and `repository` absent or text. */
export const isEntryInForm = (
  entry: unknown,
): entry is { readonly id: string; readonly repository?: string } & Readonly<Record<string, unknown>> =>
  isRecord(entry) &&
  isUuid(entry["id"]) &&
  (entry["repository"] === undefined || typeof entry["repository"] === "string");

/** Where the entry `entry` of a criterion of `source` points (see the file comment). */
export const criterionEntryState = (
  context: CriterionEntryContext,
  source: Pick<ElementRecord, "repository">,
  entry: unknown,
): CriterionEntryState => {
  if (!isEntryInForm(entry)) {
    return { kind: "form" };
  }
  const state = targetState(context.layout, context.store, source.repository, entry);
  if (state.kind !== "available") {
    return state;
  }
  return variantTypesOf(context.metamodel).has(state.element.type)
    ? { kind: "variant", element: state.element }
    : { kind: "not-a-variant", element: state.element };
};

/** Whether elements of `type` can hold a validity: the type has the property with the meaning `validity` (D-020). */
export const typeHoldsValidity = (metamodel: Metamodel, type: string): boolean => {
  const property = propertyWithMeaning(metamodel, "validity");
  return property !== undefined && findType(metamodel, type)?.properties.includes(property.key) === true;
};

/** The variant an entry names for the holding rule: its UUID and the repository it lies in. */
export interface EntryTarget {
  readonly id: string;
  readonly repository: string;
  /** False for a variant that is not accessible here: it names no view here (SR-261 AK6). */
  readonly here?: false;
}

/** How the holding rule reads an entry of a criterion of one element: the variant it names, or undefined. */
export type EntryReader = (
  entry: unknown,
  owner: Pick<ElementRecord, "repository">,
) => EntryTarget | undefined;

const NAMES_NONE: EntryReader = () => undefined;

/**
 * The reader of the holding rule for the criteria of each element (see the file comment): the same
 * function for every element of a type that holds a validity, `NAMES_NONE` for the others.
 */
export const criterionEntryTargetFor = (
  context: CriterionEntryContext,
): ((element: Pick<ElementRecord, "type">) => EntryReader) => {
  const reader: EntryReader = (entry, owner) => {
    const state = criterionEntryState(context, owner, entry);
    switch (state.kind) {
      case "variant":
        return { id: state.element.id, repository: state.element.repository };
      case "inaccessible":
      case "unknown-repository": {
        const { id } = entry as { readonly id: string };
        // In its form (`isEntryInForm`): the repository it names is text, or the owner's own.
        return { id, repository: state.repository as string, here: false };
      }
      case "form":
      case "missing":
      case "ambiguous":
      case "not-a-variant":
        return undefined;
    }
  };
  const holds = new Map<string, boolean>();
  return (element) => {
    let known = holds.get(element.type);
    if (known === undefined) {
      known = typeHoldsValidity(context.metamodel, element.type);
      holds.set(element.type, known);
    }
    return known ? reader : NAMES_NONE;
  };
};
