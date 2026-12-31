// Where each page was left: how far it was scrolled and which row was opened from it, by its route
// without its way back, and only while the tab lives. Going back (the browser's history, or a link or button that leads back) puts a page there
// again, with the focus on the row; every other way opens a page at its top.
import { focusHeading, unfold } from "./focus.js";
import type { Route } from "./router.js";
import { parseHash } from "./router.js";
import { ownParams, wayBack } from "./way-back.js";

interface Place {
  readonly window: number;
  readonly list: number;
  /** The address of the row with the focus, or of the one opened from the page. */
  readonly row: string | null;
  /** Where that row stood in the window. */
  readonly top: number | undefined;
}

const places = new Map<string, Place>();

/** The page being drawn, until it is there. */
let coming: { readonly hash: string; readonly place?: Place | undefined; readonly stay: boolean } | undefined;

/** The address of the last "Back" link clicked. */
let backLink: string | null = null;
document.addEventListener(
  "click",
  (event) => {
    const link = event.target instanceof Element ? event.target.closest("a.back") : null;
    backLink = link?.getAttribute("href") ?? null;
  },
  { capture: true },
);

// The pages are drawn after they were read, so the browser would scroll the page left.
history.scrollRestoration = "manual";

/** Whether the entry of the history was shown before; a new address is a new entry, without a mark. */
function shownBefore(): boolean {
  const state = history.state as { shown?: unknown } | null;
  if (state?.shown === true) {
    return true;
  }
  history.replaceState({ ...state, shown: true }, "");
  return false;
}

/** The page of `hash` besides its way back, which is shorter in the address of a link back to it. */
function keyOf(hash: string): string {
  const route = parseHash(hash);
  return JSON.stringify([route.parts, ownParams(route)]);
}

const pathOf = (hash: string): string => hash.replace(/\?.*$/, "");

/** Whether the way from the page of `from` to `hash` leads back: over a "Back" link, or to the route it came from. */
const leadsBack = (from: string | undefined, hash: string): boolean =>
  backLink === `#${hash}` || (from !== undefined && wayBack(parseHash(from)) === hash);

const rowOf = (root: HTMLElement, href: string | null | undefined): HTMLElement | undefined =>
  [...root.querySelectorAll<HTMLElement>("a.it")].find((a) => a.getAttribute("href") === href);

/** Scrolls `root` to `place`, and then until the row stands where it stood. */
function put(root: HTMLElement, place: Place, row: HTMLElement | undefined): void {
  const list = root.querySelector(".lscroll");
  if (list !== null) {
    list.scrollTop = place.list;
  }
  window.scrollTo({ top: place.window, behavior: "instant" });
  // A row out of sight has an estimated height (`content-visibility`), so the same number can be another place;
  // the rows that come into sight get their height with the next frames.
  const align = (frames: number): void => {
    if (row === undefined || place.top === undefined || !row.isConnected) {
      return;
    }
    const off = row.getBoundingClientRect().top - place.top;
    if (list !== null && list.scrollHeight > list.clientHeight) {
      list.scrollTop += off;
    } else {
      window.scrollBy({ top: off, behavior: "instant" });
    }
    if (frames > 0) {
      requestAnimationFrame(() => {
        align(frames - 1);
      });
    }
  };
  align(2);
}

/** Before the page of `to` is drawn: keeps where the page shown is, and decides where the next one opens. */
export function leavePage(root: HTMLElement, to: Route): void {
  const from = root.dataset["route"];
  const again = from === to.hash;
  // While another page is on its way, the one still shown was left already. A redraw of the page shown does not count.
  if (from !== undefined && coming === undefined) {
    const row = again ? (document.activeElement?.getAttribute("href") ?? null) : `#${to.hash}`;
    places.set(keyOf(from), {
      window: window.scrollY,
      list: root.querySelector(".lscroll")?.scrollTop ?? 0,
      row,
      top: rowOf(root, row)?.getBoundingClientRect().top,
    });
  }
  const before = shownBefore();
  // Asked again before it was drawn: it opens where the first call said.
  if (coming?.hash === to.hash) {
    return;
  }
  coming = {
    hash: to.hash,
    place: again || before || leadsBack(from, to.hash) ? places.get(keyOf(to.hash)) : undefined,
    // Other parameters of the same page, such as a pick in a list, leave the window where it is.
    stay: from !== undefined && pathOf(from) === pathOf(to.hash),
  };
}

/**
 * After the page was drawn: scrolls it, and moves the focus to the control that keeps it (`keep` says whether there
 * was one), else to the row opened from it, else to its heading.
 */
export function arrive(root: HTMLElement, keep: () => boolean): void {
  if (coming === undefined) {
    keep();
    return;
  }
  const { place, stay } = coming;
  coming = undefined;
  const row = place === undefined ? undefined : rowOf(root, place.row);
  // A folded group is drawn folded again; the row opened from it shows.
  if (row !== undefined) {
    unfold(row);
  }
  if (place !== undefined) {
    put(root, place, row);
  } else if (!stay) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  if (keep()) {
    return;
  }
  row?.focus({ preventScroll: true });
  // Without a row, or with one that is not displayed, such as in the list a narrow window hides beside an element.
  if (row === undefined || document.activeElement !== row) {
    focusHeading(root);
  }
}
