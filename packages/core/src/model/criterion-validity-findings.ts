// The check of the own validities of acceptance criteria (SR-261 AK4, D-020, D-012): when the
// workspace is checked, a validity a write would refuse (AK7), or one in another form than a list of
// entries with an ID under exactly one of `only-in` and `not-in`, is an error at the file and the
// criterion, also at a criterion without criterion key. Until it is fixed the criterion holds wherever
// the requirement holds (`criterionEntryTargetFor`, `criterion-entries.ts`).
//
// - Which items: every item of the acceptance criteria that names `only-in` or `not-in`
//   (`criterionValidityItems`), of an element whose type has the property (another one is SR-016's),
//   whatever its status: an error is reported like a missing target (SR-089), not as a hint.
// - `element.criterion-validity-invalid` (error), one per item for the form of the item, else one per
//   entry: an item that is no criterion mapping (another key, no text); both keys; a value that is no
//   list or an empty list; a validity on an element whose type has no property with the meaning
//   `validity`; an entry that is no mapping with a UUID as `id` and `repository` absent or text; an
//   entry whose UUID several files share (SR-088: it names not exactly one variant, AK7) or that names
//   an element of a type without the meaning `variant`.
// - `relation.missing-target` (error, SR-089 AK1): an entry whose target is missing. One in a
//   repository that is not on this machine, or that the workspace file does not list, is not
//   accessible and no error (SR-006 AK2, SR-089 AK2).
// - Each problem has `key` (the acceptance criteria), `criteria` (the criterion: number, key where it
//   has one in its form, text), and `targetId` for an entry with a UUID. The line is the entry's, the
//   list's or the criterion's.
// - `criterionValidityProblemsState` for `workspace.check`, carried over a store change for the
//   changed files and the sources whose entries name a changed UUID (`criterionEntrySourcesOf`), what
//   ever its type, since a file that takes a variant's UUID changes what the entry names. The view
//   of one element (`elementView`) gives the same findings.
import type { Problem } from "../catalog.js";
import type { DataExportCriterionName } from "../generated/types.js";
import { findType, metamodelState } from "../metamodel/index.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import { workspaceLayoutState } from "../workspace/index.js";
import { acceptanceCriteriaKeyOf } from "./acceptance-criteria.js";
import { carryProblems } from "./carry.js";
import type { CriterionEntryContext } from "./criterion-entries.js";
import {
  criterionEntryIndexOf,
  criterionEntrySourcesOf,
  criterionEntryState,
  criterionValidityItems,
  typeHoldsValidity,
} from "./criterion-entries.js";
import type { CriterionValidityKind } from "./criterion-items.js";
import { CRITERION_VALIDITY_KINDS, isCriterionKey, isCriterionMapping } from "./criterion-items.js";
import type { ElementRecord } from "./elements.js";
import type { LocatableFinding } from "./locate.js";
import { locateFindings } from "./locate.js";
import { isUuid } from "./uuid.js";
import { carryStoreUpdate, elementStoreState } from "./store.js";

/**
 * What the check reads: where entries point. Messages name elements by UUID, not by short ID, so a
 * finding depends on no other element than the targets of its entries (the carry).
 */
export type CriterionValidityContext = CriterionEntryContext;

const CODE = "element.criterion-validity-invalid";

/** The criterion at `index` as a problem names it (SR-205 AK2): number, key in its form, text. */
const criterionName = (item: Readonly<Record<string, unknown>>, index: number): DataExportCriterionName => {
  const { key, text } = item;
  return {
    criterion: index + 1,
    ...(isCriterionKey(key) ? { key } : {}),
    ...(typeof text === "string" ? { text } : {}),
  };
};

/** How a message names the criterion: `Acceptance criterion 2 (ktwo)`. */
const criterionLabel = (name: DataExportCriterionName): string =>
  `Acceptance criterion ${String(name.criterion)}${name.key === undefined ? "" : ` (${name.key})`}`;

/** The findings of one element, in criterion order (see the file comment). */
export const criterionValidityFindings = (
  element: ElementRecord,
  context: CriterionValidityContext,
): readonly LocatableFinding[] => {
  const { metamodel } = context;
  const key = acceptanceCriteriaKeyOf(metamodel);
  const type = findType(metamodel, element.type);
  if (key === undefined || type?.properties.includes(key) !== true) {
    return [];
  }
  const items = criterionValidityItems(key, element);
  if (items.length === 0) {
    return [];
  }
  const holdsValidity = typeHoldsValidity(metamodel, element.type);
  const found: LocatableFinding[] = [];
  for (const { index, item } of items) {
    const name = criterionName(item, index);
    const label = criterionLabel(name);
    const base = { repository: element.repository, file: element.file, elementId: element.id, key };
    const invalid = (path: readonly (string | number)[], message: string, targetId?: string): void => {
      found.push({
        element,
        path,
        problem: {
          code: CODE,
          severity: "error",
          message: `${label}: ${message}`,
          ...base,
          ...(targetId === undefined ? {} : { targetId }),
          criteria: [name],
        },
      });
    };
    const kinds = CRITERION_VALIDITY_KINDS.filter((kind) => Object.hasOwn(item, kind));
    if (!isCriterionMapping(item)) {
      invalid(
        [key, index],
        "a criterion with a validity of its own holds a text and only the keys key, text, only-in and not-in",
      );
      continue;
    }
    // At least one: the item names a validity (`criterionValidityItems`).
    if (kinds.length > 1) {
      invalid(
        [key, index],
        "only-in and not-in are both given; a criterion holds only in, or not in, its variants",
      );
      continue;
    }
    const [kind] = kinds as [CriterionValidityKind];
    const list: unknown = (item as Readonly<Record<string, unknown>>)[kind];
    if (!Array.isArray(list) || list.length === 0) {
      invalid(
        [key, index, kind],
        `${kind} is ${Array.isArray(list) ? "an empty list" : "no list"}; it names at least one variant`,
      );
      continue;
    }
    if (!holdsValidity) {
      invalid(
        [key, index, kind],
        `${kind} cannot hold here: the type ${type.name} has no property with the meaning validity`,
      );
      continue;
    }
    (list as unknown[]).forEach((entry, at) => {
      const path = [key, index, kind, at];
      const state = criterionEntryState(context, element, entry);
      const position = `${kind} entry ${String(at + 1)}`;
      switch (state.kind) {
        case "form":
          invalid(path, `${position} is no entry with a UUID as id and a repository as text or none`);
          return;
        case "ambiguous":
          invalid(
            path,
            `${position} names ${(entry as { id: string }).id}, which ${String(state.elements.length)} files share in repository ${state.repository}; it names not exactly one variant`,
            (entry as { id: string }).id,
          );
          return;
        case "not-a-variant":
          invalid(
            path,
            `${position} names ${state.element.id}, of the type ${state.element.type}, which is no variant (the type has no meaning variant)`,
            state.element.id,
          );
          return;
        case "missing": {
          const id = (entry as { id: string }).id;
          found.push({
            element,
            path,
            problem: {
              code: "relation.missing-target",
              severity: "error",
              message: `${label}: ${position} points to ${id}, which is not in repository ${state.repository}`,
              ...base,
              targetId: id,
              criteria: [name],
            },
          });
          return;
        }
        case "variant":
        case "inaccessible":
        case "unknown-repository":
          // A variant, or one that is not accessible here (SR-089 AK2).
          return;
      }
    });
  }
  return found;
};

/** The findings of every source of the criterion entry index, in store order: no file read (N-036). */
const allCriterionValidityFindings = (context: CriterionValidityContext): readonly LocatableFinding[] => {
  const out: LocatableFinding[] = [];
  for (const element of criterionEntryIndexOf(context.store, context.metamodel).sources) {
    for (const finding of criterionValidityFindings(element, context)) {
      out.push(finding);
    }
  }
  return out;
};

/** A UUID as the index keys it, or none for another value (`isUuid` in any case). */
const uuidsOf = (ids: Iterable<string>): string[] =>
  [...ids].filter((id) => isUuid(id.toLowerCase())).map((id) => id.toLowerCase());

/**
 * Every finding of SR-261 AK4 with repository, file and line, for `workspace.check` (SR-019). Nothing
 * against a metamodel that is not valid or without the meaning `acceptance-criteria`. Carried over a
 * save or a watcher batch (ThomasBirkmaier/ReqSeq-archive#184) for the changed files and the sources
 * whose entries name a changed UUID (see the file comment).
 */
export const criterionValidityProblemsState = defineWorkspaceState(
  "criterion-validity",
  async (workspace): Promise<readonly Problem[]> => {
    const metamodel = await workspace.get(metamodelState);
    if (!metamodel.valid || acceptanceCriteriaKeyOf(metamodel) === undefined) {
      return [];
    }
    const layout = await workspace.get(workspaceLayoutState);
    const store = await workspace.get(elementStoreState);
    return locateFindings(layout, allCriterionValidityFindings({ layout, store, metamodel }));
  },
  {
    dependsOn: [elementStoreState, metamodelState],
    carry: carryStoreUpdate((value, update, workspace) => {
      const metamodel = workspace.get(metamodelState);
      const context = Promise.all([metamodel, workspace.get(workspaceLayoutState)]).then(([m, layout]) => ({
        metamodel: m,
        layout,
        store: update.to,
      }));
      return carryProblems(workspace, value, update, {
        findingsOf: context.then((c) => (element) => criterionValidityFindings(element, c)),
        again: metamodel.then((m) =>
          criterionEntrySourcesOf(criterionEntryIndexOf(update.to, m), uuidsOf(update.ids)),
        ),
        skip: metamodel.then((m) => !m.valid || acceptanceCriteriaKeyOf(m) === undefined),
      });
    }),
  },
);
