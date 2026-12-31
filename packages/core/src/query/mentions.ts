// Finding the places where a text names an element without a reference to it (SR-272).
//
// - Each run of a block (`textBlocks`) is split into the tokens of the trie of names (`mention-names.ts`) and
//   read from left to right. At each token the trie is walked: at the end of a word (before white space or the
//   end of the place) the text may have one or two lower-case letters more than the name (AK1), so a step can go
//   on to more than one node. The longest place that fits counts, with every element that has a name there, and
//   the scan goes on after it (AK5).
// - A place fits when no letter, digit, hyphen or underscore stands right beside it in the block, and for an
//   identifier or a short ID no point with a digit (AK3). This is part of the match, so a shorter name counts
//   where a longer one does not fit. A short ID counts only as it is shown now (`ShortIds.of`).
// - Only then the element the texts belong to and the targets of the references in the checked texts are taken
//   out (`targetsOf`, AK5), by UUID; a place without an element left is none.
// - Between two texts the event loop gets a turn and the signal is checked, so an outdated call ends early.
import { setImmediate as nextTurn } from "node:timers/promises";
import { CommandError } from "../catalog.js";
import { byPlace } from "../model/identifier-index.js";
import type { ElementRecord } from "../model/index.js";
import { resolveRef } from "../model/index.js";
import { inlineReferences, SCHEME, unresolvedLinks } from "../model/references.js";
import type { FoundBy, MentionNames, Name, NameNode, NameToken } from "./mention-names.js";
import { FOUND_BY, foldFirst, tokensOf, WORD_CLASS } from "./mention-names.js";
import type { TextBlock } from "./mention-text.js";
import { textBlocks } from "./mention-text.js";

/** An element a place names, and by what. */
export interface NamedElement {
  readonly record: ElementRecord;
  readonly foundBy: readonly FoundBy[];
}

/** A place of a text (UTF-16 code units, `end` exclusive) with the words the reader sees there. */
export interface Mention {
  readonly start: number;
  readonly end: number;
  readonly words: string;
  readonly elements: readonly NamedElement[];
}

type Found = Map<ElementRecord, Set<FoundBy>>;

const BEFORE = new RegExp(`${WORD_CLASS}$`, "u");
const AFTER = new RegExp(`^${WORD_CLASS}`, "u");
const SHORT_ID = /^[A-Z][A-Z0-9]*-[0-9a-f]{6,32}$/u;
/** The letters a word may have more than the name, where the name's word ends with another character. */
const APPENDED = /^\p{Ll}{1,2}$/u;

/** `key` without its last lower-case letter and without its last two. */
const stemsOf = (key: string): string[] => {
  const stems: string[] = [];
  let rest = key;
  for (let letter = /\p{Ll}$/u.exec(rest); letter !== null && stems.length < 2;) {
    rest = rest.slice(0, letter.index);
    stems.push(rest);
    letter = /\p{Ll}$/u.exec(rest);
  }
  return stems;
};

/** Where a walk through the trie is. */
interface Walk {
  readonly node: NameNode;
  /** Letters were appended to the word before, so it must end here. */
  readonly appended: boolean;
  /** The first letter of the place as written. */
  readonly letter?: string | undefined;
}

/** The walks one token further than `walk`; `inWord` tells whether the token follows a character of its word. */
const step = (walk: Walk, token: NameToken, inWord: boolean): Walk[] => {
  const { node, appended } = walk;
  if (appended && token.kind !== "space") {
    return [];
  }
  const walks: Walk[] = [];
  // The first letter of the place is looked for without the appended letters (`3er Phasen` for `3 Phasen`).
  const to = (written: string, more: boolean): void => {
    const { key, letter } =
      walk.letter === undefined ? foldFirst(written) : { key: written, letter: walk.letter };
    const next = node.next.get(key);
    if (next !== undefined) {
      walks.push({ node: next, appended: more, letter });
    }
  };
  to(token.key, false);
  if (token.kind === "word") {
    for (const stem of stemsOf(token.key)) {
      to(stem, true);
    }
    if (inWord && APPENDED.test(token.key)) {
      walks.push({ node, appended: true, letter: walk.letter });
    }
  }
  return walks;
};

/** Whether the place with the text `text`, reached by `walk`, is written as `name` asks. */
const fits = (name: Name, walk: Walk, text: string): boolean => {
  if (name.exact !== undefined) {
    return name.exact === text;
  }
  const { letter } = name;
  return (
    walk.letter === letter ||
    walk.letter === letter.toUpperCase() ||
    (name.several && walk.letter === letter.toLowerCase())
  );
};

/** One block with what finding a place in it needs. */
class BlockSearch {
  readonly #names: MentionNames;
  readonly #block: TextBlock;

  constructor(names: MentionNames, block: TextBlock) {
    this.#names = names;
    this.#block = block;
  }

  /** The two code units before `at`, and those from it on: enough for a character and a point with a digit. */
  #beside(at: number): { readonly before: string; readonly after: string } {
    const { text } = this.#block;
    return { before: text.slice(Math.max(0, at - 2), at), after: text.slice(at, at + 2) };
  }

  /** The elements a place names, reached by `walks`; none where another character stands right beside it (AK3). */
  #at(start: number, end: number, walks: readonly Walk[]): Found {
    const found: Found = new Map();
    const { after } = this.#beside(end);
    if (AFTER.test(after)) {
      return found;
    }
    const { before } = this.#beside(start);
    // An identifier or a short ID is no part of a number with points (`REQ-1.2`).
    const numbered = /[0-9]\.$/u.test(before) || /^\.[0-9]/u.test(after);
    const text = this.#block.text.slice(start, end);
    const add = (record: ElementRecord, by: FoundBy): void => {
      found.set(record, (found.get(record) ?? new Set()).add(by));
    };
    for (const walk of walks) {
      for (const name of walk.node.names) {
        if (fits(name, walk, text) && !(numbered && name.exact !== undefined)) {
          add(name.record, name.by);
        }
      }
    }
    if (!numbered && SHORT_ID.test(text)) {
      for (const record of this.#withShortId(text)) {
        add(record, "shortId");
      }
    }
    return found;
  }

  /** The elements without an invalid status that are shown with the short ID `text`. */
  #withShortId(text: string): readonly ElementRecord[] {
    const { shortIds, invalid } = this.#names;
    const match = shortIds.find(text);
    const records =
      match.kind === "found" ? [match.element] : match.kind === "ambiguous" ? match.elements : [];
    return records.filter((r) => shortIds.of(r) === text && !invalid.has(String(r.data["status"])));
  }

  /** The longest place from the token at `first` on: the index after its last token, and its elements. */
  #longest(tokens: readonly NameToken[], first: number): { readonly next: number; readonly found: Found } {
    let best = { next: first + 1, found: new Map() as Found };
    let walks: Walk[] = [{ node: this.#names.root, appended: false }];
    const start = Number(tokens[first]?.start);
    for (let at = first, token = tokens[at]; token !== undefined; token = tokens[++at]) {
      const inWord = at > first && tokens[at - 1]?.kind === "other";
      walks = walks.flatMap((walk) => step(walk, token, inWord));
      // The first token alone may also be a short ID, which is in no trie.
      if (walks.length === 0 && at > first) {
        break;
      }
      const found = this.#at(start, token.end, walks);
      if (found.size > 0) {
        best = { next: at + 1, found };
      }
    }
    return best;
  }

  /** Every place of the block that names an element, in order. */
  places(): {
    readonly start: number;
    readonly end: number;
    readonly words: string;
    readonly found: Found;
  }[] {
    const { text, starts, ends, runs } = this.#block;
    return runs.flatMap(([from, to]) => {
      const tokens = tokensOf(text.slice(from, to), from);
      const places = [];
      let at = 0;
      for (let token = tokens[0]; token !== undefined; token = tokens[at]) {
        if (token.kind === "space" || BEFORE.test(this.#beside(token.start).before)) {
          at++;
          continue;
        }
        const { next, found } = this.#longest(tokens, at);
        const end = Number(tokens[next - 1]?.end);
        if (found.size > 0) {
          places.push({
            start: Number(starts[token.start]),
            end: Number(ends[end - 1]),
            words: text.slice(token.start, end).replace(/\s+/gu, " "),
            found,
          });
        }
        at = next;
      }
      return places;
    });
  }
}

/** The UUIDs a link names whose target is a short ID or an identifier: all when ambiguous, none when unknown. */
const namedBy = (
  { store, shortIds }: MentionNames,
  { target, repository }: { readonly target: string; readonly repository?: string },
): string[] => {
  try {
    return [resolveRef(store, shortIds, target, { repository }).id];
  } catch (error) {
    if (error instanceof CommandError && error.code === "ref.ambiguous") {
      return (error.details?.["candidates"] as readonly { readonly id: string }[]).map(({ id }) => id);
    }
    return [];
  }
};

/** The UUIDs the references of `texts` name (AK5). */
const targetsOf = (names: MentionNames, texts: readonly string[]): Set<string> =>
  new Set(
    texts
      .filter((text) => text.includes(SCHEME))
      .flatMap((text) => [
        ...inlineReferences(text).map(({ id }) => id),
        ...unresolvedLinks(text).flatMap((link) => namedBy(names, link)),
      ]),
  );

/** The mentions in `texts` (see the file comment), text by text; `own` is the UUID of the element they belong to. */
export const mentionsIn = async <T extends { readonly text: string }>(
  names: MentionNames,
  texts: readonly T[],
  own: string | undefined,
  signal: AbortSignal,
): Promise<{ readonly from: T; readonly mention: Mention }[]> => {
  const without = targetsOf(
    names,
    texts.map(({ text }) => text),
  );
  if (own !== undefined) {
    without.add(own);
  }
  const mentions: { from: T; mention: Mention }[] = [];
  for (const from of texts) {
    await nextTurn();
    signal.throwIfAborted();
    for (const block of textBlocks(from.text)) {
      for (const { found, ...place } of new BlockSearch(names, block).places()) {
        const elements = [...found]
          .filter(([record]) => !without.has(record.id))
          .sort(([a], [b]) => byPlace(a, b))
          .map(([record, by]) => ({ record, foundBy: FOUND_BY.filter((one) => by.has(one)) }));
        if (elements.length > 0) {
          mentions.push({ from, mention: { ...place, elements } });
        }
      }
    }
  }
  return mentions;
};
