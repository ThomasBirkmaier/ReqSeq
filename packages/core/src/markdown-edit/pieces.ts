// The normal form of the text in a block (ADR-0022): what Markdown can say of it. Typed text often holds more, such as
// a space at the end of a bold word, which would read back otherwise.
import type { Link, Paragraph, Text } from "mdast";
import { MARKS } from "./blocks.js";
import type { BreakPiece, Mark, Piece, TextPiece } from "./blocks.js";
import { SCHEME } from "../model/reference-query.js";
import { AFTER_PARSING } from "./parse.js";

const isCode = (piece: Piece): boolean => piece.marks.includes("code");
const isBlank = (piece: Piece): boolean =>
  piece.kind === "text" && !isCode(piece) && /^[ \t]*$/u.test(piece.text);
/** White space that a mark cannot begin or end with. */
const isSpace = (piece: Piece): boolean =>
  piece.kind === "break" || (piece.kind === "text" && !isCode(piece) && piece.text.trim() === "");

const softBreak = ({ marks, link }: Piece): BreakPiece => ({ kind: "break", hard: false, marks, link });

const space = ({ marks, link }: Piece): TextPiece => ({ kind: "text", text: " ", marks, link });

/** The marks in the order of `MARKS`, each once. */
export const inOrder = (marks: readonly Mark[]): Mark[] => MARKS.filter((mark) => marks.includes(mark));

/** A piece cut at its line endings and white space, so that these can move on their own. */
const cut = (piece: Piece): Piece[] => {
  const marks = inOrder(piece.marks).filter((mark) => mark !== "code" || piece.kind === "text");
  if (piece.kind === "image") {
    return [
      {
        ...piece,
        marks,
        link: null,
        alt: piece.alt.replace(/\s+/gu, (blank) => (/[\r\n]/u.test(blank) ? " " : blank)),
      },
    ];
  }
  if (piece.kind === "break") {
    // Core finds a reference only on one line.
    return [piece.link?.startsWith(SCHEME) === true ? space({ ...piece, marks }) : { ...piece, marks }];
  }
  const marked = { ...piece, marks };
  const text = marked.text.replaceAll("\0", "\uFFFD");
  if (isCode(marked)) {
    return [{ ...marked, text: text.replace(/\r\n|\r|\n/gu, " ") }];
  }
  return text
    .split(/(\r\n|\r|\n|[ \t]+|[^\S \t\r\n]+)/u)
    .filter((part) => part !== "")
    .flatMap((part) => (/^[\r\n]/u.test(part) ? cut(softBreak(marked)) : [{ ...marked, text: part }]));
};

/** Takes the pieces off the end of `pieces` for which `test` holds. */
const cropEnd = (pieces: Piece[], test: (piece: Piece) => boolean): void => {
  for (let last = pieces.at(-1); last !== undefined && test(last); last = pieces.at(-1)) {
    pieces.pop();
  }
};

const isBreak = (piece: Piece): piece is BreakPiece => piece.kind === "break";

/** Without white space at the edges and around line breaks, and without a soft break next to another break. */
const trimmed = (pieces: readonly Piece[]): Piece[] => {
  const kept: Piece[] = [];
  for (const piece of pieces) {
    if (isBreak(piece)) {
      cropEnd(kept, isBlank);
    }
    const last = kept.at(-1);
    if (last === undefined || isBreak(last)) {
      if (last !== undefined && isBreak(piece) && !(last.hard && piece.hard)) {
        kept[kept.length - 1] = last.hard ? last : piece;
      } else if (!isBlank(piece) && (last !== undefined || !isBreak(piece))) {
        kept.push(piece);
      }
    } else {
      kept.push(piece);
    }
  }
  cropEnd(kept, (piece) => isBlank(piece) || isBreak(piece));
  return kept;
};

/** `mark` taken off the white space at the edges of the text that has it. */
const withoutEdges = (pieces: readonly Piece[], mark: Mark): Piece[] => {
  const result = [...pieces];
  const strip = (from: number, step: number): void => {
    for (let i = from; ; i += step) {
      const piece = result[i];
      if (piece === undefined || !piece.marks.includes(mark) || !isSpace(piece)) {
        return;
      }
      result[i] = { ...piece, marks: piece.marks.filter((other) => other !== mark) };
    }
  };
  for (let i = 0; i < result.length; i++) {
    if (result[i - 1]?.marks.includes(mark) !== true) {
      strip(i, 1);
    }
    if (result[i + 1]?.marks.includes(mark) !== true) {
      strip(i, -1);
    }
  }
  return result;
};

const sameSetting = (a: Piece, b: Piece): boolean =>
  a.link === b.link && a.marks.length === b.marks.length && a.marks.every((mark) => b.marks.includes(mark));

/** Neighbouring texts with the same marks and link as one. */
export const joined = (pieces: readonly Piece[]): Piece[] => {
  const result: Piece[] = [];
  for (const piece of pieces) {
    const last = result.at(-1);
    if (piece.kind === "text" && last?.kind === "text" && sameSetting(last, piece)) {
      result[result.length - 1] = { ...last, text: last.text + piece.text };
    } else if (piece.kind !== "text" || piece.text !== "") {
      result.push(piece);
    }
  }
  return result;
};

/** What an address in a text has, tested first because the pass costs much more. */
const MAY_LINK = /www\.|:\/\/|@/iu;

/** The address a text stands for where it is a link of its own, and the text, in turn, as the parser finds them. */
const linkedText = (piece: TextPiece): Piece[] => {
  const paragraph: Paragraph = { type: "paragraph", children: [{ type: "text", value: piece.text }] };
  for (const pass of AFTER_PARSING) {
    pass({ type: "root", children: [paragraph] });
  }
  return (paragraph.children as (Text | Link)[]).map((node) =>
    node.type === "text"
      ? { ...piece, text: node.value }
      : {
          ...piece,
          text: node.children.map((child) => (child as Text).value).join(""),
          link: node.url,
        },
  );
};

/** Web and mail addresses in the texts as links, as GitHub Flavored Markdown reads them. */
export const linked = (pieces: readonly Piece[]): Piece[] =>
  pieces.flatMap((piece) =>
    piece.kind === "text" && piece.link === null && !isCode(piece) && MAY_LINK.test(piece.text)
      ? linkedText(piece)
      : [piece],
  );

/** The normal form of `pieces`. */
export const normalPieces = (pieces: readonly Piece[]): Piece[] => {
  let result = trimmed(pieces.flatMap(cut));
  for (const mark of ["strong", "emphasis", "strikethrough"] as const) {
    result = withoutEdges(result, mark);
  }
  return joined(linked(joined(result)));
};

/** The normal form of a heading's text, which is one line. */
export const normalLine = (pieces: readonly Piece[]): Piece[] =>
  normalPieces(pieces.flatMap(cut).map((piece) => (piece.kind === "break" ? space(piece) : piece)));
