// The names of the values of one enumeration in the list of SR-055, and which values a key under
// `values` or `omit-values` of a mapping entry names (SR-168 AK2, AK3). The import reads the file's
// datatypes, the export in the source's model (source-export.ts) the stored ones; both name a value
// by IDENTIFIER and LONG-NAME, the export with the key `long-name`, so they pass both apart.

/** An enumeration value by IDENTIFIER and LONG-NAME. */
export interface NamedValue {
  readonly identifier: string;
  readonly longName?: string | undefined;
}

const identifierSets = new WeakMap<readonly { readonly identifier: string }[], ReadonlySet<string>>();

/** The IDENTIFIERs of `values`, computed once per enumeration. */
export const identifiersOf = (values: readonly { readonly identifier: string }[]): ReadonlySet<string> => {
  let identifiers = identifierSets.get(values);
  if (identifiers === undefined) {
    identifiers = new Set(values.map((v) => v.identifier));
    identifierSets.set(values, identifiers);
  }
  return identifiers;
};

/**
 * The name of each value of an enumeration in file order (SR-168 AK2): its LONG-NAME, or its
 * IDENTIFIER where the LONG-NAME is missing or `""`, another value has the same one, or it is the
 * IDENTIFIER of another value. So no two values get the same name.
 */
export const namedValues = <V extends NamedValue>(
  values: readonly V[],
): { readonly value: V; readonly name: string }[] => {
  const identifiers = identifiersOf(values);
  const counts = new Map<string, number>();
  for (const { longName } of values) {
    if (longName !== undefined) {
      counts.set(longName, (counts.get(longName) ?? 0) + 1);
    }
  }
  return values.map((value) => {
    const { identifier, longName } = value;
    const own =
      longName !== undefined &&
      longName !== "" &&
      counts.get(longName) === 1 &&
      (longName === identifier || !identifiers.has(longName));
    return { value, name: own ? longName : identifier };
  });
};

/** The names of `namedValues` alone. */
export const valueNames = (values: readonly NamedValue[]): string[] =>
  namedValues(values).map(({ name }) => name);

/**
 * Whether `key` names the value `identifier`/`longName` of an enumeration with the IDENTIFIERs
 * `identifiers` (SR-168 AK3): the IDENTIFIER of a value names only that value; another key names each
 * value whose LONG-NAME it is. A name from `valueNames` thus names only its own value.
 */
export const keyNames = (
  identifiers: ReadonlySet<string>,
  key: string,
  identifier: string,
  longName: string | undefined,
): boolean => (identifiers.has(key) ? key === identifier : key === longName);

/** The name of `value` among `values` in the list of SR-055 (SR-168 AK2), its IDENTIFIER if it is not one of them. */
export const valueName = (values: readonly NamedValue[], value: NamedValue): string =>
  namedValues(values).find((named) => named.value === value)?.name ?? value.identifier;
