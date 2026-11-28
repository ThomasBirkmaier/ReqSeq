// Hints on relations to superseded elements (SR-072 AK2, D-044, D-045). An element is superseded
// when its status is one the metamodel marks `invalid` (D-044); which command or person set that
// status does not matter (`element.supersede`, `element.setStatus` or an edit by hand). Every
// relation of a relation kind of the metamodel whose target is such an element gets one hint
// `relation.target-superseded` (a `warning`: it blocks nothing and changes no status), except the
// successor's own relation with the meaning `succession` (`isSuccession`): it records the
// supersede and is nothing to review (SR-072 AK2, #170), and
// except a relation whose source has an invalid status itself: nobody reviews that source again
// (SR-072 AK2, D-044). Such a source still counts as a successor. The hint names the successors:
// the sources of `succession` relations to the same element; a successor with an invalid status is
// marked as superseded (#2548).
// Relation-valued properties (validity, packages) and inline references are not counted here; a
// superseded variant in a validity is `variant.superseded-in-validity` (SR-040 AK3,
// variants/superseded-validity.ts).
// The successors of a superseded element in its view (SR-072 AK3) are `successors.ts`.
import type { Problem } from "../catalog.js";
import type { MetamodelRelationKind, MetamodelStatus } from "../generated/types.js";
import type { Metamodel } from "../metamodel/index.js";
import { findType, metamodelState } from "../metamodel/index.js";
import type { Workspace } from "../runtime/workspace.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import { workspaceLayoutState } from "../workspace/index.js";
import type { ElementRecord } from "./elements.js";
import type { IncomingIndex } from "./incoming.js";
import { incomingState } from "./incoming.js";
import type { LocatableFinding } from "./locate.js";
import { locateFindings } from "./locate.js";
import { relationKey } from "./relation-keys.js";
import { isRelationTarget, resolveTarget } from "./relations.js";
import type { ShortIds } from "./short-id.js";
import { shortIdState } from "./short-id.js";
import type { ElementStore } from "./store.js";
import { elementStoreState } from "./store.js";
import type { Succession } from "./successors.js";

/** What the hints need: targets are looked up in the store, messages show short IDs (SR-084). */
export interface SupersededContext {
  readonly store: ElementStore;
  readonly metamodel: Metamodel;
  readonly shortIds: ShortIds;
}

/** The statuses the metamodel marks invalid (D-044), by key, in metamodel order. */
export const invalidStatuses = (metamodel: Metamodel): ReadonlyMap<string, MetamodelStatus> =>
  new Map(metamodel.statuses.filter((s) => s.invalid === true).map((s) => [s.key, s]));

/** One relation to a superseded element: item `index` of the list under `kind.key` in `source`. */
interface Hit {
  readonly source: ElementRecord;
  readonly kind: MetamodelRelationKind;
  readonly index: number;
  readonly target: ElementRecord;
  readonly status: MetamodelStatus;
}

/** An element's place in the store; the same element is the same file of the same repository. */
const placeOf = (record: ElementRecord): string => `${record.repository}\0${record.file}`;

/** Only relations to these elements: their UUIDs (a cheap first test) and their places. */
interface TargetFilter {
  readonly ids: ReadonlySet<string>;
  readonly places: ReadonlySet<string>;
}

const filterOf = (targets: readonly ElementRecord[]): TargetFilter => ({
  ids: new Set(targets.map((t) => t.id)),
  places: new Set(targets.map(placeOf)),
});

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Every relation of a relation kind from one of `sources` whose target resolves to one element
 * (`resolveTarget`) with an invalid status, in the order of the sources, then of the keys in the
 * file, then of the items. With `filter`, only relations to these elements. A target that is
 * missing, lies in a missing repository or is ambiguous is another check (SR-089, SR-006, SR-088),
 * as is an item that is no relation target (SR-085).
 */
const hitsOf = (
  context: SupersededContext,
  sources: readonly ElementRecord[],
  filter: TargetFilter | undefined,
): Hit[] => {
  const { store, metamodel } = context;
  const invalid = invalidStatuses(metamodel);
  const hits: Hit[] = [];
  if (invalid.size === 0) {
    return hits;
  }
  const kinds = new Map(metamodel.relations.map((k) => [k.key, k]));
  for (const source of sources) {
    for (const [key, value] of Object.entries(source.data)) {
      const kind = kinds.get(key);
      if (kind === undefined || !Array.isArray(value)) {
        continue;
      }
      value.forEach((item: unknown, index) => {
        // The UUID first: the schema check and the lookup cost too much for each of 200,000
        // relations when a command asks about a few elements (ADR-0008: 200 ms); with the incoming
        // relation index only the sources of relations to the targets come here (ThomasBirkmaier/ReqSeq-archive#272).
        if (filter !== undefined && !(isRecord(item) && filter.ids.has(String(item["id"])))) {
          return;
        }
        if (!isRelationTarget(item)) {
          return;
        }
        const match = resolveTarget(store, source.repository, item);
        if (match.kind !== "found" || (filter !== undefined && !filter.places.has(placeOf(match.element)))) {
          return;
        }
        const status = invalid.get(String(match.element.data["status"]));
        if (status !== undefined) {
          hits.push({ source, kind, index, target: match.element, status });
        }
      });
    }
  }
  return hits;
};

/**
 * How a message names an element: the name of its type (its key when the metamodel does not know
 * it) and its short ID (SR-084).
 */
export const elementLabel = (
  context: Pick<SupersededContext, "metamodel" | "shortIds">,
  record: ElementRecord,
): string =>
  `${findType(context.metamodel, record.type)?.name ?? record.type} ${context.shortIds.of(record)}`;

/**
 * Whether a hit is a successor's own relation to the element it superseded (whatever the successor's
 * status: an obsolete successor is still named): a relation kind with
 * the meaning `succession` (from the metamodel, whatever the kind's key or name) from another
 * element. An element that replaces itself is no successor of itself, as in the view
 * (`successionsOf`). The one rule for both: such a hit names a successor and gives no hint
 * (SR-072 AK2).
 */
const isSuccession = (hit: Hit): boolean =>
  hit.kind.meaning === "succession" && placeOf(hit.source) !== placeOf(hit.target);

/**
 * The successors of each superseded target, by its place: the sources of the `succession` hits
 * among `hits`, each element (place) once, in the order of the hits.
 */
const successorsOf = (hits: readonly Hit[]): ReadonlyMap<string, readonly ElementRecord[]> => {
  const successors = new Map<string, ElementRecord[]>();
  for (const hit of hits) {
    if (isSuccession(hit)) {
      const place = placeOf(hit.target);
      const known = successors.get(place) ?? [];
      if (!known.some((s) => placeOf(s) === placeOf(hit.source))) {
        known.push(hit.source);
      }
      successors.set(place, known);
    }
  }
  return successors;
};

/**
 * How the hint names a successor: like any element, and marked as superseded with its status when
 * that status is invalid itself (#2548), so the reader sees which successor no longer holds without
 * opening it. Every successor is still named (SR-072 AK3).
 */
const successorLabel = (
  context: SupersededContext,
  invalid: ReadonlyMap<string, MetamodelStatus>,
  successor: ElementRecord,
): string => {
  const status = invalid.get(String(successor.data["status"]));
  const label = elementLabel(context, successor);
  return status === undefined ? label : `${label} (superseded, status ${status.name})`;
};

/**
 * The hint of each hit but a successor's own relation (`isSuccession`) and a relation from a source
 * with an invalid status (SR-072 AK2, D-044); it names the target's successors other than the hit's
 * source.
 */
const findingsOf = (
  context: SupersededContext,
  hits: readonly Hit[],
  successors: ReadonlyMap<string, readonly ElementRecord[]>,
): LocatableFinding[] => {
  const invalid = invalidStatuses(context.metamodel);
  return hits
    .filter((hit) => !isSuccession(hit) && !invalid.has(String(hit.source.data["status"])))
    .map(({ source, kind, index, target, status }): LocatableFinding => {
      const others = (successors.get(placeOf(target)) ?? []).filter((s) => placeOf(s) !== placeOf(source));
      const successorText =
        others.length === 0
          ? ""
          : `; ${others.length === 1 ? "successor" : "successors"}: ${others.map((s) => successorLabel(context, invalid, s)).join(", ")}`;
      const problem: Problem = {
        code: "relation.target-superseded",
        severity: "warning",
        message: `Relation ${kind.name} (${kind.key}) from ${elementLabel(context, source)} points to ${elementLabel(context, target)}, which is superseded (status ${status.name})${successorText}`,
        repository: source.repository,
        file: source.file,
        elementId: source.id,
        targetId: target.id,
        targetRepository: target.repository,
        key: kind.key,
      };
      return { element: source, path: [kind.key, index], problem };
    });
};

/**
 * The hints `relation.target-superseded` (SR-072 AK2), one per relation to a superseded element,
 * before their lines are known (`locateFindings` adds them): source repository, file and element,
 * the target's ID, and a message with the relation kind, both elements, the target's status and
 * its successors. With `targets`, only relations to these elements (for a command that has just
 * set their status).
 */
export const supersededTargetFindings = (
  context: SupersededContext,
  targets?: readonly ElementRecord[],
  incoming?: IncomingIndex,
): readonly LocatableFinding[] => {
  const filter = targets === undefined ? undefined : filterOf(targets);
  const sources =
    filter === undefined || incoming === undefined
      ? context.store.elements
      : sourcesFromIndex(context, filter, incoming);
  const hits = hitsOf(context, sources, filter);
  return findingsOf(context, hits, successorsOf(hits));
};

/**
 * The elements of the store with a relation of a relation kind to a UUID of `filter`, in store
 * order, from the incoming relation index of the same store (ThomasBirkmaier/ReqSeq-archive#272): what `hitsOf` then looks at
 * instead of every element. The index holds exactly the items `hitsOf` reads (a mapping with a text
 * `id` in the list under a relation kind's key) when every relation kind's key is a list of
 * relations to it (`relationKey`: keys are unique across properties and relation kinds, ADR-0004);
 * otherwise, and for an index of another store or metamodel, every element.
 */
const sourcesFromIndex = (
  context: SupersededContext,
  filter: TargetFilter,
  incoming: IncomingIndex,
): readonly ElementRecord[] => {
  const { store, metamodel } = context;
  const kinds = new Set(metamodel.relations.map((k) => k.key));
  if (
    incoming.store !== store ||
    incoming.metamodel !== metamodel ||
    [...kinds].some((key) => relationKey(metamodel, key)?.many !== true)
  ) {
    return store.elements;
  }
  const sources = new Set<ElementRecord>();
  for (const id of filter.ids) {
    for (const link of incoming.relationsById.get(id) ?? []) {
      if (kinds.has(link.key)) {
        sources.add(link.source);
      }
    }
  }
  // Store order, as a scan gives the hits: one set lookup per element (about 1 ms at N-036).
  return sources.size === 0 ? [] : store.elements.filter((element) => sources.has(element));
};

/**
 * The hints on the relations of one element (SR-072 AK2), in the order of its keys and items, for
 * a command about one element (`elementView`: `element.create`, `element.update`, `element.get`),
 * like `unknownFindings`, by the rules of the whole workspace: none on a relation with the meaning
 * `succession` when `source` is the target's successor (`isSuccession`, `findingsOf`;
 * #170), and none at all when the status of `source` is invalid (D-044). `source` need not be in the store as
 * it is (a new or just written
 * element): the successors are the sources of `succession` relations in the store to the same
 * targets, with `source` in place of the store's copy of it. They are looked up with `successionsOfTarget`
 * (`successionsFor` on the same store) in the succession index, not by a walk over the store
 * (N-036, ADR-0008: 200 ms to open an element).
 */
export const supersededFindingsOf = (
  context: SupersededContext,
  source: ElementRecord,
  successionsOfTarget: (target: ElementRecord) => readonly Succession[],
): readonly LocatableFinding[] => {
  const own = hitsOf(context, [source], undefined);
  return own.length === 0 ? [] : findingsOf(context, own, successorsFrom(own, successionsOfTarget));
};

/**
 * The successors of each target of `own` by its place: the elements of the store with a
 * `succession` relation to it (`successionsOfTarget`, from the succession index), each once, in
 * store order. Only items that are complete relation targets count, as in `hitsOf`; the index also
 * keeps items without a version, which the view lists as successors (SR-072 AK3). `findingsOf`
 * leaves out the hit's own source, so `source` itself needs no special case.
 */
const successorsFrom = (
  own: readonly Hit[],
  successionsOfTarget: (target: ElementRecord) => readonly Succession[],
): ReadonlyMap<string, readonly ElementRecord[]> =>
  new Map(
    own.map((hit): [string, readonly ElementRecord[]] => {
      const sources = successionsOfTarget(hit.target)
        .filter((s) => isRelationTarget(s.item))
        .map((s): [string, ElementRecord] => [placeOf(s.source), s.source]);
      return [placeOf(hit.target), [...new Map(sources).values()]];
    }),
  );

/**
 * The hints with their lines for the relations to `targets` as the element store holds them now:
 * what `element.supersede` and `element.setStatus` return after a write. Empty when none of them
 * has an invalid status. With the incoming relation index of the store in the workspace's memo (a
 * chain ran, and the save carried it), only the sources of relations to `targets` are looked at;
 * without, every element (about 80 ms at N-036): the save does not build the index, which costs
 * more (0.3 to 0.5 s; ThomasBirkmaier/ReqSeq-archive#272, ADR-0008).
 */
export const supersededTargetProblems = async (
  workspace: Workspace,
  targets: readonly ElementRecord[],
): Promise<readonly Problem[]> => {
  const layout = await workspace.get(workspaceLayoutState);
  const store = await workspace.get(elementStoreState);
  const metamodel = await workspace.get(metamodelState);
  const shortIds = await workspace.get(shortIdState);
  const incoming = workspace.peek(incomingState)?.get(store);
  return locateFindings(layout, supersededTargetFindings({ store, metamodel, shortIds }, targets, incoming));
};

/**
 * Every relation of the workspace to a superseded element, as a hint with repository, file, line,
 * element and target ID (SR-072 AK2), for `workspace.check` (SR-019). One pass over the store, then
 * the files with hints are read again for the lines (`locateFindings`). Kept until the element
 * store or the metamodel is reset.
 */
export const supersededTargetProblemsState = defineWorkspaceState(
  "superseded-targets",
  async (workspace): Promise<readonly Problem[]> => {
    const layout = await workspace.get(workspaceLayoutState);
    const store = await workspace.get(elementStoreState);
    const metamodel = await workspace.get(metamodelState);
    // Nothing against a metamodel that is not valid: its errors are the findings (ThomasBirkmaier/ReqSeq-archive#208, ThomasBirkmaier/ReqSeq-archive#220).
    if (!metamodel.valid) {
      return [];
    }
    const shortIds = await workspace.get(shortIdState);
    return locateFindings(layout, supersededTargetFindings({ store, metamodel, shortIds }));
  },
  { dependsOn: [elementStoreState, metamodelState, shortIdState] },
);
