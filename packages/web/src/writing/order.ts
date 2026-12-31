// The entries of a list on the page: one that went away keeps its place and is passed over.

export interface Placed {
  readonly gone?: unknown;
}

const isShown = ({ gone }: Placed): boolean => gone === undefined;

/** The number people read of each entry; none for one that went away. */
export function numbersOf(entries: readonly Placed[]): (number | undefined)[] {
  let n = 0;
  return entries.map((entry) => (isShown(entry) ? ++n : undefined));
}

/** The position of the next entry shown before (`-1`) or after (`1`) `at`. */
export function besideOf(entries: readonly Placed[], at: number, step: -1 | 1): number | undefined {
  for (let i = at + step; i >= 0 && i < entries.length; i += step) {
    const entry = entries[i];
    if (entry !== undefined && isShown(entry)) {
      return i;
    }
  }
  return undefined;
}

/** `entries` with the one at `from` in front of the one at `to`, or at the end. */
export function moved<T>(entries: readonly T[], from: number, to: number): T[] {
  const rest = entries.filter((_, i) => i !== from);
  rest.splice(to > from ? to - 1 : to, 0, ...entries.slice(from, from + 1));
  return rest;
}
