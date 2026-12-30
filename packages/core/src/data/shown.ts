// The element as element.get and element.resolve show it (#456; a block helper, since every file in
// a command folder is a command): with its verification and validation status (SR-031, SR-034,
// SR-038, `withEvidenceStatus`) and the variants that replace or exclude it (`replacedBy`,
// `excludedBy`, SR-046, by the view rule over the store, `replacedExcludedOf`). `names` names the
// variants of its validity, `replacedBy` and `excludedBy`, then the replacements, then the views and
// missing children of `verification` (`verificationNameIds`), each once, so the app and the CLI show
// titles (SR-046, ThomasBirkmaier/ReqSeq-archive#588). `incomplete`: a repository of the workspace is not here, so
// replacements, exclusions and records stored there are missing (SR-006 AK2). `writtenWithNames` gives
// the element a write returns (element.create, element.update) the same verification and validation
// status (#214), with `names` for the variants of its validity and the views and missing children of
// `verification`, as element.get names them (#1216); `replacedBy`, `excludedBy` and `incomplete` stay
// with element.get. `criterionReferences` gives the acceptance criteria of a requirement with number,
// key, text and the reference for a test name (SR-205 AK1, `criterionReferencesOf`).
import { exportedProperties, targetIds, withReplacedExcluded } from "./export.js";
import {
  criterionViewsOf,
  validityIdsOf,
  variantIdsOf,
  verificationNameIds,
  withEvidenceStatus,
  plannedStatus,
  workspaceStatus,
} from "../evidence/index.js";
import { metamodelState } from "../metamodel/index.js";
import type { DataExportElement, ElementName } from "../generated/types.js";
import type {
  CriterionReferences,
  DryRun,
  ElementRecord,
  NameContext,
  ShownElement,
} from "../model/index.js";
import {
  criterionReferencesOf,
  currentVersionsOf,
  elementStoreState,
  formsOfEntry,
  namesField,
  namesOf,
  shortIdState,
} from "../model/index.js";
import type { Workspace } from "../runtime/workspace.js";
import { replacedExcludedOf } from "../variants/index.js";
import { workspaceLayoutState } from "../workspace/index.js";

/**
 * `names` of `record` as shown in `element`: the variants of its validity, then `between` (the replacing and
 * excluding variants and the replacements of element.get), then the views and missing children of its
 * `verification`, each once, so element.get and the writes name them alike (#1216).
 */
const namesFieldOf = (
  context: NameContext,
  record: ElementRecord,
  element: DataExportElement,
  between: readonly string[] = [],
): { readonly names?: readonly ElementName[] } => {
  const validity = exportedProperties(context.metamodel).validity;
  const named = [
    ...(validity === undefined ? [] : targetIds(validity, record)),
    ...between,
    ...verificationNameIds(element.verification ?? []),
  ];
  return namesField(namesOf(context, named));
};

/** What element.get and element.resolve give about one element besides their own fields. */
export interface ShownWithNames {
  readonly element: DataExportElement;
  readonly criterionReferences?: CriterionReferences;
  readonly names?: readonly ElementName[];
  readonly incomplete?: true;
}

/** `shown` (read by `getElement`) with status, replacements, exclusions, `names` and `incomplete`. */
export const shownWithNames = async (workspace: Workspace, shown: ShownElement): Promise<ShownWithNames> => {
  const { record } = shown;
  const [store, metamodel, shortIds, layout] = await Promise.all([
    workspace.get(elementStoreState),
    workspace.get(metamodelState),
    workspace.get(shortIdState),
    workspace.get(workspaceLayoutState),
  ]);
  const uses = replacedExcludedOf({ workspace, store, metamodel }, record);
  const status = await workspaceStatus(workspace, [record]);
  const element = withReplacedExcluded(uses, withEvidenceStatus(status, record, shown.element, shown.forms));
  const between = [
    ...uses.replacedBy.map((u) => u.variant.id),
    ...uses.excludedBy.map((v) => v.id),
    ...uses.replacedBy.map((u) => u.replacement.id),
  ];
  // The criteria as the file holds them now, named as the store resolves references (SR-205 AK1),
  // each with the views it holds in (SR-261 AK2); `names` names the variants of their validities and
  // views, so a reader shows them by short ID (SR-205 AK5).
  const found = criterionReferencesOf(
    { metamodel, store, shortIds },
    record,
    element.type,
    element.properties,
  );
  const viewsAt = criterionViewsOf(status, record);
  const references =
    found === undefined
      ? undefined
      : { ...found, criteria: found.criteria.map((c) => ({ ...c, views: viewsAt(c.criterion) })) };
  const criterionNames =
    found === undefined
      ? []
      : [
          ...validityIdsOf(found.criteria),
          ...found.criteria.flatMap((c) => viewsAt(c.criterion).flatMap(variantIdsOf)),
        ];
  return {
    element,
    ...(references === undefined ? {} : { criterionReferences: references }),
    ...namesFieldOf({ metamodel, store, shortIds }, record, element, [...between, ...criterionNames]),
    ...(layout.repositories.some((r) => !r.available) ? { incomplete: true as const } : {}),
  };
};

/** What element.create and element.update give about the element they wrote besides their own fields. */
export interface WrittenWithNames {
  readonly element: DataExportElement;
  readonly names?: readonly ElementName[];
}

/**
 * The element a write returned (`written`, its file as written) with its verification and validation status
 * as `shownWithNames` gives it, from the record of the store after the write, and `names` for the variants of
 * its validity and the views and missing children of its verification (#1216); unchanged and without `names`
 * when the store holds no record of that file (which a write that recorded its file does not leave). A dry run
 * (SR-246) passes what it would write (`DryRun`): the planned record and its versions, which the store does not hold.
 */
export const writtenWithNames = async (
  workspace: Workspace,
  written: DataExportElement,
  dryRun?: DryRun,
): Promise<WrittenWithNames> => {
  const store = await workspace.get(elementStoreState);
  const planned = dryRun?.record;
  // By file too: two files of one repository may share a UUID (SR-088).
  const record =
    planned ??
    store.byId.get(written.id)?.find((r) => r.repository === written.repository && r.file === written.file);
  if (record === undefined) {
    return { element: written };
  }
  // Both normal forms of the file as written, as `element.get` measures it (also with images); of a dry run,
  // those of its planned bytes, which neither the store nor the file on disk holds.
  const forms =
    dryRun?.record === undefined
      ? formsOfEntry((await currentVersionsOf(workspace, [record])).get(record))
      : dryRun.forms;
  const status =
    planned === undefined
      ? await workspaceStatus(workspace, [record])
      : await plannedStatus(workspace, planned, forms);
  const element = withEvidenceStatus(status, record, written, forms);
  const [metamodel, shortIds] = await Promise.all([
    workspace.get(metamodelState),
    workspace.get(shortIdState),
  ]);
  return { element, ...namesFieldOf({ metamodel, store, shortIds }, record, element) };
};
