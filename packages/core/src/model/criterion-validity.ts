// The own validity of an acceptance criterion as `element.create` and `element.update` set it
// (SR-261 AK1, AK7, AK8; D-020, D-012; ADR-0004). A criterion holds `only-in` or `not-in` with a
// list of variants, stored like the entries of the validity of a requirement (`{ id, version,
// title }`, or `repository` across repositories, D-058).
//
// - Input: an entry of the acceptance criteria (`set`, `properties`, or one by number in `setItems`)
//   may name `only-in` and `not-in`, each a list of element references (UUID, short ID or
//   identifier, alone or `{ id, repository? }`) or `null` for none. Only there:
//   `only-in` or `not-in` anywhere else is `input.invalid` (`not-a-criterion`).
// - Refused before anything is written (D-012, AK7), `input.invalid` with the property as `key`,
//   the entry's `index` and `position` and a `reason`: two lists (`criterion-validity-both`), an
//   empty list (`criterion-validity-empty`), a list on an element whose type has no property with
//   the meaning `validity` (`criterion-validity-no-validity-property`), and an entry that names an
//   element of a type without the meaning `variant` (`criterion-validity-not-a-variant`). An entry
//   that names no element or several is `ref.unknown` or `ref.ambiguous` naming the property. Each
//   check is made here only, so every access gives the same reason (D-029).
// - Kept: an entry that names neither keeps the validity of the criterion whose key it takes
//   (`reconcileCriteria`, AK3). A list replaces it, also one of the other kind; `null` without a
//   list of the other kind removes it; the text stays as given (AK8).
// - Stored: a variant given twice is stored once, like the targets of a relation-valued property.
//   A variant the criterion stores already (same UUID and repository, of either kind) keeps its
//   stored entry, so saving never confirms an outdated entry (D-042) and an entry whose variant lies
//   in a repository missing here stays as it is (SR-006 AK3, AK7); any other gets the variant's
//   current version and title (`currentTarget`).
import { CommandError, commandErrorOrThrow } from "../catalog.js";
import type { ElementInputValue, MetamodelEffectiveType } from "../generated/types.js";
import type { Metamodel } from "../metamodel/index.js";
import { propertyWithMeaning, typesWithMeaning } from "../metamodel/index.js";
import { acceptanceCriteriaKeyOf, carriedCriteria } from "./acceptance-criteria.js";
import type { CriterionValidityKind } from "./criterion-items.js";
import {
  CRITERION_VALIDITY_KINDS,
  criterionKey,
  criterionText,
  criterionValidityFields,
  hasCriterionValidity,
  isCriterionMapping,
  namesCriterionValidity,
} from "./criterion-items.js";
import { pairByText } from "./criterion-pairs.js";
import { isVersion } from "./is-version.js";
import type { ShortIds } from "./short-id.js";
import type { TargetContext } from "./targets.js";
import { currentTarget, relationTargetRefs, targetRecord } from "./targets.js";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export { namesCriterionValidity } from "./criterion-items.js";

const refused = (
  property: string,
  index: number,
  reason: string,
  message: string,
  item?: unknown,
): CommandError => {
  const key = criterionKey(item) ?? (isRecord(item) ? item["key"] : undefined);
  return new CommandError("input.invalid", `${property} item ${String(index + 1)}: ${message}`, {
    key: property,
    index,
    position: index + 1,
    reason,
    ...(typeof key === "string" ? { criterionKey: key } : {}),
  });
};

/** Whether elements of `type` can hold a validity: the type has the property with the meaning `validity` (D-020). */
const hasValidityProperty = (metamodel: Metamodel, type: MetamodelEffectiveType): boolean => {
  const property = propertyWithMeaning(metamodel, "validity");
  return property !== undefined && type.properties.includes(property.key);
};

/**
 * The validity `item` names checked in its form (AK7): not two lists, no empty list, and a list only
 * on an element whose type has the property with the meaning `validity`. `index` counts from 0.
 */
const checkNamed = (
  metamodel: Metamodel,
  type: MetamodelEffectiveType,
  property: string,
  index: number,
  item: Readonly<Record<string, unknown>>,
): void => {
  const lists = CRITERION_VALIDITY_KINDS.filter((kind) => Array.isArray(item[kind]));
  if (lists.length > 1) {
    throw refused(
      property,
      index,
      "criterion-validity-both",
      "only-in and not-in are both given with a list; an acceptance criterion holds only in, or not in, its variants, never both",
      item,
    );
  }
  const [kind] = lists;
  if (kind === undefined) {
    return;
  }
  if ((item[kind] as unknown[]).length === 0) {
    throw refused(
      property,
      index,
      "criterion-validity-empty",
      `${kind} is an empty list; name at least one variant, or give ${kind}: null to remove the validity`,
      item,
    );
  }
  if (!hasValidityProperty(metamodel, type)) {
    throw refused(
      property,
      index,
      "criterion-validity-no-validity-property",
      `${kind} cannot be set: the type ${type.name} has no property with the meaning validity, so its elements hold in no variant`,
      item,
    );
  }
};

/**
 * The validity named in the values of a write, checked before any file is read (see the file
 * comment): `only-in` and `not-in` only in an entry of the acceptance criteria, each in its form.
 * `values` are the property values by key (`set`, `properties`), if given; `items` the entries by
 * number of `setItems`, as `[key, [position, value][]]`.
 */
export const checkCriterionValidityInput = (
  metamodel: Metamodel,
  type: MetamodelEffectiveType,
  values: Readonly<Record<string, unknown>> | undefined,
  items: readonly (readonly [string, readonly (readonly [number, unknown])[]])[] = [],
): void => {
  const criteria = acceptanceCriteriaKeyOf(metamodel);
  const check = (key: string, index: number, item: unknown): void => {
    if (!namesCriterionValidity(item)) {
      return;
    }
    if (key !== criteria) {
      throw refused(
        key,
        index,
        "not-a-criterion",
        `only-in and not-in belong to an acceptance criterion, not to ${key}`,
      );
    }
    checkNamed(metamodel, type, key, index, item);
  };
  for (const [key, value] of Object.entries(values ?? {})) {
    (Array.isArray(value) ? (value as unknown[]) : [value]).forEach((item, index) => {
      check(key, index, item);
    });
  }
  for (const [key, byPosition] of items) {
    for (const [position, item] of byPosition) {
      check(key, position - 1, item);
    }
  }
};

/** The target a stored or given entry names: its UUID and repository, the source's own when it names none. */
const targetKey = (item: { readonly id: string; readonly repository?: unknown }, source: string): string =>
  JSON.stringify([item.id, item.repository ?? source]);

const hasId = (item: unknown): item is { readonly id: string; readonly repository?: unknown } =>
  isRecord(item) && typeof item["id"] === "string";

/** The entries of both kinds a stored criterion holds, each a target with an `id`. */
const storedEntries = (stored: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Object.values(criterionValidityFields(stored))
    .flatMap((entries) => (Array.isArray(entries) ? (entries as unknown[]) : []))
    .filter(hasId);

/** The failures to name a variant that keep a stored entry without version (see the file comment). */
const REF_FAILURES: ReadonlySet<string> = new Set(["ref.unknown", "ref.ambiguous"]);

/** What storing a given validity needs: the workspace state as read, with the short IDs of the store. */
export interface ValidityContext extends TargetContext {
  readonly shortIds: ShortIds;
}

/**
 * The entries `given` (`kind` of the criterion at `index` of `property`) as stored: each variant once,
 * a variant `stored` holds kept as stored, any other with its current version (see the file comment).
 */
const storedValidity = async (
  context: ValidityContext,
  sourceRepository: string,
  property: string,
  index: number,
  kind: CriterionValidityKind,
  given: readonly unknown[],
  stored: unknown,
): Promise<Readonly<Record<string, unknown>>[]> => {
  const label = `${property} item ${String(index + 1)} ${kind}`;
  const refs = relationTargetRefs(context.store, context.shortIds, label, given as ElementInputValue) as {
    readonly id: string;
    readonly repository?: string;
  }[];
  const pool = storedEntries(stored);
  const variants = new Set(typesWithMeaning(context.metamodel, "variant").map((t) => t.key));
  const seen = new Set<string>();
  const once = refs
    .map((ref) => ({ ...ref, id: ref.id.toLowerCase() }))
    .filter((ref) => {
      const key = targetKey(ref, sourceRepository);
      const first = !seen.has(key);
      seen.add(key);
      return first;
    });
  return Promise.all(
    once.map(async (ref) => {
      const same = pool.filter(
        (s) =>
          hasId(s) && targetKey(s as { id: string }, sourceRepository) === targetKey(ref, sourceRepository),
      );
      const kept = same.find((s) => isVersion(s["version"]));
      if (kept !== undefined) {
        return kept;
      }
      try {
        const record = targetRecord(context, sourceRepository, ref);
        if (!variants.has(record.type)) {
          throw new CommandError(
            "input.invalid",
            `${label}: ${ref.id} is no variant (its type ${record.type} has no meaning variant)`,
            {
              key: property,
              index,
              position: index + 1,
              reason: "criterion-validity-not-a-variant",
              ref: ref.id,
            },
          );
        }
        return { ...(await currentTarget(context, sourceRepository, ref)) };
      } catch (error) {
        const failed = commandErrorOrThrow(error);
        const [unversioned] = same;
        if (unversioned !== undefined && REF_FAILURES.has(failed.code)) {
          return unversioned;
        }
        if (failed.code === "input.invalid") {
          throw failed;
        }
        throw new CommandError(failed.code, `${failed.message} (in ${label})`, {
          ...failed.details,
          key: property,
        });
      }
    }),
  );
};

/**
 * The acceptance criteria `written` (`withCriterionKeys` of the given entries, so a given validity is
 * still as given) with the validity of each entry `named` holds as stored (see the file comment):
 * the given list stored, the other kind dropped, or none for `null`. `storedOf(index)` is the
 * criterion the file holds now for that entry, whose entries are kept.
 */
export const setCriterionValidity = async (
  context: ValidityContext,
  sourceRepository: string,
  property: string,
  written: readonly unknown[],
  named: (index: number) => boolean,
  storedOf: (index: number) => unknown,
): Promise<unknown[]> =>
  Promise.all(
    written.map(async (item, index) => {
      if (!named(index) || !isCriterionMapping(item) || !hasCriterionValidity(item)) {
        return item;
      }
      const fields = criterionValidityFields(item);
      const { "only-in": _onlyIn, "not-in": _notIn, ...base } = item as Readonly<Record<string, unknown>>;
      const kind = CRITERION_VALIDITY_KINDS.find((k) => Array.isArray(fields[k]));
      if (kind === undefined) {
        return base;
      }
      const entries = await storedValidity(
        context,
        sourceRepository,
        property,
        index,
        kind,
        fields[kind] as unknown[],
        storedOf(index),
      );
      return { ...base, [kind]: entries };
    }),
  );

/**
 * The stored criterion of each entry of `items` (the acceptance criteria as `reconcileCriteria` keyed
 * them) in the stored list `previous`, the way `reconcileCriteria` matched it: the one with the
 * entry's key, else the first stored criterion without a usable key (`carriedCriteria`) with the
 * entry's text that no other entry took, the version in a reference left out (`pairByText`, D-042).
 */
export const storedCriteriaOf = (previous: unknown, items: readonly unknown[]): unknown[] => {
  const carried = carriedCriteria(previous);
  const byKey = new Map(carried.map((stored) => [criterionKey(stored), stored]));
  const textOf = (item: unknown): string[] =>
    [criterionText(item)].filter((text) => typeof text === "string");
  const unkeyed = carried.flatMap((stored) =>
    criterionKey(stored) === undefined ? textOf(stored).map((text) => ({ text, stored })) : [],
  );
  const known = items.map((item) => {
    const key = criterionKey(item);
    return key === undefined ? undefined : byKey.get(key);
  });
  const pairs = pairByText(
    unkeyed.map(({ text }) => text),
    items.map((item, at) => (known[at] === undefined ? textOf(item)[0] : undefined)),
  );
  return items.map((_, at) => known[at] ?? unkeyed[pairs[at] ?? -1]?.stored);
};

/** Whether the given entry at `index` of `given` names `only-in` or `not-in` (`setCriterionValidity`). */
export const namedAt =
  (given: readonly unknown[]) =>
  (index: number): boolean =>
    namesCriterionValidity(given[index]);
