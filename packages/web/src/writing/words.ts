// What the bar says of the changes, in words.
import type { Change } from "./values.js";

/** What the page calls a field, and an entry of a list by its number. */
export interface Names {
  readonly field: (field: string) => string;
  readonly entry: (field: string, number: number) => string;
}

/** The most changes the bar names one by one. */
const MOST = 4;

export const and = (parts: readonly string[]): string =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;

function nameOf({ field, what, number = 0 }: Change, names: Names): string {
  if (what === undefined) {
    return names.field(field);
  }
  if (what === "moved") {
    return `Order of ${names.field(field).toLowerCase()}`;
  }
  return `${names.entry(field, number)}${what === "new" ? " (new)" : ""}`;
}

/** The changes by name, the ones that go away left out: `Title, Criterion 2 and Criterion 3 (new)`. */
export function changedWords(changes: readonly Change[], names: Names): string {
  const all = changes.filter(({ what }) => what !== "gone").map((change) => nameOf(change, names));
  return all.length <= MOST
    ? and(all)
    : `${all.slice(0, MOST).join(", ")} and ${String(all.length - MOST)} more`;
}

/** What goes away when the page is saved, each by the number and the key its file has. */
export function goneWords(changes: readonly Change[], names: Names): string {
  const gone = changes.filter(({ what }) => what === "gone");
  if (gone.length === 0) {
    return "";
  }
  // Its number is that of the file: on the page another entry can have it now.
  const each = gone.map(
    (change) => `${nameOf(change, names)} of the file${change.key === undefined ? "" : ` (${change.key})`}`,
  );
  return `${and(each)} ${each.length === 1 ? "goes" : "go"} away when you save.`;
}
