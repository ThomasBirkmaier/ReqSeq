// What the bar says before the page is saved: what saving does, in a few words, and with "Show changes" the difference
// word by word on the page and the effect in full. What saving does comes from the dry run of `element.update`
// (SR-246), which nobody waits for (`asking.ts`).
import "../css/preview.css";
import type { ElementGetOutput } from "@reqseq/core";
import type { InputOf, OutputOf } from "../api.js";
import { call, explain } from "../api.js";
import { announce, h } from "../dom.js";
import { REDRAW } from "../layout.js";
import { statusName } from "../meaning.js";
import { el, hasVariants, shownId, store, variantName } from "../store.js";
import { Asking } from "./asking.js";
import type { Placed } from "./comparison.js";
import { Comparison } from "./comparison.js";
import type { Effect } from "./effect.js";
import { effectOf, effectWords } from "./effect.js";
import { elementName } from "./names.js";
import type { Change, FileValues, OwnValues } from "./values.js";

/** How long a person pauses before the page asks what saving does. */
const PAUSE = 400;

/** A part of the page that shows its own changes in place of what is written in. */
export interface Compared {
  compare(isOn: boolean): void;
}

/** The page as it is when the bar is drawn. */
export interface Written {
  readonly got: ElementGetOutput;
  readonly file: FileValues;
  readonly own: OwnValues;
  readonly changes: readonly Change[];
  /** How many changes that is for a person. */
  readonly count: number;
  /** The other parts of the page that change: the values and the relations. */
  readonly parts: readonly Compared[];
  readonly placed: ReadonlyMap<string, Placed>;
  /** The call that saves it. */
  readonly input: InputOf<"element.update">;
  /** A save or another write runs. */
  readonly isBusy: boolean;
  /** Whether the page can be saved at all: not when its address leads to another element now. */
  readonly canSave: boolean;
}

const isOldFile = (error: unknown): boolean =>
  (error as { readonly code?: unknown }).code === "file.changed-on-disk";

const dryRun = (input: InputOf<"element.update">): Promise<OutputOf<"element.update">> =>
  call("element.update", { ...input, dryRun: true }).catch((error: unknown) => {
    if (isOldFile(error)) {
      // The page did not hear of the new file yet: it reads the element again.
      window.dispatchEvent(new Event(REDRAW));
    }
    throw error;
  });

const nameOf = ({ id, shortId }: Effect["affected"][number]): string => elementName(id, shortId);

/** The affected elements as people count them, SR-9 before SR-10. */
const inOrder = (effect: Effect): Effect => ({
  ...effect,
  affected: effect.affected.toSorted((a, b) => nameOf(a).localeCompare(nameOf(b), "en", { numeric: true })),
});

/** The part of the bar that says what saving does. */
export type Previewed = Pick<
  Preview,
  "button" | "isShown" | "back" | "uncover" | "askAgain" | "show" | "close"
>;

export class Preview {
  readonly button: HTMLButtonElement;
  /** The effect in full, at the end of the card while the changes are shown. */
  private readonly details = h("section", { class: "wr-effect" });
  private isOpen = false;
  private readonly comparison = new Comparison();
  private readonly asking: Asking<InputOf<"element.update">, OutputOf<"element.update">>;
  private placed: ReadonlyMap<string, Placed> = new Map();
  private readonly redraw: () => void;
  private readonly onBack: () => void;

  constructor(
    /** Draws the bar again. */
    redraw: () => void,
    /** Gives the focus back to the text once the person goes on writing. */
    onBack: () => void,
    /** An answer is there. */
    onAnswer: () => void,
  ) {
    this.button = h("button", { type: "button", class: "wr-show", "data-ctl": "write-changes" });
    this.button.addEventListener("click", () => {
      if (this.back()) {
        return;
      }
      this.isOpen = true;
      redraw();
      const page = this.button.closest(".is-writing");
      if (page !== null) {
        this.comparison.reveal(page);
      }
      announce("The changes are marked on the page. Escape goes back to editing.");
    });
    this.redraw = redraw;
    this.onBack = onBack;
    this.asking = new Asking(dryRun, onAnswer, PAUSE);
  }

  /** Whether the page shows the changes instead of the fields. */
  get isShown(): boolean {
    return this.isOpen;
  }

  /** Back from the changes to the fields; whether the changes were shown. */
  back(): boolean {
    if (!this.isOpen) {
      return false;
    }
    this.isOpen = false;
    this.redraw();
    this.onBack();
    return true;
  }

  /** Puts the fields back on the page until `show`, so that something can be placed beside them. */
  uncover(): void {
    this.comparison.hide(this.placed);
  }

  /** Something else in the workspace changed, which what saving does can depend on. */
  askAgain(): void {
    this.asking.again();
  }

  /** Shows what the page holds now; gives what saving does in words, nothing while ReqSeq has not said. */
  show({ got, file, own, changes, count, parts, placed, input, isBusy, canSave }: Written): string {
    this.placed = placed;
    if (changes.length === 0) {
      this.asking.stop();
      this.isOpen = false;
    } else if (!canSave) {
      // There is nothing to say, and the question would go to where the address leads now.
      this.asking.stop();
    } else if (isBusy) {
      this.asking.stop(true);
    } else {
      this.asking.want(input);
    }
    this.showButton(count);
    if (this.isOpen) {
      this.comparison.show(placed, file, own, changes);
    } else {
      this.comparison.hide(placed);
    }
    parts.forEach((part) => {
      part.compare(this.isOpen);
    });
    this.button.closest(".is-writing")?.classList.toggle("is-comparing", this.isOpen);
    return this.showEffect(got);
  }

  private showButton(count: number): void {
    this.button.hidden = count === 0;
    this.button.textContent = this.isOpen
      ? "Back to editing"
      : `Show ${count === 1 ? "1 change" : `${String(count)} changes`}`;
  }

  /** The effect ReqSeq gave last, in full beside the changes; in short as the words for the bar. */
  private showEffect(got: ElementGetOutput): string {
    const { last, isCurrent } = this.asking;
    // It stays, but dimmed, until the answer for the text of now is there.
    this.button.closest(".wr-bar")?.classList.toggle("is-older", last !== undefined && !isCurrent);
    const effect = last?.out && inOrder(effectOf(got, last.out));
    if (this.isOpen && effect !== undefined) {
      this.button.closest(".sheet")?.querySelector(".card")?.append(this.details);
    } else {
      this.details.remove();
    }
    if (effect !== undefined) {
      const status = statusName(store.mm, got.element.status);
      this.details.replaceChildren(
        h("h2", { class: "sect" }, "After saving"),
        h("dl", null, detailsOf(effect, status)),
      );
      return effectWords(effect, nameOf, status);
    }
    return last === undefined || isOldFile(last.error)
      ? ""
      : `ReqSeq cannot say what saving does. ${explain(last.error).todo}`;
  }

  /** Saved, or back to reading. */
  close(): void {
    this.asking.stop();
    this.comparison.hide(this.placed);
    this.details.remove();
    this.button.closest(".is-writing")?.classList.remove("is-comparing");
  }
}

const views = (all: readonly string[]): string =>
  hasVariants() ? ` in ${all.map(variantName).join(", ")}` : "";

/** The effect in full. */
function detailsOf({ outdated, again, affected, status, version }: Effect, statusIs: string): HTMLElement[] {
  const evidence = [
    outdated.length === 0 ? "" : `Becomes outdated${views(outdated)}.`,
    again.length === 0 ? "" : `Counts again${views(again)}.`,
  ].join(" ");
  const statusWords =
    status === "differs"
      ? `${statusIs} stays. The content is no longer the one it was set for.`
      : status === "differed"
        ? `${statusIs} stays. The content already differs from the one it was set for.`
        : status === "fits"
          ? `${statusIs} fits again: the content is the one it was set for.`
          : "";
  const elements = affected.map((each) =>
    h(
      "div",
      null,
      h("b", null, nameOf(each)),
      shownId(el(each.id)) === "" ? null : ` ${el(each.id)?.title ?? ""}`,
    ),
  );
  return (
    [
      ["Evidence", evidence.trim()],
      ["Directly affected", elements.length === 0 ? "" : elements],
      ["Status", statusWords],
      ["Version", version ?? ""],
    ] as const
  ).flatMap(([name, value]) => (value === "" ? [] : [h("dt", null, name), h("dd", null, value)]));
}
