// What the writable element page compares and sends, without the page: the texts and lists of the element as its file
// has them, what the person wrote, and the difference as `element.update` takes it. Only what was changed is sent, so
// saving on a file that changed meanwhile changes nothing else in it.
import type { InputOf } from "../api.js";

/** The two texts every element has; a note is named by its property (`noteId`). */
export const TITLE = "title";
export const TEXT = "text";
const NOTE = "note:";
export const noteId = (property: string): string => `${NOTE}${property}`;
/** The property of a note or a list. */
export const propertyOf = (field: string): string =>
  field.startsWith(NOTE) ? field.slice(NOTE.length) : field;

/** Where an acceptance criterion applies (SR-261), as a command takes it: `only-in` or `not-in` with its variants. */
export type Validity = Readonly<Record<string, unknown>>;

/** An entry of a list as the file holds it. Only acceptance criteria have a key and a validity. */
export interface FileItem {
  readonly text: string;
  /** The entry as it stands in the file, where that is no text; `text` is how it reads. */
  readonly raw?: unknown;
  readonly key?: string;
  readonly validity?: Validity;
}

/** What the file holds of the fields the page writes. */
export interface FileValues {
  /** By `TITLE`, `TEXT` or `noteId`; an empty text where the file has none. */
  readonly texts: Readonly<Record<string, string>>;
  /** By property. */
  readonly lists: Readonly<Record<string, readonly FileItem[]>>;
  /** The lists the file holds as one value: a command takes no single entry of them. */
  readonly singles?: readonly string[];
}

/** An entry of a list as the page holds it. */
export interface OwnItem {
  /** Its position in the list of the file, from 0; undefined for a new one. */
  readonly at: number | undefined;
  /** What the person wrote; undefined while nobody changed the text. */
  readonly text: string | undefined;
  /** The criterion went away on the page; it still has its place there. */
  readonly isGone: boolean;
  readonly key?: string | undefined;
  readonly validity?: Validity | undefined;
}

/** What the page holds; a field it does not show is left out. */
export interface OwnValues {
  /** What the person wrote by field; undefined while nobody changed it. */
  readonly texts: Readonly<Record<string, string | undefined>>;
  readonly lists: Readonly<Record<string, readonly OwnItem[]>>;
}

/** One change, for the words of the bar. */
export interface Change {
  /** The field: an ID of `FileValues.texts` or the property of a list. */
  readonly field: string;
  /** In a list: what happened to an entry, `moved` for the order of all of them. */
  readonly what?: "changed" | "new" | "gone" | "moved";
  /** The number people read: of the page, and of the file for an entry that goes away. */
  readonly number?: number;
  /** The key of a criterion that goes away. */
  readonly key?: string;
}

const isBlank = (text: string): boolean => text.trim() === "";

/** The text of an entry as saving writes it. */
export const textOf = (file: readonly FileItem[], item: OwnItem): string =>
  item.text ?? (item.at === undefined ? "" : (file[item.at]?.text ?? ""));

/** Whether an entry is left out when the page is saved: it went away, or the person left nothing in it. */
export const isLeftOut = (file: readonly FileItem[], item: OwnItem): boolean =>
  item.isGone || ((item.at === undefined || item.text !== undefined) && isBlank(textOf(file, item)));

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether the person changed where a criterion of the file applies. */
export const appliesElsewhere = (
  file: readonly FileItem[],
  item: Pick<OwnItem, "at" | "validity">,
): boolean => item.at !== undefined && !isSame(item.validity, file[item.at]?.validity);

/** Where a criterion applies, as a command takes it: `only-in` without a value takes away what the file has (SR-261 AK8). */
const validityInput = (item: OwnItem): Validity => item.validity ?? { "only-in": null };

function listChanges(field: string, file: readonly FileItem[], own: readonly OwnItem[]): Change[] {
  const kept = own.filter((item) => !isLeftOut(file, item));
  const changed = kept.flatMap((item, i): Change[] => {
    if (item.at === undefined) {
      return [{ field, what: "new", number: i + 1 }];
    }
    return textOf(file, item) === file[item.at]?.text && !appliesElsewhere(file, item)
      ? []
      : [{ field, what: "changed", number: i + 1 }];
  });
  const gone = file.flatMap(({ key }, at): Change[] =>
    kept.some((item) => item.at === at)
      ? []
      : [{ field, what: "gone", number: at + 1, ...(key === undefined ? {} : { key }) }],
  );
  const order = kept.flatMap(({ at }) => at ?? []);
  const isMoved = order.some((at, i) => at < (order[i - 1] ?? 0));
  return [...changed, ...(isMoved ? [{ field, what: "moved" } as const] : []), ...gone];
}

/** What saving would change in the file, in the order of the page. */
export const changesOf = (file: FileValues, own: OwnValues): Change[] => [
  ...Object.entries(own.texts)
    .filter(([field, text]) => text !== undefined && text !== file.texts[field])
    .map(([field]) => ({ field })),
  ...Object.entries(own.lists).flatMap(([field, items]) =>
    listChanges(field, file.lists[field] ?? [], items),
  ),
];

type Values = NonNullable<InputOf<"element.update">["set"]>;
type Item = Extract<Values[string], readonly unknown[]>[number];

/** The fields of `element.update` that carry the change. */
export interface UpdateFields {
  title?: string;
  text?: string;
  set?: Values;
  unset?: string[];
  setItems?: NonNullable<InputOf<"element.update">["setItems"]>;
  addRelations?: Record<string, string[]>;
  removeRelations?: Record<string, string[]>;
}

/** An entry as the list takes it when it is set as a whole. */
function itemInput(file: readonly FileItem[], item: OwnItem, isCriteria: boolean): Item {
  const text = textOf(file, item);
  const stored = item.at === undefined ? undefined : file[item.at];
  if (stored?.raw !== undefined && stored.text === text && !appliesElsewhere(file, item)) {
    return stored.raw as Item;
  }
  if (!isCriteria) {
    return text;
  }
  if (appliesElsewhere(file, item)) {
    return { ...(item.key === undefined ? {} : { key: item.key }), text, ...validityInput(item) };
  }
  // With its key a criterion keeps where it applies without saying so (SR-261 AK3); without one, it is said.
  return item.key === undefined ? { text, ...item.validity } : { key: item.key, text };
}

/** An entry whose text or place to apply changed, as `setItems` takes it; undefined for one that did not. */
function itemChange(file: readonly FileItem[], item: OwnItem): string | Record<string, unknown> | undefined {
  const text = textOf(file, item);
  const isText = item.at !== undefined && text !== file[item.at]?.text;
  if (!appliesElsewhere(file, item)) {
    return isText ? text : undefined;
  }
  return { ...(isText ? { text } : {}), ...validityInput(item) };
}

/** Whether a list can be sent entry by entry: only texts of a list in the file changed. */
const isByEntry = ({ singles = [] }: FileValues, field: string, changes: readonly Change[]): boolean =>
  !singles.includes(field) && changes.every((c) => c.field !== field || c.what === "changed");

/** The change of the page as `element.update` takes it; without a change, nothing. `criteria` is the property of the acceptance criteria. */
export function updateFields(file: FileValues, own: OwnValues, criteria: string | undefined): UpdateFields {
  const out: UpdateFields = {};
  const set: { -readonly [K in keyof Values]: Values[K] } = {};
  const unset: string[] = [];
  const setItems: Record<string, Record<string, string | Record<string, unknown>>> = {};
  const changes = changesOf(file, own);
  for (const { field } of changes.filter(({ what }) => what === undefined)) {
    const text = own.texts[field] ?? "";
    if (field === TITLE || field === TEXT) {
      out[field] = text;
    } else if (isBlank(text)) {
      unset.push(propertyOf(field));
    } else {
      set[propertyOf(field)] = text;
    }
  }
  for (const field of new Set(changes.filter(({ what }) => what !== undefined).map((c) => c.field))) {
    const items = file.lists[field] ?? [];
    const kept = (own.lists[field] ?? []).filter((item) => !isLeftOut(items, item));
    if (kept.length === 0) {
      unset.push(field);
    } else if (isByEntry(file, field, changes)) {
      // The entries are the same ones in the same order: the others are not sent, and each keeps its key and where it applies.
      setItems[field] = Object.fromEntries(
        kept.flatMap((item, i) => {
          const change = itemChange(items, item);
          return change === undefined ? [] : [[String(i + 1), change]];
        }),
      );
    } else {
      set[field] = kept.map((item) => itemInput(items, item, field === criteria));
    }
  }
  if (Object.keys(set).length > 0) {
    out.set = set;
  }
  if (unset.length > 0) {
    out.unset = unset;
  }
  if (Object.keys(setItems).length > 0) {
    out.setItems = setItems;
  }
  return out;
}

/** The validity `element.get` gives with a criterion, as a command takes it; none for one of another form, which stays as it is. */
export function validityOf(raw: Readonly<Record<string, unknown>>): Validity | undefined {
  const kinds = (["only-in", "not-in"] as const).filter((kind) => Array.isArray(raw[kind]));
  const [kind] = kinds;
  if (kind === undefined || kinds.length > 1) {
    return undefined;
  }
  const variants = (raw[kind] as readonly { readonly id?: unknown; readonly repository?: unknown }[]).map(
    ({ id, repository }) => (repository === undefined ? id : { id, repository }),
  );
  return { [kind]: variants };
}

/** What `element.get` gives for a list: a value that stands alone in the file is its one entry. */
export const entriesOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];

/** How an entry reads whatever it is. */
export const textIn = (raw: unknown): string => (typeof raw === "string" ? raw : JSON.stringify(raw));

/** The entries of a list as `element.get` gives them. */
export const itemsOf = (value: unknown): FileItem[] =>
  entriesOf(value).map((raw) => {
    if (typeof raw === "string") {
      return { text: raw };
    }
    if (typeof raw !== "object" || raw === null || !("text" in raw || "key" in raw)) {
      return { text: textIn(raw), raw };
    }
    const { key, text } = raw as { readonly key?: unknown; readonly text?: unknown };
    const validity = validityOf(raw);
    return {
      text: typeof text === "string" ? text : "",
      ...(typeof key === "string" ? { key } : {}),
      ...(validity === undefined ? {} : { validity }),
    };
  });
