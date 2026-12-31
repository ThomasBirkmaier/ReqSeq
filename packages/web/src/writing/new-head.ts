// The line above the title of an element that is not created yet: its identifier and its type, each a button that opens
// what it can be. ReqSeq gives the next identifier (SR-245); a prefix or an identifier can be typed instead.
import { h } from "../dom.js";
import { sameIdentifier } from "../identifier.js";
import { creatable, propAbout, propOfType, typeName } from "../meaning.js";
import { closePopover, popover } from "../popover.js";
import { store } from "../store.js";
import type { IdentifierChoice } from "./draft.js";
import { aboutPanel, option, placePanel } from "./panels.js";
import type { Planning } from "./planned.js";

export interface NewHeadOptions {
  readonly type: string;
  readonly choice: () => IdentifierChoice;
  readonly planning: () => Planning;
  readonly setType: (type: string) => void;
  /** `part` is one visit to the identifier: all of it is one step of undo. */
  readonly setChoice: (choice: IdentifierChoice, part: object) => void;
}

const MODES = [
  [false, "Next ID"],
  [true, "Own ID"],
] as const;

/** What the panel says of the identifier `own` that was typed. */
function wordsOfOwn(type: string, own: string): string {
  if (own === "") {
    return "Without one, the element has no ID.";
  }
  const same = sameIdentifier(undefined, type, own);
  return same === undefined ? "" : `“${same.title ?? same.shortId}” already has this ID.`;
}

/** What the panel says of the next identifier. */
function wordsOfNext({ next, refusal, isIncomplete }: Planning): string {
  if (refusal !== undefined || next === undefined) {
    return refusal?.words ?? "";
  }
  return `The next one is ${next}.${isIncomplete ? " A repository of the workspace is not there, so its IDs are not counted." : ""}`;
}

export class NewHead {
  readonly element: HTMLElement;
  private readonly options: NewHeadOptions;
  private readonly label = h("b");
  /** Draws what the open panel says of the identifier again. */
  private say: (() => void) | undefined;

  constructor(options: NewHeadOptions) {
    this.options = options;
    const hasIdentifier = propOfType(store.mm, options.type, "identifier") !== undefined;
    this.element = h(
      "div",
      { class: "kick" },
      hasIdentifier ? this.identifier() : null,
      h("span", { class: "kind" }, this.type()),
    );
  }

  /** Shows the identifier as ReqSeq gives it now. */
  show(): void {
    const { own } = this.options.choice();
    const { next, refusal } = this.options.planning();
    this.label.textContent =
      own === undefined
        ? (next ?? (refusal === undefined ? "Next ID" : "Choose an ID"))
        : own === ""
          ? "No ID"
          : own;
    const button = this.label.closest("button");
    button?.setAttribute("aria-label", `ID: ${this.label.textContent}`);
    button?.setAttribute("title", own === undefined ? "The next free ID" : "");
    button
      ?.closest(".val")
      ?.classList.toggle("need", own === "" || (own === undefined && next === undefined));
    this.say?.();
  }

  /** Opens the identifier, for a person who has to choose one. */
  open(): void {
    const button = this.label.closest("button");
    if (button?.getAttribute("aria-expanded") === "false") {
      button.click();
    }
  }

  private type(): HTMLElement {
    const { type, setType } = this.options;
    const { mm } = store;
    const host = popover({
      key: "new-type",
      place: location.hash,
      label: h("span", null, typeName(mm, type)),
      name: "Type",
      content: () =>
        creatable(mm).map((key) =>
          option(
            typeName(mm, key),
            () => {
              closePopover(true);
              setType(key);
            },
            key === type,
          ),
        ),
      onOpen: placePanel,
    });
    host.classList.add("val");
    host.querySelector("button")?.setAttribute("aria-label", `Type: ${typeName(mm, type)}`);
    return host;
  }

  private identifier(): HTMLElement {
    const host = popover({
      key: "new-id",
      place: location.hash,
      label: this.label,
      name: "ID",
      content: () => {
        const key = propOfType(store.mm, this.options.type, "identifier") ?? "";
        return aboutPanel(propAbout(store.mm, key), this.panel());
      },
      onOpen: placePanel,
      onClose: () => {
        this.say = undefined;
      },
    });
    host.classList.add("val", "id");
    return host;
  }

  private panel(): HTMLElement {
    const { type, choice, planning, setChoice } = this.options;
    const part = {};
    const body = h("div", { class: "wr-fields" });
    const offers = h("div");
    const foot = h("p", { class: "wr-foot", role: "status" });
    // What was typed for the one is there again after a look at the other.
    let { own = "", prefix = "" } = choice();
    let isOwn = choice().own !== undefined;
    const field = h("input", { type: "text", spellcheck: "false", autocomplete: "off" });
    const set = (): void => {
      setChoice(isOwn ? { own: own.trim() } : prefix === "" ? {} : { prefix }, part);
    };
    const modes = h(
      "div",
      { class: "seg", role: "group", "aria-label": "Which ID" },
      MODES.map(([mode, name]) => {
        const button = h("button", { type: "button" }, name);
        button.addEventListener("click", () => {
          isOwn = mode;
          set();
          draw();
          field.focus();
        });
        return button;
      }),
    );
    const draw = (): void => {
      modes.querySelectorAll("button").forEach((button, i) => {
        button.setAttribute("aria-pressed", String(MODES[i]?.[0] === isOwn));
      });
      field.value = isOwn ? own : prefix;
      field.placeholder = isOwn ? "ID" : "Another prefix";
      field.setAttribute("aria-label", isOwn ? "ID" : "Prefix of the ID");
      this.say?.();
    };
    this.say = () => {
      const words = isOwn ? wordsOfOwn(type, own.trim()) : wordsOfNext(planning());
      if (foot.textContent !== words) {
        foot.textContent = words;
      }
      const prefixes = isOwn ? [] : (planning().refusal?.prefixes ?? []);
      if (offers.childElementCount !== prefixes.length) {
        offers.replaceChildren(
          ...prefixes.map((each) =>
            option(each, () => {
              prefix = each;
              set();
              closePopover(true);
            }),
          ),
        );
      }
    };
    field.addEventListener("input", () => {
      if (isOwn) {
        own = field.value;
      } else {
        prefix = field.value;
      }
      set();
      this.say?.();
    });
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        closePopover(true);
      }
    });
    body.append(field, foot);
    draw();
    return h("div", null, modes, body, offers);
  }
}
