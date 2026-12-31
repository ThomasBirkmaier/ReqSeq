// What people read for an element another one names.
import { el, shownId } from "../store.js";

/** The ID of the element, else its title; `other` for one the workspace does not know. */
export function elementName(ref: string, other: string): string {
  const known = el(ref);
  return shownId(known) || (known === undefined ? other : `“${known.title ?? known.shortId}”`);
}
