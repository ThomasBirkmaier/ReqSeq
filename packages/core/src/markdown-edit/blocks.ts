// The blocks an editor shows of a Markdown text (ADR-0022). They are plain data, so a page can keep them in the
// document of its editor and give them back.

/** How a piece of text is set, in the order the lists of marks have. */
export const MARKS = ["strong", "emphasis", "strikethrough", "code"] as const;
export type Mark = (typeof MARKS)[number];

interface Marked {
  /** In the order of `MARKS`. */
  readonly marks: readonly Mark[];
  /** The address of the link it lies in; null outside links, and always for an image. */
  readonly link: string | null;
}

export interface TextPiece extends Marked {
  readonly kind: "text";
  readonly text: string;
}

export interface ImagePiece extends Marked {
  readonly kind: "image";
  readonly address: string;
  readonly alt: string;
}

/** A line break: a hard one shows, a soft one reads as a space. */
export interface BreakPiece extends Marked {
  readonly kind: "break";
  readonly hard: boolean;
}

export type Piece = TextPiece | ImagePiece | BreakPiece;

interface Numbered {
  /**
   * The block or item of the original it was, as `readForEdit` numbered it. It is only a hint: null, a wrong number
   * and one number for several (after a paste or a split) are allowed, since the content decides what is copied.
   */
  readonly from: number | null;
}

export interface Paragraph extends Numbered {
  readonly type: "paragraph";
  readonly pieces: readonly Piece[];
}

export interface Heading extends Numbered {
  readonly type: "heading";
  readonly level: 1 | 2 | 3 | 4 | 5 | 6;
  readonly pieces: readonly Piece[];
}

export interface Quote extends Numbered {
  readonly type: "quote";
  readonly blocks: readonly FormattedBlock[];
}

export interface Item extends Numbered {
  readonly blocks: readonly FormattedBlock[];
}

/** An ordered list starts at 1. */
export interface List extends Numbered {
  readonly type: "list";
  readonly ordered: boolean;
  /** Whether its items stand apart, as paragraphs do. */
  readonly loose: boolean;
  readonly items: readonly Item[];
}

export type FormattedBlock = Paragraph | Heading | Quote | List;

/** Markdown the editor shows as it is written, with LF line endings; only on the top level. */
export interface Source extends Numbered {
  readonly type: "source";
  readonly text: string;
}

export type EditBlock = FormattedBlock | Source;

/**
 * A place in the blocks. `path` leads from the block to the paragraph or heading: the number of the block in a quote,
 * the number of the item and of the block in it in a list; empty for a paragraph, heading or source block itself.
 * `character` counts what lies before it there, from 0: a UTF-16 unit of text, an image and a line break are 1 each.
 */
export interface Place {
  readonly block: number;
  readonly path: readonly number[];
  readonly character: number;
}

/** Where characters of a block stand in the source: one to one when both ranges have one length, else as a whole. */
export interface Run {
  readonly start: number;
  readonly end: number;
  readonly block: number;
  readonly path: readonly number[];
  readonly from: number;
  readonly to: number;
}

/** A Markdown text as an editor shows it. */
export interface EditText {
  readonly source: string;
  readonly blocks: readonly EditBlock[];
  /** In the order of the source. */
  readonly runs: readonly Run[];
}
