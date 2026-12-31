// What "Show changes" compares: the texts of the file with those of the page, entry by entry. The difference word by
// word is core's (`marked-words.ts`).
import type { Part } from "../marked-words.js";
import type { FileItem, OwnItem, Validity } from "./values.js";
import { appliesElsewhere, isLeftOut, textOf } from "./values.js";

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
  /** Where it applied and where it applies now, when that changed; undefined in it is everywhere. */
  readonly applies?: { readonly before: Validity | undefined; readonly after: Validity | undefined };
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
    const inFile = at === undefined ? undefined : file[at]?.validity;
    const isElsewhere = at === undefined ? item.validity !== undefined : appliesElsewhere(file, item);
    return [
      {
        number,
        was,
        at,
        before,
        after: textOf(file, item),
        ...(isElsewhere ? { applies: { before: inFile, after: item.validity } } : {}),
      },
    ];
  });
}

const REFERENCE = /\[((?:[^[\]\\]|\\.)*)\]\((reqseq:[^()\s]+)\)/gu;

/** The text with its references to elements as the words of their links. */
export const inWords = (text: string): string => text.replaceAll(REFERENCE, "$1");

/** In the place of a reference while the words are compared, so that it counts as one word: its number in the list. */
const HOLDER = /\uE000(\d+)\uE001/gu;

const holdersOf = (text: string): string => (text.match(HOLDER) ?? []).join("");

/**
 * The runs `compare` finds in both texts, with their references to elements in few words: the words of the link where
 * a run is the same or its change leaves the references alone, else also the target, by the name `nameOf` gives. Of
 * targets with one name, such as two versions of an element, the version stands with it.
 */
export function readableParts(
  before: string,
  after: string,
  compare: (before: string, after: string) => readonly Part[],
  nameOf: (target: string) => string,
): Part[] {
  const known: { readonly whole: string; readonly words: string; readonly target: string }[] = [];
  const hold = (text: string): string =>
    text.replaceAll(REFERENCE, (whole: string, words: string, target: string) => {
      const at = known.findIndex((each) => each.whole === whole);
      return `\uE000${String(at < 0 ? known.push({ whole, words, target }) - 1 : at)}\uE001`;
    });
  const parts = compare(hold(before), hold(after));
  const targets = [...new Set(known.map(({ target }) => target))];
  const inFull = (target: string): string => {
    const name = nameOf(target);
    const version = /\?version=(.+)$/u.exec(target)?.[1];
    return version !== undefined && targets.some((each) => each !== target && nameOf(each) === name)
      ? `${name}, version ${version}`
      : name;
  };
  return parts.map((part, i) => {
    // A change is its removed words and, right after them, its added ones.
    const other = part.kind === "del" ? parts[i + 1] : parts[i - 1];
    const isSame =
      part.kind === "same" ||
      (other !== undefined && other.kind !== "same" && holdersOf(other.text) === holdersOf(part.text));
    const text = part.text.replaceAll(HOLDER, (holder, at: string) => {
      const reference = known[Number(at)];
      if (reference === undefined) {
        return holder;
      }
      return isSame ? reference.words : `[${reference.words}](${inFull(reference.target)})`;
    });
    return { ...part, text };
  });
}
