// The order of the elements in the list a person opened one from, so that its pages offer the previous and the next
// one. It is taken from the links of the list at the click that opens an element, by the way back these links carry
// (`?from=`), so every list and queue has it without doing anything; where a page shows the heads of several queues,
// each marks its own rows (`data-walk`). It is lost when the page is loaded again.
import { parseHash } from "./router.js";
import type { ElementPart } from "./store.js";
import { el } from "./store.js";

/** How many lists are remembered; the oldest goes first. */
const KEPT = 10;

/** The elements of the links of a list by their UUID, which stays when an ID changes, in its order, by the route the links lead back to. */
const lists = new Map<string, readonly string[]>();

const ELEMENT = "#/e/";

/** The element and the way back a link of a list names. */
function linkOf(link: Element): { readonly ref: string; readonly from: string } | undefined {
  const href = link.getAttribute("href") ?? "";
  if (!href.startsWith(ELEMENT)) {
    return undefined;
  }
  const { parts, params } = parseHash(href);
  const from = params.get("from");
  return from === null || parts[1] === undefined ? undefined : { ref: parts[1], from };
}

document.addEventListener(
  "click",
  (event) => {
    const link = event.target instanceof Element ? event.target.closest("#main a.it") : null;
    const opened = link === null ? undefined : linkOf(link);
    if (opened === undefined) {
      return;
    }
    const refs = new Set<string>();
    const list = link?.closest("[data-walk]") ?? document;
    for (const row of list.querySelectorAll("#main a.it")) {
      const other = linkOf(row);
      if (other?.from === opened.from) {
        refs.add(el(other.ref)?.id ?? other.ref);
      }
    }
    lists.delete(opened.from);
    lists.set(opened.from, [...refs]);
    for (const oldest of [...lists.keys()].slice(0, -KEPT)) {
      lists.delete(oldest);
    }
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
