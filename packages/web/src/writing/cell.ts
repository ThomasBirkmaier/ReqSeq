// One text of the page while it is written: its editor, what its file has, and the images put into it.
import { isImage } from "../images.js";
import type { MarkdownEditor, MarkdownEditorOptions } from "../markdown-editor.js";

export interface Cell {
  readonly editor: MarkdownEditor;
  /** What the person wrote; undefined while the text is the one it was made of. */
  readonly text: string | undefined;
  /** The text as Markdown. */
  readonly markdown: string;
  /** Whether the file has another text now than the one the person changed. */
  readonly isContested: boolean;
  /** Whether an image can stand in it. */
  readonly takesImages: boolean;
  /** Whether nothing is written in it. */
  readonly isEmpty: boolean;
  /**
   * The file has another text now. The field shows it, with nothing to undo, unless the person wrote in it; whether it
   * does.
   */
  take(text: string): boolean;
  /** Shows the text the file has now, when the field is back at the one it was made of; whether it did. */
  settle(): boolean;
  /** The text stays, but its file has it no more. */
  detach(): void;
}

export interface CellOptions extends Omit<MarkdownEditorOptions, "markdown" | "onChange"> {
  /** The text the file has; undefined for a new one. */
  readonly file: string | undefined;
  /** What the text of a new one is at first. */
  readonly first?: string;
  /** What an empty field shows. */
  readonly hint?: string;
  readonly onChange: (cell: Cell) => void;
  /** Takes the images of a paste or a drop. */
  readonly onImages: (cell: Cell, files: readonly File[]) => void;
}

export function cellOf(
  make: (options: MarkdownEditorOptions) => MarkdownEditor,
  { file, first = "", hint = "", onChange, onImages, ...options }: CellOptions,
): Cell {
  let start = file;
  let inFile = file;
  let isLost = false;
  let written: string | undefined;
  const markdown = (): string => (written ??= editor.markdown);
  const look = (): void => {
    editor.element.classList.toggle("is-empty", cell.isEmpty);
  };
  const editor = make({
    ...options,
    markdown: file ?? first,
    onChange: () => {
      written = undefined;
      look();
      onChange(cell);
    },
  });
  const cell: Cell = {
    editor,
    takesImages: options.isLine !== true && options.isPlain !== true,
    get text() {
      return markdown() === start ? undefined : markdown();
    },
    get markdown() {
      return markdown();
    },
    get isEmpty() {
      return editor.isEmpty;
    },
    get isContested() {
      return isLost || (inFile !== start && cell.text !== undefined && cell.text !== inFile);
    },
    take: (text) => {
      inFile = text;
      return cell.settle();
    },
    settle: () => {
      if (inFile === start || cell.text !== undefined) {
        return false;
      }
      start = inFile;
      written = undefined;
      const isWhole = editor.showsMarkdown;
      editor.replace(start ?? "");
      if (isWhole) {
        editor.showMarkdown(true);
      }
      look();
      return true;
    },
    detach: () => {
      isLost = true;
      start = undefined;
      inFile = undefined;
    },
  };
  editor.element.dataset["hint"] = hint;
  look();
  // Before the editor, which keeps files out: a file alone is an image to add, beside a text it is only its picture.
  const takeFiles = (event: ClipboardEvent | DragEvent, data: DataTransfer | null): void => {
    const images = [...(data?.files ?? [])].filter(isImage);
    if (images.length > 0 && data?.getData("text/plain") === "") {
      event.preventDefault();
      event.stopPropagation();
      onImages(cell, images);
    }
  };
  if (cell.takesImages) {
    editor.element.addEventListener(
      "paste",
      (event) => {
        takeFiles(event, event.clipboardData);
      },
      { capture: true },
    );
    editor.element.addEventListener(
      "drop",
      (event) => {
        if ((event.dataTransfer?.files.length ?? 0) > 0) {
          editor.focus({ x: event.clientX, y: event.clientY });
        }
        takeFiles(event, event.dataTransfer);
      },
      { capture: true },
    );
  }
  return cell;
}
