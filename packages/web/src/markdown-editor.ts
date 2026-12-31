// The editor for a Markdown text (ADR-0022) as a page sees it. The component and its packages are a bundle of their
// own, which the browser loads when a page asks for it.
import type { ReadImage } from "./markdown-editor/image.js";

/** An element a text can link to, as the lists of the editor show it. */
export interface LinkTarget {
  /** The address of a reference to it. */
  readonly address: string;
  /** The ID people read; empty where it has none. */
  readonly name: string;
  readonly title: string;
  /** The name of its type. */
  readonly kind: string;
  /** Whether texts name it by its title rather than by its ID. */
  readonly isTerm: boolean;
  /** What a list says over it, where the list has several kinds. */
  readonly group: string;
  /** What it is, in a line; empty where there is nothing to say. */
  readonly about: string;
  /**
   * The words of a reference to an element whose title must not stand in this text: they follow the words of the text,
   * which stay without a link.
   */
  readonly only?: string;
  /** Tells it apart from another one that reads the same in the same list. */
  readonly apart?: string;
}

/** Where a text finds the elements it links to. */
export interface LinkSource {
  /** What `query` finds, in the order to show it. */
  find(query: string): Promise<readonly LinkTarget[]>;
  /** What an element is, in a line. */
  about(target: LinkTarget): Promise<string>;
}

/** A place of the Markdown that names elements without a link to them, from `start` to `end`. */
export interface MentionPlace {
  readonly start: number;
  readonly end: number;
  /** Its words as a reader sees them. */
  readonly words: string;
  /** Several where the words fit more than one element. */
  readonly targets: readonly LinkTarget[];
  /** Whether the text underlines it: the first place of an element does. */
  readonly isFirst: boolean;
}

export interface MarkdownEditorOptions {
  readonly markdown: string;
  /** What a screen reader calls the field. */
  readonly name: string;
  /** What a screen reader says of the field besides its name. */
  readonly about?: string;
  /** One line of plain text, as a title: no formats, and Enter ends nothing. */
  readonly isLine?: boolean;
  /** Plain text that keeps its line breaks: no formats, and Enter breaks the line. */
  readonly isPlain?: boolean;
  /** The class that gives the text its look on the page, such as `prose`. */
  readonly look?: string;
  /** Where an image of the text comes from; without it, an image is its Markdown. */
  readonly readImage?: ReadImage;
  /** Gives the text links to elements: `@` and `[[` search at the cursor, and the link of marked words searches too. */
  readonly links?: LinkSource;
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
  /** Whether the text links to elements and is shown formatted, so that `showMentions` does something. */
  readonly takesMentions: boolean;
  /** Whether an input method still writes a word: nothing is marked in the text until it is done. */
  readonly isComposing: boolean;
  /** Whether the mentions are those of the text as it is now. */
  readonly hasMentions: boolean;
  /** Shows the places of `markdown` as it is now that name elements; they stay at their words while the text changes. */
  showMentions(places: readonly MentionPlace[]): void;
  /** The underlined places in the order of the text, each with how many elements it names. */
  readonly mentions: readonly { readonly words: string; readonly count: number }[];
  /** Links each underlined place that names one element, as one step; how many there were. */
  linkMentions(): number;
  destroy(): void;
}

/** Loads the editor and gives what makes one. */
export const loadMarkdownEditor = async (): Promise<(options: MarkdownEditorOptions) => MarkdownEditor> =>
  (await import("./markdown-editor/editor.js")).createMarkdownEditor;
