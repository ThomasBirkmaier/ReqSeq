// Where the characters of a text stand in its Markdown (ADR-0022): escapes, character references, line endings and
// the prefix of a quote or list on a new line make the two differ.
import { decodeString } from "micromark-util-decode-string";
import { known } from "./known.js";

/** `characters` of the text stand at `start` to `end` of the source. */
export type Take = (characters: number, start: number, end: number) => void;

const LINE_END = /[ \t]*(?:\r\n|\r|\n)?/uy;
/** What stands for itself in the text and in its Markdown. */
const PLAIN = /[^\\&\r\n]+/uy;
const REFERENCE = /&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[0-9A-Za-z]{1,31});/uy;

const matchAt = (pattern: RegExp, source: string, at: number): string | undefined => {
  pattern.lastIndex = at;
  return pattern.exec(source)?.[0];
};

/** The length of the escape or character reference of `value` at `at`, with the characters it stands for. */
const encodedAt = (source: string, at: number, value: string): readonly [number, number] | undefined => {
  if (source[at] === "\\" && /^[!-/:-@[-`{-~]/u.test(value) && source.charAt(at + 1) === value.charAt(0)) {
    return [1, 2];
  }
  const reference = matchAt(REFERENCE, source, at);
  if (reference === undefined) {
    return undefined;
  }
  const decoded = decodeString(reference);
  return decoded === reference ? undefined : [decoded.length, reference.length];
};

/** The end of the prefix a container puts before the text `rest` of a line that starts at `at`. */
const afterPrefix = (source: string, at: number, rest: string): number => {
  let i = at;
  while (/^[ \t>]/u.test(source.charAt(i)) && source.charAt(i) !== rest.charAt(0)) {
    i++;
  }
  return i;
};

/**
 * Walks `value`, whose Markdown starts at `start`, and gives each piece of it to `take`; `verbatim` for code and
 * addresses, where a backslash and `&` are themselves. A line ending is one character.
 */
export const align = (value: string, source: string, start: number, verbatim: boolean, take: Take): void => {
  let at = start;
  let i = 0;
  while (i < value.length) {
    const encoded = verbatim ? undefined : encodedAt(source, at, value.slice(i, i + 2));
    const ending = encoded === undefined ? /^(?:\r\n|\r|\n)/u.exec(value.slice(i, i + 2))?.[0] : undefined;
    if (encoded !== undefined) {
      const [characters, length] = encoded;
      take(characters, at, at + length);
      i += characters;
      at += length;
    } else if (ending !== undefined) {
      i += ending.length;
      const end = afterPrefix(
        source,
        at + known(matchAt(LINE_END, source, at)).length,
        value.slice(i, i + 1),
      );
      take(1, at, end);
      at = end;
    } else {
      const plain = Math.min(
        (matchAt(PLAIN, source, at) ?? "").length,
        (matchAt(PLAIN, value, i) ?? "").length,
      );
      const length = Math.max(1, plain);
      take(length, at, at + length);
      i += length;
      at += length;
    }
  }
};
