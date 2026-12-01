// The visible text of a few lines of Markdown for a snippet (SR-174 AK1, `search-snippet.ts`): the text
// as the reader sees it, with the runs words are split in and the offsets where blocks begin and end.
//
// Two ways to the same result. A unit with GFM syntax (`GFM_SYNTAX`) is parsed into an mdast tree
// (`fromMarkdown` with the GFM extensions), whose nodes `visit` reads. Every other unit, nearly all of
// them, is read from the micromark events of one CommonMark parser set up once (`eventsOf`): what
// `fromMarkdown` would build from them, without building it. `fromMarkdown` sets up a parser and a
// compiler for every call, which costs about a third of a parse of one line; a page of 500 hits parses
// 500 units or more (SR-098 AK1, #2581). `readEvents` follows the compiler of mdast-util-from-markdown
// 2.1.0 for what `visit` reads: one run per text node (adjacent data, escapes and references merge into
// one), line endings only where that compiler keeps them (`EOL_NODES`, not after a hard break, not
// before the underline of a setext heading), code and inline code as their value, an image as its alt
// text (everything inside its label, HTML included), HTML, definitions and thematic breaks as a block
// bound, a hard break as a gap. A list item adds no bound of its own: its blocks bound it at the same
// offsets. visible-markdown.test.ts compares both ways on a corpus of constructs.
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { parse, postprocess, preprocess } from "micromark";
import { gfm } from "micromark-extension-gfm";
import { decodeString } from "micromark-util-decode-string";
import type { Event, ParseContext, Token } from "micromark-util-types";

/** White space a line shows as one space. */
const SPACE = /\s+/gu;

/** The mdast options, created once. */
const PARSE = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };

/**
 * What only GFM reads differently from CommonMark in what the reader sees: a table, strikethrough, a
 * footnote, a task list item. Its autolink literals show as written either way. Without it a line
 * is parsed without the GFM extensions, which costs about half.
 */
const GFM_SYNTAX = /[|~]|\[\^|\[[ xX]\]/u;

/**
 * Text as a line shows it, with the runs words are split in (`[start, end]` pairs) and, in order,
 * the offsets where a block begins or ends (a paragraph, a list item, a table cell): a phrase never
 * spans one (SR-068 AK4), a line break inside a paragraph is none.
 */
export interface Visible {
  text: string;
  readonly runs: number[];
  readonly bounds: number[];
}

const run = (visible: Visible, value: string): void => {
  let line = value.replace(SPACE, " ");
  if (visible.text === "" || visible.text.endsWith(" ")) {
    line = line.replace(/^ /u, "");
  }
  if (line !== "") {
    visible.runs.push(visible.text.length, visible.text.length + line.length);
    visible.text += line;
  }
};

const gap = (visible: Visible): void => {
  if (visible.text !== "" && !visible.text.endsWith(" ")) {
    visible.text += " ";
  }
};

/** A gap that ends a block (`Visible.bounds`). */
const bound = (visible: Visible): void => {
  gap(visible);
  visible.bounds.push(visible.text.length);
};

/** Inline nodes whose children read on in the same line. */
const INLINE = new Set(["emphasis", "strong", "delete", "link", "linkReference"]);

/** Adds what the reader sees of `node` to `visible`. */
const visit = (node: Nodes, visible: Visible): void => {
  if (node.type === "text" || node.type === "inlineCode") {
    run(visible, node.value);
  } else if (node.type === "code") {
    bound(visible);
    run(visible, node.value);
    bound(visible);
  } else if (node.type === "image" || node.type === "imageReference") {
    // `join` gives "" for an alt text that is null or undefined, which the mdast types allow.
    run(visible, [node.alt].join(""));
  } else if ("children" in node) {
    const block = !INLINE.has(node.type);
    if (block) {
      bound(visible);
    }
    for (const child of node.children) {
      visit(child, visible);
    }
    if (block) {
      bound(visible);
    }
  } else if (node.type === "break") {
    // A hard line break inside a paragraph: a space, no end of a block.
    gap(visible);
  } else {
    // HTML, a thematic break, a definition, a footnote reference: nothing to read.
    bound(visible);
  }
};

/**
 * `visibleMarkdown` through the mdast tree of `markdown` (with the GFM extensions when `withGfm`): the
 * way for a unit with GFM syntax, and the reference `readEvents` is compared with.
 */
export const visibleOfTree = (
  markdown: string,
  length: number,
  row: number | undefined,
  withGfm: boolean,
): Visible => {
  const visible: Visible = { text: "", runs: [], bounds: [] };
  const root = withGfm ? fromMarkdown(markdown, PARSE) : fromMarkdown(markdown);
  for (const child of root.children) {
    // Every node fromMarkdown gives has a position.
    if (Number(child.position?.start.offset) < length) {
      if (child.type === "table" && row !== undefined) {
        const pick = row === 0 ? 0 : child.children.length - 1;
        child.children.forEach((tableRow, at) => {
          if (at === pick) {
            visit(tableRow, visible);
          }
        });
      } else {
        visit(child, visible);
      }
    }
  }
  return visible;
};

/** The CommonMark parser of `eventsOf`, set up once; no extension, so no state but what `eventsOf` clears. */
const PARSER: ParseContext = parse();

/**
 * The micromark events of `markdown` (CommonMark), from `PARSER`. What a document leaves on the parser
 * (the labels of its definitions, its lazy lines) is cleared first, so each document is parsed as by a
 * parser of its own. Synchronous: no other document can interleave.
 */
const eventsOf = (markdown: string): Event[] => {
  PARSER.defined = [];
  PARSER.lazy = {};
  return postprocess(PARSER.document().write(preprocess()(markdown, undefined, true)));
};

/**
 * What a token is to `EventReader`; a token not named builds no node (a prefix, a marker, a content chunk),
 * and what is inside it is read.
 * - block: a bound before and after (a paragraph and a heading keep their line endings);
 * - inline: read on in the line (emphasis and strong keep their line endings, a link and an autolink not);
 * - label: the text of a link, or the alt text of an image, with line endings;
 * - value: a node whose value is collected from the tokens inside (code, inline code, HTML, an image);
 * - text: text the reader sees as written, or a value token; reference: a character reference;
 * - leaf: a bound and nothing else read (a definition, a thematic break); break: a hard break, a gap;
 * - unseen: not read (the destination and title of a link or an image, the label of a full reference,
 *   the fences of fenced code).
 */
type Kind =
  "block" | "inline" | "label" | "value" | "text" | "reference" | "lineEnding" | "leaf" | "break" | "unseen";

const kinds = (kind: Kind, types: readonly string[]): (readonly [string, Kind])[] =>
  types.map((type) => [type, kind] as const);

const KINDS: ReadonlyMap<string, Kind> = new Map([
  ...kinds("block", [
    "paragraph",
    "atxHeading",
    "setextHeading",
    "blockQuote",
    "listOrdered",
    "listUnordered",
  ]),
  ...kinds("inline", ["emphasis", "strong", "link", "autolink"]),
  ...kinds("label", ["label"]),
  ...kinds("value", ["codeFenced", "codeIndented", "codeText", "htmlFlow", "htmlText", "image"]),
  ...kinds("text", ["data", "characterEscapeValue", "autolinkProtocol", "autolinkEmail"]),
  ...kinds("text", ["codeFlowValue", "codeTextData", "htmlFlowData", "htmlTextData"]),
  ...kinds("reference", ["characterReference"]),
  ...kinds("lineEnding", ["lineEnding"]),
  ...kinds("leaf", ["definition", "thematicBreak"]),
  ...kinds("break", ["hardBreakEscape", "hardBreakTrailing"]),
  ...kinds("unseen", ["resource", "reference", "codeFencedFence"]),
]);

/**
 * Nodes whose content mdast-util-from-markdown keeps line endings in: its `canContainEols`, and the buffers
 * of a label, inline code, HTML and indented code. Fenced code keeps them from the end of its opening fence on.
 */
const EOL_NODES = new Set([
  "paragraph",
  "atxHeading",
  "setextHeading",
  "emphasis",
  "strong",
  "label",
  "codeText",
  "htmlFlow",
  "htmlText",
  "codeIndented",
]);

/** Kinds that end with their token: nothing inside them is read. */
const LEAF_KINDS: ReadonlySet<Kind | undefined> = new Set<Kind | undefined>([
  "text",
  "reference",
  "lineEnding",
  "leaf",
  "break",
  "unseen",
]);

/** Kinds of the nodes a document holds at its root, which count only when they start before `length`. */
const ROOT_KINDS: ReadonlySet<Kind | undefined> = new Set<Kind | undefined>(["block", "value", "leaf"]);

const HTML = new Set(["htmlFlow", "htmlText"]);

/** An open token of `EventReader`. */
interface Frame {
  readonly token: Token;
  readonly kind: Kind | undefined;
  /** Whether line endings inside it are kept. */
  eols: boolean;
  /** Nothing inside it is read. */
  readonly skip: boolean;
  /** The value of a node of kind `value`, collected from what is inside it. */
  value?: string;
}

/** What `visibleOfEvents` reads of one document, event by event. */
class EventReader {
  readonly visible: Visible = { text: "", runs: [], bounds: [] };
  readonly #frames: Frame[] = [];
  /** The text node being collected outside every value (`run` when it ends), if any. */
  #text: string | undefined;
  /** After a hard break: the next line ending belongs to it. */
  #atHardBreak = false;
  /** After the text of a setext heading: the line ending before its underline is dropped. */
  #slurp = false;
  /** After the opening fence of fenced code: its line endings are kept from here on. */
  #inFence = false;

  /** What entering a token of each kind adds (`enter`), given its text and whether its parent keeps line endings. */
  readonly #onEnter: Readonly<
    Partial<Record<Kind, (token: Token, text: () => string, eols: boolean) => void>>
  > = {
    text: (_, text) => {
      this.#add(text());
    },
    reference: (_, text) => {
      this.#add(decodeString(text()));
    },
    lineEnding: (_, text, eols) => {
      if (this.#atHardBreak) {
        this.#atHardBreak = false;
      } else if (!this.#slurp && eols) {
        this.#add(text());
      }
    },
    leaf: () => {
      this.#line(bound);
    },
    break: () => {
      this.#line(gap);
    },
    block: () => {
      this.#line(bound);
    },
    inline: () => {
      this.#line();
    },
    // HTML is a bound; code is bounded when it ends, with its value (`#exitValue`).
    value: (token) => {
      this.#line(HTML.has(token.type) ? bound : undefined);
    },
  };

  /** The innermost value being collected, if any. */
  #value(): Frame | undefined {
    for (let at = this.#frames.length - 1; at >= 0; at--) {
      const frame = this.#frames[at];
      if (frame?.value !== undefined) {
        return frame;
      }
    }
    return undefined;
  }

  /** Ends the text node being collected: a run of `visible`. */
  #flush(): void {
    if (this.#text !== undefined) {
      run(this.visible, this.#text);
      this.#text = undefined;
    }
  }

  /** Adds `text` to the innermost value, else to the text node being collected. */
  #add(text: string): void {
    const value = this.#value();
    if (value === undefined) {
      this.#text = (this.#text ?? "") + text;
    } else {
      value.value = `${String(value.value)}${text}`;
    }
  }

  /**
   * Ends the text node being collected and calls `then` with `visible`, unless the reader is inside a
   * value (an alt text): there nothing of the line itself (runs, bounds, gaps) happens.
   */
  #line(then?: (visible: Visible) => void): void {
    if (this.#value() === undefined) {
      this.#flush();
      then?.(this.visible);
    }
  }

  enter(token: Token, text: (token: Token) => string, length: number): void {
    const kind = KINDS.get(token.type);
    const top = this.#frames.at(-1);
    // Inside a token not read, and a block from `length` on (the definitions appended for the references).
    const skip =
      top?.skip === true ||
      (ROOT_KINDS.has(kind) &&
        token.start.offset >= length &&
        this.#frames.every((frame) => frame.kind === undefined));
    const eols = top?.eols === true || (this.#inFence && top?.kind === "value");
    if (!skip && kind !== undefined) {
      this.#onEnter[kind]?.(token, () => text(token), eols);
    }
    this.#frames.push({
      token,
      kind,
      eols: kind === undefined ? eols : EOL_NODES.has(token.type),
      skip: skip || LEAF_KINDS.has(kind),
      ...(kind === "value" ? { value: "" } : {}),
    });
  }

  exit(token: Token): void {
    // Every token entered pushed a frame, and micromark's events nest: the top one is this token's.
    const frame = this.#frames.pop();
    const { type } = token;
    if (frame?.kind === "break") {
      this.#atHardBreak = true;
    } else if (frame?.skip === false) {
      this.#exitRead(frame);
    }
    // Code does not nest, so one flag each tells where fenced code and a setext heading are.
    if (type === "codeFencedFence") {
      // Fenced code keeps line endings from the end of its opening fence on (a closing fence changes nothing).
      this.#inFence = true;
    } else if (type === "codeFenced") {
      this.#inFence = false;
    } else if (type === "setextHeadingText") {
      this.#slurp = true;
    } else if (type === "setextHeading") {
      this.#slurp = false;
    }
  }

  /** Ends a frame that was read and is not a leaf. */
  #exitRead({ token, kind, value }: Frame): void {
    if (value !== undefined) {
      this.#exitValue(token.type, value);
    } else if (kind !== undefined) {
      this.#line(kind === "block" ? bound : undefined);
    }
  }

  /** Ends a node of kind `value` whose value is `value`. */
  #exitValue(type: string, value: string): void {
    if (this.#value() !== undefined) {
      // Inside an alt text: what the node holds is part of it.
      this.#add(value);
    } else if (type === "codeFenced" || type === "codeIndented") {
      bound(this.visible);
      run(this.visible, value.replace(type === "codeFenced" ? FENCED_EDGES : INDENTED_END, ""));
      bound(this.visible);
    } else if (type === "codeText" || type === "image") {
      run(this.visible, value);
    }
  }
}

/** The line ending after the opening fence and the one before the closing fence, as mdast drops them. */
const FENCED_EDGES = /^(?:\r?\n|\r)|(?:\r?\n|\r)$/gu;
/** The last line ending of indented code, as mdast drops it. */
const INDENTED_END = /(?:\r?\n|\r)$/u;

/** `visibleMarkdown` of CommonMark `markdown` from the events of `PARSER` (see the file comment). */
export const visibleOfEvents = (markdown: string, length: number): Visible => {
  const reader = new EventReader();
  for (const [kind, token, context] of eventsOf(markdown)) {
    if (kind === "enter") {
      reader.enter(token, (one) => context.sliceSerialize(one), length);
    } else {
      reader.exit(token);
    }
  }
  return reader.visible;
};

/**
 * The visible text of `markdown`, of which only the first `length` characters count (the rest defines
 * references). Of a table only the row `row` counts (0 the head, -1 the last), when given.
 */
export const visibleMarkdown = (markdown: string, length: number, row?: number): Visible =>
  GFM_SYNTAX.test(markdown) ? visibleOfTree(markdown, length, row, true) : visibleOfEvents(markdown, length);

/** `value` as one line, one run. */
export const visiblePlain = (value: string): Visible => {
  const visible: Visible = { text: "", runs: [], bounds: [] };
  run(visible, value);
  return visible;
};
