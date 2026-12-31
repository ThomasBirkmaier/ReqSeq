// The way back of a page (`?from=<route>`). Inside the pages it is one route, which can have a way back of its own: the
// element an element was opened from, and the list that one was opened from. The address keeps both flat, the page
// before as `from` and the list the way began at as `list`, so it stays as short however many links a person follows.
import type { Route } from "./router.js";
import { parseHash } from "./router.js";

/** The first parts of the routes that show one element; every other page can be the start of a way. */
const elementPages = new Set<string>(["e"]);

/** The routes whose first part is `first` show one element. */
export function addElementPage(first: string): void {
  elementPages.add(first);
}

const isElementPage = (route: Route): boolean => elementPages.has(route.parts[0] ?? "");

/** `href` with the parameter `name`; encoded one way everywhere, so that links to one page are the same text. */
const withParam = (href: string, name: string, value: string): string =>
  `${href}${href.includes("?") ? "&" : "?"}${name}=${encodeURIComponent(value)}`;

/** The way back of `route`, with the way back of that page; null for a page that was opened without one. */
export function wayBack({ params }: Pick<Route, "params">): string | null {
  const from = params.get("from");
  const list = params.get("list");
  return from === null || list === null || !isElementPage(parseHash(from))
    ? (from ?? list)
    : withParam(from, "from", list);
}

/** The page the way `way` began at, when it is none of an element: a list, a queue, the changes. */
export function startOf(way: string | null): string | null {
  const seen = new Set<string>();
  for (let at = way; at !== null && !seen.has(at); at = wayBack(parseHash(at))) {
    if (!isElementPage(parseHash(at))) {
      return at;
    }
    seen.add(at);
  }
  return null;
}

/** The parameters of `route` besides its way back. */
export const ownParams = ({ params }: Pick<Route, "params">): Readonly<Record<string, string>> =>
  Object.fromEntries([...params].filter(([key]) => key !== "from" && key !== "list"));

/** `href` with the way back `way`, a route as `wayBack` gives it or the hash of a page. */
export function leadingBack(href: string, way: string | null): string {
  if (way === null) {
    return href;
  }
  const back = parseHash(way);
  if (!isElementPage(back)) {
    return withParam(href, "from", way);
  }
  const start = startOf(way);
  const own = new URLSearchParams(ownParams(back)).toString();
  const from = withParam(
    href,
    "from",
    `/${back.parts.map(encodeURIComponent).join("/")}${own === "" ? "" : `?${own}`}`,
  );
  return start === null ? from : withParam(from, "list", start);
}
