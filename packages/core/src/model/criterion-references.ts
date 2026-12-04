// The acceptance criteria of a requirement as element.get and element.resolve give them (SR-205 AK1):
// each with its number (its position, from 1, so the numbers have no gaps, AK3), its criterion key,
// its text and the reference a test name uses, `[SR-036/AK-k7f3]`.
//
// The name in the reference is the element's identifier only when the reference leads back to this
// element: read as enrich-junit reads a test name (`bracketReference`, split at the first `/`) and
// resolved as element.resolve resolves it (`resolveRef`). Otherwise, for an identifier with `/`, `[`
// or `]`, a blank one, or one two elements share, it is the short ID. A criterion without key, and
// both criteria that carry one key (SR-204: a record with that key counts for neither), have no
// reference; a key in another form than SR-204 AK5 allows is shown as none (assumption of spec question #1525).
import type { Metamodel } from "../metamodel/index.js";
import { typesWithMeaning } from "../metamodel/index.js";
import type { DataExportCriterionEntry } from "../generated/types.js";
import { acceptanceCriteriaKeyOf, criteriaItemsOf } from "./acceptance-criteria.js";
import {
  criterionKey,
  criterionReference,
  criterionReferenceOf,
  criterionText,
  criterionValidity,
  isCriterionKey,
} from "./criterion-items.js";
import type { ElementRecord } from "./elements.js";
import { resolveRef } from "./resolve.js";
import type { ShortIds } from "./short-id.js";
import type { ElementStore } from "./store.js";

/** What the references are worked out from. */
export interface CriterionReferenceContext {
  readonly metamodel: Metamodel;
  readonly store: ElementStore;
  readonly shortIds: ShortIds;
}

/** The criteria of a requirement with their references, and the property that holds them. */
export interface CriterionReferences {
  /** The key of the property with the meaning `acceptance-criteria`. */
  readonly property: string;
  readonly criteria: readonly DataExportCriterionEntry[];
}

/** A key that stands in for any key when a name is tried out (`readsBack`). */
const PROBE_KEY = "abcd";

/** Whether `name` in a reference resolves to `record` again, read as a test name is (see the file comment). */
const readsBack = (context: CriterionReferenceContext, record: ElementRecord, name: string): boolean => {
  const read = criterionReferenceOf(criterionReference(name, PROBE_KEY));
  if (read?.ref !== name || read.criterion !== PROBE_KEY) {
    return false;
  }
  try {
    const found = resolveRef(context.store, context.shortIds, read.ref);
    return found.id === record.id && found.repository === record.repository && found.file === record.file;
  } catch {
    return false;
  }
};

/**
 * The name the references of `record` use: its identifier where it reads back to `record`, else its
 * short ID (see the file comment).
 */
export const referenceNameOf = (context: CriterionReferenceContext, record: ElementRecord): string => {
  const identifier = context.shortIds.identifierOf(record);
  return identifier !== undefined && identifier !== "" && readsBack(context, record, identifier)
    ? identifier
    : context.shortIds.of(record);
};

const requirementTypes = new WeakMap<Metamodel, ReadonlySet<string>>();

/** The keys of the types with the meaning `requirement`, memoised per metamodel object (N-036). */
export const requirementTypesOf = (metamodel: Metamodel): ReadonlySet<string> => {
  let types = requirementTypes.get(metamodel);
  if (types === undefined) {
    types = new Set(typesWithMeaning(metamodel, "requirement").map((t) => t.key));
    requirementTypes.set(metamodel, types);
  }
  return types;
};

/** The criteria of an element and their keys (`criterionKeysOf`). */
export interface CriterionKeys {
  /** The key of the property with the meaning `acceptance-criteria`. */
  readonly property: string;
  /** The items, each a text or a criterion mapping. */
  readonly items: readonly unknown[];
  /** Per item its criterion key in the form of SR-204 AK5, else undefined. */
  readonly keys: readonly (string | undefined)[];
}

/**
 * The criteria `properties` hold for an element of `type`, with their keys: undefined for an element
 * whose type does not have the meaning `requirement`, without criteria, or with an item that is no
 * text. A key in another form (`element.criterion-key-invalid`) counts as none: no test name can use
 * it. What element.get gives (`criterionReferencesOf`) and the search finds (SR-222).
 */
export const criterionKeysOf = (
  metamodel: Metamodel,
  type: string,
  properties: Readonly<Record<string, unknown>>,
): CriterionKeys | undefined => {
  const property = acceptanceCriteriaKeyOf(metamodel);
  const items = criteriaItemsOf(properties, property);
  if (
    property === undefined ||
    items.length === 0 ||
    !requirementTypesOf(metamodel).has(type) ||
    !items.every((item) => typeof criterionText(item) === "string")
  ) {
    return undefined;
  }
  const keys = items.map((item) => {
    const key = criterionKey(item);
    return isCriterionKey(key) ? key : undefined;
  });
  return { property, items, keys };
};

/**
 * The own validity of a criterion as element.get gives it (SR-261 AK1): its kind and its entries as
 * stored, when it has one in its form (`criterionValidity`) of entries that are mappings; nothing
 * otherwise (the workspace check is to report one of another form, SR-261 AK4, #2772).
 */
const validityOf = (item: unknown): Pick<DataExportCriterionEntry, "validity"> => {
  const validity = criterionValidity(item);
  return validity?.entries.every(
    (entry) => typeof entry === "object" && entry !== null && !Array.isArray(entry),
  ) === true
    ? { validity: { kind: validity.kind, variants: validity.entries as Record<string, unknown>[] } }
    : {};
};

/**
 * The criteria `properties` hold for an element of `type` (`record` as the store holds it, for its
 * name), each with number, key, text and reference; undefined as for `criterionKeysOf`.
 */
export const criterionReferencesOf = (
  context: CriterionReferenceContext,
  record: ElementRecord,
  type: string,
  properties: Readonly<Record<string, unknown>>,
): CriterionReferences | undefined => {
  const found = criterionKeysOf(context.metamodel, type, properties);
  if (found === undefined) {
    return undefined;
  }
  const { property, items, keys } = found;
  const name = referenceNameOf(context, record);
  return {
    property,
    criteria: items.map((item, i) => {
      const key = keys[i];
      // A key two criteria carry names neither of them (SR-204).
      const usable = key !== undefined && keys.indexOf(key) === keys.lastIndexOf(key);
      return {
        criterion: i + 1,
        ...(key === undefined ? {} : { key }),
        text: criterionText(item) as string,
        ...validityOf(item),
        ...(usable ? { reference: criterionReference(name, key) } : {}),
      };
    }),
  };
};
