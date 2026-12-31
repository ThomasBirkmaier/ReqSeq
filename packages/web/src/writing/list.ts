// A list of the page while it is written: its rows with their number, their text and the menu that moves and removes
// them. What a row does is the sheet's; here is only how it looks and how a person reaches it.
import { h, icon, s } from "../dom.js";
import { closePopover, popover } from "../popover.js";
import type { Cell } from "./cell.js";
import { placePanel } from "./panels.js";
import { besideOf, numbersOf } from "./order.js";
import type { Validity } from "./values.js";

/** What the page showed of an entry of the file besides its text. */
export interface Shown {
  readonly text: string;
  /** Where the page showed that it applies, as `marks` say it. */
  readonly validity?: Validity | undefined;
  /** Its validity in words, and whether it applies in the chosen view. */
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
  /** The marks of an entry whose validity is not the one of the file. */
  readonly marks: (validity: Validity) => Element;
  /** What changes where an entry applies; none for a list whose entries apply everywhere. */
  readonly applies?: ((id: number, name: string) => HTMLElement) | undefined;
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

const isSame = (a: Validity | undefined, b: Validity | undefined): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** Whether the lists have the same entries at the same places, so that only where they apply can differ. */
const hasSameRows = (a: readonly Row[], b: readonly Row[]): boolean =>
  a.length === b.length && a.every((row, i) => row.id === b[i]?.id && row.gone === b[i].gone);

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
    if (rows === this.rows) {
      return;
    }
    const before = this.rows;
    this.rows = rows;
    if (rows.length > 0 && hasSameRows(before, rows)) {
      // The menu that changed it stays open.
      this.mark();
      return;
    }
    closePopover();
    const numbers = numbersOf(rows);
    this.element.replaceChildren(
      ...rows.flatMap((row, at) => (row.gone === "joined" ? [] : [this.row(row, at, numbers[at])])),
      this.add,
    );
  }

  /** What an entry says of where it applies. */
  private marksOf({ validity, shown }: Row): Element | null {
    return isSame(validity, shown?.validity)
      ? ((shown?.marks?.cloneNode(true) as Element | undefined) ?? null)
      : validity === undefined
        ? null
        : this.options.marks(validity);
  }

  /** Whether an entry applies in the chosen view, as far as the page knows. */
  private readonly isOut = ({ validity, shown }: Row): boolean =>
    shown?.applies === false && isSame(validity, shown.validity);

  private mark(): void {
    for (const row of this.rows) {
      const element = this.element.querySelector(`[data-row="${String(row.id)}"]`);
      const marks = this.marksOf(row);
      element?.querySelector(":scope > .crit-val")?.remove();
      element?.classList.toggle("na", this.isOut(row));
      if (marks !== null) {
        element?.append(marks);
      }
    }
  }

  private row(row: Row, at: number, number: number | undefined): HTMLElement {
    const marks = this.marksOf(row);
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
      { class: `crit${this.isOut(row) ? " na" : ""}`, "data-row": row.id },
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
    const { acts, keys, applies } = this.options;
    const item = (label: string, act: (() => void) | undefined, key = ""): HTMLElement => {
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
    let hasValidity = false;
    const place = (): HTMLElement => {
      const button = item(hasValidity ? "Change where it applies" : "Applies only in some variants", () => {
        const pop = button.closest<HTMLElement>(".pop");
        button.closest(".pin")?.replaceChildren(applies?.(row.id, name.toLowerCase()) ?? "");
        if (pop !== null) {
          placePanel(pop, host);
        }
      });
      return button;
    };
    const host = popover({
      key: `row-${String(row.id)}`,
      place: location.hash,
      label: [h("span", { class: "sr" }, `More for ${name.toLowerCase()}`), moreIcon()],
      name,
      end: true,
      onOpen: placePanel,
      content: () => {
        hasValidity = this.rows.find(({ id }) => id === row.id)?.validity !== undefined;
        return [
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
          applies === undefined ? null : place(),
          item("Remove", () => {
            acts.remove(row);
          }),
        ];
      },
    });
    return host;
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
