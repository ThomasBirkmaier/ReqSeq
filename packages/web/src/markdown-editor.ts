// The editor for a Markdown text (ADR-0022) as a page sees it. The component and its packages are a bundle of their
// own, which the browser loads when a page asks for it.
import type { ReadImage } from "./markdown-editor/image.js";

export interface MarkdownEditorOptions {
  readonly markdown: string;
  /** What a screen reader calls the field. */
  readonly name: string;
  /** One line of plain text, as a title: no formats, and Enter ends nothing. */
  readonly isLine?: boolean;
  /** Plain text that keeps its line breaks: no formats, and Enter breaks the line. */
  readonly isPlain?: boolean;
  /** The class that gives the text its look on the page, such as `prose`. */
  readonly look?: string;
  /** Where an image of the text comes from; without it, an image is its Markdown. */
  readonly readImage?: ReadImage;
  /**
   * Keys the page takes before the editor, by their name in ProseMirror, such as `Enter` or `Mod-z`: true when the
   * page has done what the key is for.
   */
  readonly keys?: Readonly<Record<string, () => boolean>>;
  /** Called after each change of what the field shows, also by undo and `showMarkdown`; never by `replace`. */
  readonly onChange?: () => void;
}

export interface MarkdownEditor {
  readonly element: HTMLElement;
  /** The text as Markdown; byte for byte the given one while nothing is changed. */
  readonly markdown: string;
  /** How many steps `undo` and `redo` can go. */
  readonly undoSteps: number;
  readonly redoSteps: number;
  undo(): void;
  redo(): void;
  /** Whether the whole text is shown as Markdown. */
  readonly showsMarkdown: boolean;
  /** Shows the whole text as Markdown, or formatted again. Undo takes it back like any other step. */
  showMarkdown(on: boolean): void;
  /** Shows another text, as if the editor was made for it: there is nothing to undo. */
  replace(markdown: string): void;
  /** Gives the field the focus, with the cursor where it was, at an edge of the text, or at a point of the window. */
  focus(at?: "start" | "end" | { readonly x: number; readonly y: number }): void;
  /** Whether nothing is written: there are only paragraphs, and they are blank. */
  readonly isEmpty: boolean;
  /** Whether the cursor stands before the first character of a text that begins with a paragraph. */
  readonly isAtStart: boolean;
  /**
   * Takes the text after the cursor out of the field, as a step of its own, and gives it as Markdown, with no space at
   * the cut. Undefined, with nothing done, where the text has no such two halves: in a list, a quote, a heading or a
   * source block, and while the whole Markdown is shown.
   */
  cutAfterCursor(): string | undefined;
  /**
   * Takes out what is marked, as a step of its own, when nothing but it stands before the end of the mark; whether it
   * did. The cursor then stands before the text.
   */
  cutMarkedStart(): boolean;
  /** Puts a text behind this one, as a step of its own: a first paragraph goes on in the last one. The cursor stands between. */
  append(markdown: string): void;
  /** Puts a text in the place of what is marked. */
  insert(markdown: string): void;
  /** Gives the field another name for a screen reader. */
  rename(name: string): void;
  destroy(): void;
}

/** Loads the editor and gives what makes one. */
export const loadMarkdownEditor = async (): Promise<(options: MarkdownEditorOptions) => MarkdownEditor> =>
  (await import("./markdown-editor/editor.js")).createMarkdownEditor;
