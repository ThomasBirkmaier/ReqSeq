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

/** How many elements words name on their own, by these words. */
export type Meanings = ReadonlyMap<string, number>;

const keyOf = ({ id, repository }: Mentioned): string => `${repository} ${id}`;

/** What stands before words that are asked about alone, so that they do not begin a block of Markdown. */
const BEFORE = "· ";

/** The words of the places, each as a text of its own, to ask how many elements they name. */
export const wordsAlone = (mentions: readonly Mention[]): string[] =>
  [...new Set(mentions.map(({ words }) => words))].map((words) => BEFORE + words);

/** Reads the answer for `wordsAlone`. */
export const meaningsOf = (mentions: readonly Mention[]): Meanings =>
  new Map(
    mentions
      .filter(({ start }) => start === BEFORE.length)
      .map(({ words, elements }) => [words, elements.length]),
  );

/**
 * The places in the texts. Where words name several elements and one of them is linked already, the command names only
 * the others (SR-272 AK5): that choice is made, so the place is left out, and none of the others is linked by itself.
 */
export function placesOf(mentions: readonly Mention[], meanings: Meanings): Place[] {
  const first = new Set<string>();
  return mentions.flatMap((mention): Place[] => {
    const { words, elements, start, end } = mention;
    if (mention.field !== "texts") {
      return [];
    }
    const keys = elements.map(keyOf);
    if (keys.length < (meanings.get(words) ?? 0)) {
      return [];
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
  count < all
    ? `Link ${String(count)} of ${String(all)}`
    : count === 1
      ? "Link it"
      : `Link all ${String(count)}`;
