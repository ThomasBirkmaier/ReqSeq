// What a picker of relation targets says and offers before anything is typed: its placeholder, which names the
// target types, and the possible targets with how many more there are. Pure, so it is tested without a page.
import type { Metamodel } from "./meaning.js";
import { typeName } from "./meaning.js";

/** The placeholder when the target types are not known, or too many to name. */
export const ANY_PLACEHOLDER = "Search by ID or words";

/** The most target types a placeholder names; more get the general one. */
const NAMED = 3;

/** The placeholder of a search field for elements of `types`: "Search Need or Requirement by ID or words". */
export function placeholderOf(mm: Metamodel, types: readonly string[] | undefined): string {
  if (types === undefined || types.length === 0 || types.length > NAMED) {
    return ANY_PLACEHOLDER;
  }
  const names = types.map((t) => typeName(mm, t));
  const last = names.at(-1) ?? "";
  const joined = names.length === 1 ? last : `${names.slice(0, -1).join(", ")} or ${last}`;
  return `Search ${joined} by ID or words`;
}

/** The line below the possible targets when the list does not show them all. */
export const moreLine = (more: number): string => (more > 0 ? `${String(more)} more — search to narrow` : "");

/**
 * The first `limit` of the possible targets in `page` (the first elements of the selection, in its order) that are
 * not `taken`, and how many more the selection of `total` elements holds. A taken element counts when its type is
 * one of `types` (every type when absent), since only those are in the selection.
 */
export function possibleTargets<T extends { readonly id: string }>(
  page: readonly T[],
  total: number,
  taken: readonly string[],
  typeOf: (id: string) => string | undefined,
  types: readonly string[] | undefined,
  limit: number,
): { readonly targets: T[]; readonly more: number } {
  const skip = new Set(taken);
  const targets = page.filter((t) => !skip.has(t.id)).slice(0, limit);
  const inSelection = [...skip].filter((id) => {
    const type = typeOf(id);
    return types === undefined || (type !== undefined && types.includes(type));
  }).length;
  return { targets, more: Math.max(0, total - inSelection - targets.length) };
}
