// The editor component (ADR-0022): formatted text to write in, Markdown in and out. Core reads and writes the
// Markdown; `mapping.ts` turns its blocks into the document and back. README.md, "Markdown editor", says how a page
// uses it and where the next parts go.
import "../css/markdown-editor.css";
import type { EditText, Place, Written } from "@reqseq/core/markdown-edit";
import { offsetAt, placeAt, readForEdit, writeFromEdit } from "@reqseq/core/markdown-edit";
import { closeHistory, history, redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Node, ResolvedPos } from "prosemirror-model";
import { Fragment, Slice } from "prosemirror-model";
import type { Command } from "prosemirror-state";
import { EditorState, Selection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { h } from "../dom.js";
import type { MarkdownEditor, MarkdownEditorOptions, MentionPlace } from "../markdown-editor.js";
import { editLink, formatBar } from "./bar.js";
import { imageView } from "./image.js";
import { lineKeys, plainKeys, textKeys } from "./keys.js";
import { blocksOf, docOf, placeOf, positionOf, sourceOf } from "./mapping.js";
import { pagePadding } from "./padding.js";
import { cleaned, hasWords } from "./paste.js";
import type { Named } from "./places.js";
import { isFresh, linkFirsts, namedIn, showNamed, textOf, hasBreak } from "./places.js";
import { isSound, lineSchema, plainSchema } from "./schema.js";
import { suggestions } from "./suggest.js";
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

/** Where the character at `at` of `withLf(text)` stands in `text`. */
const rawAt = (text: string, at: number): number => {
  let more = 0;
  for (const { index } of text.matchAll(/\r\n/gu)) {
    if (index - more >= at) {
      break;
    }
    more++;
  }
  return at + more;
};

/** The Markdown shown in one block as text of the element: what is not changed keeps the line endings of `original`. */
const wholeText = (doc: Node, original: string): string => {
  const text = doc.textBetween(0, doc.content.size, "\n");
  const before = withLf(original);
  const shorter = Math.min(text.length, before.length);
  let start = 0;
  while (start < shorter && text[start] === before[start]) {
    start++;
  }
  let end = 0;
  while (end < shorter - start && text.at(-1 - end) === before.at(-1 - end)) {
    end++;
  }
  const changed = text.slice(start, text.length - end);
  return (
    original.slice(0, rawAt(original, start)) +
    changed.replaceAll("\n", /\r\n|\r|\n/u.exec(original)?.[0] ?? "\n") +
    original.slice(rawAt(original, before.length - end))
  );
};

/** Whether the numbers of `a` come before those of `b`, or are the same. */
const isUpTo = (a: readonly number[], b: readonly number[]): boolean => {
  const at = a.findIndex((each, i) => each !== b[i]);
  return at === -1 || (a[at] ?? 0) < (b[at] ?? -1);
};

/** Text on one line. */
const lineOf = (text: string): string => text.replaceAll(/[\r\n]+/gu, " ");

/** The place of an offset that is in no text: behind a marker the text of its line, else the end of the text before. */
const nearest = ({ source, runs }: EditText, offset: number): Place | undefined => {
  const next = runs.find(({ start }) => start >= offset);
  const before = runs.findLast(({ end }) => end <= offset);
  const isNext = next !== undefined && !/[\r\n]/u.test(source.slice(offset, next.start));
  const run = isNext ? next : (before ?? next);
  return run && { block: run.block, path: run.path, character: run === before ? run.to : run.from };
};

const isBlank = (node: Node): boolean => node.textBetween(0, node.content.size, null, "\ufffc").trim() === "";

/**
 * The Markdown behind a cut, without the space there. Where the cut ends a line, only blank lines go: the space before
 * the next block can belong to it, as with indented code.
 */
const cutText = (text: string, isAtLineEnd: boolean): string =>
  (isAtLineEnd ? text.replace(/^(?:[^\S\n]*\r?\n)+/u, "") : text.trimStart()).trimEnd();

/** The document of a text without Markdown. */
const unformatted = (schema: typeof lineSchema, text: string): Node =>
  schema.node("doc", null, [schema.node("line", null, text === "" ? [] : [schema.text(text)])]);

class Editor implements MarkdownEditor {
  readonly element = h("div", { class: "me-box" });
  private readonly options: MarkdownEditorOptions;
  /** Whether the text has no Markdown: a line, or plain text with line breaks. */
  private readonly isUnformatted: boolean;
  private readonly view: EditorView;
  private name: string;
  /** The text as it was given. */
  private given: string;
  /** The document as it was read, which stands for its original as it is. */
  private untouched: Node;
  /** The last document that was written, and its Markdown. */
  private last: { readonly doc: Node; readonly written: Written } | undefined;

  constructor(options: MarkdownEditorOptions) {
    this.options = options;
    this.name = options.name;
    this.isUnformatted = options.isLine === true || options.isPlain === true;
    this.given = options.markdown;
    const state = this.stateOf(options.markdown);
    this.untouched = state.doc;
    const { isLine = false, look = "" } = options;
    this.view = new EditorView(this.element, {
      state,
      // The cursor keeps clear of what lies over the edges of the page, as a field does that takes the focus.
      get scrollThreshold() {
        return pagePadding();
      },
      get scrollMargin() {
        return pagePadding();
      },
      attributes: ({ doc }) => ({
        class: `me ${look}${isWhole(doc) ? " me-whole" : ""}`,
        role: "textbox",
        "aria-label": this.name,
        ...((options.about ?? "") === "" ? {} : { "aria-description": options.about }),
        "aria-multiline": String(!isLine),
        spellcheck: "true",
      }),
      ...(this.isUnformatted ? {} : { nodeViews: { image: imageView(options.readImage) } }),
      transformPastedHTML: cleaned,
      transformPasted: (slice) => (isSound(slice) ? slice : Slice.empty),
      // A file is the page's: ProseMirror would let the browser put it into the page to read it from there. An image
      // copied in a browser is a file too, with an element beside it that says nothing.
      handlePaste: ({ state: { selection } }, { clipboardData: data }, slice) =>
        slice.size === 0 ||
        (data !== null && data.files.length > 0 && !hasWords(data.getData("text/html"))) ||
        (isLine && this.insertLine(data, selection.from, selection.to)),
      // A dropped file would open in the place of the page.
      handleDrop: (view, { dataTransfer: data, clientX: left, clientY: top }, slice, isMoved) => {
        const at = view.posAtCoords({ left, top })?.pos;
        return (
          (slice.size === 0 && (data?.files.length ?? 0) > 0) ||
          (isLine && !isMoved && at !== undefined && this.insertLine(data, at, at))
        );
      },
      dispatchTransaction: (tr) => {
        this.view.updateState(this.view.state.apply(tr));
        if (tr.docChanged) {
          options.onChange?.();
        }
      },
    });
  }

  /** Puts the characters of another program on one line; false when it gives none. */
  private insertLine(data: DataTransfer | null, from: number, to: number): boolean {
    const text = lineOf(data?.getData("text/plain") ?? "");
    if (text !== "") {
      this.view.dispatch(this.view.state.tr.insertText(text, from, to).scrollIntoView());
    }
    return text !== "";
  }

  private stateOf(markdown: string): EditorState {
    const { isLine = false, isPlain = false, keys = {} } = this.options;
    const own = Object.fromEntries(
      Object.entries(keys).map(([key, act]): [string, Command] => [key, () => act()]),
    );
    // The page counts the steps, so none may be dropped.
    const plugins = [keymap(own), history({ depth: Number.MAX_SAFE_INTEGER })];
    if (isLine) {
      const doc = unformatted(lineSchema, lineOf(markdown));
      return EditorState.create({ doc, plugins: [...plugins, ...lineKeys()] });
    }
    if (isPlain) {
      const doc = unformatted(plainSchema, withLf(markdown));
      return EditorState.create({ doc, plugins: [...plugins, ...plainKeys()] });
    }
    const { links } = this.options;
    return EditorState.create({
      doc: docOf(markdown, readForEdit(markdown).blocks),
      plugins: [
        ...(links === undefined ? [] : suggestions(this.element, links)),
        ...plugins,
        typingAids(),
        ...textKeys(editLink),
        formatBar(this.element, links),
      ],
    });
  }

  get markdown(): string {
    const { doc } = this.view.state;
    if (doc.eq(this.untouched)) {
      return this.given;
    }
    if (this.isUnformatted) {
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
    if (this.isUnformatted || on === this.showsMarkdown) {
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
    const { edit, origins } = written;
    const block = place === undefined ? -1 : origins.lastIndexOf(place.block);
    // A paragraph without text is not in the Markdown: the cursor goes to the end of the text before it.
    const before =
      place &&
      edit.runs.findLast((run) =>
        isUpTo(
          [origins[run.block] ?? 0, ...run.path, run.from],
          [place.block, ...place.path, place.character],
        ),
      );
    const offset = (place && offsetAt(edit, { ...place, block })) ?? before?.end ?? 0;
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
    const same = formatted !== null && markdown === written ? formatted : undefined;
    const shown = same ?? docOf(markdown, edit.blocks);
    const offset = rawAt(markdown, doc.textBetween(0, head, "\n").length);
    const place = placeAt(edit, offset) ?? nearest(edit, offset);
    // The document can hold paragraphs without text, which the Markdown does not have.
    const block = same && place ? this.write(same).origins[place.block] : place?.block;
    return {
      doc: shown,
      position: (place && positionOf(shown, { ...place, block: block ?? place.block })) ?? 0,
    };
  }

  replace(markdown: string): void {
    const state = this.stateOf(markdown);
    this.given = markdown;
    this.untouched = state.doc;
    this.view.updateState(state);
  }

  focus(at?: "start" | "end" | { readonly x: number; readonly y: number }): void {
    if (at !== undefined) {
      const { doc, tr } = this.view.state;
      const point = typeof at === "string" ? null : this.view.posAtCoords({ left: at.x, top: at.y });
      this.view.dispatch(
        tr.setSelection(
          at === "start"
            ? Selection.atStart(doc)
            : point === null
              ? Selection.atEnd(doc)
              : Selection.near(doc.resolve(point.pos)),
        ),
      );
    }
    this.view.focus();
  }

  /** Whether `at` stands in a paragraph of its own, not in a list or quote, or in a text without Markdown. */
  private isInFlow(at: ResolvedPos): boolean {
    return at.depth === 1 && (this.isUnformatted || at.parent.type.name === "paragraph");
  }

  get isEmpty(): boolean {
    return this.view.state.doc.children.every(
      ({ type, isTextblock, content }) =>
        isTextblock &&
        type.name !== "heading" &&
        content.content.every((each) =>
          each.isText ? each.text?.trim() === "" : each.type.name === "hard_break",
        ),
    );
  }

  get isAtStart(): boolean {
    const { empty, $from } = this.view.state.selection;
    return empty && $from.pos === 1 && this.isInFlow($from);
  }

  cutAfterCursor(): string | undefined {
    const { doc, selection } = this.view.state;
    const { $from, $to } = selection;
    if (this.showsMarkdown || !this.isInFlow($from) || !this.isInFlow($to)) {
      return undefined;
    }
    const rest = doc.cut($to.pos);
    const before = $from.parent.textBetween(0, $from.parentOffset, null, "\ufffc");
    const end = $from.pos - (before.length - before.trimEnd().length);
    const tr = closeHistory(this.view.state.tr);
    tr.replaceWith(0, doc.content.size, doc.cut(0, end).content);
    this.view.dispatch(tr.setSelection(Selection.atEnd(tr.doc)));
    this.view.dispatch(closeHistory(this.view.state.tr));
    if (this.isUnformatted) {
      return cutText(rest.textContent, /^[^\S\n]*(?:\n|$)/u.test(rest.textContent));
    }
    const { source } = writeFromEdit(attrsOf(doc).original, blocksOf(rest)).edit;
    return cutText(source, isBlank(rest.child(0)));
  }

  cutMarkedStart(): boolean {
    const { tr, selection } = this.view.state;
    const { $from, $to, empty } = selection;
    if (empty || this.showsMarkdown || !this.isInFlow($from) || !this.isInFlow($to)) {
      return false;
    }
    if ($from.index(0) > 0 || $from.parent.textBetween(0, $from.parentOffset, null, "\ufffc").trim() !== "") {
      return false;
    }
    const after = $to.parent.textBetween($to.parentOffset, $to.parent.content.size, null, "\ufffc");
    const spaces = after.length - after.trimStart().length;
    closeHistory(tr).delete(1, $to.pos + spaces);
    this.view.dispatch(tr.setSelection(Selection.atStart(tr.doc)));
    this.view.dispatch(closeHistory(this.view.state.tr));
    return true;
  }

  append(markdown: string): void {
    const { doc } = this.view.state;
    const [first, ...others] = this.contentOf(markdown);
    const last = doc.lastChild;
    if (first === undefined || last === null) {
      return;
    }
    const isJoined = first.type === last.type && (this.isUnformatted || last.type.name === "paragraph");
    const gap =
      isJoined && first.content.size > 0 && last.content.size > 0 && !/\s$/u.test(last.textContent)
        ? Fragment.from(doc.type.schema.text(" "))
        : Fragment.empty;
    const start = doc.content.size - last.nodeSize;
    const next = isJoined
      ? [last.copy(last.content.append(gap).append(first.content)), ...others]
      : [last, first, ...others];
    const tr = closeHistory(this.view.state.tr).replaceWith(start, doc.content.size, next);
    const between = isJoined ? start + 1 + last.content.size + gap.size : doc.content.size;
    this.view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(between))));
    this.view.dispatch(closeHistory(this.view.state.tr));
  }

  insert(markdown: string): void {
    const { state } = this.view;
    if (this.isUnformatted || state.selection.$from.parent.type.spec.code === true) {
      this.view.dispatch(state.tr.insertText(markdown));
      return;
    }
    const content = Fragment.from(this.contentOf(markdown));
    const isInline = content.childCount === 1 && content.firstChild?.type.name === "paragraph";
    this.view.dispatch(
      state.tr.replaceSelection(new Slice(content, isInline ? 1 : 0, isInline ? 1 : 0)).scrollIntoView(),
    );
  }

  /** A text as the blocks this document can hold. */
  private contentOf(markdown: string): readonly Node[] {
    return this.stateOf(markdown).doc.children;
  }

  get takesMentions(): boolean {
    return this.options.links !== undefined && !this.isUnformatted && !this.showsMarkdown;
  }

  get isComposing(): boolean {
    return this.view.composing;
  }

  get hasMentions(): boolean {
    return isFresh(this.view.state);
  }

  get mentions(): readonly { readonly words: string; readonly count: number }[] {
    return namedIn(this.view.state)
      .filter(({ isFirst }) => isFirst)
      .map(({ words, targets }) => ({ words, count: targets.length }));
  }

  showMentions(all: readonly MentionPlace[]): void {
    if (this.takesMentions && !this.isComposing) {
      showNamed(this.view, all.length === 0 ? [] : this.named(all));
    }
  }

  /** The places of the Markdown in the document. */
  private named(all: readonly MentionPlace[]): Named[] {
    const { doc } = this.view.state;
    // A text nobody changed is the given one, and its blocks are the document's.
    const written = doc.eq(this.untouched) ? undefined : this.write(doc);
    const edit = written?.edit ?? readForEdit(this.given);
    const positionAt = (offset: number): number | undefined => {
      const place = placeAt(edit, offset);
      return place && positionOf(doc, { ...place, block: written?.origins[place.block] ?? place.block });
    };
    return all.flatMap(({ start, end, words, targets, isFirst }) => {
      const [from, to] = [positionAt(start), positionAt(end)];
      if (from === undefined || to === undefined || from >= to) {
        return [];
      }
      if (hasBreak(doc, { from, to })) {
        return [];
      }
      const text = textOf(doc, { from, to });
      // A paragraph without text is not in the Markdown and can shift what comes after it in a list.
      const isThere = text.replaceAll(/\s+/gu, " ") === words || text === edit.source.slice(start, end);
      return isThere ? [{ from, to, words: text, targets, isFirst }] : [];
    });
  }

  linkMentions(): number {
    return this.takesMentions ? linkFirsts(this.view) : 0;
  }

  rename(name: string): void {
    this.name = name;
    this.view.updateState(this.view.state);
  }

  destroy(): void {
    this.view.destroy();
    this.element.remove();
  }
}

/** Makes an editor; its `element` goes into the page. */
export const createMarkdownEditor = (options: MarkdownEditorOptions): MarkdownEditor => new Editor(options);
