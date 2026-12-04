// The elements directly affected by a change of an element (SR-024, D-013): every element whose file
// holds a relation or an inline reference to it, as the incoming relation index gives them
// (`incomingTo`: any relation kind, any relation-valued property such as validity or packages, and
// inline references; ADR-0004). The element itself is never one of them: a relation of the element
// to itself changes with it. The entries of criterion validities that name it count too (SR-261 AK5),
// from the criterion entry index: every entry with a text `id` under `only-in` or `not-in`, also one
// of a validity the workspace check reports as faulty (SR-261 AK4), since the file still points at
// the element; the hints read only the entries of a validity in its form. `element.update` counts them when a save changes the version (AK2);
// `trace.affected` starts its walk with them (`trace/affected.ts`, AK1).
//
// Files that share the element's UUID in its repository (SR-088): the index cannot tell which of
// them a link means, so every one of them gets the links, and a twin that points at the UUID is
// affected too (a change may concern it; SR-088 reports the duplicate on its own).
import type { ElementRecord } from "./elements.js";
import type { CriterionEntryIndex } from "./criterion-entries.js";
import type { IncomingIndex, IncomingLink, IncomingRelation } from "./incoming.js";
import { incomingTo } from "./incoming.js";

/**
 * The entries of the own validities of acceptance criteria of other elements that name `element`
 * (SR-261 AK5): each like an incoming relation under the key of the acceptance criteria, `index` the
 * criterion's, in store order of the sources, then criterion and entry order. Not in the incoming
 * index: in every other output such an entry is no relation of the requirement.
 */
const criterionLinks = (criteria: CriterionEntryIndex, element: ElementRecord): IncomingLink[] =>
  (criteria.byTarget.get(element.id) ?? []).flatMap((entry): IncomingLink[] => {
    const { repository } = entry.item as { readonly repository?: unknown };
    const into = repository === undefined ? entry.source.repository : repository;
    return entry.source === element || into !== element.repository
      ? []
      : [
          {
            kind: "relation",
            source: entry.source,
            key: entry.path[0],
            index: entry.criterion,
            item: entry.item as IncomingRelation["item"],
            repository: element.repository,
          },
        ];
  });

/**
 * The relations and inline references of other elements that point at `element` (its repository
 * and UUID), in the order of `incomingTo`: relations first, then references; then, with `criteria`,
 * the entries of criterion validities that name it (SR-261 AK5).
 */
export const directLinks = (
  index: IncomingIndex,
  element: ElementRecord,
  criteria?: CriterionEntryIndex,
): IncomingLink[] => [
  ...incomingTo(index, element.repository, element.id).filter((link) => link.source !== element),
  ...(criteria === undefined ? [] : criterionLinks(criteria, element)),
];

/** The elements `directLinks` names, each once, in the order of their first link (SR-024 AK2). */
export const directlyAffected = (
  index: IncomingIndex,
  element: ElementRecord,
  criteria?: CriterionEntryIndex,
): ElementRecord[] => [...new Set(directLinks(index, element, criteria).map((link) => link.source))];

/** The number of elements `directLinks` names, each once (SR-024 AK2). */
export const directlyAffectedCount = (
  index: IncomingIndex,
  element: ElementRecord,
  criteria?: CriterionEntryIndex,
): number => directlyAffected(index, element, criteria).length;
