// The text of Markdown as the search for mentions reads it (SR-272, `mentions.ts`): the characters the reader
// sees, block by block, each with its place in the source. Pure.
//
// - The micromark events with GFM and the formula syntax give the tokens with their offsets, so a character of
//   an escape (`\_`) or a character reference (`&amp;`) has the whole of it as its place. Without GFM an address
//   without `<…>` would be plain text. A block is a paragraph, a heading or a table cell; a line break inside a
//   paragraph is a white space character, and what continues a quote or a list on the next line is no text. A
//   byte order mark at the start is no character for micromark, so the offsets are moved by it.
// - A run is a part of a block in which a mention may stand. What SR-272 AK4 leaves out ends it and is one
//   placeholder in the text of the block: links and images in every form, footnote references, addresses, code,
//   formulas, the tags of raw HTML, and also the box of a task and a line break written as `\`. Blocks of code,
//   formulas and HTML and the definitions of links are no blocks here. The marks of emphasis and strikethrough
//   end a run too but are no character of the text (question #3055), so `_Tool_` has no neighbour and
//   `**Tool**-Entwicklung` has one. By pattern, an address of any scheme with `//`, a `reqseq:` reference
//   without a link, and the mark of an alert (`[!NOTE]`, as `html-export/markdown.ts` reads it) are left out.
// - Cost: micromark takes a few milliseconds for a few KB. It is worse than linear for crafted text (ADR-0008,
//   queries).
import { parse, postprocess, preprocess } from "micromark";
import { gfm } from "micromark-extension-gfm";
import { decodeString } from "micromark-util-decode-string";
import type { Event } from "micromark-util-types";
import { mathSyntax } from "../model/math-syntax.js";

/** The text of a paragraph, a heading or a table cell. */
export interface TextBlock {
  /** What the reader sees, with one `PLACEHOLDER` for each part left out. */
  readonly text: string;
  /** Per UTF-16 code unit of `text`, where it starts and ends in the source. */
  readonly starts: readonly number[];
  readonly ends: readonly number[];
  /** The parts of `text` a mention may stand in, as `[start, end)`, in order and not empty. */
  readonly runs: readonly (readonly [number, number])[];
}

/** Stands for a part left out: no letter, digit, hyphen or underscore. */
const PLACEHOLDER = "\uFFFC";

const SYNTAX = { extensions: [gfm(), mathSyntax()] };

const BLOCKS: ReadonlySet<string> = new Set([
  "paragraph",
  "atxHeadingText",
  "setextHeadingText",
  "tableHeader",
  "tableData",
]);

const LEFT_OUT: ReadonlySet<string> = new Set([
  "link",
  "image",
  "gfmFootnoteCall",
  "autolink",
  "literalAutolink",
  "codeText",
  "inlineMath",
  "htmlText",
  "taskListCheck",
  "hardBreakEscape",
]);

const MARKS: ReadonlySet<string> = new Set(["emphasisSequence", "strongSequence", "strikethroughSequence"]);

/** An address with `//`, or a `reqseq:` reference; the lookbehind keeps it linear. */
const ADDRESS = /(?<![A-Za-z0-9+.-])(?:reqseq:|[A-Za-z][A-Za-z0-9+.-]*:\/\/)[^\s<>()[\]"'`\uFFFC]*/giu;

const ALERT = /^\[!(?:note|tip|important|warning|caution)\][ \t]*(?=\n|$)/iu;

/** A block while its tokens are read. */
class Building {
  readonly #starts: number[] = [];
  readonly #ends: number[] = [];
  /** Where a run ends: the part left out as `[start, end)`, empty for a mark. */
  readonly #gaps: [number, number][] = [];
  readonly #quoted: boolean;
  #text = "";
  /** Where the last escape starts. */
  #escape = 0;

  /** `quoted`: whether the block starts a quote, so its first line may be the mark of an alert. */
  constructor(quoted: boolean) {
    this.#quoted = quoted;
  }

  /** The token of a mark or of characters, which stands in `markdown` as `[start, end)`. */
  read(type: string, markdown: string, start: number, end: number): void {
    if (MARKS.has(type)) {
      this.mark();
    } else if (type === "data" || type === "lineEnding") {
      this.written(markdown.slice(start, end), start);
    } else if (type === "characterEscape") {
      this.#escape = start;
    } else if (type === "characterEscapeValue") {
      this.coded(markdown.slice(start, end), this.#escape, end);
    } else if (type === "characterReference") {
      this.coded(decodeString(markdown.slice(start, end)), start, end);
    }
  }

  /** Characters as they stand in the source, from `start` on. */
  written(text: string, start: number): void {
    for (let at = start; at < start + text.length; at++) {
      this.#starts.push(at);
      this.#ends.push(at + 1);
    }
    this.#text += text;
  }

  /** Characters that stand in the source as `[start, end)` together. */
  coded(text: string, start: number, end: number): void {
    this.#starts.push(...Array.from({ length: text.length }, () => start));
    this.#ends.push(...Array.from({ length: text.length }, () => end));
    this.#text += text;
  }

  mark(): void {
    this.#gaps.push([this.#text.length, this.#text.length]);
  }

  leftOut(start: number, end: number): void {
    this.#gaps.push([this.#text.length, this.#text.length + 1]);
    this.coded(PLACEHOLDER, start, end);
  }

  done(): TextBlock {
    const text = this.#text;
    const gaps = this.#gaps;
    for (const found of text.matchAll(ADDRESS)) {
      gaps.push([found.index, found.index + found[0].length]);
    }
    const alert = this.#quoted ? ALERT.exec(text) : null;
    if (alert !== null) {
      gaps.push([0, alert[0].length]);
    }
    gaps.push([text.length, text.length]);
    const runs: [number, number][] = [];
    let from = 0;
    for (const [start, end] of gaps.sort((a, b) => a[0] - b[0])) {
      if (start > from) {
        runs.push([from, start]);
      }
      from = Math.max(from, end);
    }
    return { text, starts: this.#starts, ends: this.#ends, runs };
  }
}

const eventsOf = (markdown: string): Event[] =>
  postprocess(
    parse(SYNTAX)
      .document()
      .write(preprocess()(markdown, undefined, true)),
  );

/** The blocks of `markdown` with text (see the file comment), in order. */
export const textBlocks = (markdown: string): TextBlock[] => {
  const shift = markdown.startsWith("\uFEFF") ? 1 : 0;
  const blocks: TextBlock[] = [];
  let block: Building | undefined;
  // The token whose content is not read, until it ends.
  let skipped: Event[1] | undefined;
  // Where the quote starts whose first block is still to come.
  let quote: number | undefined;
  for (const [kind, token] of eventsOf(markdown)) {
    const { type } = token;
    const start = token.start.offset + shift;
    const end = token.end.offset + shift;
    if (skipped !== undefined) {
      skipped = kind === "exit" && token === skipped ? undefined : skipped;
    } else if (kind === "exit") {
      if (block !== undefined && BLOCKS.has(type)) {
        blocks.push(block.done());
        block = undefined;
      }
    } else if (BLOCKS.has(type)) {
      block = new Building(quote !== undefined && /^[>\s]*$/u.test(markdown.slice(quote, start)));
      quote = undefined;
    } else if (block === undefined) {
      quote = type === "blockQuote" ? start : quote;
    } else if (LEFT_OUT.has(type)) {
      block.leftOut(start, end);
      skipped = token;
    } else {
      block.read(type, markdown, start, end);
    }
  }
  return blocks;
};
