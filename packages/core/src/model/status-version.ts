// The status version of an element compared with its version (SR-175 AK4, AK8, AK9, AK12, AK15; D-013, D-042).
// `element.setStatus` records it (`status.ts`); this module reads it and gives the two findings about it:
//
// - `element.status-version-invalid` (AK12), a warning on the line of its key: the key holds a value that is
//   empty or no version (normal form and check value, `isVersion`), at any status. A version of a normal form
//   the tool does not compute (`n9:…`) is skipped, not reported (ADR-0005 "Status version").
// - `element.changed-since-status` (AK4), a warning at the element without a line: its status counts
//   (`recordsStatusVersion`; AK9: not the initial or an invalid status, not one its type does not have, not
//   none, not an unknown type), the status version is a version of a known normal form, the element has a
//   version (AK15), and the two differ, compared in the status version's own form (`sameVersion`). The title,
//   relations and properties that do not count are not in the version (AK8). The problem names both versions
//   (`storedVersion`, `currentVersion`, both in the status version's form); the dates are added per call where
//   they are asked (`hints/changed-since-status.ts`), the message names them, never the versions (D-013).
//   It has no hint ID: it cannot be confirmed (AK7); it ends when the status is set, the element is
//   superseded, or its content is changed back (AK6), since then the rule above no longer holds.
//
// Nothing while the metamodel is not valid (AK15, ThomasBirkmaier/ReqSeq-archive#208), as for the other findings.
import type { Problem } from "../catalog.js";
import type { Metamodel } from "../metamodel/index.js";
import { STATUS_VERSION_KEY, findType, metamodelState, recordsStatusVersion } from "../metamodel/index.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import type { VersionForms } from "../version/version.js";
import { formOf, sameVersion } from "../version/version.js";
import { workspaceLayoutState } from "../workspace/index.js";
import { carryProblems } from "./carry.js";
import type { ElementRecord } from "./elements.js";
import { isVersion } from "./is-version.js";
import type { LocatableFinding } from "./locate.js";
import { locateFindings } from "./locate.js";
import type { ShortIds } from "./short-id.js";
import type { ElementStore } from "./store.js";
import { carryStoreUpdate, elementStoreState } from "./store.js";

/** The code of the hint of an element changed since its status was set (SR-175 AK4). */
export const CHANGED_SINCE_STATUS_CODE = "element.changed-since-status";

/** The code of the warning about a status version that is no version (SR-175 AK12). */
export const STATUS_VERSION_INVALID_CODE = "element.status-version-invalid";

/** What the file of an element holds under `status-version`. */
export type StatusVersionRead =
  | { readonly kind: "none" }
  /** Empty, or not a version (normal form and check value); `shown` as the element view shows it (`statusVersionOf`). */
  | { readonly kind: "invalid"; readonly shown: string }
  /** A version of a normal form this tool does not compute: not compared, not reported. */
  | { readonly kind: "unknown-form" }
  | { readonly kind: "version"; readonly value: string };

/**
 * The status version of `record` as its file holds it (SR-175 AK11): a string as written, any other
 * value as its JSON text, so a malformed one (AK12) can be seen; undefined without one, and for an
 * empty value, like an empty property. `element.get` and the HTML export's element page show it (SR-232 AK1).
 */
export const statusVersionOf = (record: ElementRecord): string | undefined => {
  const value = record.data[STATUS_VERSION_KEY];
  const shown =
    typeof value === "string" ? value : value === null || value === undefined ? "" : JSON.stringify(value);
  return shown === "" ? undefined : shown;
};

/** The status version of `record` as its file holds it (see `StatusVersionRead`). */
export const readStatusVersion = (record: ElementRecord): StatusVersionRead => {
  if (!Object.hasOwn(record.data, STATUS_VERSION_KEY)) {
    return { kind: "none" };
  }
  const value = record.data[STATUS_VERSION_KEY];
  if (!isVersion(value)) {
    return { kind: "invalid", shown: statusVersionOf(record) ?? "empty" };
  }
  return formOf(value) === undefined ? { kind: "unknown-form" } : { kind: "version", value };
};

/** The warning of AK12 for `record`, on the line of the key, when its status version is no version. */
export const statusVersionFindings = (record: ElementRecord): LocatableFinding[] => {
  const read = readStatusVersion(record);
  return read.kind === "invalid"
    ? [
        {
          element: record,
          path: [STATUS_VERSION_KEY],
          at: "key",
          problem: {
            code: STATUS_VERSION_INVALID_CODE,
            severity: "warning",
            message: `The status version is no version (normal form and check value): ${read.shown}; setting the status again replaces or removes it`,
            repository: record.repository,
            file: record.file,
            elementId: record.id,
          },
        },
      ]
    : [];
};

/**
 * The status version of `record` when the hint of AK4 applies to it against `forms`, its version now in every
 * normal form; undefined otherwise (see the file comment).
 */
const changedStatusVersion = (
  record: ElementRecord,
  metamodel: Metamodel,
  forms: VersionForms | undefined,
): string | undefined => {
  if (!metamodel.valid || forms === undefined) {
    return undefined;
  }
  const read = readStatusVersion(record);
  const type = findType(metamodel, record.type);
  const status = record.data["status"];
  return read.kind === "version" &&
    type !== undefined &&
    typeof status === "string" &&
    recordsStatusVersion(metamodel, type, status) &&
    !sameVersion(read.value, forms)
    ? read.value
    : undefined;
};

/**
 * The hint of AK4 for `record`, whose version now is `forms` (undefined without one), without dates; undefined
 * when it does not apply. Its `currentVersion` is in the form of the status version (ADR-0005 "Normal form 2").
 */
export const changedSinceStatusProblem = (
  record: ElementRecord,
  metamodel: Metamodel,
  forms: VersionForms | undefined,
  shortIds: ShortIds,
): Problem | undefined => {
  const stored = changedStatusVersion(record, metamodel, forms);
  const form = stored === undefined ? undefined : formOf(stored);
  const status = metamodel.statuses.find((s) => s.key === record.data["status"]);
  if (stored === undefined || form === undefined || forms === undefined || status === undefined) {
    return undefined;
  }
  return {
    code: CHANGED_SINCE_STATUS_CODE,
    severity: "warning",
    // The status by its name in the metamodel, as people read it; the rule above holds only for a status it has.
    message: `${shortIds.of(record)} has changed since its status ${status.name} was set`,
    repository: record.repository,
    file: record.file,
    elementId: record.id,
    storedVersion: stored,
    currentVersion: forms[form],
  };
};

/** The warnings of AK12 of every element of the store, in store order: one pass, no file read (N-036). */
const allStatusVersionFindings = (store: ElementStore): LocatableFinding[] =>
  store.elements.flatMap((record) => statusVersionFindings(record));

/**
 * Every warning of AK12 of the workspace with its line, for `workspace.check` and `hint.list`; none while the
 * metamodel is not valid. Carried over a save or a watcher batch like the status hints.
 */
export const statusVersionProblemsState = defineWorkspaceState(
  "status-version-invalid",
  async (workspace): Promise<readonly Problem[]> => {
    const metamodel = await workspace.get(metamodelState);
    if (!metamodel.valid) {
      return [];
    }
    const [layout, store] = await Promise.all([
      workspace.get(workspaceLayoutState),
      workspace.get(elementStoreState),
    ]);
    return locateFindings(layout, allStatusVersionFindings(store));
  },
  {
    dependsOn: [elementStoreState, metamodelState],
    carry: carryStoreUpdate((value, update, workspace) => {
      const metamodel = workspace.get(metamodelState);
      return carryProblems(workspace, value, update, {
        findingsOf: Promise.resolve(statusVersionFindings),
        skip: metamodel.then((m) => !m.valid),
      });
    }),
  },
);
