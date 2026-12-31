// The line over the acceptance criteria that says how many have no criterion key, with the button that gives them
// theirs (`element.assignCriterionKeys`). That writes the file at once, so it waits until the page has no change.
import { call, explain } from "../api.js";
import { announce, h } from "../dom.js";
import { REDRAW } from "../layout.js";
import { loadAfterWrite } from "../store.js";

export class KeysNote {
  readonly element = h("div", { class: "wr-keys" });
  private readonly words = h("span");
  private readonly button = h(
    "button",
    { type: "button", class: "wr-show", "data-ctl": "write-keys" },
    "Give keys",
  );
  private id = "";
  private isRunning = false;
  private isWaiting = false;

  constructor(onError: (words: string) => void) {
    this.element.append(this.words, this.button);
    this.button.addEventListener("click", () => {
      void this.give(onError);
    });
  }

  /** Stands over `list`, the acceptance criteria of the element `id`, while `count` of them have no key. */
  show(list: Element | undefined, count: number, id: string, isWaiting: boolean): void {
    this.id = id;
    this.isWaiting = isWaiting;
    if (list === undefined || count === 0) {
      this.element.remove();
      return;
    }
    if (this.element.nextElementSibling !== list) {
      list.before(this.element);
    }
    this.words.textContent = `${count === 1 ? "1 criterion has" : `${String(count)} criteria have`} no key yet. A test names a criterion by its key.${isWaiting ? " Save or discard first." : ""}`;
    this.button.hidden = isWaiting;
  }

  private async give(onError: (words: string) => void): Promise<void> {
    if (this.isRunning || this.isWaiting) {
      return;
    }
    this.isRunning = true;
    try {
      const { answer } = await call("element.assignCriterionKeys", { selection: { ids: [this.id] } });
      announce(answer);
      await loadAfterWrite().catch(() => undefined);
      window.dispatchEvent(new Event(REDRAW));
    } catch (error) {
      onError(explain(error).todo);
    } finally {
      this.isRunning = false;
    }
  }
}
