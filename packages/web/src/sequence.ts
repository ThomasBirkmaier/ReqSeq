// The order of the elements in the list a person opened one from, so that its pages offer the previous and the next
// one. A list that stands beside the element says it (`keepOrder`). Of every other list it is taken from its links at
// the click that opens an element, by the way back these links carry (`?from=`), without the list doing anything;
// where a page shows the heads of several queues, each marks its own rows (`data-walk`). That one is lost when the page
// is loaded again.
import { parseHash } from "./router.js";
import type { ElementPart } from "./store.js";
import { el } from "./store.js";
import { wayBack } from "./way-back.js";

/** How many lists are remembered; the oldest goes first. */
const KEPT = 10;

/** The elements of the links of a list by their UUID, which stays when an ID changes, in its order, by the route the links lead back to. */
const lists = new Map<string, readonly string[]>();

/** Remembers `ids`, the elements of the list of the route `from` by their UUID, in its order. */
export function keepOrder(from: string, ids: Iterable<string>): void {
  lists.delete(from);
  lists.set(from, [...new Set(ids)]);
  for (const oldest of [...lists.keys()].slice(0, -KEPT)) {
    lists.delete(oldest);
  }
}

const ELEMENT = "#/e/";

/** The element and the way back a link of a list names. */
function linkOf(link: Element): { readonly ref: string; readonly from: string } | undefined {
  const href = link.getAttribute("href") ?? "";
  if (!href.startsWith(ELEMENT)) {
    return undefined;
  }
  const route = parseHash(href);
  const from = wayBack(route);
  return from === null || route.parts[1] === undefined ? undefined : { ref: route.parts[1], from };
}

document.addEventListener(
  "click",
  (event) => {
    const link = event.target instanceof Element ? event.target.closest("#main a.it") : null;
    const opened = link === null ? undefined : linkOf(link);
    if (opened === undefined) {
      return;
    }
    const refs: string[] = [];
    const list = link?.closest("[data-walk]") ?? document;
    for (const row of list.querySelectorAll("#main a.it")) {
      const other = linkOf(row);
      if (other?.from === opened.from) {
        refs.push(el(other.ref)?.id ?? other.ref);
      }
    }
    keepOrder(opened.from, refs);
  },
  { capture: true },
);

/** Where an element stands in the list it was opened from. */
export interface Neighbours {
  /** Counted from 1. */
  readonly position: number;
  readonly total: number;
  readonly previous: ElementPart | undefined;
  readonly next: ElementPart | undefined;
}

/** The neighbours of the element `id` in the list of the route `from`; none for a list that is not remembered. */
export function neighboursOf(id: string, from: string | null): Neighbours | undefined {
  // An element that is gone since the list was shown is left out.
  const order = (from === null ? [] : (lists.get(from) ?? [])).flatMap((ref) => el(ref) ?? []);
  const at = order.findIndex((e) => e.id === id);
  return at < 0 || order.length < 2
    ? undefined
    : { position: at + 1, total: order.length, previous: order[at - 1], next: order[at + 1] };
}
