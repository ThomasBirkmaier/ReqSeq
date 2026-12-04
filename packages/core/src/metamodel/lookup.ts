// Finding types by their key (SR-012, D-043): element files hold the key of their type, the tool
// shows its name. Only the key finds a type, never the name, so renaming a type changes no file.
import { CommandError } from "../catalog.js";
import type {
  MetamodelKey,
  MetamodelProperty,
  MetamodelRelationKind,
  MetamodelStatus,
} from "../generated/types.js";
import type { EffectiveType } from "./inheritance.js";
import type { Metamodel } from "./load.js";

/** One index per metamodel object; a reset of the metamodel state makes a new object. */
const indexes = new WeakMap<Metamodel, ReadonlyMap<MetamodelKey, EffectiveType>>();

const indexOf = (metamodel: Metamodel): ReadonlyMap<MetamodelKey, EffectiveType> => {
  const known = indexes.get(metamodel);
  if (known !== undefined) {
    return known;
  }
  const index = new Map(metamodel.effectiveTypes.map((t) => [t.key, t]));
  indexes.set(metamodel, index);
  return index;
};

/** The effective type with this key (its `name` is what the tool shows); undefined if unknown. */
export const findType = (metamodel: Metamodel, key: MetamodelKey): EffectiveType | undefined =>
  indexOf(metamodel).get(key);

/** How a message names the type `key` (#2200): by its name, or by the key for a type the metamodel does not have. */
export const typeName = (metamodel: Metamodel, key: MetamodelKey): string =>
  findType(metamodel, key)?.name ?? key;

/**
 * The type a new element gets (for `element.create`, SR-001, SR-064): its key goes into the file,
 * its effective `properties` and `required` are what the element has. Throws `input.invalid` with
 * `details.type` and `details.reason` (`unknown` or `abstract`) when no element of it can be created.
 */
export const typeForNewElement = (metamodel: Metamodel, key: MetamodelKey): EffectiveType => {
  const type = findType(metamodel, key);
  if (type === undefined) {
    throw new CommandError("input.invalid", `Unknown type ${key}: the metamodel has no type with this key`, {
      type: key,
      reason: "unknown",
    });
  }
  if (type.abstract) {
    throw new CommandError(
      "input.invalid",
      `Type ${key} is abstract: elements of this type cannot be created`,
      { type: key, reason: "abstract" },
    );
  }
  return type;
};

/**
 * The status definitions elements of `type` may have (`type.statuses`, ThomasBirkmaier/ReqSeq-archive#306), in metamodel order;
 * empty for a type without status. A key no status defines (kept only while a metamodel file is
 * faulty) is left out.
 */
export const typeStatuses = (metamodel: Metamodel, type: EffectiveType): readonly MetamodelStatus[] => {
  const allowed = new Set(type.statuses);
  return metamodel.statuses.filter((s) => allowed.has(s.key));
};

/**
 * Whether `type` has a status that is not marked invalid (ThomasBirkmaier/ReqSeq-archive#344, option 1). Only then does an element
 * of it need a status (`element.missing-status`) and get one from `element.create`. A type whose
 * statuses are all marked invalid, e.g. `statuses: [retired]`, has an optional status: an element
 * without one is current, and `element.supersede` retires it (D-044, D-045).
 */
export const hasWorkingStatus = (metamodel: Metamodel, type: EffectiveType): boolean =>
  typeStatuses(metamodel, type).some((s) => s.invalid !== true);

/**
 * Whether setting `status` on an element of `type` records its status version (SR-175 AK1): the type
 * has the status, and the metamodel marks it neither initial nor invalid. So in a type without the
 * initial status, or a metamodel that marks none, every status of the type that is not invalid
 * counts. The one rule for `element.setStatus`, the hint of SR-175 and the app.
 */
export const recordsStatusVersion = (metamodel: Metamodel, type: EffectiveType, status: string): boolean =>
  typeStatuses(metamodel, type).some((s) => s.key === status && s.initial !== true && s.invalid !== true);

/** What the metamodel defines under a frontmatter key: a property or a relation kind. */
export type KeyDefinition =
  | { readonly kind: "property"; readonly definition: MetamodelProperty }
  | { readonly kind: "relation"; readonly definition: MetamodelRelationKind };

const keyIndexes = new WeakMap<Metamodel, ReadonlyMap<string, KeyDefinition>>();

/**
 * The definition of a frontmatter key, undefined for a key the metamodel does not know (SR-016).
 * Keys are unique across properties and relation kinds (ADR-0004); should a property and a
 * relation kind share one anyway, the property wins, in every check that uses this lookup.
 */
export const keyDefinition = (metamodel: Metamodel, key: string): KeyDefinition | undefined => {
  let index = keyIndexes.get(metamodel);
  if (index === undefined) {
    const built = new Map<string, KeyDefinition>();
    for (const definition of metamodel.relations) {
      built.set(definition.key, { kind: "relation", definition });
    }
    for (const definition of metamodel.properties) {
      built.set(definition.key, { kind: "property", definition });
    }
    keyIndexes.set(metamodel, built);
    index = built;
  }
  return index.get(key);
};

const typeSets = new WeakMap<Metamodel, Map<string, ReadonlySet<MetamodelKey>>>();
const NO_TYPES: ReadonlySet<MetamodelKey> = new Set();

/**
 * The keys of the types that have the property `key`, also inherited (SR-012 AK2), from the
 * effective types of `metamodel` (SR-069 AK5, the condition `unfilled`). Empty when `key` is no
 * property of the metamodel, such as a relation kind or an unknown key; a type the metamodel does
 * not know is never in it, also while a metamodel file is faulty. Kept per metamodel object and
 * property, never for another key, so a server that is asked for any key does not grow.
 */
export const typesWithProperty = (metamodel: Metamodel, key: string): ReadonlySet<MetamodelKey> => {
  if (keyDefinition(metamodel, key)?.kind !== "property") {
    return NO_TYPES;
  }
  let byKey = typeSets.get(metamodel);
  if (byKey === undefined) {
    byKey = new Map();
    typeSets.set(metamodel, byKey);
  }
  let types = byKey.get(key);
  if (types === undefined) {
    types = new Set(metamodel.effectiveTypes.filter((t) => t.properties.includes(key)).map((t) => t.key));
    byKey.set(key, types);
  }
  return types;
};

const markdownSets = new WeakMap<Metamodel, ReadonlySet<string>>();

/**
 * The keys of the properties marked `markdown` (SR-127): kind `text`, never the title or an
 * identifier (a metamodel that marks those is not valid). A key counts in every element that holds
 * it, as relation keys do. Built once per metamodel object, so the store passes read it without a
 * lookup per element (N-036). Empty for a metamodel that is not valid: whatever it marks is not
 * trusted.
 */
export const markdownKeysOf = (metamodel: Metamodel): ReadonlySet<string> => {
  let keys = markdownSets.get(metamodel);
  if (keys === undefined) {
    keys = new Set(
      metamodel.valid ? metamodel.properties.flatMap((p) => (p.markdown === true ? [p.key] : [])) : [],
    );
    markdownSets.set(metamodel, keys);
  }
  return keys;
};

/**
 * Whether a list of type keys (`source-types`, `target-types`) allows the type `typeKey`: an
 * absent list allows every type, an empty one none, and a type in the list also allows every type
 * that extends it, over any number of levels (SR-012). A type the metamodel does not know is
 * allowed only by its own key.
 */
export const allowsType = (
  list: readonly MetamodelKey[] | undefined,
  typeKey: MetamodelKey,
  metamodel: Metamodel,
): boolean => {
  if (list === undefined) {
    return true;
  }
  if (list.includes(typeKey)) {
    return true;
  }
  return findType(metamodel, typeKey)?.ancestors.some((key) => list.includes(key)) === true;
};
