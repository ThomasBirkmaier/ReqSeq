// The editor for a Markdown text (ADR-0022) as a page sees it. The component and its packages are a bundle of their
// own, which the browser loads when a page asks for it.
import type { ReadImage } from "./markdown-editor/image.js";

export interface MarkdownEditorOptions {
  readonly markdown: string;
  /** What a screen reader calls the field. */
  readonly name: string;
  /** One line of plain text, as a title: no formats, and Enter ends nothing. */
  readonly isLine?: boolean;
  /** The text can be read and copied, not changed. */
  readonly isReadOnly?: boolean;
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
  focus(at?: "start" | "end"): void;
  destroy(): void;
}

/** Loads the editor and gives what makes one. */
export const loadMarkdownEditor = async (): Promise<(options: MarkdownEditorOptions) => MarkdownEditor> =>
  (await import("./markdown-editor/editor.js")).createMarkdownEditor;
