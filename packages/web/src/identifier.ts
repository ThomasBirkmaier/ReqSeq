// What a new identifier takes. It is unique per type (D-017), but ReqSeq stores a second one and warns (SR-088 AK4), so a
// page asks and does not refuse; and the routes name an element by it.
import { askFirst } from "./leaving.js";
import { typeName } from "./meaning.js";
import { hashOf, parseHash } from "./router.js";
import type { ElementPart } from "./store.js";
import { el, namedBy, refOf, store } from "./store.js";

/** The other element of `type` that has the identifier `typed` for the element `id`; none while that is its own. */
export const sameIdentifier = (
  id: string | undefined,
  type: string,
  typed: string,
): ElementPart | undefined =>
  typed === el(id)?.identifier
    ? undefined
    : namedBy(typed).find(
        (e) => e.id !== id && e.type === type && e.identifier?.toLowerCase() === typed.toLowerCase(),
      );

/** Asks whether to use the identifier of `other` a second time; resolves true to go on. */
export const askSameIdentifier = (other: ElementPart, go: string): Promise<boolean> =>
  askFirst({
    title: "Use the same ID twice?",
    text: `${typeName(store.mm, other.type)} “${other.title ?? other.shortId}” already has the ID ${other.identifier ?? ""}. With two, the ID no longer finds either of them.`,
    stay: "Change the ID",
    go,
  });

/** `route`, with the element `id` named as it is `saved` where the route names it by an ID that changed. */
export function renamedIn(
  route: string,
  id: string | undefined,
  saved: { readonly identifier?: string; readonly shortId: string },
): string {
  const { parts } = parseHash(route);
  // The route of a queue names the queue before its element.
  const at = parts[0] === "q" ? 2 : 1;
  const before = id === undefined ? undefined : el(id);
  if (before === undefined || refOf(before) === refOf(saved) || el(parts[at])?.id !== id) {
    return route;
  }
  const query = route.indexOf("?");
  const path = hashOf(...parts.slice(0, at), refOf(saved), ...parts.slice(at + 1));
  return `${route.startsWith("#") ? path : path.slice(1)}${query === -1 ? "" : route.slice(query)}`;
}
