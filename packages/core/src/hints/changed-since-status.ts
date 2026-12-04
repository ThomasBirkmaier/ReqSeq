// The hint of an element changed since its status was set (SR-175 AK4, `model/status-version.ts` has the rule)
// for the whole workspace, and its dates (AK4, AK5, AK14).
//
// - `changedSinceStatusState`: one finding per element the rule holds for, in store order, without dates, on the
//   current versions the check builds anyway (SR-025): one map lookup per element (N-036). It has no carry hook:
//   a change of the store, the metamodel or the current versions builds it again in one pass.
// - The dates come from `datedProblems` per call, in one call with the outdated relations (`workspace.check`,
//   `hint.list`), so a file both target and changed costs one walk. `withStatusDates` dates the hint of one
//   element as `element.get` (with `versionDate` or `hintDates`), `element.resolve` (with `versionDate`) and the
//   `ref` path of `hint.list` show it, where the element view computed it from the version it shows (so a dry run
//   of `element.update` compares the content it would write, SR-246 AK3).
import type { Problem } from "../catalog.js";
import type { Metamodel } from "../metamodel/index.js";
import { metamodelState } from "../metamodel/index.js";
import type { CurrentVersion, ElementRecord, ShortIds, ShownElement } from "../model/index.js";
import {
  CHANGED_SINCE_STATUS_CODE,
  changedSinceStatusProblem,
  currentVersionsState,
  elementStoreState,
  formsOfEntry,
  shortIdState,
} from "../model/index.js";
import type { Workspace } from "../runtime/workspace.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import type { DatedFinding } from "./outdated.js";
import { datedProblems } from "./outdated.js";

/** The finding of the hint `problem` (from `changedSinceStatusProblem`) at `record`, to be dated. */
const findingOf = (problem: Problem, record: ElementRecord): DatedFinding => ({
  problem,
  target: record,
  stored: String(problem.storedVersion),
  current: String(problem.currentVersion),
  status: true,
});

/**
 * The hint of AK4 at `record` of the store, whose current version is `entry` (`CurrentVersion`), without dates;
 * undefined when it does not apply. The element is read as its file holds it now, whose version the entry has.
 */
export const statusHintOf = (
  record: ElementRecord,
  entry: CurrentVersion | undefined,
  metamodel: Metamodel,
  shortIds: ShortIds,
): Problem | undefined => {
  const shown = (entry?.kind === "version" ? entry.element : undefined) ?? record;
  return changedSinceStatusProblem(shown, metamodel, formsOfEntry(entry), shortIds);
};

/** Every hint of an element changed since its status was set, without dates, in store order (see the file comment). */
export const changedSinceStatusState = defineWorkspaceState(
  "changed-since-status",
  async (workspace): Promise<readonly DatedFinding[]> => {
    const metamodel = await workspace.get(metamodelState);
    if (!metamodel.valid) {
      return [];
    }
    const [versions, shortIds] = await Promise.all([
      workspace.get(currentVersionsState),
      workspace.get(shortIdState),
    ]);
    const out: DatedFinding[] = [];
    for (const record of versions.store.elements) {
      const problem = statusHintOf(record, versions.byRecord.get(record), metamodel, shortIds);
      if (problem !== undefined) {
        out.push(findingOf(problem, record));
      }
    }
    return out;
  },
  { dependsOn: [elementStoreState, metamodelState, shortIdState, currentVersionsState] },
);

/** `shown` with the hint of AK4 among its problems dated (`datedProblems`); unchanged without one. */
export const withStatusDates = async (workspace: Workspace, shown: ShownElement): Promise<ShownElement> => {
  const { problems } = shown.element;
  const at = problems.findIndex((problem) => problem.code === CHANGED_SINCE_STATUS_CODE);
  const hint = problems[at];
  if (hint === undefined) {
    return shown;
  }
  const dated = await datedProblems(workspace, [findingOf(hint, shown.record)]);
  return {
    ...shown,
    element: { ...shown.element, problems: problems.flatMap((problem, i) => (i === at ? dated : [problem])) },
  };
};
