// "Show changes": the page as it reads after saving, with the difference to its file marked word by word where a field
// changed. The fields to write in stay aside meanwhile and come back as they were.
import { h } from "../dom.js";
import { markedWords } from "../marked-words.js";
import { el, shownId } from "../store.js";
import type { ComparedItem } from "./compare.js";
import { comparedItems, inWords, readable } from "./compare.js";
import type { Change, FileValues, OwnValues } from "./values.js";

/** Where a field stands: what is written in, and what the page showed there of the file. */
export interface Placed {
  readonly own: Element;
  readonly read: Element;
}

/** The ID people read of the target of a reference; the reference as it is for one the workspace does not know. */
const targetName = (target: string): string => {
  const id = /^reqseq:([^?]+)/u.exec(target)?.[1];
  return shownId(el(id)) || target;
};

const difference = (before = "", after = ""): (HTMLElement | string)[] =>
  // Core writes a final line break; it is no change.
  markedWords(...readable(before.trimEnd(), after.trimEnd(), targetName));

/** The text of an entry: as the page read it, with its difference, or marked as a whole when it is new or goes away. */
function wordsOf(row: Element | null, { before, after }: ComparedItem): Node {
  const same = before === after ? row?.querySelector(".ct")?.cloneNode(true) : undefined;
  if (same !== undefined) {
    return same;
  }
  const words =
    before === undefined
      ? h("ins", null, inWords((after ?? "").trimEnd()))
      : after === undefined
        ? h("del", null, inWords(before.trimEnd()))
        : difference(before, after);
  return h("div", { class: "ct wr-diff" }, words);
}

/** What stands beside an entry that is new or was moved; the room for it stays, as beside the fields. */
function markOf({ at, was }: ComparedItem): HTMLElement {
  const mark =
    at === undefined
      ? h("span", { class: "st open wr-new" }, "New")
      : was === undefined
        ? null
        : h("span", { class: "wr-was" }, `Moved, was ${String(was)}`);
  return h("div", { class: "crit-end" }, mark);
}

export class Comparison {
  /** What stands on the page now, by field. */
  private readonly shown = new Map<string, Element>();

  show(
    placed: ReadonlyMap<string, Placed>,
    file: FileValues,
    own: OwnValues,
    changes: readonly Change[],
  ): void {
    for (const [field, place] of placed) {
      const list = own.lists[field];
      const isMoved = changes.some((change) => change.field === field && change.what === "moved");
      const next = changes.every((change) => change.field !== field)
        ? place.read
        : list === undefined
          ? this.text(place.read, file.texts[field], own.texts[field])
          : this.list(place, comparedItems(file.lists[field] ?? [], list, isMoved));
      const before = this.shown.get(field);
      // After a page drawn again, what stood on the old one is not on this one.
      (before?.isConnected === true ? before : place.own).replaceWith(next);
      this.shown.set(field, next);
    }
  }

  hide(placed: ReadonlyMap<string, Placed>): void {
    for (const [field, { own }] of placed) {
      this.shown.get(field)?.replaceWith(own);
    }
    this.shown.clear();
  }

  /** Brings the first change into the window, unless one is there. */
  reveal(): void {
    const marks = [...this.shown.values()].flatMap((x) =>
      x.matches(".wr-diff") ? [x] : [...x.querySelectorAll(".wr-diff")],
    );
    const isSeen = marks.some((mark) => {
      const { top, bottom } = mark.getBoundingClientRect();
      return bottom > 80 && top < window.innerHeight - 120;
    });
    if (!isSeen) {
      marks[0]?.scrollIntoView({ block: "center" });
    }
  }

  private text(read: Element, before: string | undefined, after: string | undefined): HTMLElement {
    return h(
      read instanceof HTMLSpanElement ? "span" : "div",
      { class: `${read.className} wr-diff` },
      difference(before, after),
    );
  }

  private list({ own, read }: Placed, items: readonly ComparedItem[]): HTMLElement {
    return h(
      "div",
      { class: read.className, style: own.getAttribute("style") },
      items.map((item) => this.item(read, item)),
    );
  }

  private item(read: Element, item: ComparedItem): HTMLElement {
    const { number, at } = item;
    const row = at === undefined ? null : read.querySelector(`:scope > .crit[data-n="${String(at + 1)}"]`);
    return h(
      "div",
      { class: `crit${row?.classList.contains("na") === true ? " na" : ""}` },
      h("span", { class: "n" }, number ?? "–"),
      wordsOf(row, item),
      markOf(item),
      number === undefined
        ? h("p", { class: "wr-lost" }, "Goes away when you save.")
        : row?.querySelector(".crit-val")?.cloneNode(true),
    );
  }
}
