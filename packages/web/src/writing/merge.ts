// The entries of a list after the file changed outside: what the person did stays, the rest is the new state.
import type { FileItem, OwnItem } from "./values.js";
import { appliesElsewhere } from "./values.js";

/** An entry of the list from now on: of the page (`own`), and where it stands in the new file (`at`). */
export interface Merged {
  /** Its position on the page before; undefined for one the file brought. */
  readonly own: number | undefined;
  /** Its position in the new file; undefined for one the file does not have. */
  readonly at: number | undefined;
}

/** The position in `next` of each entry of `before`: by its key, else by its text. */
function positions(before: readonly FileItem[], next: readonly FileItem[]): (number | undefined)[] {
  const taken = new Set<number>();
  const take = (matches: (item: FileItem) => boolean): number | undefined => {
    const at = next.findIndex((item, i) => !taken.has(i) && matches(item));
    if (at < 0) {
      return undefined;
    }
    taken.add(at);
    return at;
  };
  const byKey = before.map(({ key }) => (key === undefined ? undefined : take((item) => item.key === key)));
  return before.map(({ key, text }, i) =>
    key === undefined ? take((item) => item.text === text) : byKey[i],
  );
}

/** `main` with what only `other` has, each after the one it follows there. */
function weave(main: readonly string[], other: readonly string[]): string[] {
  const out = [...main];
  other.forEach((each, i) => {
    if (!out.includes(each)) {
      out.splice(i === 0 ? 0 : out.indexOf(other[i - 1] ?? "") + 1, 0, each);
    }
  });
  return out;
}

/**
 * The list of the page after its file went from `before` to `next`. An entry the person changed or added stays, also
 * when the file has it no more; the order is the person's when they moved something, else the file's.
 */
export function mergeItems(
  before: readonly FileItem[],
  own: readonly OwnItem[],
  next: readonly FileItem[],
): Merged[] {
  const now = positions(before, next);
  const atOf = ({ at }: OwnItem): number | undefined => (at === undefined ? undefined : now[at]);
  const nameOf = (item: OwnItem, i: number): string => {
    const at = atOf(item);
    return at === undefined ? `own${String(i)}` : `file${String(at)}`;
  };
  const mine = own.flatMap((item, i) =>
    item.at === undefined ||
    atOf(item) !== undefined ||
    (!item.isGone && (item.text !== undefined || appliesElsewhere(before, item)))
      ? [{ name: nameOf(item, i), merged: { own: i, at: atOf(item) } }]
      : [],
  );
  const known = new Map<string, Merged>(mine.map(({ name, merged }) => [name, merged]));
  const file = next.map((_, at) => `file${String(at)}`);
  const order = own.flatMap(({ at }) => at ?? []);
  const isMoved = order.some((at, i) => at < (order[i - 1] ?? 0));
  const names = mine.map(({ name }) => name);
  return (isMoved ? weave(names, file) : weave(file, names)).map(
    (name) => known.get(name) ?? { own: undefined, at: Number(name.slice("file".length)) },
  );
}
