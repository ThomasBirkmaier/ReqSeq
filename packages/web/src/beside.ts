// An element beside the list it was opened from: the pages of one element stand in the frame of the workspace, and an
// element whose way back began at a list (`way-back.ts`) has that list to its left, which stays as it is while the
// person goes from row to row. An area gives its lists with `addListPane`. A narrow window hides the list and shows
// the way back to it (`beside.css`).
import "./css/beside.css";
import type { StatusInPlace, Written } from "./areas/changes.js";
import type { Child } from "./dom.js";
import { h } from "./dom.js";
import { hasTab, tabHref } from "./element-tabs.js";
import { drawRail, frame, leadNewBack } from "./layout.js";
import { swap } from "./motion.js";
import type { Route } from "./router.js";
import { isCurrent, parseHash } from "./router.js";
import { keepOrder } from "./sequence.js";
import type { ElementPart } from "./store.js";
import { el } from "./store.js";
import { startOf, wayBack } from "./way-back.js";

/** A list as it stands beside an element. */
export interface ListPane {
  /** The key of its page in the rail. */
  readonly current: string;
  readonly box: HTMLElement;
  /** The rows of the element `id`; one in several groups has several. */
  readonly rowsOf: (id: string) => readonly HTMLElement[];
  /** The elements of its rows by their UUID, in their order. */
  readonly order: () => readonly string[];
  /** Called each time an element is put beside it. */
  readonly shown?: () => void;
}

/** Reads the list of `route`; undefined when it has nothing to show beside an element. */
export type ReadPane = (route: Route, shown: ElementPart | undefined) => Promise<ListPane | undefined>;

/** An element as a list knows it: by its UUID, or by the name in the address where ReqSeq could not read it. */
export interface Opened {
  readonly id: string;
  readonly version?: string | undefined;
}

/** What a list adds to the pages of the elements opened from it. */
export interface Added {
  /** Below the head: why the element is in the list; `isAlone` on a page without the problems of the element. */
  readonly note: (isAlone?: boolean) => Child;
  /** The title the list shows for it. */
  readonly title?: string | undefined;
  /** What takes the element out of the list; the actions of a page stand out only where they do. */
  readonly settledBy?: "status" | "evidence" | "edit" | "links";
  /** Whether the button of its note stands out as the next thing to do. */
  readonly isLeading?: boolean;
  /** What stands in the top bar in place of `acts`, its buttons. */
  readonly putActs?: (acts: HTMLElement) => HTMLElement;
  /** How a status is set there. */
  readonly inPlace?: StatusInPlace;
  /** What the page does after something else was settled there. */
  readonly done?: Written;
}

/**
 * What the list of `list` adds to the page `route` of the element `e`, as the list was read last (`ReadPane`); nothing
 * when it could not be read.
 */
export type AddToPage = (list: Route, route: Route, e: Opened) => Added | undefined;

const areas = new Map<string, { readonly read: ReadPane; readonly add: AddToPage | undefined }>();

/** The lists whose route starts with `first` stand beside the elements opened from them, and may `add` to their pages. */
export function addListPane(first: string, read: ReadPane, add?: AddToPage): void {
  areas.set(first, { read, add });
}

/** What the list the element `e` was opened from adds to its page `route`; nothing behind another element. */
export function addedTo(route: Route, e: Opened): Added | undefined {
  const list = parseHash(wayBack(route) ?? "");
  return areas.get(list.parts[0] ?? "")?.add?.(list, route, e);
}

/** Where a list and an element no longer fit beside each other; `beside.css` has the same width. */
export const narrow = window.matchMedia("(max-width: 1000px)");

/** The route of the list that stands beside the element of `route`, if one does. */
export function listBeside(route: Route): Route | undefined {
  const start = startOf(wayBack(route));
  const list = start === null ? undefined : parseHash(start);
  return list !== undefined && areas.has(list.parts[0] ?? "") ? list : undefined;
}

/** The pages of elements in the order they began to be drawn, and the one that was put on the page last. */
const begun = new WeakMap<Route, number>();
let count = 0;
let drawn = 0;

/**
 * Whether the page drawn for `route` is still wanted: the person is there, and none that began later, as after a change
 * of the workspace, stands there already.
 */
export const isWanted = (route: Route): boolean => isCurrent(route) && (begun.get(route) ?? count) >= drawn;

/** The list shown last and its route, which tells whether the next one is the same list drawn anew. */
let placed: { readonly hash: string; readonly box: HTMLElement } | undefined;

const scrollerOf = (box: HTMLElement): HTMLElement | null => box.querySelector<HTMLElement>(".lscroll");

/**
 * Reads the list that stands beside the element of `route`, before its page is made: the way to the previous and the
 * next element comes from it. A list that cannot be read leaves the element alone; its own page says why.
 */
export async function readBeside(route: Route): Promise<ListPane | undefined> {
  count += 1;
  begun.set(route, count);
  const list = listBeside(route);
  if (list === undefined) {
    return undefined;
  }
  const pane = await areas
    .get(list.parts[0] ?? "")
    ?.read(list, el(route.parts[1]))
    .catch(() => undefined);
  if (pane !== undefined) {
    keepOrder(list.hash, pane.order());
  }
  return pane;
}

/** Where the person had scrolled the list `hash`, if it is the one on the page: drawn anew, as after a decision, it stays there. */
const scrolledTo = (root: HTMLElement, hash: string | undefined): number | undefined =>
  placed !== undefined && placed.hash === hash && root.contains(placed.box)
    ? scrollerOf(placed.box)?.scrollTop
    : undefined;

/** Makes `pane` the list on the page, scrolled to `top`, with the rows of the element `id` marked. */
function settle(pane: ListPane, hash: string, id: string | undefined, top: number | undefined): void {
  placed = { hash, box: pane.box };
  const scroller = scrollerOf(pane.box);
  if (scroller !== null && top !== undefined) {
    scroller.scrollTop = top;
  }
  keepTab(pane.box);
  mark(pane, id);
  pane.shown?.();
}

/** The element the address names: its UUID, or the name there where the store does not have it. */
export const openedId = (route: Route): string => el(route.parts[1])?.id ?? route.parts[1] ?? "";

/** The rows that are marked as the element shown. */
let marked: readonly HTMLElement[] = [];

/** Marks the rows of the element `id` and brings the first into sight. */
function mark(pane: ListPane, id: string | undefined): void {
  for (const row of marked) {
    row.removeAttribute("aria-current");
  }
  marked = id === undefined ? [] : pane.rowsOf(id);
  for (const row of marked) {
    row.setAttribute("aria-current", "true");
  }
  marked[0]?.scrollIntoView({ block: "nearest", behavior: "instant" });
}

/** Whether the browser follows a link on `event` in this window, not in a new tab or as a download. */
const isPlain = ({ button, metaKey, ctrlKey, shiftKey, altKey }: MouseEvent): boolean =>
  button === 0 && !(metaKey || ctrlKey || shiftKey || altKey);

/** The lists that keep the page of the element a person is on, such as its evidence, for the next one. */
const keeping = new WeakSet<HTMLElement>();

/** A click on a row opens the element on the same page as the one shown, where it has that page. */
function keepTab(box: HTMLElement): void {
  if (keeping.has(box)) {
    return;
  }
  keeping.add(box);
  box.addEventListener("click", (event) => {
    const row = event.target instanceof Element ? event.target.closest("a.it") : null;
    const shown = parseHash(location.hash);
    const [current = ""] = shown.parts;
    const to = row === null ? undefined : parseHash(row.getAttribute("href") ?? "");
    const e = el(to?.parts[1]);
    if (event.defaultPrevented || !isPlain(event) || to === undefined || e === undefined || current === "e") {
      return;
    }
    if (listBeside(shown) !== undefined && hasTab(current, e.type)) {
      event.preventDefault();
      location.hash = tabHref(current, e, wayBack(to));
    }
  });
}

/**
 * Puts `aside` to the right of the page shown in `root`, in place of what stands there; without one, what stands there
 * goes. It takes the room of the list (`beside.css`), and goes with the page.
 */
export function putAside(root: ParentNode, aside?: HTMLElement): void {
  root.querySelector(".epanel + .side")?.remove();
  if (aside !== undefined) {
    root.querySelector(".epanel")?.after(aside);
  }
}

/**
 * Puts `page`, a page of the element `id`, into the frame, beside `pane` when its list could be read; resolves with
 * whether it did. A list that is on the page already stays, and only the element changes. The title of `travels`
 * moves from its place on the page before (`motion.ts`).
 */
export async function showBeside(
  root: HTMLElement,
  route: Route,
  pane: ListPane | undefined,
  page: HTMLElement,
  id: string | undefined,
  travels?: string,
): Promise<boolean> {
  const shown = root.querySelector<HTMLElement>(".epanel");
  const hash = listBeside(route)?.hash;
  const top = scrolledTo(root, hash);
  if (shown !== null && pane !== undefined && root.contains(pane.box)) {
    putAside(root);
    shown.replaceChildren(page);
    leadNewBack(root);
  } else {
    const rail = drawRail(pane?.current ?? "");
    const app = frame(rail, [pane?.box, h("div", { class: "epanel" }, page)], {
      look: pane === undefined ? "el" : "el beside",
    });
    const wanted = (): boolean => isCurrent(route);
    if (!(await swap(root, app, travels === undefined ? undefined : { name: travels, wanted }))) {
      return false;
    }
  }
  drawn = begun.get(route) ?? count;
  if (pane === undefined || hash === undefined) {
    placed = undefined;
  } else {
    settle(pane, hash, id, top);
  }
  return true;
}
