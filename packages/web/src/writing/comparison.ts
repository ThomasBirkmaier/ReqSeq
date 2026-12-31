// "Show changes": the page as it reads after saving, with the difference to its file marked word by word where a field
// changed. The fields to write in stay aside meanwhile and come back as they were.
import { h } from "../dom.js";
import { partNodes, wordParts } from "../marked-words.js";
import type { ComparedItem } from "./compare.js";
import { comparedItems, inWords, readableParts } from "./compare.js";
import { elementName } from "./names.js";
import { validityMarks } from "./panels.js";
import type { Change, FileValues, OwnValues, Validity } from "./values.js";

/** Where a field stands: what is written in, and what the page showed there of the file. */
export interface Placed {
  readonly own: Element;
  readonly read: Element;
}

const targetName = (target: string): string =>
  elementName(/^reqseq:([^?]+)/u.exec(target)?.[1] ?? target, target);

/** The difference of two texts that are not the same, never without a word on it. */
function difference(before = "", after = ""): (HTMLElement | string)[] {
  // Core writes a final line break; it is no change.
  const parts = readableParts(before.trimEnd(), after.trimEnd(), wordParts, targetName);
  return parts.some(({ kind }) => kind !== "same")
    ? partNodes(parts)
    : // Core compares words only.
      [...partNodes(parts), h("span", { class: "wr-white" }, "Only line breaks or indentation changed.")];
}

/** The text of a changed entry with its difference, or marked as a whole when it is new or goes away. */
function wordsOf({ before, after }: ComparedItem): HTMLElement {
  const words =
    before === undefined
      ? h("ins", null, inWords((after ?? "").trimEnd()))
      : after === undefined
        ? h("del", null, inWords(before.trimEnd()))
        : difference(before, after);
  return h("div", { class: "ct wr-diff" }, words);
}

/** Where an entry applied and where it applies now. */
function appliesOf({ at, applies }: ComparedItem): HTMLElement | null {
  const words = (validity: Validity | undefined): (HTMLElement | string)[] =>
    validity === undefined ? ["Everywhere"] : validityMarks(validity);
  return applies === undefined
    ? null
    : h(
        "div",
        { class: "crit-val wr-diff" },
        at === undefined ? null : h("del", null, words(applies.before)),
        h("ins", null, words(applies.after)),
      );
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

/** What stands in the place of a field. */
interface Shown {
  readonly node: Element;
  readonly read: Element;
  /** What it was made of. */
  readonly of: string;
  /** Texts the page read, each with what keeps its place there: a copy of one could not load its images again. */
  readonly lent: readonly (readonly [text: Element, place: Comment])[];
}

const giveBack = ({ lent }: Shown): void => {
  for (const [text, place] of lent) {
    place.replaceWith(text);
  }
};

export class Comparison {
  /** What stands on the page now, by field. */
  private readonly shown = new Map<string, Shown>();

  show(
    placed: ReadonlyMap<string, Placed>,
    file: FileValues,
    own: OwnValues,
    changes: readonly Change[],
  ): void {
    for (const [field, place] of placed) {
      const list = own.lists[field];
      const mine = changes.filter((change) => change.field === field);
      const items =
        list &&
        comparedItems(
          file.lists[field] ?? [],
          list,
          mine.some(({ what }) => what === "moved"),
        );
      const of = JSON.stringify([mine.length > 0, items ?? [file.texts[field], own.texts[field]]]);
      const before = this.shown.get(field);
      // What is there already stays, with the focus and the marked text in it.
      if (before?.of !== of || before.read !== place.read) {
        if (before !== undefined) {
          giveBack(before);
        }
        const lent: [Element, Comment][] = [];
        const node =
          mine.length === 0
            ? place.read
            : items === undefined
              ? this.text(place.read, file.texts[field], own.texts[field])
              : this.list(place, items, lent);
        // After a page drawn again, what stood on the old one is not on this one.
        (before?.node.isConnected === true ? before.node : place.own).replaceWith(node);
        this.shown.set(field, { node, read: place.read, of, lent });
      }
    }
  }

  hide(placed: ReadonlyMap<string, Placed>): void {
    for (const [field, shown] of this.shown) {
      giveBack(shown);
      const own = placed.get(field)?.own;
      // On a page drawn again the field stands in its place already.
      if (own !== undefined && shown.node.isConnected) {
        shown.node.replaceWith(own);
      }
    }
    this.shown.clear();
  }

  /** Brings the first change on `page` into the window, unless one is there. */
  reveal(page: Element): void {
    const marks = [...page.querySelectorAll(".wr-diff")];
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

  private list(
    { own, read }: Placed,
    items: readonly ComparedItem[],
    lent: [Element, Comment][],
  ): HTMLElement {
    return h(
      "div",
      { class: read.className, style: own.getAttribute("style") },
      items.map((item) => this.item(read, item, lent)),
    );
  }

  private item(read: Element, item: ComparedItem, lent: [Element, Comment][]): HTMLElement {
    const { number, at, before, after } = item;
    const row = at === undefined ? null : read.querySelector(`:scope > .crit[data-n="${String(at + 1)}"]`);
    const same = before === after ? row?.querySelector(".ct") : undefined;
    if (same) {
      const place = document.createComment("");
      same.replaceWith(place);
      lent.push([same, place]);
    }
    return h(
      "div",
      { class: `crit${row?.classList.contains("na") === true ? " na" : ""}` },
      h("span", { class: "n" }, number ?? "–"),
      same ?? wordsOf(item),
      markOf(item),
      number === undefined
        ? h("p", { class: "wr-lost" }, "Goes away when you save.")
        : (appliesOf(item) ?? row?.querySelector(".crit-val")?.cloneNode(true)),
    );
  }
}
