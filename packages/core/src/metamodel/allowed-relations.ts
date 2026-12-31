// Which relations the metamodel allows from a type to which types (SR-012, SR-067), as pure functions over types and
// relation kinds: over the metamodel core loads (`relation-options.ts`, `lookup.ts`) and over the output of
// `metamodel.get`, which the web UI reads (`@reqseq/core/displays`) while an element is new and `relation.options` has
// none to ask about. So both offer the same. The module imports nothing.

/** A type as far as the rule reads it; `ancestors` are the types it extends, over any number of levels. */
export interface TypeLineage {
  readonly key: string;
  readonly ancestors: readonly string[];
}

/** A relation kind as far as the rule reads it: its type lists. */
export interface RelationEnds {
  readonly key: string;
  readonly "source-types"?: readonly string[] | undefined;
  readonly "target-types"?: readonly string[] | undefined;
}

/**
 * Whether a list of type keys allows `type`: an absent list allows every type, an empty one none, and a type in the
 * list also allows every type that extends it.
 */
export const listAllows = (list: readonly string[] | undefined, type: TypeLineage): boolean =>
  list === undefined || list.includes(type.key) || type.ancestors.some((key) => list.includes(key));

/**
 * The relation kinds an element of the type `typeKey` may get, in the order of `relations`, each with every type its
 * target may have, in the order of `types`. A kind whose targets allow no type is left out; a type that is not in
 * `types` gets no kind.
 */
export function relationsFrom<K extends RelationEnds>(
  metamodel: { readonly types: readonly TypeLineage[]; readonly relations: readonly K[] },
  typeKey: string,
): { readonly kind: K; readonly targetTypes: readonly string[] }[] {
  const source = metamodel.types.find(({ key }) => key === typeKey);
  if (source === undefined) {
    return [];
  }
  return metamodel.relations.flatMap((kind) => {
    const targetTypes = listAllows(kind["source-types"], source)
      ? metamodel.types.filter((type) => listAllows(kind["target-types"], type)).map(({ key }) => key)
      : [];
    return targetTypes.length === 0 ? [] : [{ kind, targetTypes }];
  });
}
