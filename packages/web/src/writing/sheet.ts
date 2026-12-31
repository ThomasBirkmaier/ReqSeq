// The reading page of an element while it is written: each text turns into an editor in its place, and the rest of the
// page stays. The page holds what the person wrote until it is saved; `values.ts` says what that changes.
import type { ElementGetOutput } from "@reqseq/core";
import type { InputOf } from "../api.js";
import { call, explain } from "../api.js";
import { announce, h, icon, isMac } from "../dom.js";
import { addImage, readImage } from "../images.js";
import { REDRAW } from "../layout.js";
import { askFirst, askLeave } from "../leaving.js";
import type { MarkdownEditor, MarkdownEditorOptions } from "../markdown-editor.js";
import { propDef, sentence } from "../meaning.js";
import type { Route } from "../router.js";
import { hashOf } from "../router.js";
import { loadAfterWrite, refOf, shownId, store } from "../store.js";
import { Bar } from "./bar.js";
import type { Cell, CellOptions } from "./cell.js";
import { cellOf } from "./cell.js";
import { fieldsOf } from "./fields.js";
import { History } from "./history.js";
import type { Row, Shown } from "./list.js";
import { ListView, rowControl } from "./list.js";
import { mergeItems } from "./merge.js";
import { besideOf, moved, numbersOf } from "./order.js";
import { Preview } from "./preview.js";
import type { Change, FileValues, OwnValues } from "./values.js";
import { TEXT, TITLE, changesOf, propertyOf, updateFields } from "./values.js";
import type { Names } from "./words.js";
import { changedWords, goneWords } from "./words.js";

/** Where the person begins to write: a field, there an entry of the file, and the point of the window they pressed. */
export interface Start {
  readonly field: string;
  readonly at?: number;
  readonly point?: { readonly x: number; readonly y: number };
}

/** What the page holds. The texts themselves are in the cells, so that a step of the page can bring back any of them. */
interface State {
  readonly texts: ReadonlyMap<string, Cell>;
  readonly lists: ReadonlyMap<string, readonly Row[]>;
}

const nameOfProp = (key: string): string => sentence(propDef(store.mm, key)?.name ?? key);

const MOD = isMac() ? "⌘" : "Ctrl+";
const ALT = isMac() ? "⌥" : "Alt+";

/** What the page shows of each entry of a list besides its text. */
const shownIn = (list: Element): Shown[] =>
  [...list.querySelectorAll(":scope > .crit")].map((row) => ({
    text: row.querySelector(".ct")?.textContent ?? "",
    marks: row.querySelector(".crit-val"),
    applies: !row.classList.contains("na"),
  }));

/** `rows` without `row`: one the file has keeps its place, so that a person can bring it back. */
const without = (rows: readonly Row[], row: Row, gone: "removed" | "joined"): Row[] =>
  rows.flatMap((x) => (x.id !== row.id ? [x] : x.at === undefined ? [] : [{ ...x, gone }]));

export class Sheet {
  readonly hash: string;
  /** Saved: the page is drawn anew without this one. */
  isSaved = false;
  private readonly make: (options: MarkdownEditorOptions) => MarkdownEditor;
  private readonly onLeft: (isBehind: boolean) => void;
  private got: ElementGetOutput;
  private fields: ReturnType<typeof fieldsOf>;
  private view = store.view;
  private state: State = { texts: new Map(), lists: new Map() };
  private readonly history = new History<State>((state) => {
    this.state = state;
    this.show();
  });
  /** Every cell there was: undo can bring each of them back. */
  private readonly cells = new Set<Cell>();
  private readonly views = new Map<string, ListView>();
  private readonly bar: Bar;
  /** What saving does, and the changes on the page. */
  private readonly preview = new Preview(
    () => {
      this.update();
    },
    () => {
      (this.shownCells.find((cell) => cell === this.last) ?? this.state.texts.get(TEXT))?.editor.focus();
    },
  );
  /** The cell the person wrote in last. */
  private last: Cell | undefined;
  private readonly head: readonly HTMLElement[];
  private readonly markdownButton: HTMLButtonElement;
  private page: HTMLElement | undefined;
  /** By field, what stands on the page and what it took the place of. */
  private readonly placed = new Map<string, { own: Element; readonly read: Element }>();
  /** By list, the room beside its entries. */
  private readonly ends = new Map<string, number>();
  private ids = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Images being copied, and whether the page is being saved: nothing on it changes meanwhile. */
  private copying = 0;
  private isSaving = false;
  /** Why the element could not be read again, and why something the person did failed. */
  private unread = "";
  private error = "";
  private note = "";
  /** The file changed outside under own changes, also under some that undo can still bring back. */
  private isElsewhere = false;
  /** The entries the person removed and the file changed. */
  private readonly contested = new Set<number>();
  /** What the address of the page leads to now, when it is no longer this element. */
  private other: string | undefined;
  /** What the page shows of the element besides its texts can be out of date. */
  private isBehind = false;
  private isClosed = false;
  private readonly workspace = store.workspaceName;
  private readonly images: string[] = [];

  constructor(
    got: ElementGetOutput,
    route: Route,
    make: (options: MarkdownEditorOptions) => MarkdownEditor,
    /** Called when the person is back to reading, with whether the page has to be read again. */
    onLeft: (isBehind: boolean) => void,
  ) {
    this.got = got;
    this.hash = route.hash;
    this.make = make;
    this.fields = fieldsOf(got);
    this.onLeft = onLeft;
    const leave = (): void => {
      void this.leave();
    };
    this.bar = new Bar(
      {
        undo: () => {
          this.step("undo");
        },
        discard: () => {
          this.discard();
        },
        save: () => {
          void this.save();
        },
        done: leave,
      },
      `${MOD}S`,
      this.preview.button,
    );
    const back = h(
      "button",
      { type: "button", class: "back", "data-ctl": "write-back" },
      icon.back(),
      h("span", null, "Back to element"),
    );
    back.addEventListener("click", leave);
    this.markdownButton = h("button", { type: "button", class: "btn sm", "data-ctl": "write-markdown" });
    this.markdownButton.addEventListener("click", () => {
      this.toggleMarkdown();
    });
    const all = `${hashOf("edit", refOf(got.element))}?from=${encodeURIComponent(route.hash)}`;
    this.head = [
      back,
      h("span", { class: "crumb" }, "Editing"),
      h(
        "span",
        { class: "wr-more" },
        this.markdownButton,
        h("a", { class: "btn sm", href: all }, "All fields"),
      ),
    ];
  }

  private readonly names: Names = {
    field: (field) => (field === TITLE ? "Title" : field === TEXT ? "Text" : nameOfProp(propertyOf(field))),
    entry: (field, number) =>
      `${field === this.fields.criteria ? "Criterion" : nameOfProp(field)} ${String(number)}`,
  };

  // ---------- The page ----------

  /** Puts the editors in the place of the texts of `page`, which shows the element as this one knows it. */
  mount(page: HTMLElement): void {
    this.page = page;
    this.placed.clear();
    const texts = new Map<string, Cell>();
    for (const field of Object.keys(this.fields.values.texts)) {
      const place = this.placeOf(field, this.state.texts.get(field)?.text !== undefined);
      if (place !== undefined) {
        const cell = this.state.texts.get(field) ?? this.textCell(field);
        texts.set(field, cell);
        this.place(field, place, cell.editor.element);
      }
    }
    const lists = new Map<string, readonly Row[]>();
    for (const field of Object.keys(this.fields.values.lists)) {
      const rows = this.state.lists.get(field);
      const isOwn = rows?.some(({ cell, at, gone }) => (at ?? gone) === undefined || cell.text !== undefined);
      const place = this.placeOf(field, isOwn === true);
      if (place !== undefined) {
        const shown = shownIn(place);
        lists.set(
          field,
          rows?.map((row) => (row.at === undefined ? row : { ...row, shown: shown[row.at] })) ??
            this.rowsOf(field, shown),
        );
        const view = this.listView(field);
        this.views.set(field, view);
        // The text of an entry keeps the width it began with, whatever stands beside it.
        const end =
          this.ends.get(field) ??
          Math.max(0, ...[...place.querySelectorAll(".crit-end")].map((x) => x.clientWidth));
        this.ends.set(field, end);
        view.element.style.setProperty("--end", `${String(end)}px`);
        this.place(field, place, view.element);
      }
    }
    this.state = { texts, lists };
    this.show();
    page.querySelector(".topbar")?.append(...this.head);
    page.querySelector(".sheet")?.append(this.bar.element);
    page.classList.add("is-writing");
    this.update();
  }

  private place(field: string, read: Element, own: Element): void {
    read.replaceWith(own);
    this.placed.set(field, { own, read });
  }

  /** Where `field` stands on the page; one with own changes gets a place also when the file has it no more. */
  private placeOf(field: string, isOwn: boolean): Element | undefined {
    const place = this.page?.querySelector(`[data-field="${CSS.escape(field)}"]`) ?? undefined;
    if (place !== undefined || !isOwn) {
      return place;
    }
    const made = h("div");
    const name = h("b", null, `${this.names.field(field)}.`);
    this.page?.querySelector(".card .meta")?.before(h("div", { class: "rationale" }, name, made));
    return made;
  }

  /** Shows the state on the page. */
  private show(): void {
    for (const [field, cell] of this.state.texts) {
      const placed = this.placed.get(field);
      if (placed !== undefined && placed.own !== cell.editor.element) {
        placed.own.replaceWith(cell.editor.element);
        placed.own = cell.editor.element;
      }
    }
    for (const [field, rows] of this.state.lists) {
      this.views.get(field)?.show(rows);
    }
  }

  /** Gives the page back as it was read, and ends. */
  close(): void {
    this.isClosed = true;
    clearTimeout(this.timer);
    this.preview.close();
    for (const { own, read } of this.placed.values()) {
      own.replaceWith(read);
    }
    for (const each of [...this.head, this.bar.element]) {
      each.remove();
    }
    this.page?.classList.remove("is-writing");
    this.cells.forEach(({ editor }) => {
      editor.destroy();
    });
  }

  /** Puts the cursor where the person begins. */
  focus({ field, at, point }: Start): void {
    const row = this.state.lists.get(field)?.find((each) => each.at === at);
    const cell = row?.cell ?? this.state.texts.get(field) ?? this.state.texts.get(TEXT);
    cell?.editor.focus(point ?? "start");
  }

  // ---------- Cells and rows ----------

  private cell(options: Omit<CellOptions, "onChange" | "onImages">): Cell {
    const { element: e } = this.got;
    const cell = cellOf(this.make, {
      readImage: (address) => readImage(e, address),
      ...options,
      keys: {
        ...options.keys,
        "Mod-z": () => this.step("undo"),
        "Shift-Mod-z": () => this.step("redo"),
        "Mod-y": () => this.step("redo"),
      },
      onChange: (changed) => {
        this.note = "";
        this.history.changed(changed.editor);
        this.later();
      },
      onImages: (into, files) => {
        void this.addImages(into, files);
      },
    });
    this.cells.add(cell);
    cell.editor.element.addEventListener("focusin", () => {
      this.last = cell;
    });
    this.history.adopt(cell.editor, () => {
      if (this.showsMarkdown) {
        cell.editor.showMarkdown(true);
      }
    });
    return cell;
  }

  private textCell(field: string): Cell {
    const file = this.fields.values.texts[field] ?? "";
    const name = this.names.field(field);
    if (field === TITLE) {
      const enter = (): boolean => {
        this.state.texts.get(TEXT)?.editor.focus();
        return true;
      };
      return this.cell({ name, file, isLine: true, hint: name, keys: { Enter: enter } });
    }
    const isPlain = field !== TEXT && propDef(store.mm, propertyOf(field))?.markdown !== true;
    return this.cell({ name, file, look: field === TEXT ? "prose" : "rt", hint: name, isPlain });
  }

  private rowsOf(field: string, shown: readonly (Shown | undefined)[]): Row[] {
    return (this.fields.values.lists[field] ?? []).map((item, at) =>
      this.row(field, { ...item, at, shown: shown[at] }, item.text),
    );
  }

  /** An entry; `file` is the text the file has for it, `first` that of a new one. */
  private row(
    field: string,
    { at, key, validity, shown }: Pick<Row, "at" | "key" | "validity" | "shown">,
    file: string | undefined,
    first = "",
  ): Row {
    const id = ++this.ids;
    const cell = this.cell({
      name: this.names.field(field),
      file,
      first,
      look: "ct",
      isPlain: propDef(store.mm, field)?.markdown !== true,
      hint: field === this.fields.criteria ? "Given …, when …, then …" : nameOfProp(field),
      keys: {
        Enter: () => this.split(field, id),
        Backspace: () => this.join(field, id),
        "Alt-ArrowUp": () => this.shift(field, id, -1),
        "Alt-ArrowDown": () => this.shift(field, id, 1),
      },
    });
    return { id, cell, at, key, validity, shown };
  }

  private listView(field: string): ListView {
    const isCriteria = field === this.fields.criteria;
    const lost = "Goes away when you save.";
    return new ListView({
      add: isCriteria ? "Add a criterion" : `Add to ${nameOfProp(field).toLowerCase()}`,
      entry: (number) => this.names.entry(field, number),
      lost: ({ key }) => {
        const all = this.got.criterionReferences?.criteria ?? [];
        const reference = key === undefined ? undefined : all.find((c) => c.key === key)?.reference;
        return !isCriteria || reference === undefined
          ? lost
          : `${lost} Tests that name ${reference} then find no criterion.`;
      },
      keys: { up: `${ALT}↑`, down: `${ALT}↓` },
      acts: {
        add: () => {
          const row = this.row(field, { at: undefined }, undefined);
          this.change(field, (rows) => [...rows, row]);
          row.cell.editor.focus();
        },
        move: (row, to) => {
          this.move(field, row, to);
          this.page?.querySelector<HTMLElement>(rowControl(row))?.focus();
        },
        remove: (row) => {
          this.remove(field, row, 1);
        },
        bringBack: ({ id, cell }) => {
          this.change(field, (rows) => rows.map((x) => (x.id === id ? { ...x, gone: undefined } : x)));
          cell.editor.focus();
        },
      },
    });
  }

  // ---------- What a person does ----------

  /** Does `act` as one step, together with what it changes in the texts of `cells`; undefined changes nothing. */
  private act(act: () => State | undefined, cells: readonly Cell[] = []): void {
    this.note = "";
    this.history.act(
      this.state,
      cells.map(({ editor }) => editor),
      () => {
        const next = act();
        this.state = next ?? this.state;
        return next;
      },
    );
    this.show();
    this.update();
  }

  private change(
    field: string,
    act: (rows: readonly Row[]) => readonly Row[] | undefined,
    cells?: readonly Cell[],
  ): void {
    this.act(() => {
      const rows = act(this.state.lists.get(field) ?? []);
      return rows && { ...this.state, lists: new Map(this.state.lists).set(field, rows) };
    }, cells);
  }

  private find(field: string, id: number): { rows: readonly Row[]; at: number; row: Row } | undefined {
    const rows = this.state.lists.get(field) ?? [];
    const at = rows.findIndex((row) => row.id === id);
    const row = rows[at];
    return row && { rows, at, row };
  }

  /** Enter in an entry: what stands behind the cursor becomes the next one; the key stays with what stands before. */
  private split(field: string, id: number): boolean {
    const found = this.find(field, id);
    if (found === undefined || found.row.cell.isEmpty) {
      return true;
    }
    const { at, row } = found;
    const { editor } = row.cell;
    // Before the text, Enter makes room for an entry in front of it; what is marked from there on goes.
    let isBefore = editor.isAtStart;
    let next: Row | undefined;
    this.change(
      field,
      (rows) => {
        isBefore ||= editor.cutMarkedStart();
        const rest = isBefore ? "" : editor.cutAfterCursor();
        if (rest === undefined) {
          return undefined;
        }
        // Both parts apply where the whole did.
        next = this.row(field, { ...row, at: undefined, key: undefined }, undefined, rest);
        return rows.toSpliced(isBefore ? at : at + 1, 0, next);
      },
      [row.cell],
    );
    if (next === undefined) {
      return false;
    }
    (isBefore ? editor : next.cell.editor).focus("start");
    return true;
  }

  /** Backspace at the start of an entry: it goes on in the one before, whose key stays. */
  private join(field: string, id: number): boolean {
    const found = this.find(field, id);
    if (found === undefined) {
      return false;
    }
    const { rows, at, row } = found;
    const { cell } = row;
    if (cell.isEmpty) {
      this.remove(field, row, -1);
      return true;
    }
    const first = rows[besideOf(rows, at, -1) ?? -1];
    if (first === undefined || !cell.editor.isAtStart) {
      return false;
    }
    if (first.at === undefined && first.cell.isEmpty) {
      this.change(field, (all) => without(all, first, "removed"));
      cell.editor.focus();
      return true;
    }
    const act = (all: readonly Row[]): Row[] => {
      first.cell.editor.append(cell.editor.markdown);
      return without(all, row, "joined");
    };
    this.change(field, act, [first.cell]);
    first.cell.editor.focus();
    return true;
  }

  /** Removes an entry; the focus goes to the one before (`-1`) or after (`1`). */
  private remove(field: string, row: Row, step: -1 | 1): void {
    const { rows = [], at = -1 } = this.find(field, row.id) ?? {};
    const next = rows[besideOf(rows, at, step) ?? besideOf(rows, at, step === 1 ? -1 : 1) ?? -1];
    this.change(field, (all) => without(all, row, "removed"));
    if (next === undefined) {
      this.views.get(field)?.focusAdd();
    } else {
      next.cell.editor.focus(step === -1 ? "end" : undefined);
    }
  }

  private move(field: string, row: Row, to: number): void {
    const from = this.find(field, row.id)?.at;
    if (from === undefined || to === from || to === from + 1) {
      return;
    }
    const nameIn = (rows: readonly Row[] = []): string =>
      this.names.entry(field, numbersOf(rows)[rows.findIndex(({ id }) => id === row.id)] ?? 0);
    const was = nameIn(this.state.lists.get(field));
    this.change(field, (rows) => moved(rows, from, to));
    announce(`${was} is ${nameIn(this.state.lists.get(field)).toLowerCase()} now.`);
  }

  private shift(field: string, id: number, step: -1 | 1): boolean {
    const found = this.find(field, id);
    const to = found && besideOf(found.rows, found.at, step);
    if (found !== undefined && to !== undefined) {
      this.move(field, found.row, step === 1 ? to + 1 : to);
      found.row.cell.editor.focus();
    }
    return true;
  }

  /** Undo and redo over all fields; the field it happened in gets the focus. */
  step(way: "undo" | "redo"): true {
    if (this.isSaving) {
      return true;
    }
    const active = this.focused;
    const fields = this.history[way]();
    if (fields !== undefined) {
      this.note = "";
      const cell = this.shownCells.find(({ editor }) => editor === fields[0]) ?? active;
      if (cell?.editor.element.isConnected === true) {
        cell.editor.focus();
      }
      this.update();
    }
    return true;
  }

  private get shownCells(): Cell[] {
    const rows = [...this.state.lists.values()].flat();
    return [...this.state.texts.values(), ...rows.map(({ cell }) => cell)];
  }

  /** The cell with the focus. */
  get focused(): Cell | undefined {
    return this.shownCells.find(({ editor }) => editor.element.contains(document.activeElement));
  }

  /** Gives the focus back to what has it now, a text or a button of the bar, once the page is drawn again. */
  get giveFocus(): (() => void) | undefined {
    const { focused } = this;
    if (focused !== undefined) {
      return () => {
        focused.editor.focus();
      };
    }
    const { activeElement: button } = document;
    return button instanceof HTMLElement && this.bar.element.contains(button)
      ? () => {
          button.focus({ preventScroll: true });
        }
      : undefined;
  }

  private get showsMarkdown(): boolean {
    return this.shownCells.some(({ editor }) => editor.showsMarkdown);
  }

  private toggleMarkdown(): void {
    const on = !this.showsMarkdown;
    const cells = this.shownCells;
    this.act(() => {
      cells.forEach(({ editor }) => {
        editor.showMarkdown(on);
      });
      return this.state;
    }, cells);
  }

  /** The texts of the file again, as one step that undo takes back. */
  private discard(): void {
    const { texts, lists } = this.state;
    const shownOf = (rows: readonly Row[]): (Shown | undefined)[] => {
      const shown: (Shown | undefined)[] = [];
      rows.forEach((row) => {
        if (row.at !== undefined) {
          shown[row.at] = row.shown;
        }
      });
      return shown;
    };
    this.act(() => ({
      texts: new Map([...texts.keys()].map((field) => [field, this.textCell(field)])),
      lists: new Map([...lists].map(([field, rows]) => [field, this.rowsOf(field, shownOf(rows))])),
    }));
    this.error = "";
    this.note = `Discarded. Undo brings it back.${this.alsoSay()}`;
    this.update();
    this.focus({ field: TEXT });
  }

  /** What stays in the workspace whatever happens to the text. */
  alsoSay(): string {
    const { images, copying } = this;
    const what = images.length === 1 ? "The image stays" : "The images stay";
    const late = copying === 0 ? "" : " An image is still being copied; it stays in the workspace too.";
    return images.length === 0 ? late : ` ${what} in the workspace: ${images.join(", ")}.${late}`;
  }

  private async addImages(cell: Cell, files: readonly File[]): Promise<void> {
    this.copying += 1;
    this.error = "";
    this.update();
    const copied: string[] = [];
    const failed: string[] = [];
    for (const file of files) {
      try {
        const out = await addImage(this.got.element, file);
        if (this.isClosed) {
          return;
        }
        this.images.push(out.file);
        cell.editor.insert(out.markdown);
        copied.push(out.file);
      } catch (error) {
        failed.push(`${file.name} is not added: ${explain(error).todo}`);
      }
    }
    this.copying -= 1;
    this.error = failed.join(" ");
    if (copied.length > 0) {
      const what = copied.length === 1 ? "The image is" : "The images are";
      this.note = `${what} copied into the workspace: ${copied.join(", ")}.`;
    }
    this.update();
  }

  // ---------- Changes and saving ----------

  private get own(): OwnValues {
    const { texts, lists } = this.state;
    return {
      texts: Object.fromEntries([...texts].map(([field, { text }]) => [field, text])),
      lists: Object.fromEntries(
        [...lists].map(([field, rows]) => [
          field,
          rows.map(({ cell, gone, ...row }) => ({ ...row, isGone: gone !== undefined, text: cell.text })),
        ]),
      ),
    };
  }

  private get changes(): Change[] {
    return this.isSaved ? [] : changesOf(this.fields.values, this.own);
  }

  isChanged(): boolean {
    return this.changes.length > 0;
  }

  /** Whether leaving loses something: a change, or an image on its way into a text. */
  get isUnsaved(): boolean {
    return this.isChanged() || this.copying > 0;
  }

  /** Finding the changes reads every text, so the bar follows a little behind what is typed. */
  private later(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.update();
    }, 120);
  }

  /** What saving would do, in words. */
  private wordsOf(changes: readonly Change[]): string {
    const changed = changedWords(changes, this.names);
    const words = [changed === "" ? "" : `Changed: ${changed}.`, goneWords(changes, this.names)];
    return words.filter((each) => each !== "").join(" ");
  }

  /** What needs attention before anything else. */
  private warningOf(isChanged: boolean): string {
    const how = this.preview.isShown
      ? "What you wrote is compared with its new state."
      : "What you wrote stays, the rest is the new state.";
    const words = [this.error || this.unread];
    if (this.other !== undefined) {
      words.unshift(
        `This address leads to another element now: ${this.other}. What you wrote belongs to the one before and cannot be saved here. Copy it before you leave.`,
      );
    } else if (this.isElsewhere && isChanged) {
      words.push(`The file changed outside. ${how}`);
    }
    return words.map((each) => (each === "" ? "" : `${each} `)).join("");
  }

  private update(): void {
    clearTimeout(this.timer);
    this.settle();
    const { changes, history } = this;
    const isChanged = changes.length > 0;
    if (!isChanged && !history.canUndo && !history.canRedo) {
      this.isElsewhere = false;
    }
    const isBusy = this.isSaving || this.copying > 0;
    const canSave = this.other === undefined;
    const effect = this.preview.show({
      got: this.got,
      file: this.fields.values,
      own: this.own,
      changes,
      placed: this.placed,
      input: this.input,
      isBusy,
      canSave,
    });
    this.bar.show({
      warning: this.warningOf(isChanged),
      text: isChanged
        ? // Marked on the page, what goes away needs no words here.
          [this.note, this.preview.isShown ? "" : goneWords(changes, this.names), effect]
            .filter((each) => each !== "")
            .join(" ")
        : this.note || "Nothing changed yet.",
      isChanged,
      canUndo: history.canUndo,
      isBusy,
      canSave,
    });
    this.markdownButton.textContent = this.showsMarkdown ? "Show formatted" : "Show Markdown";
  }

  private canSave(): boolean {
    return !this.isClosed && !this.isSaving && this.copying === 0 && this.other === undefined;
  }

  /** Asks before the changes go onto a file that changed outside. */
  private askOnNewFile(changes: readonly Change[]): Promise<boolean> {
    const both = this.changedInBoth;
    const replaced =
      both.length === 0 ? "" : ` Changed in both: ${both.join(", ")}. There it is what you wrote that stays.`;
    return askFirst({
      title: "Save on the changed file?",
      text: `The file changed outside while you wrote. Only what you changed is saved. ${this.wordsOf(changes)}${replaced}`,
      stay: "Keep editing",
      go: "Save my changes",
    });
  }

  /** The call that saves the page. */
  private get input(): InputOf<"element.update"> {
    const { element: e, fileSha256 } = this.got;
    return {
      ref: e.id,
      repository: e.repository,
      expectedFileSha256: fileSha256,
      ...updateFields(this.fields.values, this.own, this.fields.criteria),
    };
  }

  async save(): Promise<void> {
    const { changes } = this;
    const { fileSha256 } = this.got;
    if (changes.length === 0 || !this.canSave()) {
      return;
    }
    if (this.isElsewhere) {
      const isMeant = await this.askOnNewFile(changes);
      // Meanwhile the page can have been drawn again.
      if (!isMeant || !this.canSave() || this.got.fileSha256 !== fileSha256) {
        return;
      }
    }
    const { focused } = this;
    const active = document.activeElement;
    const parts = this.page?.querySelectorAll(".topbar, .ehead, .card") ?? [];
    this.isSaving = true;
    this.error = "";
    this.update();
    parts.forEach((part) => {
      part.setAttribute("inert", "");
    });
    try {
      const out = await call("element.update", this.input);
      this.isSaved = true;
      announce(out.answer);
      window.dispatchEvent(new Event(REDRAW));
      // Without an answer the page is as current as its last reading.
      await loadAfterWrite().then(
        () => window.dispatchEvent(new Event(REDRAW)),
        () => undefined,
      );
    } catch (error) {
      this.isSaving = false;
      parts.forEach((part) => {
        part.removeAttribute("inert");
      });
      const isStale = (error as { readonly code?: unknown }).code === "file.changed-on-disk";
      if (!isStale) {
        this.error = explain(error).todo;
      }
      this.update();
      if (focused !== undefined) {
        focused.editor.focus();
      } else if (active instanceof HTMLElement) {
        active.focus();
      }
      if (isStale || this.isBehind) {
        // The new state comes with the page drawn again (`refresh`).
        window.dispatchEvent(new Event(REDRAW));
      }
    }
  }

  /** Back to reading; asks first when there are changes. */
  private async leave(): Promise<void> {
    if (this.isSaving) {
      return;
    }
    if (!this.isUnsaved || (await askLeave(this.alsoSay()))) {
      this.onLeft(this.isBehind);
    }
  }

  /** Escape goes back from the changes to the fields; it leaves only a page without changes. */
  escape(): void {
    if (!this.isSaving && !this.preview.back() && !this.isUnsaved) {
      this.onLeft(this.isBehind);
    }
  }

  /** The element could not be read again. */
  fail(error: unknown): void {
    this.isBehind = true;
    this.unread = `${explain(error).what} ${explain(error).todo}`;
    this.update();
  }

  // ---------- A page drawn again ----------

  /** Whether `got`, which the address of the page leads to now, is another element than the one written here. */
  isOther({ element }: ElementGetOutput): boolean {
    const { id, repository } = this.got.element;
    return element.id !== id || element.repository !== repository || store.workspaceName !== this.workspace;
  }

  /**
   * Whether the page stays as it is although `got` was read again: while it is saved, when it shows `got` already, and
   * when `got` is another element, which must not get what was written here.
   */
  keeps(got: ElementGetOutput): boolean {
    const isOther = this.isOther(got);
    this.other = isOther ? `${shownId(got.element)} ${got.element.title}`.trim() : undefined;
    this.unread = "";
    const isKept = isOther || this.isSaving || this.shows(got);
    if (isKept) {
      this.isBehind = true;
      this.update();
    }
    return isKept;
  }

  /** Whether the page on the screen shows `got` already. */
  private shows(got: ElementGetOutput): boolean {
    const isShown = this.got.fileSha256 === got.fileSha256 && this.view === store.view;
    if (isShown) {
      // What the element has besides its file, such as outdated evidence, can be new.
      this.got = got;
      this.preview.askAgain();
    }
    return isShown;
  }

  /** Goes on on `page`, which shows `got`: what the person wrote stays, the rest is the new state. */
  refresh(got: ElementGetOutput, page: HTMLElement, giveFocus: (() => void) | undefined): void {
    const before = this.fields.values;
    const isOwn = this.isChanged();
    const isNew = this.got.fileSha256 !== got.fileSha256;
    this.got = got;
    this.view = store.view;
    if (isNew) {
      this.fields = fieldsOf(got);
      this.take(before);
      this.isElsewhere ||= isOwn;
      // What they say is over: steps before a new file cannot be undone (`History.rebase`).
      this.note = "";
      this.error = "";
    }
    this.mount(page);
    // What the page fills in after it is drawn, such as the statuses of the criteria, finds their rows gone.
    this.isBehind = true;
    giveFocus?.();
  }

  /** What the person did not change becomes what the file has now. */
  private take(before: FileValues): void {
    const { texts, lists } = this.fields.values;
    const replaced: MarkdownEditor[] = [];
    const take = (cell: Cell, text: string): void => {
      if (cell.take(text)) {
        replaced.push(cell.editor);
      }
    };
    for (const [field, cell] of this.state.texts) {
      take(cell, texts[field] ?? "");
    }
    const { own } = this;
    const next = new Map<string, readonly Row[]>();
    for (const [field, rows] of this.state.lists) {
      const items = lists[field] ?? [];
      const merged = mergeItems(before.lists[field] ?? [], own.lists[field] ?? [], items);
      const taken = merged.map(({ own: from, at }): Row => {
        const item = at === undefined ? undefined : items[at];
        const row = from === undefined ? undefined : rows[from];
        if (row === undefined) {
          return this.row(field, { ...item, at }, item?.text);
        }
        if (item === undefined) {
          row.cell.detach();
          return { ...row, at: undefined, key: undefined };
        }
        if (row.gone !== undefined && item.text !== before.lists[field]?.[row.at ?? -1]?.text) {
          this.contested.add(row.id);
        }
        take(row.cell, item.text);
        return { ...row, at, key: item.key, validity: item.validity };
      });
      next.set(field, taken);
    }
    this.state = { ...this.state, lists: next };
    this.history.rebase(replaced);
  }

  /** A text that is what it was at first again takes what its file has meanwhile. */
  private settle(): void {
    const stale = this.shownCells.filter((cell) => cell.settle());
    if (stale.length > 0) {
      this.history.rebase(stale.map(({ editor }) => editor));
    }
  }

  /** The names of what was changed here and also outside. */
  private get changedInBoth(): string[] {
    const { texts, lists } = this.state;
    return [
      ...[...texts].flatMap(([field, cell]) => (cell.isContested ? [this.names.field(field)] : [])),
      ...[...lists].flatMap(([field, rows]) => {
        const numbers = numbersOf(rows);
        return rows.flatMap(({ id, cell, gone, at }, i) =>
          gone !== undefined
            ? this.contested.has(id) && at !== undefined
              ? [`${this.names.entry(field, at + 1)} of the file`]
              : []
            : cell.isContested
              ? [this.names.entry(field, numbers[i] ?? 0)]
              : [],
        );
      }),
    ];
  }
}
