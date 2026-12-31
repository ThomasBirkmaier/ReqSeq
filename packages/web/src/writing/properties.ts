// The values of the properties that are no texts of the page, and the targets of the relations: what the file has, what
// the page has, and the difference as `element.update` takes it. A value is a list of texts, whatever its kind: the keys
// of choices, numbers and dates as typed, the targets of a relation. An empty list is no value.
import type { ElementGetOutput } from "@reqseq/core";
import type { Metamodel } from "../meaning.js";
import { isOrigin, listProps, noteProps, propDef, propsOf, statementProp } from "../meaning.js";
import type { Change, UpdateFields } from "./values.js";
import { entriesOf, textIn } from "./values.js";

/** By property or relation kind. */
type Held = Readonly<Record<string, readonly string[]>>;

export interface Properties {
  readonly values: Held;
  /** The UUIDs of the targets by relation kind, for the kinds the page writes. */
  readonly relations: Held;
}

/** An entry of a value as the file has it. */
interface Stored {
  readonly raw: unknown;
  /** Its number in the list, from 1. */
  readonly number: number;
}

/** What the file has: also each entry as it stands there, by property. */
export interface FileProperties extends Properties {
  readonly stored: Readonly<
    Record<string, { readonly isList: boolean; readonly entries: readonly Stored[] }>
  >;
}

/** The change of a relation kind names it so, since a property can have the same key. */
const RELATION = "relation:";
export const relationId = (kind: string): string => `${RELATION}${kind}`;
export const kindOf = (field: string): string | undefined =>
  field.startsWith(RELATION) ? field.slice(RELATION.length) : undefined;

/** The texts of an element whose value is none, such as a list: the page shows and writes them as values. */
export const oddTexts = (
  mm: Metamodel,
  { type, properties }: Pick<ElementGetOutput["element"], "type" | "properties">,
): string[] =>
  [...noteProps(mm, type), statementProp(mm, type) ?? ""].filter((key) => {
    const value = properties[key];
    return value !== undefined && value !== null && typeof value !== "string";
  });

/** The properties of `type` whose values the page writes; an import alone writes the origin of an element. */
export function valueProps(mm: Metamodel, type: string): string[] {
  const texts = new Set([...noteProps(mm, type), ...listProps(mm, type), statementProp(mm, type)]);
  return propsOf(mm, type).filter((key) => {
    const d = propDef(mm, key);
    return (
      d !== undefined &&
      !texts.has(key) &&
      !isOrigin(mm, key) &&
      d.meaning !== "title" &&
      d.meaning !== "acceptance-criteria"
    );
  });
}

/** The target of a relation property as one text: its UUID, with its repository where that is another one. */
export const targetText = (id: string, repository?: string): string =>
  repository === undefined ? id : `${id} ${repository}`;
export function targetIn(text: string): { readonly id: string; readonly repository?: string } {
  const at = text.indexOf(" ");
  return at === -1 ? { id: text } : { id: text.slice(0, at), repository: text.slice(at + 1) };
}

/** The target an entry of a relation property names; undefined for an entry of another form. */
function targetOf(raw: unknown): string | undefined {
  const { id, repository } = (raw ?? {}) as Readonly<Record<string, unknown>>;
  return typeof id === "string"
    ? targetText(id, typeof repository === "string" ? repository : undefined)
    : undefined;
}

/** What `element.get` has of them; `kinds` are the relation kinds the page writes. */
export function propertiesOf(
  mm: Metamodel,
  { element: e }: ElementGetOutput,
  kinds: readonly string[],
): FileProperties {
  const keys = [...valueProps(mm, e.type), ...oddTexts(mm, e)];
  const entries = (key: string): Stored[] =>
    entriesOf(e.properties[key]).flatMap((raw, i) => (raw === "" ? [] : [{ raw, number: i + 1 }]));
  const textOf = (key: string, { raw }: Stored): string =>
    (propDef(mm, key)?.kind === "relation" ? targetOf(raw) : undefined) ?? textIn(raw);
  const targetsOf = (kind: string): string[] =>
    e.relations.flatMap((r) =>
      r.direction === "out" && r.property !== true && r.kind === kind ? [r.id] : [],
    );
  return {
    values: Object.fromEntries(keys.map((key) => [key, entries(key).map((x) => textOf(key, x))])),
    stored: Object.fromEntries(
      keys.map((key) => [key, { isList: Array.isArray(e.properties[key]), entries: entries(key) }]),
    ),
    relations: Object.fromEntries(kinds.map((kind) => [kind, targetsOf(kind)])),
  };
}

export const isSame = (a: readonly string[] = [], b: readonly string[] = []): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);
/** Whether two lists have the same entries, in whatever order. */
export const hasSame = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x) => b.includes(x)) && b.every((x) => a.includes(x));

/** Whether the order and the repetition of the entries say nothing, as in choices and targets, but not in typed entries. */
export const isSet = (mm: Metamodel, key: string): boolean =>
  ["choice", "relation"].includes(propDef(mm, key)?.kind ?? "");

/** A number as it is saved: `5.0` is 5. What the file has stays as it reads. */
const asSaved = (text: string, was: readonly string[]): string =>
  was.includes(text) || text.trim() === "" || !Number.isFinite(Number(text)) ? text : String(Number(text));

/** `own` with what is the same as in the file as the file has it, whatever the order of targets and choices. */
export function settled(mm: Metamodel, file: Properties, own: Properties): Properties {
  const settle = (was: readonly string[] = [], mine: readonly string[]): readonly string[] =>
    hasSame(was, mine) ? was : mine;
  return {
    values: Object.fromEntries(
      Object.entries(own.values).map(([key, mine]) => {
        const was = file.values[key] ?? [];
        if (isSet(mm, key)) {
          return [key, settle(was, mine)];
        }
        return [key, propDef(mm, key)?.kind === "number" ? mine.map((text) => asSaved(text, was)) : mine];
      }),
    ),
    relations: Object.fromEntries(
      Object.entries(own.relations).map(([kind, mine]) => [kind, settle(file.relations[kind], mine)]),
    ),
  };
}

const without = (a: readonly string[], b: readonly string[]): string[] => a.filter((x) => !b.includes(x));
const changedKeys = (file: Held, own: Held): string[] =>
  Object.keys(own).filter((key) => !isSame(file[key], own[key]));

/** What saving would change of them. */
export const propertyChanges = (file: Properties, own: Properties): Change[] => [
  ...changedKeys(file.values, own.values).map((field) => ({ field })),
  ...changedKeys(file.relations, own.relations).map((kind) => ({ field: relationId(kind) })),
];

/** How many changes a person counts: of a relation kind each target, of the rest each change. */
export function countOf(changes: readonly Change[], file: Properties, own: Properties): number {
  return changes
    .map(({ field }) => {
      const kind = kindOf(field);
      if (kind === undefined) {
        return 1;
      }
      const [was = [], now = []] = [file.relations[kind], own.relations[kind]];
      return without(was, now).length + without(now, was).length;
    })
    .reduce((sum, each) => sum + each, 0);
}

/** An entry of a value beside the file: it stays, goes away or is new. */
export interface ComparedEntry {
  readonly text: string;
  readonly kind: "same" | "del" | "ins";
}

/** The entries in their order, with those that go away and the new ones marked; of a set, the new ones stand last. */
export function comparedEntries(
  was: readonly string[],
  own: readonly string[],
  isAnyOrder: boolean,
): ComparedEntry[] {
  const now = isAnyOrder ? [...was.filter((x) => own.includes(x)), ...without(own, was)] : own;
  // How many entries the rests of both lists have in common, in the same order.
  const common = was.map(() => now.map(() => 0));
  const commonAt = (i: number, j: number): number => common[i]?.[j] ?? 0;
  for (let i = was.length - 1; i >= 0; i--) {
    for (let j = now.length - 1; j >= 0; j--) {
      (common[i] ?? [])[j] =
        was[i] === now[j] ? commonAt(i + 1, j + 1) + 1 : Math.max(commonAt(i + 1, j), commonAt(i, j + 1));
    }
  }
  const out: ComparedEntry[] = [];
  let [i, j] = [0, 0];
  while (i < was.length || j < now.length) {
    const [before, after] = [was[i], now[j]];
    if (before !== undefined && before === after) {
      out.push({ text: before, kind: "same" });
      i++;
      j++;
    } else if (before !== undefined && (after === undefined || commonAt(i + 1, j) >= commonAt(i, j + 1))) {
      out.push({ text: before, kind: "del" });
      i++;
    } else {
      out.push({ text: after ?? "", kind: "ins" });
      j++;
    }
  }
  return out;
}

const isTypedList = (mm: Metamodel, key: string): boolean =>
  propDef(mm, key)?.many === true && !isSet(mm, key);

type SetItems = NonNullable<UpdateFields["setItems"]>;
type Value = NonNullable<UpdateFields["set"]>[string];
type Item = Exclude<Extract<Value, readonly unknown[]>[number], { text?: unknown }>;

/** One text of a value as a command takes it; what does not fit the property goes back as the file has it. */
function inputOf(kind: string | undefined, text: string, stored: readonly Stored[] = []): Item {
  const odd = stored.find(({ raw }) => typeof raw !== "string" && textIn(raw) === text);
  if (odd !== undefined) {
    return odd.raw as Item;
  }
  if (kind === "relation") {
    const target = targetIn(text);
    return target.repository === undefined ? target.id : target;
  }
  return kind === "number" && Number.isFinite(Number(text)) ? Number(text) : text;
}

/** The change of the values as `element.update` takes it. */
function valueFields(mm: Metamodel, file: FileProperties, own: Properties): UpdateFields {
  const set: { -readonly [K in keyof NonNullable<UpdateFields["set"]>]: Value } = {};
  const unset: string[] = [];
  const setItems: { -readonly [K in keyof SetItems]: SetItems[K] } = {};
  for (const key of changedKeys(file.values, own.values)) {
    const d = propDef(mm, key);
    const { isList = false, entries = [] } = file.stored[key] ?? {};
    const was = file.values[key] ?? [];
    const mine = own.values[key] ?? [];
    const items = mine.map((text) => inputOf(d?.kind, text, entries));
    const [first] = items;
    if (first === undefined) {
      unset.push(key);
    } else if (isList && isTypedList(mm, key) && mine.length === entries.length) {
      // Entry by entry, so that the others stay as they are, also one that does not fit.
      setItems[key] = Object.fromEntries(
        items.flatMap((item, i) => (mine[i] === was[i] ? [] : [[String(entries[i]?.number), item]])),
      ) as SetItems[string];
    } else {
      set[key] = d?.many === true || items.length > 1 ? items : first;
    }
  }
  return { set, unset, setItems };
}

/** The change of them as `element.update` takes it, together with the one of the texts. */
export function withProperties(
  fields: UpdateFields,
  mm: Metamodel,
  file: FileProperties,
  own: Properties,
): UpdateFields {
  const values = valueFields(mm, file, own);
  const unset = [...(fields.unset ?? []), ...(values.unset ?? [])];
  const difference = (from: Held, to: Held): Record<string, string[]> =>
    Object.fromEntries(
      changedKeys(file.relations, own.relations)
        .map((kind) => [kind, without(to[kind] ?? [], from[kind] ?? [])] as const)
        .filter(([, ids]) => ids.length > 0),
    );
  const all = {
    set: { ...fields.set, ...values.set },
    setItems: { ...fields.setItems, ...values.setItems },
    addRelations: difference(file.relations, own.relations),
    removeRelations: difference(own.relations, file.relations),
  };
  return {
    ...fields,
    ...(unset.length > 0 ? { unset } : {}),
    ...Object.fromEntries(Object.entries(all).filter(([, each]) => Object.keys(each).length > 0)),
  };
}

/** Whether a value changed here and outside holds both changes afterwards; else what the person set replaces the other. */
export const isMerged = (mm: Metamodel, key: string): boolean =>
  isSet(mm, key) && propDef(mm, key)?.many === true;

/**
 * What the page has after its file went from `before` to `next`: what the person set stays, the rest is the new state.
 * Of several choices or targets each counts for itself; a list of typed entries stays as a whole.
 */
export function mergeProperties(
  mm: Metamodel,
  before: Properties,
  own: Properties,
  next: Properties,
): Properties {
  const merge = (part: "values" | "relations", isEach: (key: string) => boolean): Held =>
    Object.fromEntries(
      Object.entries(next[part]).map(([key, now]) => {
        const was = before[part][key] ?? [];
        const mine = own[part][key] ?? was;
        if (isSame(was, mine)) {
          return [key, now];
        }
        if (isSame(was, now) || !isEach(key)) {
          return [key, mine];
        }
        const kept = without(now, without(was, mine));
        return [key, [...kept, ...without(without(mine, was), kept)]];
      }),
    );
  return {
    values: merge("values", (key) => isMerged(mm, key)),
    relations: merge("relations", () => true),
  };
}
