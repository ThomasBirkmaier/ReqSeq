// The bar under the page while it is written: what happened, what saving does, and the buttons for both.
import { h } from "../dom.js";

/** What the bar shows. */
export interface BarState {
  /** What needs attention first: an error, or a file that changed outside. */
  readonly warning: string;
  readonly text: string;
  readonly isChanged: boolean;
  /** The element is not created yet: what does that stays in sight. */
  readonly isNew: boolean;
  readonly canUndo: boolean;
  readonly isBusy: boolean;
  readonly canSave: boolean;
}

export interface BarActs {
  undo(): void;
  discard(): void;
  save(): void;
  done(): void;
}

/** What the buttons that end the writing are called. */
export interface BarWords {
  readonly save: string;
  readonly done: string;
}

export class Bar {
  readonly element: HTMLElement;
  private readonly warning = h("strong");
  private readonly text = h("span");
  private readonly buttons: Readonly<Record<keyof BarActs, HTMLButtonElement>>;

  /** `lead` stands before the words, `tail` after them. */
  constructor(acts: BarActs, saveKey: string, lead: HTMLElement, tail: HTMLElement, words: BarWords) {
    const button = (act: keyof BarActs, cls: string, ...label: (string | Node)[]): HTMLButtonElement => {
      const made = h("button", { type: "button", class: `btn ${cls}`, "data-ctl": `write-${act}` }, label);
      made.addEventListener("click", () => {
        acts[act]();
      });
      return made;
    };
    this.buttons = {
      undo: button("undo", "", "Undo"),
      discard: button("discard", "", "Discard"),
      save: button("save", "primary", words.save, h("span", { class: "k", "aria-hidden": "true" }, saveKey)),
      done: button("done", "", words.done),
    };
    // Where the bar is narrow, the button does not show its key.
    this.buttons.save.title = `${words.save} (${saveKey})`;
    this.element = h(
      "div",
      { class: "wr-bar" },
      h("div", { class: "wr-say" }, lead, h("p", { role: "status" }, this.warning, this.text), tail),
      h("div", { class: "wr-acts" }, Object.values(this.buttons)),
    );
  }

  show({ warning, text, isChanged, isNew, canUndo, isBusy, canSave }: BarState): void {
    // What stays is not read out again.
    for (const [place, words] of [
      [this.warning, warning],
      [this.text, text],
    ] as const) {
      if (place.textContent !== words) {
        place.textContent = words;
      }
    }
    const { undo, discard, save, done } = this.buttons;
    const had = document.activeElement;
    undo.hidden = !canUndo;
    discard.hidden = !isChanged;
    save.hidden = !isChanged && !isNew;
    done.hidden = isChanged;
    for (const button of [undo, discard, done]) {
      button.disabled = isBusy;
    }
    save.disabled = isBusy || !canSave || !isChanged;
    // A field scrolls clear of the bar (writing.css).
    document.documentElement.style.setProperty("--wr-bar", `${String(this.element.offsetHeight)}px`);
    // A button that went away gives the focus to the one that is there now.
    if (had instanceof HTMLElement && this.element.contains(had) && had.hasAttribute("hidden")) {
      (isChanged ? save : done).focus();
    }
  }
}
