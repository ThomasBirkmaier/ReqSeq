// The bar under the page while it is written: what happened, what saving does, and the buttons for both.
import { h } from "../dom.js";

/** What the bar shows. */
export interface BarState {
  /** What needs attention first: an error, or a file that changed outside. */
  readonly warning: string;
  readonly text: string;
  readonly isChanged: boolean;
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

/** Where the line of the cursor ends, or the control that has the focus; undefined where the page has none. */
function cursorBottom(): number | undefined {
  const at = document.activeElement;
  if (at === null) {
    return undefined;
  }
  if (at.closest(".sheet, .ehead, .col-left") === null || at.closest(".wr-bar") !== null) {
    return undefined;
  }
  const { anchorNode } = getSelection() ?? { anchorNode: null };
  if (!at.matches('[contenteditable="true"]') || anchorNode === null || !at.contains(anchorNode)) {
    return at.getBoundingClientRect().bottom;
  }
  const range = getSelection()?.getRangeAt(0).cloneRange();
  range?.collapse(false);
  // An empty line has no box of its own for the cursor.
  const box = range?.getClientRects()[0];
  const line = anchorNode instanceof Element ? anchorNode : anchorNode.parentElement;
  return box?.bottom ?? line?.getBoundingClientRect().bottom;
}

export class Bar {
  readonly element: HTMLElement;
  private readonly warning = h("strong");
  private readonly text = h("span");
  private readonly buttons: Readonly<Record<keyof BarActs, HTMLButtonElement>>;
  /** The press of a pointer on the bar, up to its click, and what waits for the end of it. */
  private press: AbortController | undefined;
  private ending: ReturnType<typeof setTimeout> | undefined;
  private waiting: (() => void) | undefined;

  /** `lead` stands before the words, `tail` after them. */
  constructor(acts: BarActs, saveKey: string, lead: HTMLElement, tail: HTMLElement, words: BarWords) {
    const button = (act: keyof BarActs, cls: string, ...label: (string | Node)[]): HTMLButtonElement => {
      const made = h("button", { type: "button", class: `btn ${cls}`, "data-ctl": `write-${act}` }, label);
      made.addEventListener("click", () => {
        acts[act]();
      });
      return made;
    };
    // The one that writes is always there and stands last, so it never comes under a pointer that is on another one.
    this.buttons = {
      done: button("done", "", words.done),
      undo: button("undo", "", "Undo"),
      discard: button("discard", "", "Discard"),
      save: button("save", "primary", words.save, h("span", { class: "k", "aria-hidden": "true" }, saveKey)),
    };
    // Where the bar is narrow, the button does not show its key.
    this.buttons.save.title = `${words.save} (${saveKey})`;
    this.element = h(
      "div",
      { class: "wr-bar" },
      h("div", { class: "wr-say" }, lead, h("p", { role: "status" }, this.warning, this.text), tail),
      h("div", { class: "wr-acts" }, Object.values(this.buttons)),
    );
    this.element.addEventListener("pointerdown", ({ target }) => {
      // One that cannot be pressed yet must not wait: what was typed last makes it ready.
      if (!(target instanceof Element && target.closest("button:disabled") !== null)) {
        this.startPress();
      }
    });
  }

  private startPress(): void {
    this.press?.abort();
    clearTimeout(this.ending);
    const press = new AbortController();
    this.press = press;
    const endIn = (wait: number) => (): void => {
      clearTimeout(this.ending);
      this.ending = setTimeout(() => {
        press.abort();
        this.press = undefined;
        const act = this.waiting;
        this.waiting = undefined;
        act?.();
      }, wait);
    };
    for (const [event, wait] of [
      // After a touch the click comes a little later; a press that ends beside its button has none.
      ["pointerup", 100],
      ["click", 0],
      ["pointercancel", 0],
      ["contextmenu", 0],
      ["blur", 0],
    ] as const) {
      window.addEventListener(event, endIn(wait), { signal: press.signal });
    }
  }

  /** Runs `act` at once, or after the press: new words can move a button, and the click on it would be lost. */
  whenReleased(act: () => void): void {
    if (this.press === undefined) {
      act();
    } else {
      this.waiting = act;
    }
  }

  /** Draws the eye to the bar: it lights up once, and nothing moves. */
  point(): void {
    this.element.animate({ boxShadow: ["0 0 0 3px var(--accent)", "0 0 0 3px transparent"] }, 900);
  }

  show(state: BarState): void {
    const cursor = cursorBottom();
    const isClear = cursor !== undefined && cursor <= this.top;
    this.draw(state);
    // The answer to what saving does can make the bar higher: what a person writes at stays in sight.
    const under = (isClear ? cursorBottom() : undefined) ?? 0;
    if (under > this.top) {
      window.scrollBy({ top: under - this.top + 8, behavior: "instant" });
    }
  }

  private get top(): number {
    return this.element.getBoundingClientRect().top;
  }

  private draw({ warning, text, isChanged, canUndo, isBusy, canSave }: BarState): void {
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
    done.hidden = isChanged;
    for (const button of [undo, discard, done]) {
      button.disabled = isBusy;
    }
    save.disabled = isBusy || !canSave || !isChanged;
    // A field scrolls clear of the bar (writing.css).
    document.documentElement.style.setProperty("--wr-bar", `${String(this.element.offsetHeight)}px`);
    // A button that went away, or has nothing to write any more, gives the focus to the one that is there now.
    const isGone = had?.hasAttribute("hidden") === true || (had === save && !isChanged && !isBusy);
    if (isGone && this.element.contains(had)) {
      (isChanged ? save : done).focus();
    }
  }
}
