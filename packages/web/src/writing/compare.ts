// What "Show changes" compares: the texts of the file with those of the page, entry by entry. The difference word by
// word is core's (`marked-words.ts`).
import type { FileItem, OwnItem } from "./values.js";
import { isLeftOut, textOf } from "./values.js";

/** An entry of a list, side by side with the one of the file. */
export interface ComparedItem {
  /** Its number on the page; none for one that goes away. */
  readonly number: number | undefined;
  /** Its number in the file, where it was moved from. */
  readonly was: number | undefined;
  /** Its position in the file; undefined for a new one. */
  readonly at: number | undefined;
  readonly before: string | undefined;
  readonly after: string | undefined;
}

/** The entries in the order of the page, those that go away in the place they had. */
export function comparedItems(
  file: readonly FileItem[],
  own: readonly OwnItem[],
  isMoved: boolean,
): ComparedItem[] {
  let n = 0;
  return own.flatMap((item): ComparedItem[] => {
    const { at } = item;
    const before = at === undefined ? undefined : file[at]?.text;
    if (isLeftOut(file, item)) {
      return at === undefined ? [] : [{ number: undefined, was: undefined, at, before, after: undefined }];
    }
    const number = ++n;
    const was = isMoved && at !== undefined && at + 1 !== number ? at + 1 : undefined;
    return [{ number, was, at, before, after: textOf(file, item) }];
  });
}

const REFERENCE = /\[((?:[^[\]\\]|\\.)*)\]\((reqseq:[^()\s]+)\)/gu;

/** The text with its references to elements as the words of their links. */
export const inWords = (text: string): string => text.replaceAll(REFERENCE, "$1");

/**
 * Both texts with their references to elements in few words: one that both have shows as the words of its link, another
 * with the ID `nameOf` gives for its target. Texts that differ in nothing else stay as they are, so that no change is
 * hidden.
 */
export function readable(
  before: string,
  after: string,
  nameOf: (target: string) => string,
): readonly [string, string] {
  const inOther = (other: string) => (text: string) =>
    text.replaceAll(REFERENCE, (whole: string, words: string, target: string) =>
      other.includes(whole) ? words : `[${words}](${nameOf(target)})`,
    );
  const [was, is] = [inOther(after)(before), inOther(before)(after)];
  return was === is ? [before, after] : [was, is];
}
