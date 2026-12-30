// Which stored acceptance criterion a given text continues (SR-204 AK4): one with the same text, the
// version in an inline reference left out, since a changed target alone is no other criterion.
import { withoutReferenceVersions } from "./version-input.js";

/**
 * For each entry of `given` the index in `stored` of the criterion with its text; undefined for one
 * without, and for an entry that is undefined. Each stored one is taken once, the first free one
 * first, never by position: in a first pass over all entries by the exact text, in a second one by the
 * text without the versions of its references, so of two criteria that differ only in a version each
 * keeps its own.
 */
export const pairByText = (
  stored: readonly string[],
  given: readonly (string | undefined)[],
): (number | undefined)[] => {
  const pairs = given.map((): number | undefined => undefined);
  const taken = new Set<number>();
  const pass = (form: (text: string) => string): void => {
    const free = new Map<string, number[]>();
    stored.forEach((text, index) => {
      if (!taken.has(index)) {
        const key = form(text);
        free.set(key, [...(free.get(key) ?? []), index]);
      }
    });
    given.forEach((text, at) => {
      const found = text === undefined || pairs[at] !== undefined ? undefined : free.get(form(text))?.shift();
      if (found !== undefined) {
        pairs[at] = found;
        taken.add(found);
      }
    });
  };
  pass((text) => text);
  pass(withoutReferenceVersions);
  return pairs;
};
