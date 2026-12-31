// Which of the places core finds (`element.mentions`) the page shows, and their words in the bar. It knows nothing of
// the page.
import type { OutputOf } from "../api.js";

type Mention = OutputOf<"element.mentions">["mentions"][number];
/** An element as `element.mentions` names it. */
export type Mentioned = Mention["elements"][number];

/** A place in one of the texts that were asked about. */
export interface Place {
  /** The number of the text, from 0. */
  readonly text: number;
  readonly start: number;
  readonly end: number;
  readonly words: string;
  readonly elements: readonly Mentioned[];
  /** The first place that names its element; further ones are not underlined. */
  readonly isFirst: boolean;
}

/** The elements that were one of several at the places with the same words, by these words. */
export type Several = Map<string, ReadonlySet<string>>;

const keyOf = ({ id, repository }: Mentioned): string => `${repository} ${id}`;

/**
 * The places in the texts. Where the words named several elements before and one of them is linked meanwhile, the
 * command names only the others: that choice is made, so the place is left out. `several` keeps them from one answer to
 * the next.
 */
export function placesOf(mentions: readonly Mention[], several: Several): Place[] {
  const first = new Set<string>();
  return mentions.flatMap((mention): Place[] => {
    const { words, elements, start, end } = mention;
    if (mention.field !== "texts") {
      return [];
    }
    const keys = elements.map(keyOf);
    const before = several.get(words);
    if (before !== undefined && keys.length < before.size && keys.every((key) => before.has(key))) {
      return [];
    }
    if (keys.length > 1) {
      several.set(words, new Set(keys));
    }
    // A choice between several elements is a place of its own, beside the first one of each of them.
    const name = keys.join("\n");
    const isFirst = !first.has(name);
    first.add(name);
    return [{ text: mention.number - 1, start, end, words, elements, isFirst }];
  });
}

/** The most places the bar names one by one. */
const MOST = 3;

/** The places without a link, in the bar. */
export function unlinkedWords(words: readonly string[]): string {
  const named = words.slice(0, MOST);
  const rest = words.length - named.length;
  return words.length === 0
    ? ""
    : `Not linked yet: ${named.join(", ")}${rest > 0 ? ` and ${String(rest)} more` : ""}.`;
}

/** What the button for `count` of `all` places says: those with several elements need a choice each. */
export const linkLabel = (count: number, all: number): string =>
  count < all ? `Link ${String(count)} of them` : count === 1 ? "Link it" : `Link all ${String(count)}`;
