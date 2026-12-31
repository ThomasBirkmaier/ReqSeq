// The elements a search or a place gives, as the list a person picks from: an ARIA listbox whose options the field that
// has the focus names (`aria-activedescendant`). And the search behind it, which nobody waits for.
import { h } from "../dom.js";
import type { LinkSource, LinkTarget } from "../markdown-editor.js";

let lists = 0;

export class Found {
  readonly element = h("div", { class: "me-found", role: "listbox", "aria-label": "Elements", hidden: true });
  private readonly id = `me-found-${String(++lists)}`;
  private readonly owner: HTMLElement;
  private readonly onPick: (target: LinkTarget) => void;
  private targets: readonly LinkTarget[] = [];
  private active = 0;
  /** Whether the arrow keys chose the option. */
  private isMoved = false;

  /** `owner` is what has the focus while the list is shown. */
  constructor(owner: HTMLElement, onPick: (target: LinkTarget) => void) {
    this.owner = owner;
    this.onPick = onPick;
    this.element.id = this.id;
  }

  /** The option that Enter picks. */
  get chosen(): LinkTarget | undefined {
    return this.targets[this.active];
  }

  /** The option the arrow keys went to: other than the first one, a person chose it. */
  get marked(): LinkTarget | undefined {
    return this.isMoved ? this.chosen : undefined;
  }

  /** The option for `marked` among those shown now, or the first one. */
  again(marked: LinkTarget | undefined): LinkTarget | undefined {
    return this.targets.find(({ address }) => address === marked?.address) ?? this.chosen;
  }

  /** Shows `targets` with the first one chosen; none hides the list. `withKind` tells apart what is named alike. */
  show(targets: readonly LinkTarget[], withKind = false): void {
    const groups = [...new Set(targets.map(({ group }) => group))];
    // In the order they are shown.
    this.targets = withKind ? targets : groups.flatMap((group) => targets.filter((x) => x.group === group));
    this.active = 0;
    this.isMoved = false;
    const option = (target: LinkTarget): HTMLElement => {
      const { name, title, about, kind, isTerm, apart = "" } = target;
      const what = [withKind ? kind : "", apart].filter((each) => each !== "").join(" ");
      const line = h(
        "div",
        { role: "option", id: `${this.id}-${String(this.targets.indexOf(target))}`, class: "me-option" },
        isTerm || name === "" ? null : h("span", { class: "me-id" }, name),
        h("span", { class: "me-what" }, title, about === "" ? null : h("small", null, about)),
        what === "" ? null : h("span", { class: "me-kind" }, what),
      );
      line.addEventListener("click", () => {
        this.onPick(target);
      });
      return line;
    };
    this.element.replaceChildren(
      ...(groups.length < 2 || withKind
        ? targets.map(option)
        : groups.map((group) =>
            h(
              "div",
              { role: "group", "aria-label": group },
              h("p", { "aria-hidden": "true" }, group),
              targets.filter((each) => each.group === group).map(option),
            ),
          )),
    );
    this.element.hidden = targets.length === 0;
    if (targets.length === 0) {
      this.owner.removeAttribute("aria-controls");
      this.owner.removeAttribute("aria-activedescendant");
    } else {
      this.owner.setAttribute("aria-controls", this.id);
      this.mark();
    }
  }

  /** Goes to the next option, or the one before; whether there is any. */
  move(step: 1 | -1): boolean {
    const { length } = this.targets;
    if (length === 0) {
      return false;
    }
    this.active = (this.active + step + length) % length;
    this.isMoved = true;
    this.mark();
    return true;
  }

  private mark(): void {
    this.element.querySelectorAll("[role=option]").forEach((option, i) => {
      const isActive = i === this.active;
      option.setAttribute("aria-selected", String(isActive));
      if (isActive) {
        this.owner.setAttribute("aria-activedescendant", option.id);
        const [list, line] = [this.element.getBoundingClientRect(), option.getBoundingClientRect()];
        // Only the list scrolls, never the page.
        this.element.scrollTop += Math.min(0, line.top - list.top) + Math.max(0, line.bottom - list.bottom);
      }
    });
  }
}

/** How long a person pauses before the search runs. */
const PAUSE = 80;

/** One search at the cursor: an answer to an older query is dropped. */
export class Search {
  private readonly source: LinkSource;
  private readonly onAnswer: (targets: readonly LinkTarget[] | undefined, isEntered: boolean) => void;
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isOpen = false;
  private isEntered = false;

  /** `onAnswer` gets what was found, undefined after an error, and whether Enter was pressed meanwhile. */
  constructor(
    source: LinkSource,
    onAnswer: (targets: readonly LinkTarget[] | undefined, isEntered: boolean) => void,
  ) {
    this.source = source;
    this.onAnswer = onAnswer;
  }

  /** Whether the answer for the last query is still to come. */
  get isPending(): boolean {
    return this.isOpen;
  }

  /** Enter was pressed in a field of its own before the answer was there. */
  enter(): void {
    this.isEntered = true;
  }

  find(query: string): void {
    this.stop();
    this.isOpen = true;
    const mine = this.asked;
    const answer = (targets?: readonly LinkTarget[]): void => {
      if (mine === this.asked) {
        this.isOpen = false;
        this.onAnswer(targets, this.isEntered);
      }
    };
    this.timer = setTimeout(() => {
      this.source.find(query).then(answer, () => {
        answer();
      });
    }, PAUSE);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.asked += 1;
    this.isOpen = false;
    this.isEntered = false;
  }
}

export const NOTHING = "Nothing found";
export const NO_ANSWER = "The search did not answer. Type on to try again.";
