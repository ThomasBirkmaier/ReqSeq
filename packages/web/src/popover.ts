// A button that opens its choices below it, as the filter row of a list has them. One is open at a time. It closes on
// Escape, on a click outside and when the focus moves on, and gives the focus back to its button. A choice that draws
// the page again keeps it open where the page asks for it (`keepOpen`).
import { listBeside } from "./beside.js";
import type { Child } from "./dom.js";
import { h } from "./dom.js";
import { parseHash } from "./router.js";

/** The popover open now: its key, on the page of `place`. */
let open: { readonly place: string; readonly key: string } | undefined;

/** The parts of a popover on the page. */
interface Parts {
  readonly host: HTMLElement;
  readonly button: HTMLButtonElement;
  readonly pop: HTMLElement;
  readonly onClose: (() => void) | undefined;
}

/** The parts of the open popover, as the page shows them. */
let shown: Parts | undefined;

/** Which popover the page of `place` opens with when it is drawn next. */
export function keepOpen(place: string, key: string): void {
  open = { place, key };
}

export const isOpen = (place: string, key: string): boolean => open?.place === place && open.key === key;

/** Closes the open popover; `refocus` gives its button the focus. */
export function closePopover(refocus = false): void {
  const parts = shown;
  open = undefined;
  shown = undefined;
  if (parts === undefined) {
    return;
  }
  parts.button.setAttribute("aria-expanded", "false");
  parts.pop.hidden = true;
  parts.pop.replaceChildren();
  if (refocus) {
    parts.button.focus();
  }
  parts.onClose?.();
  waiting?.();
  waiting = undefined;
}

/** What waits for the open popover to close. */
let waiting: (() => void) | undefined;

/** The open popover on the page; one that was drawn over is gone. */
const current = (): Parts | undefined => (shown?.host.isConnected === true ? shown : undefined);

/** Whether a popover is open in `page`; `then` runs once it closed. */
export function isOpenIn(page: HTMLElement | undefined, then: () => void): boolean {
  const host = current()?.host;
  if (host === undefined || page?.contains(host) !== true) {
    return false;
  }
  waiting = then;
  return true;
}

document.addEventListener("keydown", (event) => {
  // A dialog over the page closes first.
  if (event.key === "Escape" && current() !== undefined && document.querySelector("dialog[open]") === null) {
    event.preventDefault();
    closePopover(true);
  }
});
document.addEventListener("click", (event) => {
  const parts = current();
  if (
    parts === undefined ||
    !(event.target instanceof Element) ||
    event.composedPath().includes(parts.host)
  ) {
    return;
  }
  // The control that was clicked keeps the focus; a click on nothing leaves it with the button.
  closePopover(event.target.closest("a, button, input, select, textarea, label, summary") === null);
});

// Other parameters are the same page drawn again, and the list beside an element stays the same with another element;
// coming back to a page later finds its popovers closed.
const pathOf = (url: string): string => {
  // An event the page raises itself to be drawn again has no addresses.
  const route = parseHash(URL.parse(url)?.hash ?? "");
  return (listBeside(route) ?? route).parts.join("/");
};
window.addEventListener("hashchange", (event) => {
  if (pathOf(event.oldURL) !== pathOf(event.newURL)) {
    open = undefined;
  }
});

const FOCUSABLE = "button, input, summary";

// The page stays as tall as it is while the pointer is down: a popover that closes on the press can shorten a page that
// is scrolled to its end, and what was pressed would move away from under the pointer before the click.
document.addEventListener(
  "pointerdown",
  () => {
    if (current() === undefined) {
      return;
    }
    const { style, scrollHeight } = document.documentElement;
    style.minHeight = `${String(scrollHeight)}px`;
    const release = (): void => {
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
      // The click comes after the release.
      setTimeout(() => {
        style.removeProperty("min-height");
      });
    };
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", release);
  },
  { capture: true },
);

/** Whether Up and Down belong to the field `target`: a number, a date, lines of text, or a search with its own list. */
const hasOwnArrows = (target: EventTarget | null): boolean =>
  target instanceof Element && target.matches('[type="number"], [type="date"], textarea, [role="combobox"]');

/** Up and Down go through what a popover offers. */
function step(event: KeyboardEvent, { button, pop }: Parts): void {
  if (
    pop.hasAttribute("hidden") ||
    (event.key !== "ArrowDown" && event.key !== "ArrowUp") ||
    hasOwnArrows(event.target)
  ) {
    return;
  }
  // What a folded `details` holds cannot take the focus.
  const all = [...pop.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.checkVisibility());
  const at = all.indexOf(document.activeElement as HTMLElement);
  event.preventDefault();
  const next = event.key === "ArrowDown" ? all[Math.min(at + 1, all.length - 1)] : (all[at - 1] ?? button);
  next?.focus();
}

/** Moves a popover that would leave the window on the right to the left. */
export function fit(pop: HTMLElement): void {
  pop.style.removeProperty("left");
  const over = pop.getBoundingClientRect().right - (document.documentElement.clientWidth - 12);
  if (over > 0) {
    pop.style.setProperty("left", `${String(-Math.ceil(over))}px`);
  }
}

export interface PopoverOptions {
  /** What names it on its page. */
  readonly key: string;
  /** The page it stands on: a popover stays open only while that page is drawn again. */
  readonly place: string;
  /** The text of the button. */
  readonly label: Child;
  /** What assistive technology calls the choices. */
  readonly name: string;
  /** Whether the button shows a choice that was made. */
  readonly set?: boolean;
  /** Whether the choices line up with the right edge of the button. */
  readonly end?: boolean;
  /** The choices, made each time it opens. */
  readonly content: () => Child;
  /** Called with the popover and its button once a person opened it. */
  readonly onOpen?: (pop: HTMLElement, button: HTMLElement) => void;
  /** Called once it closed, however that happened. */
  readonly onClose?: () => void;
}

/** The button with its popover; `data-ctl` on the button is `key`. */
export function popover({
  key,
  place,
  label,
  name,
  set,
  end,
  content,
  onOpen,
  onClose,
}: PopoverOptions): HTMLElement {
  const id = `pop-${key}`;
  const button = h(
    "button",
    { type: "button", "data-ctl": key, "aria-expanded": "false", "aria-controls": id },
    label,
  );
  const pop = h("div", { class: "pop", id, role: "group", "aria-label": name, hidden: true });
  const host = h(
    "div",
    { class: `fb${set === true ? " has" : ""}${end === true ? " end" : ""}` },
    button,
    pop,
  );
  const parts: Parts = { host, button, pop, onClose };
  // One that lines up with the right edge of its button grows to the left.
  const settle = (): void => {
    if (end !== true) {
      fit(pop);
    }
  };
  const show = (): void => {
    open = { place, key };
    shown = parts;
    button.setAttribute("aria-expanded", "true");
    pop.replaceChildren(h("div", { class: "pin" }, content()));
    pop.hidden = false;
  };
  button.addEventListener("click", () => {
    const again = !pop.hasAttribute("hidden");
    closePopover();
    if (!again) {
      show();
      settle();
      onOpen?.(pop, button);
    }
  });
  host.addEventListener("keydown", (event) => {
    step(event, parts);
  });
  host.addEventListener("focusout", (event) => {
    const to = event.relatedTarget;
    if (
      !pop.hasAttribute("hidden") &&
      to instanceof Element &&
      !host.contains(to) &&
      to.closest("dialog") === null
    ) {
      closePopover();
    }
  });
  if (isOpen(place, key)) {
    show();
    // It is measured once the page stands.
    requestAnimationFrame(() => {
      settle();
    });
  }
  return host;
}
