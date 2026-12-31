// A list of the page while it is written: its rows with their number, their text and the menu that moves and removes
// them. What a row does is the sheet's; here is only how it looks and how a person reaches it.
import type { Child } from "../dom.js";
import { h, icon, s } from "../dom.js";
import { closePopover, popover } from "../popover.js";
import type { Cell } from "./cell.js";
import { besideOf, numbersOf } from "./order.js";
import type { Validity } from "./values.js";

/** What the page showed of an entry of the file besides its text. */
export interface Shown {
  readonly text: string;
  /** Its validity, and whether it applies in the chosen view. */
  readonly marks: Element | null;
  readonly applies: boolean;
}

/** An entry of a list on the page. */
export interface Row {
  readonly id: number;
  readonly cell: Cell;
  /** Its position in the file; undefined for a new one. */
  readonly at: number | undefined;
  readonly key?: string | undefined;
  readonly validity?: Validity | undefined;
  /** Its entry goes away when the page is saved: a person removed it, or joined it to the one before. */
  readonly gone?: "removed" | "joined" | undefined;
  readonly shown?: Shown | undefined;
}

export interface ListActs {
  add(): void;
  move(row: Row, to: number): void;
  remove(row: Row): void;
  bringBack(row: Row): void;
}

export interface ListOptions {
  /** What the button for a new entry says. */
  readonly add: string;
  readonly entry: (number: number) => string;
  /** What is lost with an entry that goes away. */
  readonly lost: (row: Row) => string;
  /** The keys that move an entry, as people read them. */
  readonly keys: { readonly up: string; readonly down: string };
  readonly acts: ListActs;
}

const dots = (width: number, height: number, points: readonly (readonly [number, number])[]): SVGElement =>
  s(
    "svg",
    {
      width,
      height,
      viewBox: `0 0 ${String(width)} ${String(height)}`,
      fill: "currentColor",
      "aria-hidden": "true",
    },
    points.map(([cx, cy]) => s("circle", { cx, cy, r: 1.4 })),
  );
const gripIcon = (): SVGElement =>
  dots(
    10,
    16,
    [3, 8, 13].flatMap((y) => [[2.5, y] as const, [7.5, y] as const]),
  );
const moreIcon = (): SVGElement =>
  dots(
    16,
    16,
    [3, 8, 13].map((x) => [x, 8] as const),
  );

/** The control of a row that a redraw of the list leaves with a new one: its menu, or the button of one that went away. */
export const rowControl = (row: Row): string => `[data-ctl="row-${String(row.id)}"]`;

export class ListView {
  readonly element: HTMLElement;
  private readonly options: ListOptions;
  private rows: readonly Row[] = [];
  private dragged: Row | undefined;
  private readonly add: HTMLButtonElement;

  constructor(options: ListOptions) {
    this.options = options;
    this.element = h("div", { class: "crits" });
    this.add = h(
      "button",
      { type: "button", class: "wr-add", "data-ctl": options.add },
      h("span", null, icon.plus()),
      options.add,
    );
    this.add.addEventListener("click", () => {
      options.acts.add();
    });
    // Before the editors of the rows, which would take a dragged row for a text.
    for (const type of ["dragover", "drop", "dragend"] as const) {
      this.element.addEventListener(
        type,
        (event) => {
          this.drag(event);
        },
        { capture: true },
      );
    }
  }

  focusAdd(): void {
    this.add.focus();
  }

  show(rows: readonly Row[]): void {
    this.rows = rows;
    closePopover();
    const numbers = numbersOf(rows);
    this.element.replaceChildren(
      ...rows.flatMap((row, at) => (row.gone === "joined" ? [] : [this.row(row, at, numbers[at])])),
      this.add,
    );
  }

  private row(row: Row, at: number, number: number | undefined): HTMLElement {
    const marks = row.shown?.marks?.cloneNode(true) ?? null;
    if (number === undefined) {
      const back = h(
        "button",
        { type: "button", class: "wr-back", "data-ctl": `row-${String(row.id)}` },
        "Bring back",
      );
      back.addEventListener("click", () => {
        this.options.acts.bringBack(row);
      });
      return h(
        "div",
        { class: "crit gone" },
        h("span", { class: "n" }, "–"),
        h("div", { class: "ct" }, h("del", null, row.shown?.text)),
        h("div", { class: "crit-end" }, back),
        h("p", { class: "wr-lost" }, this.options.lost(row)),
      );
    }
    const name = this.options.entry(number);
    row.cell.editor.rename(name);
    const grip = h("span", { class: "wr-grip", draggable: "true", "aria-hidden": "true" }, gripIcon());
    const element = h(
      "div",
      { class: `crit${row.shown?.applies === false ? " na" : ""}`, "data-row": row.id },
      h("span", { class: "n" }, grip, number),
      row.cell.editor.element,
      h(
        "div",
        { class: "crit-end" },
        row.at === undefined ? h("span", { class: "st open wr-new" }, "New") : null,
        this.menu(row, at, name),
      ),
      marks,
    );
    grip.addEventListener("dragstart", (event) => {
      this.dragged = row;
      event.dataTransfer?.setDragImage(element, 20, 20);
      event.dataTransfer?.setData("text/plain", "");
      element.classList.add("drag");
    });
    return element;
  }

  private menu(row: Row, at: number, name: string): HTMLElement {
    const { acts, keys } = this.options;
    const item = (label: string, act: (() => void) | undefined, key = ""): Child => {
      const button = h(
        "button",
        { type: "button", class: "opt", disabled: act === undefined },
        label,
        key === "" ? null : h("span", { class: "k", "aria-hidden": "true" }, key),
      );
      button.addEventListener("click", () => {
        act?.();
      });
      return button;
    };
    const up = besideOf(this.rows, at, -1);
    const down = besideOf(this.rows, at, 1);
    return popover({
      key: `row-${String(row.id)}`,
      place: location.hash,
      label: [h("span", { class: "sr" }, `More for ${name.toLowerCase()}`), moreIcon()],
      name,
      end: true,
      content: () => [
        item(
          "Move up",
          up === undefined
            ? undefined
            : () => {
                acts.move(row, up);
              },
          keys.up,
        ),
        item(
          "Move down",
          down === undefined
            ? undefined
            : () => {
                acts.move(row, down + 1);
              },
          keys.down,
        ),
        item("Remove", () => {
          acts.remove(row);
        }),
      ],
    });
  }

  private drag(event: DragEvent): void {
    const row = this.dragged;
    if (row === undefined) {
      return;
    }
    const over = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-row]") : null;
    this.element.querySelectorAll(".over-t, .over-b").forEach((x) => {
      x.classList.remove("over-t", "over-b");
    });
    if (event.type === "dragend" || over === null) {
      if (event.type === "dragend") {
        this.dragged = undefined;
        this.element.querySelector(".drag")?.classList.remove("drag");
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const box = over.getBoundingClientRect();
    const isBefore = event.clientY < box.top + box.height / 2;
    if (event.type === "dragover") {
      over.classList.add(isBefore ? "over-t" : "over-b");
      return;
    }
    this.dragged = undefined;
    const to = this.rows.findIndex(({ id }) => String(id) === over.dataset["row"]);
    this.options.acts.move(row, isBefore ? to : to + 1);
  }
}
