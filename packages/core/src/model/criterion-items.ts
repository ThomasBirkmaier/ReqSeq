// The items of an acceptance criteria list (D-072, SR-204, ADR-0004): a text without criterion key,
// or a block mapping `{ key, text }` with its criterion key, which may also hold the criterion's own
// validity, `only-in` or `not-in` with a list of variants (D-020, SR-261). Pure, without imports, so the
// display models can read the items too (ADR-0019). Also the bracket token of a test
// name, `[<ref>/AK-<key>]` (SR-029 AK10, SR-205 AK1): `criterionReference` writes it, and
// `bracketReference` reads it for enrich-junit (`criterionRefsOf`), element.resolve and the app's
// "Go to", so all of them split it the same way, at the first `/`.

/** A criterion as the element file stores it with its criterion key (ADR-0004). */
export interface KeyedCriterion {
  readonly key: string;
  readonly text: string;
}

/** The keys of a criterion's own validity (D-020, SR-261 AK1): `only-in` or `not-in`, never both. */
export const CRITERION_VALIDITY_KINDS = ["only-in", "not-in"] as const;

/** The kind of a criterion's validity: it holds only in, or not in, the variants it lists (D-020). */
export type CriterionValidityKind = (typeof CRITERION_VALIDITY_KINDS)[number];

/** Whether `key` is a key of a criterion's validity (`only-in`, `not-in`). */
export const isCriterionValidityKey = (key: string): key is CriterionValidityKind =>
  key === "only-in" || key === "not-in";

/** The form of a criterion key (SR-204 AK5): a lower-case letter, then 3 to 15 lower-case letters or digits. */
export const CRITERION_KEY = /^[a-z][a-z0-9]{3,15}$/;

/** Whether `value` is a criterion key in its form (SR-204 AK5). */
export const isCriterionKey = (value: unknown): value is string =>
  typeof value === "string" && CRITERION_KEY.test(value);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether `value` is a mapping with a string `text` and no key other than `key`, `text`, `only-in`
 * and `not-in`: a criterion as a caller gives it (`key` optional, of any type) or as a file holds
 * it, with or without its own validity (SR-261). The form of a validity is not checked here; the
 * workspace check is to report a malformed one (SR-261 AK4, #2772).
 */
export const isCriterionMapping = (
  value: unknown,
): value is { readonly text: string; readonly key?: unknown } =>
  isRecord(value) &&
  typeof value["text"] === "string" &&
  Object.keys(value).every((k) => k === "key" || k === "text" || isCriterionValidityKey(k));

/**
 * Whether `value` is a criterion with its key as a file stores it: a string `key` and a string
 * `text`, and else only the keys of its validity (`isCriterionMapping`).
 */
export const isKeyedCriterion = (value: unknown): value is KeyedCriterion =>
  isCriterionMapping(value) && typeof value.key === "string";

/** Whether a criterion mapping names a validity of its own: it has `only-in` or `not-in`, of any value. */
export const hasCriterionValidity = (value: unknown): boolean =>
  isCriterionMapping(value) && CRITERION_VALIDITY_KINDS.some((kind) => Object.hasOwn(value, kind));

/**
 * Whether an item names `only-in` or `not-in` (of any value): a criterion with a validity of its own,
 * also one that is no criterion mapping (another key beside them, no text), which the workspace check
 * reports (SR-261 AK4).
 */
export const namesCriterionValidity = (item: unknown): item is Readonly<Record<string, unknown>> =>
  isRecord(item) && CRITERION_VALIDITY_KINDS.some((kind) => Object.hasOwn(item, kind));

/**
 * The validity fields of a criterion mapping (`only-in`, `not-in`) as it holds them, in that order;
 * empty for any other item.
 */
export const criterionValidityFields = (item: unknown): Readonly<Record<string, unknown>> => {
  if (!isCriterionMapping(item)) {
    return {};
  }
  const record = item as Readonly<Record<string, unknown>>;
  return Object.fromEntries(
    CRITERION_VALIDITY_KINDS.filter((kind) => Object.hasOwn(record, kind)).map((kind) => [
      kind,
      record[kind],
    ]),
  );
};

/**
 * `item` with `map` applied to each entry of its validity fields (`criterionValidityFields`): each
 * item of a list, any other value as one entry. The new item holds the results themselves, so an
 * object `map` returns is the one the item holds. `item` itself when it names no validity.
 */
export const mapCriterionEntries = (item: unknown, map: (entry: unknown) => unknown): unknown => {
  const fields = Object.entries(criterionValidityFields(item));
  if (fields.length === 0) {
    return item;
  }
  return {
    ...(item as Readonly<Record<string, unknown>>),
    ...Object.fromEntries(
      fields.map(([kind, value]) => [kind, Array.isArray(value) ? value.map(map) : map(value)]),
    ),
  };
};

/** A criterion's validity in its form (D-020): one kind with a list of at least one entry. */
export interface CriterionValidity {
  readonly kind: CriterionValidityKind;
  readonly entries: readonly unknown[];
}

/**
 * The validity of a criterion in its form (SR-261 AK1): exactly one of `only-in` and `not-in`,
 * holding a list that is not empty. Undefined without one, or for one of another form (AK4 reports it).
 */
export const criterionValidity = (item: unknown): CriterionValidity | undefined => {
  const fields = Object.entries(criterionValidityFields(item));
  const [only] = fields;
  if (fields.length !== 1 || only === undefined) {
    return undefined;
  }
  const [kind, entries] = only as [CriterionValidityKind, unknown];
  return Array.isArray(entries) && entries.length > 0 ? { kind, entries } : undefined;
};

/**
 * A criterion's validity as the holding rule and the comparison read it: its kind and the UUIDs of
 * the variants its entries name. The order, a duplicate, and the stored repository, version and title
 * of an entry do not count (D-027, as the version counts it, SR-091 AK7).
 */
export interface CriterionValidityIds {
  readonly only: boolean;
  readonly ids: ReadonlySet<string>;
}

/**
 * The variant UUID an entry names as the validity of a requirement reads it (`validityTarget` of the
 * variants block): a string `id`, with no `repository` or a string one; undefined otherwise.
 */
const entryId = (entry: unknown): string | undefined =>
  isRecord(entry) &&
  typeof entry["id"] === "string" &&
  (entry["repository"] === undefined || typeof entry["repository"] === "string")
    ? entry["id"]
    : undefined;

/**
 * The validity of `item` as one rule reads it for holding (D-020) and for the difference since a
 * baseline (SR-051 AK8): undefined without a validity, and for one of another form (SR-261 AK4: not
 * exactly one of `only-in` and `not-in` with a list that is not empty, or an entry for which `idOf`
 * names no variant), so such a criterion holds wherever its requirement holds.
 */
export const criterionValidityIds = (
  item: unknown,
  idOf: (entry: unknown) => string | undefined = entryId,
): CriterionValidityIds | undefined => {
  const validity = criterionValidity(item);
  if (validity === undefined) {
    return undefined;
  }
  const ids = new Set<string>();
  for (const entry of validity.entries) {
    const id = idOf(entry);
    if (id === undefined) {
      return undefined;
    }
    ids.add(id);
  }
  return { only: validity.kind === "only-in", ids };
};

/** Whether two validities read by `criterionValidityIds` differ: in kind or in the set of variants. */
export const validitiesDiffer = (
  a: CriterionValidityIds | undefined,
  b: CriterionValidityIds | undefined,
): boolean =>
  a === undefined || b === undefined
    ? a !== b
    : a.only !== b.only || a.ids.size !== b.ids.size || [...a.ids].some((id) => !b.ids.has(id));

/** A criterion's validity as an output names it (`data-export.schema.json#/$defs/criterionValidity`). */
export interface CriterionValidityOutput {
  readonly kind: CriterionValidityKind;
  readonly variants: Record<string, unknown>[];
}

/**
 * The own validity of a criterion as every output that names the criterion gives it (SR-205 AK5,
 * SR-261 AK1): its kind and its entries as stored, when it has one in its form (`criterionValidity`)
 * of entries that are mappings; nothing otherwise (the workspace check reports one of another form,
 * SR-261 AK4).
 */
export const criterionValidityField = (item: unknown): { readonly validity?: CriterionValidityOutput } => {
  const validity = criterionValidity(item);
  return validity?.entries.every((entry) => isRecord(entry)) === true
    ? { validity: { kind: validity.kind, variants: validity.entries as Record<string, unknown>[] } }
    : {};
};

/** The text of an item: the `text` of a criterion mapping, else the item itself. */
export const criterionText = (item: unknown): unknown => (isCriterionMapping(item) ? item.text : item);

/** The criterion key a file stores for an item (`isKeyedCriterion`), else undefined. */
export const criterionKey = (item: unknown): string | undefined =>
  isKeyedCriterion(item) ? item.key : undefined;

/** The criterion key of an item in its form (`isCriterionKey`), else undefined. */
export const namedCriterionKey = (item: unknown): string | undefined => {
  const key = criterionKey(item);
  return key !== undefined && isCriterionKey(key) ? key : undefined;
};

/** A criterion as an output names it (SR-205 AK2, AK5). */
export interface CriterionName {
  readonly criterion: number;
  readonly key?: string;
  readonly text?: string;
  readonly validity?: CriterionValidityOutput;
}

/**
 * The criterion at `position` (from 1) of `items` as an output names it (SR-205 AK2, AK5): its number,
 * its key and its text, each where it has one, and its own validity where it has one in its form.
 */
export const criterionNameAt = (items: readonly unknown[], position: number): CriterionName => {
  const item = items[position - 1];
  const key = namedCriterionKey(item);
  const text = criterionText(item);
  return {
    criterion: position,
    ...(key === undefined ? {} : { key }),
    ...(typeof text === "string" ? { text } : {}),
    ...criterionValidityField(item),
  };
};

/**
 * A criterion as a message names it (SR-205 AK2): `AK2 (k7f3)` with number and key, `AK2` without
 * key, `AK-k7f3` without number (the key form of a test name, SR-029 AK10).
 */
export const criterionLabel = ({
  criterion,
  key,
}: {
  readonly criterion?: number;
  readonly key?: string;
}): string => {
  if (criterion === undefined) {
    return `AK-${key ?? ""}`;
  }
  return key === undefined ? `AK${String(criterion)}` : `AK${String(criterion)} (${key})`;
};

/** A reference as a bracket token names it (`bracketReference`). */
export interface BracketReference {
  /** The element reference before the first `/`, trimmed. */
  readonly ref: string;
  /**
   * The criterion it names: a number (1 or more) or a criterion key; absent for a token that names
   * the whole requirement (`[SR-036]`, `[SR-036/slow]`).
   */
  readonly criterion?: number | string;
  /** The token as written when it tries to name a criterion but names none (`[SR-036/AK0]`, `[SR-036/AK]`). */
  readonly malformed?: string;
}

/** `[<ref>]` or `[<ref>/<suffix>]`: the ref has no `[`, `]` or `/`, the suffix no `[` or `]`. */
export const BRACKET_TOKEN = /\[[^[\]/]*(?:\/[^[\]]*)?\]/g;
/**
 * A suffix that tries to name an acceptance criterion: `AK` alone, before a digit or before `-`,
 * ASCII case-insensitive.
 */
const AK_LIKE = /^AK(?:[0-9-]|$)/i;
/** The suffix that names one by number: `AK<n>`, n from 1 without leading zero, at most 9 digits. */
const AK_SUFFIX = /^AK[1-9][0-9]{0,8}$/i;
/** The suffix that names one by key: `AK-<key>` (SR-029 AK10), the key in its form (SR-204 AK5). */
const AK_KEY_SUFFIX = /^AK-[a-z][a-z0-9]{3,15}$/i;

/** The criterion of a suffix that tries to name one (`AK<n>` or `AK-<key>`), else `token` as malformed. */
const suffixCriterion = (
  suffix: string,
  token: string,
): Pick<BracketReference, "criterion" | "malformed"> => {
  if (AK_SUFFIX.test(suffix)) {
    return { criterion: Number(suffix.slice(2)) };
  }
  const key = suffix.slice(3);
  return AK_KEY_SUFFIX.test(suffix) && isCriterionKey(key) ? { criterion: key } : { malformed: token };
};

/**
 * What one bracket token of `BRACKET_TOKEN` (with its brackets) names: the reference before the first
 * `/`, and the criterion of a suffix that tries to name one (`AK<n>`, `AK-<key>`; another form such
 * as `AK0`, `AK02`, `AK`, `AK2a` or `AK-x` is `malformed`). Any other suffix names the whole requirement.
 */
export const bracketReference = (token: string): BracketReference => {
  const inner = token.slice(1, -1);
  const slash = inner.indexOf("/");
  const ref = slash < 0 ? inner : inner.slice(0, slash);
  const suffix = slash < 0 ? "" : inner.slice(slash + 1).trim();
  return { ref: ref.trim(), ...(AK_LIKE.test(suffix) ? suffixCriterion(suffix, token) : {}) };
};

/**
 * `text` as one reference to a criterion (SR-205): the whole text, trimmed, is one bracket token
 * (`[SR-036/AK-k7f3]`, `[SR-036]`), or a reference and a suffix that tries to name a criterion
 * without brackets (`SR-036/AK-k7f3`). Undefined for any other text, such as a plain reference or an
 * identifier with a `/` whose suffix names no criterion (`SYS/REQ/001`).
 */
export const criterionReferenceOf = (text: string): BracketReference | undefined => {
  const trimmed = text.trim();
  const tokens = trimmed.match(BRACKET_TOKEN);
  if (tokens?.length === 1 && tokens[0] === trimmed) {
    return bracketReference(trimmed);
  }
  const slash = trimmed.indexOf("/");
  if (slash < 0 || /[[\]]/.test(trimmed) || !AK_LIKE.test(trimmed.slice(slash + 1).trim())) {
    return undefined;
  }
  return bracketReference(`[${trimmed}]`);
};

/** The reference of a test name to the criterion `key` of the element named `name` (SR-205 AK1): `[SR-036/AK-k7f3]`. */
export const criterionReference = (name: string, key: string): string => `[${name}/AK-${key}]`;
