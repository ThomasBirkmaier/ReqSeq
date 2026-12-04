// Setting the status of elements (SR-017, D-030, ADR-0002 rule 6). The statuses the tool offers are
// the ones of the metamodel, in metamodel order (`metamodel.get` lists them); `element.setStatus`
// takes only those. The value always comes from the caller: the tool never picks or computes one.
// Only the `status` line of each file is rewritten (ADR-0007); UUID, type and file name stay.
// A type may restrict the statuses (ThomasBirkmaier/ReqSeq-archive#306): then only the type's statuses are taken, and an element
// of a type without status gets none. `status: null` removes the status line (ThomasBirkmaier/ReqSeq-archive#343), only where the
// type's status is optional: a type without status, or one whose statuses are all marked invalid
// (ThomasBirkmaier/ReqSeq-archive#344, option 1), so a leftover status can be cleared and a retired element made current again.
// A required property without a value blocks no status (D-030, SR-243): the status is set, and the
// output names each such property of each element as its hint (SR-243).
// The status version (SR-175, ADR-0004) is written with the status: the current version of the
// element when the status counts (`recordsStatusVersion`), else removed; see `setElementStatus`.
import type { Problem } from "../catalog.js";
import { CommandError } from "../catalog.js";
import type { FrontmatterEdit } from "../files/index.js";
import type { MetamodelEffectiveType } from "../generated/types.js";
import type { Metamodel } from "../metamodel/index.js";
import {
  STATUS_VERSION_KEY,
  findNamed,
  hasWorkingStatus,
  listNamed,
  metamodelState,
  recordsStatusVersion,
  typeStatuses,
} from "../metamodel/index.js";
import { editElementFile } from "../files/index.js";
import type { Workspace } from "../runtime/workspace.js";
import { NORMAL_FORM, sameVersion } from "../version/version.js";
import type { VersionForms } from "../version/version.js";
import type { RepositoryLocation, WorkspaceLayout } from "../workspace/index.js";
import { workspaceLayoutState } from "../workspace/index.js";
import type { ElementRecord } from "./elements.js";
import { STRUCTURAL_KEYS } from "./elements.js";
import type { ImageMemo } from "./images.js";
import { embeddedImages, imageMemo } from "./images.js";
import { isKnownVersion } from "./is-version.js";
import { locateIn } from "./locate.js";
import { requiredFindings } from "./required.js";
import { resolveListRef } from "./resolve.js";
import { shortIdState } from "./short-id.js";
import { elementStoreState, ignoredBy } from "./store.js";
import { invalidStatuses, supersededTargetProblems } from "./superseded.js";
import type { ElementFileWrite, ReadElement } from "./write.js";
import { assertElementWritable, readUnchanged, workspacePath, writeElementFiles } from "./write.js";
import { elementVersions, versionOrRangeError } from "./view.js";

export interface SetStatusInput {
  readonly refs: readonly string[];
  /** A status key or display name; `null` removes the status line (ThomasBirkmaier/ReqSeq-archive#343). */
  readonly status: string | null;
}

/** What `element.setStatus` returns. */
export interface SetStatusResult {
  /**
   * Written files relative to the workspace root, `/` as separator: a file whose status or status
   * version changed (SR-175 AK2, AK3); any other is not written.
   */
  readonly files: readonly string[];
  /** The written files whose status line changed; the others changed only their status version. */
  readonly statusChanged: readonly string[];
  /** The written files whose status version was written (`recorded`) or removed (`removed`), SR-175. */
  readonly statusVersions: { readonly recorded: readonly string[]; readonly removed: readonly string[] };
  /**
   * For each element, in the order of `refs`, the warning that no status version was recorded
   * because its version cannot be computed (`file.faulty`, SR-175 AK13), and
   * the hint on each required property without a value (`element.missing-required`, SR-243); then,
   * with a status the metamodel marks invalid, the hints on relations to these elements (SR-072 AK2).
   */
  readonly problems: readonly Problem[];
}

/**
 * The status values the tool offers when a status is set (SR-017): the keys of the metamodel's
 * statuses, in metamodel order.
 */
export const statusValues = (metamodel: Metamodel): readonly string[] => metamodel.statuses.map((s) => s.key);

/**
 * The key of the status `given` names: its key, or its display name in any case (ThomasBirkmaier/ReqSeq-archive#309, spec
 * question ThomasBirkmaier/ReqSeq-archive#316); the file always gets the key (SR-012 AK3). Throws `input.invalid` with the
 * statuses as `key (Name)` in the message and their keys as `details.allowed`: `reason:
 * unknown-status` when it names none, `ambiguous-status` (with `details.candidates`) when it names
 * more than one.
 */
export const statusKey = (metamodel: Metamodel, given: string): string => {
  const match = findNamed(metamodel.statuses, given);
  if (match.kind === "found") {
    return match.key;
  }
  const allowed = [...statusValues(metamodel)];
  const list = listNamed(metamodel.statuses);
  throw new CommandError(
    "input.invalid",
    match.kind === "unknown"
      ? `${given} is not a status of the metamodel; the statuses are: ${list}`
      : `${given} names more than one status of the metamodel (${match.keys.join(", ")}); give the key. The statuses are: ${list}`,
    match.kind === "unknown"
      ? { status: given, reason: "unknown-status", allowed }
      : { status: given, reason: "ambiguous-status", allowed, candidates: [...match.keys] },
  );
};

/**
 * Refuses `status` (a key of the metamodel) for `ref`, an element of `type`, when the type does not
 * have it (ThomasBirkmaier/ReqSeq-archive#306): `input.invalid` with `reason: type-without-status` for a type without status, else
 * `status-not-allowed` with the type's statuses as `key (Name)` in the message and their keys as
 * `details.allowed`.
 */
const assertTypeHasStatus = (
  metamodel: Metamodel,
  type: MetamodelEffectiveType,
  ref: string,
  status: string,
): void => {
  if (type.statuses.includes(status)) {
    return;
  }
  const details = { ref, type: type.key, status, allowed: [...type.statuses] };
  if (type.statuses.length === 0) {
    throw new CommandError(
      "input.invalid",
      `Type ${type.name} (${type.key}) has no status, so ${ref} cannot get one`,
      { ...details, reason: "type-without-status" },
    );
  }
  throw new CommandError(
    "input.invalid",
    `${status} is not a status of type ${type.name} (${type.key}) of ${ref}; its statuses are: ${listNamed(typeStatuses(metamodel, type))}`,
    { ...details, reason: "status-not-allowed" },
  );
};

/**
 * Refuses to remove the status of `ref`, an element of `type`, when the type requires one (ThomasBirkmaier/ReqSeq-archive#343):
 * when it has a status that is not marked invalid (`hasWorkingStatus`). `input.invalid` with `reason:
 * status-required` and the type's statuses as `key (Name)` in the message and their keys as
 * `details.allowed`.
 */
const assertStatusOptional = (metamodel: Metamodel, type: MetamodelEffectiveType, ref: string): void => {
  if (!hasWorkingStatus(metamodel, type)) {
    return;
  }
  throw new CommandError(
    "input.invalid",
    `Type ${type.name} (${type.key}) of ${ref} requires a status, so it cannot be removed; its statuses are: ${listNamed(typeStatuses(metamodel, type))}`,
    { ref, type: type.key, status: null, allowed: [...type.statuses], reason: "status-required" },
  );
};

/** What a write changed in one file: its status line, its status version. */
interface Change {
  readonly status: boolean;
  readonly version: "recorded" | "removed" | undefined;
}

/** An element's place: the same element is the same file of the same repository. */
const placeOf = (record: ElementRecord): string => `${record.repository}\0${record.file}`;

/** The version of an element as `current` holds it, or why it has none (SR-175 AK13). */
const versionOf = async (
  repository: RepositoryLocation,
  layout: WorkspaceLayout,
  current: ReadElement,
  metamodel: Metamodel,
  memo: ImageMemo,
): Promise<VersionForms | string> => {
  let images;
  try {
    images = await embeddedImages(
      { repository, ignored: ignoredBy(layout) },
      current.record.file,
      current.file.body,
      memo,
    );
  } catch (error) {
    // `file.faulty` for an image that cannot be read; anything else is a bug.
    if (!(error instanceof CommandError) || error.code !== "file.faulty") {
      throw error;
    }
    return error.message;
  }
  // A value that counts and has no normal form (`.inf`, `.nan`, ADR-0005).
  const forms = versionOrRangeError(() =>
    elementVersions(current.record, current.file.body, metamodel, images),
  );
  return forms instanceof RangeError ? forms.message : forms;
};

/** The warning that no status version was recorded for `record` (SR-175 AK13). */
const notRecordedProblem = (record: ElementRecord, why: string): Problem => ({
  code: "file.faulty",
  severity: "warning",
  message: `No status version recorded: its version cannot be computed (${why})`,
  repository: record.repository,
  file: record.file,
  elementId: record.id,
});

/**
 * The edit of the status version when `status` is set (SR-175): its current version (`NORMAL_FORM`,
 * D-027) when the status counts (`recordsStatusVersion`, AK1), unless the stored one equals it in its
 * own form (AK3); else its removal (AK2, AK13).
 */
const statusVersionEdit = (
  counts: boolean,
  stored: unknown,
  forms: VersionForms | string,
): FrontmatterEdit | undefined => {
  if (!counts || typeof forms === "string") {
    return { kind: "remove", key: STATUS_VERSION_KEY };
  }
  return isKnownVersion(stored) && sameVersion(stored, forms)
    ? undefined
    : { kind: "set", key: STATUS_VERSION_KEY, value: forms[NORMAL_FORM] };
};

/** What `planStatus` reads: an element's file as read, and where its images are. */
interface PlanContext {
  readonly repository: RepositoryLocation;
  readonly layout: WorkspaceLayout;
  readonly current: ReadElement;
  readonly metamodel: Metamodel;
  readonly memo: ImageMemo;
}

/** The planned write of one element, if its file changes, and the warning of SR-175 AK13, if any. */
interface StatusPlan {
  readonly write?: { readonly bytes: Uint8Array; readonly change: Change };
  readonly notRecorded?: Problem;
}

/**
 * The edit of the status line (`status` undefined: its removal) and of the status version of the
 * element `context.current` of `type` (SR-175, `statusVersionEdit`).
 */
const planStatus = async (
  context: PlanContext,
  type: MetamodelEffectiveType,
  status: string | undefined,
): Promise<StatusPlan> => {
  const { current, metamodel } = context;
  const { data } = current.record;
  // Without a status to set, the status version goes (AK2): no version is needed.
  const forms =
    status === undefined
      ? ""
      : await versionOf(context.repository, context.layout, current, metamodel, context.memo);
  const notRecorded =
    status !== undefined && typeof forms === "string" ? notRecordedProblem(current.record, forms) : undefined;
  const counts = status !== undefined && recordsStatusVersion(metamodel, type, status);
  const versionEdit = statusVersionEdit(counts, data[STATUS_VERSION_KEY], forms);
  const { bytes, changed } = editElementFile(current.file, {
    edits: [
      status === undefined
        ? { kind: "remove", key: "status" }
        : { kind: "set", key: "status", value: status },
      ...(versionEdit === undefined ? [] : [versionEdit]),
    ],
    keyOrder: STRUCTURAL_KEYS,
  });
  // A set is left out when the stored version equals it, so it always changes the file.
  const version =
    versionEdit?.kind === "set"
      ? "recorded"
      : versionEdit !== undefined && Object.hasOwn(data, STATUS_VERSION_KEY)
        ? "removed"
        : undefined;
  const change: Change = {
    status: status === undefined ? Object.hasOwn(data, "status") : data["status"] !== status,
    version,
  };
  return {
    ...(changed ? { write: { bytes, change } } : {}),
    ...(notRecorded === undefined ? {} : { notRecorded }),
  };
};

/**
 * `element.setStatus` (SR-017, SR-087): sets `input.status`, a status of the metamodel (its key or
 * display name, `statusKey`), on every element of `input.refs`. Every check comes before the first
 * write: the status, each reference, that each element may be written (SR-016 AK3), that its type
 * has the status (ThomasBirkmaier/ReqSeq-archive#306, `assertTypeHasStatus`) and that no file changed on disk since the element
 * store read it (`file.changed-on-disk`; the store is then read again on the next call). A write
 * that is still refused (a read-only file, a change in the meantime) rolls back the files already
 * written as far as possible (`writeElementFiles`). A reference given twice is written once. With a
 * status the metamodel marks invalid, the result has the hints on relations to the elements, the
 * same as `element.supersede` gives (SR-072 AK2). Before them, the result names every required property
 * without a value of each element as its hint, with its line in the file as it is afterwards (SR-243
 * AK4); it blocks nothing (D-030).
 *
 * With `status: null` it removes the `status` line instead (ThomasBirkmaier/ReqSeq-archive#343), on elements whose type has an
 * optional status only (`assertStatusOptional`); an element without the line is not written. Only
 * that line goes (ADR-0007); the element stays (D-045), and nothing is superseded, so no relation hints.
 *
 * The status version (SR-175) goes with the status, also when the element has the status already:
 * a status the metamodel marks neither initial nor invalid records the current version of each
 * element (AK1), unless the stored one equals it (AK3); any other status, and `status: null`, removes
 * it (AK2). An element whose version cannot be computed gets its status, loses its status version
 * and a warning (AK13; not with `status: null`, which sets no status).
 */
export const setElementStatus = async (
  workspace: Workspace,
  input: SetStatusInput,
): Promise<SetStatusResult> => {
  const metamodel = await workspace.get(metamodelState);
  // `undefined`: remove the status line (ThomasBirkmaier/ReqSeq-archive#343).
  const status = input.status === null ? undefined : statusKey(metamodel, input.status);
  const layout = await workspace.get(workspaceLayoutState);
  const store = await workspace.get(elementStoreState);
  const shortIds = await workspace.get(shortIdState);
  const records = new Map<
    string,
    { readonly record: ElementRecord; readonly type: MetamodelEffectiveType }
  >();
  for (const ref of input.refs) {
    const record = resolveListRef(store, shortIds, ref);
    const type = assertElementWritable(metamodel, record);
    if (status === undefined) {
      assertStatusOptional(metamodel, type, ref);
    } else {
      assertTypeHasStatus(metamodel, type, ref, status);
    }
    records.set(placeOf(record), { record, type });
  }
  const writes: ElementFileWrite[] = [];
  // Each element as it is after the call: the file as read, replaced by the written one below.
  const after = new Map<string, ReadElement>();
  const notRecorded = new Map<string, Problem>();
  // Each file to write, as the output names it, with what changes in it.
  const planned: { readonly file: string; readonly change: Change }[] = [];
  const memo = imageMemo();
  for (const [place, { record, type }] of records) {
    const { repository, current } = await readUnchanged(workspace, layout, record);
    after.set(place, current);
    const plan = await planStatus({ repository, layout, current, metamodel, memo }, type, status);
    if (plan.notRecorded !== undefined) {
      notRecorded.set(place, plan.notRecorded);
    }
    if (plan.write !== undefined) {
      writes.push({ repository, current, bytes: plan.write.bytes });
      planned.push({
        file: workspacePath(layout, repository, current.record.file),
        change: plan.write.change,
      });
    }
  }
  const written = await writeElementFiles(workspace, layout, writes, { titles: { metamodel, store } });
  for (const { written: element } of written) {
    after.set(placeOf(element.record), element);
  }
  const files = written.map((w) => w.file);
  // `writeElementFiles` writes every planned file or fails, and names each as `workspacePath` does.
  const filesWhere = (test: (change: Change) => boolean): string[] =>
    planned.filter(({ change }) => test(change)).map(({ file }) => file);
  // A required property without a value blocks no status (D-030); the output names it (SR-243),
  // without saying that no file changes, as the call may just have written it.
  const missing = [...after.entries()].flatMap(([place, { file, record }]) => {
    const problem = notRecorded.get(place);
    return [
      ...(problem === undefined ? [] : [problem]),
      ...locateIn(file, requiredFindings(record, metamodel, { unchangedNote: false })),
    ];
  });
  // An invalid status supersedes the elements, whichever command sets it (SR-072 AK2, ThomasBirkmaier/ReqSeq-archive#84).
  const superseded =
    status !== undefined && invalidStatuses(metamodel).has(status)
      ? await supersededTargetProblems(
          workspace,
          [...records.values()].map((r) => r.record),
        )
      : [];
  return {
    files,
    statusChanged: filesWhere((c) => c.status),
    statusVersions: {
      recorded: filesWhere((c) => c.version === "recorded"),
      removed: filesWhere((c) => c.version === "removed"),
    },
    problems: [...missing, ...superseded],
  };
};
