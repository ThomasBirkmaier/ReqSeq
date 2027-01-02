// The pages of one element: the element page (`#/e/<ref>`) and the pages other areas add for the same element,
// such as its evidence or its trace graph. Each is a tab below the title (`element-head.ts` draws what they share),
// and every tab keeps the way back the element page was opened with (`way-back.ts`). An area adds a tab with `addElementTab`.
import "./css/sub.css";
import type { DataExportElement } from "@reqseq/core";
import { h } from "./dom.js";
import type { ElementPart } from "./store.js";
import { el, refOf } from "./store.js";
import { queueOf } from "./queues.js";
import { itemsOf } from "./todo-items.js";
import type { Route } from "./router.js";
import { HOME, hashOf, parseHash } from "./router.js";
import { addElementPage, leadingBack } from "./way-back.js";

/** What the tabs and the way back need of an element. */
export interface ElementHead {
  readonly identifier?: string;
  readonly shortId: string;
  readonly type?: string;
  readonly verification?: DataExportElement["verification"];
  readonly problems?: DataExportElement["problems"];
}

export interface ElementTab {
  /** The first part of the tab's route: `#/<route>/<ref>`. */
  readonly route: string;
  readonly name: string;
  /** Tabs stand in this order; the element page is 0. */
  readonly order: number;
  /** Whether the tab is there for an element of `type`; default every element. */
  readonly applies?: (type: string | undefined) => boolean;
  /** A number beside its name, and what it says in words. */
  readonly count?: (e: ElementHead) => { readonly text: string; readonly words: string } | undefined;
}

const tabs: ElementTab[] = [
  {
    route: "e",
    name: "Element",
    order: 0,
    count: ({ problems }) => {
      const count = itemsOf(problems).length;
      const text = `${String(count)} to do`;
      return count === 0 ? undefined : { text, words: text };
    },
  },
];

export function addElementTab(tab: ElementTab): void {
  addElementPage(tab.route);
  tabs.push(tab);
  tabs.sort((a, b) => a.order - b.order);
}

const applies = (tab: ElementTab, type: string | undefined): boolean => tab.applies?.(type) ?? true;

/** Whether an element of `type` has the page `route`. */
export const hasTab = (route: string, type: string | undefined): boolean =>
  tabs.some((tab) => tab.route === route && applies(tab, type));

/** The route of the tab `route` of the element `e`, with the way back `from` (`way-back.ts`). */
export const tabHref = (
  route: string,
  e: Pick<ElementPart, "identifier" | "shortId">,
  from: string | null,
  params: Readonly<Record<string, string>> = {},
): string => {
  const text = new URLSearchParams(params).toString();
  return leadingBack(`${hashOf(route, refOf(e))}${text === "" ? "" : `?${text}`}`, from);
};

/** The tabs of the element `e`; `current` is the route of the page shown. */
export function elementTabs(e: ElementHead, current: string, from: string | null): HTMLElement | null {
  const shown = tabs.filter((tab) => applies(tab, e.type));
  if (shown.length < 2) {
    return null;
  }
  return h(
    "nav",
    { class: "etabs", "aria-label": "Pages of this element" },
    shown.map((tab) => {
      const count = tab.count?.(e);
      return h(
        "a",
        { href: tabHref(tab.route, e, from), "aria-current": tab.route === current ? "page" : null },
        tab.name,
        count === undefined
          ? null
          : [
              h("span", { class: "tc num", "aria-hidden": "true" }, count.text),
              h("span", { class: "sr" }, count.words),
            ],
      );
    }),
  );
}

/** The name of a page as the way back to it names it, by the first part of its route. */
const places = new Map<string, (route: Route) => string | undefined>([
  ["q", (route) => (route.parts[1] === undefined ? undefined : queueOf(route.parts[1])?.title())],
]);

/** Names the pages whose route starts with `first` for the way back to them ("Back to <name>"). */
export function addPlace(first: string, name: (route: Route) => string | undefined): void {
  places.set(first, name);
}

/**
 * The way back to the page `from` (an encoded route): its name as its area gives it, else the element its
 * route names (the element page and its tabs), else the overview.
 */
export function backOf(from: string | null): { readonly href: string; readonly title: string } {
  const route = parseHash(from ?? HOME);
  const [area, part] = route.parts;
  const e = part === undefined ? undefined : el(part);
  const title =
    (area === undefined ? undefined : places.get(area)?.(route)) ??
    (e === undefined ? undefined : (e.identifier ?? e.title ?? part)) ??
    (area === "e" ? part : undefined) ??
    "Overview";
  return { href: `#${route.hash}`, title };
}
