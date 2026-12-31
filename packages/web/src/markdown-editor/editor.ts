// The editor component (ADR-0022): formatted text to write in, Markdown in and out. Core reads and writes the
// Markdown; `mapping.ts` turns its blocks into the document and back. README.md, "Markdown editor", says how a page
// uses it and where the next parts go.
import "../css/markdown-editor.css";
import type { Written } from "@reqseq/core/markdown-edit";
import { offsetAt, placeAt, readForEdit, writeFromEdit } from "@reqseq/core/markdown-edit";
import { closeHistory, history, redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Node } from "prosemirror-model";
import { Slice } from "prosemirror-model";
import type { Command } from "prosemirror-state";
import { EditorState, Selection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { h } from "../dom.js";
import type { MarkdownEditor, MarkdownEditorOptions } from "../markdown-editor.js";
import { editLink, formatBar } from "./bar.js";
import { imageView } from "./image.js";
import { lineKeys, textKeys } from "./keys.js";
import { blocksOf, docOf, placeOf, positionOf, sourceOf } from "./mapping.js";
import { cleaned } from "./paste.js";
import { isSound, lineSchema } from "./schema.js";
import { typingAids } from "./typing.js";

interface DocAttrs {
  readonly original: string;
  readonly formatted: Node | null;
  readonly written: string | null;
}
const attrsOf = (doc: Node): DocAttrs => doc.attrs as DocAttrs;

/** Whether a document shows the whole text as Markdown. */
const isWhole = (doc: Node): boolean => (doc.attrs["formatted"] ?? null) !== null;

const withLf = (text: string): string => text.replaceAll(/\r\n|\r/gu, "\n");

/** The Markdown shown in one block as text of the element: with the line ending `original` has. */
const wholeText = (doc: Node, original: string): string => {
  const text = doc.textBetween(0, doc.content.size, "\n");
  return text === withLf(original)
    ? original
    : text.replaceAll("\n", /\r\n|\r|\n/u.exec(original)?.[0] ?? "\n");
};

/** Text on one line. */
const lineOf = (text: string): string => text.replaceAll(/[\r\n]+/gu, " ");

class Editor implements MarkdownEditor {
  readonly element = h("div", { class: "me-box" });
  private readonly options: MarkdownEditorOptions;
  private readonly view: EditorView;
  /** The document as it was read, which stands for its original as it is. */
  private untouched: Node;
  /** The last document that was written, and its Markdown. */
  private last: { readonly doc: Node; readonly written: Written } | undefined;

  constructor(options: MarkdownEditorOptions) {
    this.options = options;
    const state = this.stateOf(options.markdown);
    this.untouched = state.doc;
    const { name, isLine = false, isReadOnly = false, look = "" } = options;
    this.view = new EditorView(this.element, {
      state,
      editable: () => !isReadOnly,
      attributes: ({ doc }) => ({
        class: `me ${look}${isWhole(doc) ? " me-whole" : ""}`,
        role: "textbox",
        "aria-label": name,
        "aria-multiline": String(!isLine),
        ...(isReadOnly ? { "aria-readonly": "true", tabindex: "0" } : { spellcheck: "true" }),
      }),
      ...(isLine ? {} : { nodeViews: { image: imageView(options.readImage) } }),
      transformPastedHTML: cleaned,
      transformPasted: (slice) => (isSound(slice) ? slice : Slice.empty),
      ...(isLine ? { transformPastedText: lineOf } : {}),
      // A file is the page's: ProseMirror would let the browser put it into the page to read it from there.
      handlePaste: (_view, { clipboardData }) =>
        clipboardData !== null &&
        ["text/plain", "text/html", "text/uri-list"].every((type) => clipboardData.getData(type) === ""),
      // A dropped file would open in the place of the page.
      handleDrop: (_view, event, slice) => slice.size === 0 && (event.dataTransfer?.files.length ?? 0) > 0,
      dispatchTransaction: (tr) => {
        this.view.updateState(this.view.state.apply(tr));
        if (tr.docChanged) {
          options.onChange?.();
        }
      },
    });
  }

  private stateOf(markdown: string): EditorState {
    const { isLine = false, isReadOnly = false, keys = {} } = this.options;
    const own = Object.fromEntries(
      Object.entries(keys).map(([key, act]): [string, Command] => [key, () => act()]),
    );
    const plugins = [keymap(own), history()];
    if (isLine) {
      const line = lineOf(markdown);
      const doc = lineSchema.node("doc", null, [
        lineSchema.node("line", null, line === "" ? [] : [lineSchema.text(line)]),
      ]);
      return EditorState.create({ doc, plugins: [...plugins, ...lineKeys()] });
    }
    return EditorState.create({
      doc: docOf(markdown, readForEdit(markdown).blocks),
      plugins: isReadOnly ? [] : [...plugins, typingAids(), ...textKeys(editLink), formatBar(this.element)],
    });
  }

  get markdown(): string {
    const { doc } = this.view.state;
    if (doc.eq(this.untouched)) {
      return this.options.isLine === true ? doc.textContent : attrsOf(doc).original;
    }
    if (this.options.isLine === true) {
      return doc.textContent;
    }
    const { written } = attrsOf(doc);
    return written === null ? this.write(doc).edit.source : wholeText(doc, written);
  }

  /** The Markdown of a formatted document, read again. */
  private write(doc: Node): Written {
    if (this.last?.doc !== doc) {
      this.last = { doc, written: writeFromEdit(attrsOf(doc).original, blocksOf(doc)) };
    }
    return this.last.written;
  }

  get undoSteps(): number {
    return Number(undoDepth(this.view.state));
  }

  get redoSteps(): number {
    return Number(redoDepth(this.view.state));
  }

  undo(): void {
    undo(this.view.state, this.view.dispatch);
  }

  redo(): void {
    redo(this.view.state, this.view.dispatch);
  }

  get showsMarkdown(): boolean {
    return isWhole(this.view.state.doc);
  }

  showMarkdown(on: boolean): void {
    if (this.options.isLine === true || on === this.showsMarkdown) {
      return;
    }
    const { doc, selection } = this.view.state;
    const next = on ? this.asMarkdown(doc, selection.head) : this.asFormatted(doc, selection.head);
    const tr = closeHistory(this.view.state.tr).replaceWith(0, doc.content.size, next.doc.content);
    for (const [name, value] of Object.entries(next.doc.attrs)) {
      tr.setDocAttribute(name, value);
    }
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(next.position, tr.doc.content.size))));
    this.view.dispatch(tr);
    // What is typed next is a step of its own.
    this.view.dispatch(closeHistory(this.view.state.tr));
  }

  private asMarkdown(doc: Node, head: number): { readonly doc: Node; readonly position: number } {
    const written = this.write(doc);
    const markdown = this.markdown;
    const place = placeOf(doc, head);
    const block = place === undefined ? -1 : written.origins.lastIndexOf(place.block);
    const run = written.edit.runs.find((each) => each.block === block);
    const offset = (place && offsetAt(written.edit, { ...place, block })) ?? run?.start ?? 0;
    return {
      doc: doc.type.create({ ...doc.attrs, formatted: doc, written: markdown }, sourceOf(withLf(markdown))),
      position: 1 + withLf(markdown.slice(0, offset)).length,
    };
  }

  private asFormatted(doc: Node, head: number): { readonly doc: Node; readonly position: number } {
    const { formatted, written } = attrsOf(doc);
    const markdown = wholeText(doc, written ?? "");
    const edit = readForEdit(markdown);
    // Nobody changed the Markdown: the text is as it was, and its original stays.
    const shown = formatted !== null && markdown === written ? formatted : docOf(markdown, edit.blocks);
    const before = doc.textBetween(0, head, "\n").length;
    // In a text with CRLF an offset counts one more for each line before it.
    const offset = markdown.includes("\r\n")
      ? before + (doc.textBetween(0, head, "\n").match(/\n/gu)?.length ?? 0)
      : before;
    const place = placeAt(edit, offset) ?? {
      block: edit.runs.findLast(({ start }) => start <= offset)?.block ?? 0,
      path: [],
      character: 0,
    };
    return { doc: shown, position: positionOf(shown, place) ?? 0 };
  }

  replace(markdown: string): void {
    const state = this.stateOf(markdown);
    this.untouched = state.doc;
    this.view.updateState(state);
  }

  focus(at?: "start" | "end"): void {
    if (at !== undefined) {
      const { doc, tr } = this.view.state;
      this.view.dispatch(tr.setSelection(at === "start" ? Selection.atStart(doc) : Selection.atEnd(doc)));
    }
    this.view.focus();
  }

  destroy(): void {
    this.view.destroy();
    this.element.remove();
  }
}

/** Makes an editor; its `element` goes into the page. */
export const createMarkdownEditor = (options: MarkdownEditorOptions): MarkdownEditor => new Editor(options);
