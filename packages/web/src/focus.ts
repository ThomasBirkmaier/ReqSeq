// Where the keyboard focus goes when a page is drawn again. A control has no identity across a redraw, so its
// place is remembered by what names it, and its replacement on the new page takes the focus; without one, the
// heading of the page does.

/** A control of the page as its replacement on the page drawn next is found. */
interface Place {
  readonly selector: string;
  /** The text of a control that has nothing else to tell it from its neighbours, else undefined. */
  readonly text: string | undefined;
  /** Which one it is among those that match. */
  readonly nth: number;
}

/** The attributes that name a control. An `id` may be counted up with each drawing, so a `name` goes before it. */
const NAMES = [
  "data-ctl",
  "data-facet",
  "data-value",
  "data-pick",
  "data-pick-all",
  "data-fold",
  "data-fold-all",
  "data-view",
  "data-id",
  "href",
] as const;

type TextField = HTMLInputElement | HTMLTextAreaElement;

const TYPED = new Set(["text", "search", "url", "number", "date", "datetime-local"]);
const isTextField = (x: Element | null | undefined): x is TextField =>
  x instanceof HTMLTextAreaElement || (x instanceof HTMLInputElement && TYPED.has(x.type));

/**
 * The fields the person typed into, by their `input` event: `value` and `defaultValue` also differ in a field that
 * the page filled itself.
 */
const typed = new WeakSet<Element>();
document.addEventListener(
  "input",
  (event) => {
    if (event.target instanceof Element) {
      typed.add(event.target);
    }
  },
  { capture: true },
);

const matching = (root: ParentNode, { selector, text }: Omit<Place, "nth">): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(selector)].filter(
    (x) => text === undefined || x.textContent === text,
  );

function placeOf(root: ParentNode, control: HTMLElement): Place {
  const attribute = (name: string): string | undefined => {
    const value = control.getAttribute(name);
    return value === null ? undefined : `[${name}="${CSS.escape(value)}"]`;
  };
  const tag = control.localName;
  const name = attribute("name");
  const choice = control instanceof HTMLInputElement && ["radio", "checkbox"].includes(control.type);
  const named =
    name === undefined
      ? (attribute("id") ?? NAMES.map((x) => attribute(x) ?? "").join(""))
      : `${name}${choice ? (attribute("value") ?? "") : ""}`;
  const what = {
    selector: `${tag}${named}`,
    text: named === "" && !isTextField(control) ? control.textContent : undefined,
  };
  return { ...what, nth: matching(root, what).indexOf(control) };
}

const find = (root: ParentNode, place: Place): HTMLElement | undefined => matching(root, place)[place.nth];

/** Focuses `control`, also inside a folded `details`; whether it took the focus. */
/** Opens the folds `control` stands in, so that it shows. */
export function unfold(control: HTMLElement): void {
  for (let d = control.closest("details"); d !== null; d = d.parentElement?.closest("details") ?? null) {
    d.open = true;
  }
}

function focusOn(control: HTMLElement | null | undefined, options?: FocusOptions): boolean {
  if (control === null || control === undefined) {
    return false;
  }
  unfold(control);
  control.focus(options);
  return document.activeElement === control;
}

/** Moves the focus to the heading of the page. */
export function focusHeading(root: ParentNode): void {
  const heading = root.querySelector<HTMLElement>("h1");
  if (heading !== null) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

/** Focuses `notice`, which says what an action did: it scrolls into view and is read out. */
export function focusNotice(notice: HTMLElement): void {
  notice.tabIndex = -1;
  notice.focus();
}

/** Where the page of the route `hash` gives the focus once it is drawn: the first of `selectors` it has. */
let wanted: { readonly hash: string; readonly selectors: readonly string[] } | undefined;

/** The control that changed the address keeps the focus on the page of the route `hash` instead of its heading. */
export function keepFocusOn(hash: string, ...selectors: readonly string[]): void {
  // The page shown is that page already: nothing is drawn that could take the wish up.
  if (document.getElementById("app")?.dataset["route"] === hash) {
    return;
  }
  wanted = { hash, selectors };
}

/** The page of the route `from` leads on to the one of `to`, which takes over what `keepFocusOn` named. */
export function passFocusOn(from: string, to: string): void {
  if (wanted?.hash === from) {
    wanted = { hash: to, selectors: wanted.selectors };
  }
}

/** Focuses the control `keepFocusOn` named for the page of the route `hash`, once; whether there was one. */
export function focusKept(root: ParentNode, hash: string): boolean {
  const kept = wanted?.hash === hash ? wanted.selectors : [];
  wanted = undefined;
  return kept.some((selector) => focusOn(root.querySelector<HTMLElement>(selector)));
}

/**
 * Remembers the focused control as the one that opened a dialog. The returned function gives it the focus back when
 * the dialog closes: to its replacement when the page was drawn again meanwhile, else to the heading.
 */
export function rememberOpener(): () => void {
  const root = document.getElementById("app") ?? document.body;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const place = opener !== null && root.contains(opener) ? placeOf(root, opener) : undefined;
  return () => {
    if (opener?.isConnected === true) {
      opener.focus();
    } else if (place === undefined || !focusOn(find(root, place))) {
      focusHeading(root);
    }
  };
}

/** Focuses `next`, drawn in place of `control`, with the caret where it was; else the heading of the page `root`. */
function focusAgain(root: ParentNode, next: HTMLElement | undefined, control: HTMLElement): void {
  if (!focusOn(next, { preventScroll: true })) {
    focusHeading(root);
  } else if (isTextField(next) && isTextField(control) && control.selectionStart !== null) {
    next.setSelectionRange(control.selectionStart, control.selectionEnd);
  }
}

/**
 * Remembers the focused control and the typed text of the page before it is drawn again for a change of the
 * workspace, and keeps following both until then. The returned function puts them back, on `now` where that stands in
 * place of `root`.
 */
export function rememberPage(root: HTMLElement): (now?: HTMLElement) => void {
  let control: HTMLElement | undefined;
  let place: Place | undefined;
  const follow = (): void => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && root.contains(active)) {
      control = active;
      place = placeOf(root, active);
    } else {
      control = undefined;
      place = undefined;
    }
  };
  follow();
  const { hash } = location;
  root.addEventListener("focusin", follow);
  const fields = [...root.querySelectorAll("input, textarea")]
    .filter(isTextField)
    .map((field) => ({ field, place: placeOf(root, field) }));
  return (now = root) => {
    root.removeEventListener("focusin", follow);
    // The person moved on to another page meanwhile.
    if (location.hash !== hash) {
      return;
    }
    for (const { field, place: at } of fields) {
      const next = field.isConnected ? undefined : find(now, at);
      if (typed.has(field) && isTextField(next)) {
        next.value = field.value;
        typed.add(next);
      }
    }
    // A page that keeps the focus itself, or a dialog over the page, has it already.
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost && control !== undefined && place !== undefined && !control.isConnected) {
      focusAgain(now, find(now, place), control);
    }
  };
}
