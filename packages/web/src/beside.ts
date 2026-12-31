// An element beside the list it was opened from: the pages of one element stand in the frame of the workspace, and an
// element whose way back began at a list (`way-back.ts`) has that list to its left, which stays as it is while the
// person goes from row to row. An area gives its lists with `addListPane`. A narrow window hides the list and shows
// the way back to it (`beside.css`).
import "./css/beside.css";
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
}

/** Reads the list of `route`; undefined when it has nothing to show beside an element. */
export type ReadPane = (route: Route, shown: ElementPart | undefined) => Promise<ListPane | undefined>;

const areas = new Map<string, ReadPane>();

/** The lists whose route starts with `first` stand beside the elements opened from them. */
export function addListPane(first: string, read: ReadPane): void {
  areas.set(first, read);
}

/** Where a list and an element no longer fit beside each other; `beside.css` has the same width. */
export const narrow = window.matchMedia("(max-width: 1000px)");

/** The route of the list that stands beside the element of `route`, if one does. */
export function listBeside(route: Route): Route | undefined {
  const start = startOf(wayBack(route));
  const list = start === null ? undefined : parseHash(start);
  return list !== undefined && areas.has(list.parts[0] ?? "") ? list : undefined;
}

/**
 * Reads the list that stands beside the element of `route`, before its page is made: the way to the previous and the
 * next element comes from it. A list that cannot be read leaves the element alone; its own page says why.
 */
export async function readBeside(route: Route): Promise<ListPane | undefined> {
  const list = listBeside(route);
  if (list === undefined) {
    return undefined;
  }
  const pane = await areas
    .get(list.parts[0] ?? "")?.(list, el(route.parts[1]))
    .catch(() => undefined);
  if (pane !== undefined) {
    keepOrder(list.hash, pane.order());
  }
  return pane;
}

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
  if (shown !== null && pane !== undefined && root.contains(pane.box)) {
    shown.replaceChildren(page);
    leadNewBack(root);
  } else {
    const rail = drawRail(root, pane?.current ?? "");
    const app = frame(rail, [pane?.box, h("div", { class: "epanel" }, page)], {
      look: pane === undefined ? "el" : "el beside",
    });
    const wanted = (): boolean => isCurrent(route);
    if (!(await swap(root, app, travels === undefined ? undefined : { name: travels, wanted }))) {
      return false;
    }
  }
  if (pane !== undefined) {
    keepTab(pane.box);
    mark(pane, id);
  }
  return true;
}
