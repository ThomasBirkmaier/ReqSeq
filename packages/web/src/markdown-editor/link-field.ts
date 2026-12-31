// The field for the link of marked words: an address, and where the page gives elements a search for one, as a combobox
// with its list below. The words stay as they are.
import { announce, h } from "../dom.js";
import type { LinkSource, LinkTarget } from "../markdown-editor.js";
import { Found, NOTHING, NO_ANSWER, Search } from "./found.js";

/** What is an address whatever a search finds. */
const ADDRESS = /^(?:[a-z][a-z\d+.-]*:(?=\S)|#|www\.|\.{0,2}\/)/iu;
/** What can be one where a search finds nothing, such as `notes.md`. */
const MAYBE = /^[^\s.]+(?:\.[^\s.]+)+$/u;

/** A reference to an element, whose address tells a person nothing. */
const isReference = (address = ""): boolean => address.startsWith("reqseq:");
const HINT = "Term, ID, words of a title or https://";

/** What the field begins with. */
export interface LinkStart {
  /** The address of the link that is there. */
  readonly address: string | undefined;
  readonly words: string;
  /** What the words name, when that is known. */
  readonly targets: readonly LinkTarget[];
}

export class LinkField {
  readonly element: HTMLElement;
  /** What a person writes in. */
  readonly input: HTMLInputElement;
  private readonly onAddress: (address: string) => void;
  private readonly onTarget: (target: LinkTarget) => void;
  private readonly apply = h("button", { type: "button", "data-apply": true }, "Apply");
  private readonly remove = h("button", { type: "button" }, "Remove link");
  private readonly say = h("div", { class: "me-say" });
  private readonly found: Found | undefined;
  private readonly search: Search | undefined;
  /** The address the field began with. */
  private given: string | undefined;
  /** The words the field began with, which are no address a person wrote. */
  private words = "";

  /** `onAddress` gets what the link leads to, nothing to take it away, and `onTarget` a chosen element. */
  constructor(
    source: LinkSource | undefined,
    onAddress: (address: string) => void,
    onTarget: (target: LinkTarget) => void,
  ) {
    this.onAddress = onAddress;
    this.onTarget = onTarget;
    const isSearch = source !== undefined;
    this.input = h("input", {
      type: "text",
      class: "me-address",
      "aria-label": isSearch ? "Element or address of the link" : "Address of the link",
      placeholder: isSearch ? HINT : "https://",
      autocomplete: "off",
      spellcheck: "false",
      ...(isSearch ? { role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false" } : {}),
    });
    this.element = h(
      "div",
      { role: "group", "aria-label": "Link", hidden: true },
      h("div", { class: "me-tools" }, this.input, this.apply, this.remove),
    );
    if (source !== undefined) {
      this.found = new Found(this.input, onTarget);
      this.search = new Search(source, (targets, isEntered) => {
        this.show(targets, isEntered);
      });
      this.element.append(this.say, this.found.element);
    }
    this.input.addEventListener("input", () => {
      this.seek();
    });
    this.apply.addEventListener("click", () => {
      onAddress(this.value);
    });
    this.remove.addEventListener("click", () => {
      onAddress("");
    });
  }

  private get value(): string {
    return this.input.value.trim();
  }

  /**
   * Begins with the address that is there, or with the words, for which it searches at once. A link to an element begins
   * empty, for another one.
   */
  open({ address, words, targets }: LinkStart): void {
    this.given = address;
    this.words = address === undefined ? words : "";
    const isElement = this.search !== undefined && isReference(address);
    this.input.value = isElement ? "" : (address ?? (this.search === undefined ? "" : words));
    if (this.search !== undefined) {
      this.input.placeholder = isElement ? "Another element or address" : HINT;
    }
    this.remove.hidden = address === undefined;
    this.stop();
    if (address === undefined && targets.length > 0) {
      this.list(targets, targets.length > 1);
    } else if (address === undefined && this.search !== undefined) {
      this.seek();
    }
    this.input.select();
    this.input.focus();
  }

  /** Nothing is searched for any more. */
  stop(): void {
    this.search?.stop();
    this.list([]);
    this.say.textContent = "";
    this.apply.hidden = this.search !== undefined;
  }

  private list(targets: readonly LinkTarget[], withKind = false): void {
    this.found?.show(targets, withKind);
    if (this.found !== undefined) {
      this.input.setAttribute("aria-expanded", String(targets.length > 0));
    }
  }

  /** Whether a person wrote what stands in the field. */
  private get isWritten(): boolean {
    return this.value !== this.words;
  }

  private seek(): void {
    if (this.search === undefined) {
      return;
    }
    const { value } = this;
    const isAddress = this.isWritten && ADDRESS.test(value);
    this.apply.hidden = !isAddress;
    if (value === "" || isAddress) {
      this.search.stop();
      this.list([]);
      this.say.textContent = "";
    } else {
      this.search.find(value);
    }
  }

  private show(targets: readonly LinkTarget[] | undefined, isEntered: boolean): void {
    const [first] = targets ?? [];
    this.list(targets ?? []);
    this.say.textContent = targets === undefined ? NO_ANSWER : first === undefined ? NOTHING : "";
    this.apply.hidden = first !== undefined || !this.isWritten || !MAYBE.test(this.value);
    if (isEntered && first !== undefined) {
      this.onTarget(first);
      return;
    }
    if (isEntered && !this.apply.hidden) {
      this.onAddress(this.value);
      return;
    }
    announce(first === undefined ? this.say.textContent : `${String(targets?.length)} found.`);
  }

  /** Whether the key did something in the field. */
  key({ key, target, isComposing }: KeyboardEvent): boolean {
    if (target !== this.input || isComposing) {
      return false;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      return this.found?.move(key === "ArrowDown" ? 1 : -1) === true;
    }
    if (key !== "Enter") {
      return false;
    }
    if (this.search?.isPending === true) {
      this.search.enter();
    } else {
      this.enter();
    }
    return true;
  }

  /** Takes the chosen element, else the address, if what is written can be one. */
  private enter(): void {
    const { value, given = "" } = this;
    const chosen = this.found?.chosen;
    if (chosen !== undefined) {
      this.onTarget(chosen);
    } else if (value === "" && this.search !== undefined && isReference(given)) {
      // Nothing was written for the link to an element: it stays.
      this.onAddress(given);
    } else if (
      this.search === undefined ||
      !this.apply.hasAttribute("hidden") ||
      value === "" ||
      value === given
    ) {
      this.onAddress(value);
    }
  }
}
