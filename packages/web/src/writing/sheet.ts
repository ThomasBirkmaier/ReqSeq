// The reading page of an element while it is written: each text turns into an editor in its place, and the rest of the
// page stays. The page holds what the person wrote until it is saved; `values.ts` says what that changes.
import type { ElementGetOutput } from "@reqseq/core";
import type { InputOf, OutputOf } from "../api.js";
import { call, explain } from "../api.js";
import { announce, h, icon, isMac } from "../dom.js";
import { IMAGES, addImage, isImage, readImage } from "../images.js";
import { REDRAW } from "../layout.js";
import { askFirst, askLeave } from "../leaving.js";
import type { MarkdownEditor, MarkdownEditorOptions } from "../markdown-editor.js";
import { isInvalid, propAbout, propDef, propLabel, propOfType } from "../meaning.js";
import { closePopover, isOpenIn } from "../popover.js";
import type { Route } from "../router.js";
import { parseHash } from "../router.js";
import { askSameIdentifier, renamedIn, sameIdentifier } from "../identifier.js";
import { el, loadAfterWrite, shownId, store, variantLabel } from "../store.js";
import type { BarWords } from "./bar.js";
import { Bar } from "./bar.js";
import type { Cell, CellOptions } from "./cell.js";
import { cellOf } from "./cell.js";
import type { Draft } from "./draft.js";
import { isSameDraft } from "./draft.js";
import { fieldsOf } from "./fields.js";
import { History } from "./history.js";
import type { Row, Shown } from "./list.js";
import { KeysNote } from "./keys-note.js";
import { ListView, rowControl } from "./list.js";
import { Linking } from "./linking.js";
import { mergeItems } from "./merge.js";
import { besideOf, moved, numbersOf } from "./order.js";
import type { Offered } from "./panels.js";
import { appliesPanel, isSameValidity, validityMarks } from "./panels.js";
import type { Previewed } from "./preview.js";
import { Preview } from "./preview.js";
import type { FileProperties, Properties } from "./properties.js";
import {
  countOf,
  isMerged,
  isSame,
  kindOf,
  mergeProperties,
  propertiesOf,
  propertyChanges,
  settled,
  withProperties,
} from "./properties.js";
import type { Kind } from "./relation-view.js";
import { RelationView, TOO_FEW, strayKinds, writtenKinds } from "./relation-view.js";
import { ValueView, isRequired } from "./value-view.js";
import type { Change, FileItem, FileValues, OwnValues, UpdateFields } from "./values.js";
import {
  TEXT,
  TITLE,
  changesOf,
  appliesElsewhere,
  itemsOf,
  noteId,
  propertyOf,
  updateFields,
} from "./values.js";
import type { Names } from "./words.js";
import { changedWords, goneWords } from "./words.js";

/** Where the person begins to write: a field, there an entry of the file, and the point of the window they pressed. */
export interface Start {
  readonly field: string;
  readonly at?: number;
  readonly point?: { readonly x: number; readonly y: number };
}

/** What the page holds. The texts themselves are in the cells, so that a step of the page can bring back any of them. */
export interface State {
  readonly texts: ReadonlyMap<string, Cell>;
  readonly lists: ReadonlyMap<string, readonly Row[]>;
  readonly properties: Properties;
  /** The values that were changed here and outside, where the own one replaces the other. */
  readonly contested: ReadonlySet<string>;
  /** What only an element has that is not created yet (`new-sheet.ts`). */
  readonly draft?: Draft;
}

/** What the page and its buttons are called. */
export interface SheetWords extends BarWords {
  readonly back: string;
  readonly crumb: string;
}

/** What a command gave that wrote the element. */
export type Written = Pick<OutputOf<"element.update">, "answer" | "element">;

const MOD = isMac() ? "⌘" : "Ctrl+";
const ALT = isMac() ? "⌥" : "Alt+";

/** The controls that take the focus of the control `name` when the page has it no more, the nearest first. */
const standIns = (name: string): string[] => [
  name,
  name.replace(/^(val|add)-/, (kind) => (kind === "val-" ? "add-" : "val-")),
  name.replace(/^drop-(.+)-[\da-f-]{36}$/, "find-$1"),
  "add-relation",
];

/** What the page shows of each entry `items` of a list besides its text. */
const shownIn = (list: Element, items: readonly FileItem[] = []): Shown[] =>
  [...list.querySelectorAll(":scope > .crit")].map((row, at) => ({
    text: row.querySelector(".ct")?.textContent ?? "",
    validity: items[at]?.validity,
    marks: row.querySelector(".crit-val"),
    applies: !row.classList.contains("na"),
  }));

/** The order of the page. */
const byPlace = (a: Cell, b: Cell): number =>
  a.editor.element.compareDocumentPosition(b.editor.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;

/** `rows` without `row`: one the file has keeps its place, so that a person can bring it back. */
const without = (rows: readonly Row[], row: Row, gone: "removed" | "joined"): Row[] =>
  rows.flatMap((x) => (x.id !== row.id ? [x] : x.at === undefined ? [] : [{ ...x, gone }]));

/** Whether two states have the same values and relations, and lists whose entries apply where they did. */
const isSameState = (a: State, b: State): boolean =>
  a.texts === b.texts &&
  isSameDraft(a.draft, b.draft) &&
  propertyChanges(a.properties, b.properties).length === 0 &&
  [...b.lists].every(([field, rows]) => {
    const was = a.lists.get(field) ?? [];
    return (
      was.length === rows.length &&
      rows.every(({ id, gone, validity }, i) => {
        const row = was[i];
        return id === row?.id && gone === row.gone && isSameValidity(validity, row.validity);
      })
    );
  });

/** The name of a property that stands before `read`, its text or list on the page. */
const labelOf = (read: Element): HTMLElement | undefined =>
  [...(read.parentElement?.querySelectorAll<HTMLElement>(":scope > b, .sect") ?? [])].findLast(
    (label) => (label.compareDocumentPosition(read) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );

export class Sheet {
  readonly hash: string;
  /** Saved: the page is drawn anew without this one. */
  isSaved = false;
  private readonly make: (options: MarkdownEditorOptions) => MarkdownEditor;
  protected readonly onLeft: (isBehind: boolean) => void;
  protected got: ElementGetOutput;
  protected fields: ReturnType<typeof fieldsOf>;
  private view = store.view;
  protected kinds: readonly Kind[];
  protected inFile: FileProperties;
  protected state: State;
  protected readonly history = new History<State>((state) => {
    this.state = state;
    this.show();
  }, isSameState);
  /** Every cell there was: undo can bring each of them back. */
  private readonly cells = new Set<Cell>();
  private readonly views = new Map<string, ListView>();
  private readonly bar: Bar;
  /** What saving does, and the changes on the page. */
  protected readonly preview = this.previewed(
    () => {
      this.update();
    },
    () => {
      (this.shownCells.find((cell) => cell === this.last) ?? this.state.texts.get(TEXT))?.editor.focus();
    },
    () => {
      this.answered();
    },
  );
  /** The elements the texts name, and the links to them. */
  protected readonly linking = new Linking(
    () => {
      this.update();
    },
    () => {
      this.answered();
    },
    (link) => {
      const { focused } = this;
      this.act(() => (link() > 0 ? this.state : undefined), this.shownCells);
      // The rows of a list are drawn again.
      focused?.editor.focus();
    },
  );
  /** The cell the person wrote in last. */
  private last: Cell | undefined;
  private readonly head: readonly HTMLElement[];
  private readonly markdownButton: HTMLButtonElement;
  protected page: HTMLElement | undefined;
  /** The labels on the page that say what their property is for. */
  private readonly labels: HTMLElement[] = [];
  /** By field, what stands on the page and what it took the place of; `made` was put there for it. */
  private readonly placed = new Map<
    string,
    { own: Element; readonly read: Element; readonly made: Element | undefined }
  >();
  private values: ValueView | undefined;
  protected relations: RelationView | undefined;
  private readonly keysNote = new KeysNote((error) => {
    this.error = error;
    this.update();
  });
  /** By list, the room beside its entries. */
  private readonly ends = new Map<string, number>();
  private ids = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Images being copied, and whether the page is being saved: nothing on it changes meanwhile. */
  private copying = 0;
  protected isSaving = false;
  /** While the page is saved: whether that succeeded. */
  saving: Promise<boolean> | undefined;
  /** Why the element could not be read again, and why something the person did failed. */
  private unread = "";
  protected error = "";
  protected note = "";
  /** The file changed outside under own changes, also under some that undo can still bring back. */
  private isElsewhere = false;
  /** The entries the person removed and the file changed. */
  private readonly contested = new Set<number>();
  /** Why what is written cannot be saved any more: the address of the page leads to something else now. */
  protected other: string | undefined;
  /** What the page shows of the element besides its texts can be out of date. */
  protected isBehind = false;
  private isClosed = false;
  protected readonly workspace = store.workspaceName;
  private readonly images: string[] = [];

  constructor(
    got: ElementGetOutput,
    route: Route,
    make: (options: MarkdownEditorOptions) => MarkdownEditor,
    /** The relation kinds and targets the element can have (`relation.options`). */
    kinds: readonly Kind[],
    /** Called when the person is back to reading, with whether the page has to be read again. */
    onLeft: (isBehind: boolean) => void,
  ) {
    this.got = got;
    this.hash = route.hash;
    this.make = make;
    this.fields = fieldsOf(got);
    this.kinds = writtenKinds([...kinds, ...strayKinds(got.element, kinds)]);
    this.inFile = this.read();
    this.state = { texts: new Map(), lists: new Map(), properties: this.inFile, contested: new Set() };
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
      this.linking.element,
      this.words,
    );
    const back = h(
      "button",
      { type: "button", class: "back", "data-ctl": "write-back" },
      icon.back(),
      h("span", null, this.words.back),
    );
    back.addEventListener("click", leave);
    this.markdownButton = h("button", { type: "button", class: "btn sm", "data-ctl": "write-markdown" });
    this.markdownButton.addEventListener("click", () => {
      this.toggleMarkdown();
    });
    this.head = [
      back,
      h("span", { class: "crumb" }, this.words.crumb),
      h("span", { class: "wr-more" }, this.isNew ? null : this.imageButton(), this.markdownButton),
    ];
  }

  // ---------- What is another one for an element that is not created yet ----------

  private get isNew(): boolean {
    return this.got.element.id === "";
  }

  /** What the page and its buttons are called. */
  protected get words(): SheetWords {
    return { back: "Back to element", crumb: "Editing", save: "Save", done: "Done" };
  }

  protected previewed(redraw: () => void, onBack: () => void, onAnswer: () => void): Previewed {
    return new Preview(redraw, onBack, onAnswer);
  }

  protected readonly names: Names = {
    field: (field) => {
      const kind = kindOf(field);
      return kind !== undefined
        ? (this.kinds.find((k) => k.kind === kind)?.name ?? kind)
        : field === TITLE
          ? "Title"
          : field === TEXT
            ? "Text"
            : propLabel(store.mm, propertyOf(field));
    },
    entry: (field, number) =>
      `${field === this.fields.criteria ? "Criterion" : propLabel(store.mm, field)} ${String(number)}`,
  };

  // ---------- The page ----------

  /** Puts the editors in the place of the texts of `page`, which shows the element as this one knows it. */
  mount(page: HTMLElement): void {
    this.page = page;
    this.placed.clear();
    const texts = new Map<string, Cell>();
    for (const field of Object.keys(this.fields.values.texts)) {
      const cell = this.state.texts.get(field);
      if (this.takePlace(field, cell !== undefined)) {
        texts.set(field, cell ?? this.textCell(field));
      }
    }
    const lists = new Map<string, readonly Row[]>();
    for (const field of Object.keys(this.fields.values.lists)) {
      const rows = this.state.lists.get(field);
      const isOwn = rows?.some(({ cell, at, gone }) => (at ?? gone) === undefined || cell.text !== undefined);
      if (this.takePlace(field, isOwn === true)) {
        const shown = shownIn(this.placed.get(field)?.read ?? page, this.fields.values.lists[field]);
        lists.set(
          field,
          rows?.map((row) => (row.at === undefined ? row : { ...row, shown: shown[row.at] })) ??
            this.rowsOf(field, shown),
        );
      }
    }
    this.state = { ...this.state, texts, lists };
    this.takeProperties(page);
    this.show();
    page.querySelector(".topbar")?.append(...this.head);
    page.querySelector(".sheet")?.append(this.bar.element);
    page.classList.add("is-writing");
    page.querySelector(".etabs")?.toggleAttribute("inert", true);
    this.update();
  }

  /** Finds the place of `field` on the page, or makes one where it `isWanted`; whether it has one. */
  private takePlace(field: string, isWanted: boolean): boolean {
    const isList = this.fields.values.lists[field] !== undefined;
    let read = this.page?.querySelector(`[data-field="${CSS.escape(field)}"]`) ?? undefined;
    let made: HTMLElement | undefined;
    if (read === undefined) {
      if (!isWanted && !this.isFilled(field) && !isRequired(this.got.element.type, propertyOf(field))) {
        return false;
      }
      read = h("div");
      made = isList ? this.listPlace(field, read) : this.notePlace(field, read);
    }
    // What the metamodel says of the property costs no line here: its label has it.
    const about = field === TITLE || field === TEXT ? "" : propAbout(store.mm, propertyOf(field));
    const label = about === "" ? undefined : labelOf(read);
    if (label !== undefined) {
      label.title = about;
      this.labels.push(label);
    }
    if (!isList) {
      this.placed.set(field, { own: read, read, made });
      return true;
    }
    const view = this.listView(field);
    this.views.set(field, view);
    // The text of an entry keeps the width it began with, whatever stands beside it.
    const end =
      this.ends.get(field) ??
      Math.max(0, ...[...read.querySelectorAll(".crit-end")].map((x) => x.clientWidth));
    this.ends.set(field, end);
    view.element.style.setProperty("--end", `${String(end)}px`);
    read.replaceWith(view.element);
    this.placed.set(field, { own: view.element, read, made });
    return true;
  }

  /** Whether the file has something in `field`, also what the page did not show. */
  protected isFilled(field: string): boolean {
    const { texts, lists } = this.fields.values;
    return (lists[field]?.length ?? 0) > 0 || (texts[field] ?? "").trim() !== "";
  }

  /** A place for a note under the one before it in the order of the type, else under the text. */
  private notePlace(field: string, read: Element): HTMLElement {
    const made = h("div", { class: "rationale" }, h("b", null, `${this.names.field(field)}.`), read);
    const fields = Object.keys(this.fields.values.texts);
    const before = fields.slice(1, fields.indexOf(field)).findLast((each) => this.placed.has(each));
    const own = this.placed.get(before ?? TEXT)?.own;
    (own?.closest(".rationale") ?? own)?.after(made);
    return made;
  }

  /** A place for a list under the others. */
  private listPlace(field: string, read: Element): HTMLElement {
    const made = h("div", null, h("h2", { class: "sect" }, this.names.field(field)), read);
    this.page?.querySelector(".card :is(.pdl, .col-right, .meta)")?.before(made);
    return made;
  }

  /** Shows the values and the relations where they are read. */
  private takeProperties(page: HTMLElement): void {
    const { element } = this.got;
    this.values = new ValueView(page, {
      element,
      isElsewhere: (key) => this.elsewhere.includes(key),
      get: (key) => this.state.properties.values[key] ?? [],
      inFile: (key) => this.inFile.values[key] ?? [],
      set: (key, value, part) => {
        this.setProperties({ values: { ...this.state.properties.values, [key]: value } }, part);
      },
      emptyTexts: () => {
        const { texts, lists } = this.fields.values;
        return [...Object.keys(texts), ...Object.keys(lists)]
          .filter((f) => !this.placed.has(f))
          .map(propertyOf);
      },
      addText: (key) => {
        this.addField(key);
      },
    });
    this.relations = new RelationView(page, {
      element,
      isNeeded: (kind) => this.isNeeded(kind),
      kinds: this.kinds,
      get: (kind) => this.state.properties.relations[kind] ?? [],
      inFile: (kind) => this.inFile.relations[kind] ?? [],
      set: (kind, ids) => {
        this.setProperties({ relations: { ...this.state.properties.relations, [kind]: ids } });
      },
    });
  }

  /** The properties the page shows in another place than the other values. */
  protected get elsewhere(): readonly string[] {
    return [];
  }

  /** Whether the metamodel asks for a relation of `kind` that the element has too few of. */
  protected isNeeded(kind: string): boolean {
    return (this.got.element.problems ?? []).some(({ code, key }) => code === TOO_FEW && key === kind);
  }

  /** Shows the state on the page. */
  protected show(): void {
    const { texts, lists } = this.state;
    for (const [field, placed] of this.placed) {
      if (!texts.has(field) && !lists.has(field)) {
        placed.made?.remove();
        this.placed.delete(field);
      }
    }
    if ([...texts.keys(), ...lists.keys()].some((field) => !this.placed.has(field))) {
      this.preview.uncover();
    }
    for (const [field, cell] of texts) {
      if (!this.placed.has(field)) {
        this.takePlace(field, true);
      }
      const placed = this.placed.get(field);
      if (placed !== undefined && placed.own !== cell.editor.element) {
        placed.own.replaceWith(cell.editor.element);
        placed.own = cell.editor.element;
      }
    }
    for (const [field, rows] of lists) {
      if (!this.placed.has(field)) {
        this.takePlace(field, true);
      }
      this.views.get(field)?.show(rows);
    }
    this.values?.show();
    this.relations?.show();
  }

  /** Gives the page back as it was read, and ends. */
  close(): void {
    this.isClosed = true;
    clearTimeout(this.timer);
    this.preview.close();
    this.linking.close();
    closePopover();
    for (const { own, read, made } of this.placed.values()) {
      own.replaceWith(read);
      made?.remove();
    }
    this.labels.forEach((label) => {
      label.removeAttribute("title");
    });
    this.values?.close();
    this.relations?.close();
    this.keysNote.element.remove();
    for (const each of [...this.head, this.bar.element]) {
      each.remove();
    }
    this.page?.classList.remove("is-writing");
    this.page?.querySelector(".etabs")?.removeAttribute("inert");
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
      links: this.linking.source,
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
    // What an input method wrote is looked at once it is done.
    cell.editor.element.addEventListener("compositionend", () => {
      this.later();
    });
    this.history.adopt(cell.editor, () => {
      if (this.showsMarkdown) {
        cell.editor.showMarkdown(true);
      }
    });
    return cell;
  }

  protected textCell(field: string): Cell {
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
    const about = field === TEXT ? "" : propAbout(store.mm, propertyOf(field));
    return this.cell({ name, about, file, look: field === TEXT ? "prose" : "rt", hint: name, isPlain });
  }

  private rowsOf(field: string, shown: readonly (Shown | undefined)[]): Row[] {
    return (this.fields.values.lists[field] ?? []).map((item, at) =>
      this.row(field, { ...item, at, shown: shown[at] }, item.text),
    );
  }

  /** An entry; `file` is the text the file has for it, `first` that of a new one. */
  protected row(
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
      hint: field === this.fields.criteria ? "Given …, when …, then …" : propLabel(store.mm, field),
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
      add: isCriteria ? "Add a criterion" : `Add to ${propLabel(store.mm, field).toLowerCase()}`,
      entry: (number) => this.names.entry(field, number),
      lost: ({ key }) => {
        const all = this.got.criterionReferences?.criteria ?? [];
        const reference = key === undefined ? undefined : all.find((c) => c.key === key)?.reference;
        return !isCriteria || reference === undefined
          ? lost
          : `${lost} Tests that name ${reference} then find no criterion.`;
      },
      keys: { up: `${ALT}↑`, down: `${ALT}↓` },
      marks: (validity) => h("div", { class: "crit-val" }, validityMarks(validity)),
      applies: isCriteria && this.canApply() ? (id, name) => this.appliesPanel(field, id, name) : undefined,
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

  /** What `element.get` has of the values and the relations. */
  protected read(): FileProperties {
    const kinds = this.kinds.map(({ kind }) => kind);
    return propertiesOf(store.mm, this.got, kinds);
  }

  // ---------- Where a criterion applies ----------

  /** The variants a criterion can name: those whose status is not marked invalid. */
  private get variants(): Offered[] {
    const offered = store.variants.filter(({ id }) => !isInvalid(store.mm, el(id)?.status));
    const names = offered.map(({ id }) => variantLabel(id));
    return offered.map((v, at) => ({
      id: v.id,
      shown: names.some((name, other) => other !== at && name === names[at]) ? shownId(v) : "",
      repository: v.repository === this.got.element.repository ? undefined : v.repository,
    }));
  }

  private canApply(): boolean {
    const isNamed = Object.values(this.fields.values.lists).some((items) =>
      items.some(({ validity }) => validity !== undefined),
    );
    return (
      propOfType(store.mm, this.got.element.type, "validity") !== undefined &&
      (this.variants.length > 0 || isNamed)
    );
  }

  private appliesPanel(field: string, id: number, name: string): HTMLElement {
    const part = {};
    return appliesPanel(
      name,
      this.variants,
      () => this.find(field, id)?.row.validity,
      (chosen) => {
        const row = this.find(field, id)?.row;
        const inFile = this.fields.values.lists[field]?.[row?.at ?? -1]?.validity;
        const validity = isSameValidity(chosen, inFile) ? inFile : chosen;
        if (!isSameValidity(validity, row?.validity)) {
          this.change(field, (rows) => rows.map((x) => (x.id === id ? { ...x, validity } : x)), [], part);
        }
      },
    );
  }

  // ---------- What a person does ----------

  /** Does `act` as one step, together with what it changes in the texts of `cells`; undefined changes nothing. */
  protected act(act: () => State | undefined, cells: readonly Cell[] = [], part?: object): void {
    this.note = "";
    this.history.act(
      this.state,
      cells.map(({ editor }) => editor),
      () => {
        const next = act();
        this.state = next ?? this.state;
        return next;
      },
      part,
    );
    this.show();
    this.update();
  }

  private change(
    field: string,
    act: (rows: readonly Row[]) => readonly Row[] | undefined,
    cells?: readonly Cell[],
    part?: object,
  ): void {
    this.act(
      () => {
        const rows = act(this.state.lists.get(field) ?? []);
        return rows && { ...this.state, lists: new Map(this.state.lists).set(field, rows) };
      },
      cells,
      part,
    );
  }

  private setProperties(change: Partial<Properties>, part?: object): void {
    const now = this.state.properties;
    const properties = settled(store.mm, this.inFile, { ...now, ...change });
    const isNew = (["values", "relations"] as const).some((each) =>
      Object.entries(properties[each]).some(([key, value]) => !isSame(value, now[each][key])),
    );
    if (isNew) {
      // One that is as in the file again is settled.
      const changed = propertyChanges(this.inFile, properties).map(({ field }) => field);
      const contested = new Set(changed.filter((field) => this.state.contested.has(field)));
      this.act(() => ({ ...this.state, properties, contested }), [], part);
    }
  }

  /** Adds the text or the list of a property the file has nothing of, with the cursor in it. */
  private addField(key: string): void {
    if (this.fields.values.lists[key] !== undefined) {
      const row = this.row(key, { at: undefined }, undefined);
      this.change(key, () => [row]);
      row.cell.editor.focus();
      return;
    }
    const cell = this.textCell(noteId(key));
    this.act(() => ({ ...this.state, texts: new Map(this.state.texts).set(noteId(key), cell) }));
    cell.editor.focus();
    // It stands with the other texts, above the line that adds it.
    (this.placed.get(noteId(key))?.made ?? cell.editor.element).scrollIntoView({ block: "nearest" });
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
    closePopover(true);
    const { giveFocus } = this;
    const fields = this.history[way]();
    if (fields !== undefined) {
      this.note = "";
      const cell = this.shownCells.find(({ editor }) => editor === fields[0]);
      if (cell?.editor.element.isConnected === true) {
        cell.editor.focus();
      } else {
        giveFocus?.();
      }
      this.update();
    }
    return true;
  }

  protected get shownCells(): Cell[] {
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
    const { activeElement: button } = document;
    if (focused !== undefined) {
      const isField = button instanceof HTMLInputElement;
      return () => {
        // The field for a link stays open with what is typed in it, unless its words are new in the file.
        (isField && button.checkVisibility() ? button : focused.editor).focus();
      };
    }
    if (!(button instanceof HTMLElement) || this.page?.contains(button) !== true) {
      return undefined;
    }
    // The buttons of the bar go on to the new page; those of a value and a relation are made anew.
    const name = button.dataset["ctl"] ?? "";
    return () => {
      if (!button.isConnected && this.keysNote.element.contains(button)) {
        // The criteria have their keys: the button is gone.
        this.state.lists.get(this.fields.criteria ?? "")?.[0]?.cell.editor.focus();
        return;
      }
      const next = button.isConnected
        ? button
        : standIns(name)
            .map((each) => this.page?.querySelector<HTMLElement>(`[data-ctl="${CSS.escape(each)}"]`))
            .find((each) => each !== null);
      next?.focus({ preventScroll: true });
    };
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

  /** What the page holds without a change: the texts of the file again. */
  protected unchanged(): State {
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
    // One that was added goes again.
    const isKept = (field: string): boolean =>
      this.placed.get(field)?.made === undefined ||
      this.isFilled(field) ||
      isRequired(this.got.element.type, propertyOf(field));
    return {
      texts: new Map([...texts.keys()].filter(isKept).map((field) => [field, this.textCell(field)])),
      lists: new Map(
        [...lists]
          .filter(([field]) => isKept(field))
          .map(([field, rows]) => [field, this.rowsOf(field, shownOf(rows))]),
      ),
      properties: this.inFile,
      contested: new Set(),
    };
  }

  /** Takes back every change, as one step that undo brings back. */
  private discard(): void {
    this.act(() => this.unchanged());
    this.error = "";
    this.note = `Discarded. Undo brings it back.${this.alsoSay()}`;
    this.update();
    this.focus({ field: this.isNew ? TITLE : TEXT });
  }

  /** The button that adds images where the cursor is, for a person who neither pastes nor drops. */
  private imageButton(): Node[] {
    const files = h("input", {
      type: "file",
      accept: IMAGES,
      multiple: true,
      hidden: true,
      "aria-label": "Images to add",
    });
    const button = h("button", { type: "button", class: "btn sm", "data-ctl": "write-image" }, "Add image");
    button.addEventListener("click", () => {
      this.preview.back();
      files.click();
    });
    files.addEventListener("change", () => {
      const images = [...(files.files ?? [])].filter(isImage);
      files.value = "";
      const last = this.shownCells.find((cell) => cell === this.last && cell.takesImages);
      const cell = last ?? this.state.texts.get(TEXT);
      if (cell !== undefined && images.length > 0) {
        void this.addImages(cell, images).then(() => {
          if (!this.isClosed) {
            cell.editor.focus();
          }
        });
      }
    });
    return [button, files];
  }

  /** What stays in the workspace whatever happens to the text. */
  alsoSay(): string {
    const { images, copying } = this;
    const what = images.length === 1 ? "The image stays" : "The images stay";
    const late = copying === 0 ? "" : " An image is still being copied; it stays in the workspace too.";
    return images.length === 0 ? late : ` ${what} in the workspace: ${images.join(", ")}.${late}`;
  }

  protected async addImages(cell: Cell, files: readonly File[]): Promise<void> {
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
    this.updateWhenReleased();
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

  protected get changes(): Change[] {
    return this.isSaved
      ? []
      : [...changesOf(this.fields.values, this.own), ...propertyChanges(this.inFile, this.state.properties)];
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
      this.updateWhenReleased();
    }, 120);
  }

  /** What saving would do, in words. */
  private wordsOf(changes: readonly Change[]): string {
    const changed = changedWords(changes, this.names);
    const words = [changed === "" ? "" : `Changed: ${changed}.`, goneWords(changes, this.names)];
    return words.filter((each) => each !== "").join(" ");
  }

  /** What the bar says; `effect` is what saving does. */
  protected barWords(effect: string, changes: readonly Change[]): string {
    if (changes.length === 0) {
      return this.note || (this.linking.hasMentions ? "" : "Nothing changed yet.");
    }
    // Marked on the page, what goes away needs no words here.
    const gone = this.preview.isShown ? "" : goneWords(changes, this.names);
    return [this.note, gone, effect].filter((each) => each !== "").join(" ");
  }

  /** What needs attention before anything else. */
  private warningOf(isChanged: boolean): string {
    const how = this.preview.isShown
      ? "What you wrote is compared with its new state."
      : "What you wrote stays, the rest is the new state.";
    const words = [this.error || this.unread];
    if (this.other !== undefined) {
      words.unshift(this.other);
    } else if (this.isElsewhere && isChanged) {
      words.push(`The file changed outside. ${how}`);
    }
    return words.map((each) => (each === "" ? "" : `${each} `)).join("");
  }

  /** Shows an answer; while a person types it waits for the pause, since reading the texts asks about them again. */
  private answered(): void {
    if (this.timer === undefined) {
      this.updateWhenReleased();
    }
  }

  /** For what comes by itself: it does not move a button of the bar while a person presses it. */
  private updateWhenReleased(): void {
    this.bar.whenReleased(() => {
      if (!this.isClosed) {
        this.update();
      }
    });
  }

  protected update(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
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
      count: countOf(changes, this.inFile, this.state.properties),
      parts: [this.values, this.relations].filter((part) => part !== undefined),
      placed: this.placed,
      input: this.input,
      isBusy,
      canSave,
    });
    this.linking.show({
      owner: this.got.element,
      cells: this.shownCells.filter(({ editor }) => editor.element.isConnected).toSorted(byPlace),
      others: this.otherTexts,
      isShown: canSave && !this.preview.isShown,
      isBusy,
      isChanged: isChanged || this.isNew,
    });
    this.keysNote.show(
      this.placed.get(this.fields.criteria ?? "")?.own,
      (this.fields.values.lists[this.fields.criteria ?? ""] ?? []).filter(({ key }) => key === undefined)
        .length,
      this.got.element.id,
      isBusy || this.isUnsaved || !canSave,
    );
    this.bar.show({
      warning: this.warningOf(isChanged),
      text: this.barWords(effect, changes),
      isChanged,
      canUndo: history.canUndo,
      isBusy,
      canSave,
    });
    this.markdownButton.textContent = this.showsMarkdown ? "Show formatted" : "Show Markdown";
  }

  /** Markdown of the element that has no field on this page. */
  private get otherTexts(): string[] {
    const { texts, lists } = this.state;
    const isShown = (key: string): boolean => texts.has(noteId(key)) || lists.has(key);
    return Object.entries(this.got.element.properties)
      .filter(([key]) => propDef(store.mm, key)?.markdown === true && !isShown(key))
      .flatMap(([, value]) => itemsOf(value).map(({ text }) => text));
  }

  protected canSave(): boolean {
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

  /** What the person wrote, as `element.update` takes it. */
  protected get written(): UpdateFields {
    return withProperties(
      updateFields(this.fields.values, this.own, this.fields.criteria),
      store.mm,
      this.inFile,
      this.state.properties,
    );
  }

  /** The call that saves the page. */
  private get input(): InputOf<"element.update"> {
    const { element: e, fileSha256 } = this.got;
    return {
      ref: e.id,
      repository: e.repository,
      expectedFileSha256: fileSha256,
      ...this.written,
    };
  }

  /** Why saving failed, in words. */
  protected failure(error: unknown): string {
    return explain(error).todo;
  }

  protected write(): Promise<Written> {
    return call("element.update", this.input);
  }

  /** Whether the page of the element has another address once it is saved. */
  protected leadsOn({ identifier }: Written["element"]): boolean {
    return identifier !== this.got.element.identifier;
  }

  /** Asks what has to be asked before saving; whether the page can be saved after the answers. */
  protected async isMeant(changes: readonly Change[]): Promise<boolean> {
    const { fileSha256 } = this.got;
    // Meanwhile the page can have been drawn again.
    const isStill = (): boolean => this.canSave() && this.got.fileSha256 === fileSha256;
    if (this.isElsewhere && !((await this.askOnNewFile(changes)) && isStill())) {
      return false;
    }
    return (await this.isIdentifierMeant()) && isStill();
  }

  async save(): Promise<void> {
    const { changes } = this;
    if (changes.length === 0 || !this.canSave() || !(await this.isMeant(changes))) {
      return;
    }
    // The button of an open panel, or what else has the focus, gets it back when saving fails.
    closePopover(true);
    const { focused } = this;
    const active = document.activeElement;
    const parts = this.page?.querySelectorAll(".topbar, .ehead, .card") ?? [];
    this.isSaving = true;
    let settle: (isSaved: boolean) => void = () => undefined;
    this.saving = new Promise((resolve) => {
      settle = resolve;
    });
    this.error = "";
    this.update();
    parts.forEach((part) => {
      part.setAttribute("inert", "");
    });
    try {
      const out = await this.write();
      this.isSaved = true;
      settle(true);
      announce(out.answer);
      if (this.leadsOn(out.element)) {
        await this.follow(out.element);
        return;
      }
      window.dispatchEvent(new Event(REDRAW));
      // Without an answer the page is as current as its last reading.
      await loadAfterWrite().then(
        () => window.dispatchEvent(new Event(REDRAW)),
        () => undefined,
      );
    } catch (error) {
      this.isSaving = false;
      this.saving = undefined;
      settle(false);
      // A question on leaving closes first: while it is open, nothing on the page takes the focus.
      await Promise.resolve();
      parts.forEach((part) => {
        part.removeAttribute("inert");
      });
      const isStale = (error as { readonly code?: unknown }).code === "file.changed-on-disk";
      if (!isStale) {
        this.error = this.failure(error);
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

  /** Asks before an identifier is saved that another element of the type has; false goes back to it. */
  protected async isIdentifierMeant(): Promise<boolean> {
    const { element: e } = this.got;
    const key = propOfType(store.mm, e.type, "identifier");
    const typed = key === undefined ? undefined : this.state.properties.values[key]?.[0];
    const other = typed === undefined ? undefined : sameIdentifier(e.id, e.type, typed);
    if (key === undefined || other === undefined || (await askSameIdentifier(other, "Save anyway"))) {
      return true;
    }
    this.preview.back();
    this.values?.focus(key);
    return false;
  }

  /** The address names the element by its identifier: it goes on under the new one, and so does the way back. */
  protected async follow(saved: Written["element"]): Promise<void> {
    const { id } = this.got.element;
    const [path = "", query] = renamedIn(this.hash, id, saved).split("?", 2);
    const params = new URLSearchParams(query);
    const from = params.get("from");
    if (from !== null) {
      params.set("from", renamedIn(from, id, saved));
    }
    await loadAfterWrite().catch(() => undefined);
    // The person can be on another page meanwhile.
    if (parseHash(location.hash).hash !== this.hash) {
      return;
    }
    location.replace(`#${path}${params.size === 0 ? "" : `?${params.toString()}`}`);
    // The short ID names it as before.
    window.dispatchEvent(new Event(REDRAW));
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

  /** A click beside everything ends writing like "Done"; with changes the bar shows that they are not saved yet. */
  clickAway(): void {
    if (this.isSaving) {
      return;
    }
    if (this.isUnsaved) {
      this.bar.point();
    } else {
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
   * Whether the page stays as it is although `got` was read again: while it is saved, when it shows `got` already, while
   * a panel is open, and when `got` is another element, which must not get what was written here.
   */
  keeps(got: ElementGetOutput): boolean {
    const isOther = this.isOther(got);
    this.other = isOther
      ? `This address leads to another element now: ${`${shownId(got.element)} ${got.element.title}`.trim()}. What you wrote belongs to the one before and cannot be saved here. Copy it before you leave.`
      : undefined;
    this.unread = "";
    const isKept = isOther || this.isSaving || this.shows(got) || this.isBusyIn();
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
      this.linking.again();
    }
    return isShown;
  }

  /** Whether a panel is open: the page takes a new state once it closed, so that nobody is stopped while typing. */
  protected isBusyIn(): boolean {
    return isOpenIn(this.page, () => {
      window.dispatchEvent(new Event(REDRAW));
    });
  }

  /** Goes on on `page`, which shows `got`: what the person wrote stays, the rest is the new state. */
  refresh(got: ElementGetOutput, page: HTMLElement, giveFocus: (() => void) | undefined): void {
    const before = this.fields.values;
    const isOwn = this.isChanged();
    const isNew = this.got.fileSha256 !== got.fileSha256;
    this.got = got;
    this.view = store.view;
    if (isNew) {
      const was = this.inFile;
      this.fields = fieldsOf(got);
      this.inFile = this.read();
      const mine = propertyChanges(was, this.state.properties).map(({ field }) => field);
      const both = propertyChanges(was, this.inFile)
        .map(({ field }) => field)
        .filter((field) => mine.includes(field) && kindOf(field) === undefined && !isMerged(store.mm, field));
      const properties = mergeProperties(store.mm, was, this.state.properties, this.inFile);
      this.state = { ...this.state, properties, contested: new Set([...this.state.contested, ...both]) };
      // What they say is over: steps before a new file cannot be undone (`History.rebase`).
      this.note = "";
      this.error = this.lostWords();
      this.take(before);
      this.isElsewhere ||= isOwn;
    }
    this.mount(page);
    // What the page fills in after it is drawn, such as the statuses of the criteria, finds their rows gone.
    this.isBehind = true;
    this.linking.again();
    giveFocus?.();
  }

  /** What was written in a text the file has as something else now, such as a list: it goes, so it is said to be copied. */
  private lostWords(): string {
    return [...this.state.texts]
      .filter(([field, { text }]) => text !== undefined && !(field in this.fields.values.texts))
      .map(
        ([field, { text = "" }]) =>
          `${this.names.field(field)} is no text in the file any more. What you wrote there cannot be saved: ${text.trim()}`,
      )
      .join(" ");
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
      if (texts[field] === undefined) {
        replaced.push(cell.editor);
      }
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
        take(row.cell, item.text);
        return { ...row, at, key: item.key, validity: this.validityOn(before.lists[field] ?? [], row, item) };
      });
      next.set(field, taken);
    }
    this.state = { ...this.state, lists: next };
    this.history.rebase(replaced);
  }

  /** Where the entry `row`, now `item` in the file, applies; also notes whether the file changed under what the person did. */
  private validityOn(before: readonly FileItem[], row: Row, item: FileItem): Row["validity"] {
    const was = before[row.at ?? -1];
    const isOwn = appliesElsewhere(before, row);
    const isRemoved = row.gone !== undefined && item.text !== was?.text;
    if (isRemoved || (isOwn && !isSameValidity(item.validity, was?.validity))) {
      this.contested.add(row.id);
    }
    return isOwn ? row.validity : item.validity;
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
        const inFile = this.fields.values.lists[field] ?? [];
        return rows.flatMap(({ id, cell, gone, at, validity }, i) =>
          gone !== undefined
            ? this.contested.has(id) && at !== undefined
              ? [`${this.names.entry(field, at + 1)} of the file`]
              : []
            : cell.isContested || (this.contested.has(id) && appliesElsewhere(inFile, { at, validity }))
              ? [this.names.entry(field, numbers[i] ?? 0)]
              : [],
        );
      }),
      ...propertyChanges(this.inFile, this.state.properties).flatMap(({ field }) =>
        this.state.contested.has(field) ? [this.names.field(field)] : [],
      ),
    ];
  }
}
