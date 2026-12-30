// The times of the versions that a sort by `versionDate` reads (SR-075, D-013; `sortValuesFor`,
// ordered.ts): for each element of the selection its current version (`currentVersionLookup`) and the
// time Git gives that version (`openVersionTimes`, model/version-date.ts). One walk per HEAD for all
// files, which the workspace keeps with the times it found (N-036, SR-082 AK4: the limit holds once the
// sort was applied since the start), so a sort asks only for versions no sort asked for before: never
// one git call per element.
//
// - A version dated by its start: the milliseconds of that date. A version newer than every commit
//   (the content differs from the last commit that changed the file, or the file is in no commit):
//   `Infinity`, so it follows every dated one ascending and leads descending.
//   So is a current version not committed in a shallow clone or a repository without a commit
//   (`classifyUndated`, model/undated.ts).
// - No time (no current version, no Git, a shallow clone, a failed git call): none, last in both
//   orders, with a warning `version.date-unavailable` per repository where a reason of SR-254 AK2
//   holds (SR-075 AK5: a repository not here, one Git cannot read, a shallow clone). The same where
//   git did not answer in time; those are named per repository by a warning `sort.incomplete`,
//   since the order is then not completely determined.
import type { Problem } from "../catalog.js";
import { metamodelState } from "../metamodel/index.js";
import type { ElementRecord } from "../model/index.js";
import { NORMAL_FORM } from "../model/index.js";
import { currentVersionLookup } from "../model/current-versions.js";
import type { UndatedVersion } from "../model/undated.js";
import { classifyUndated, sortReasonProblems } from "../model/undated.js";
import type { SortedVersion, VersionTimes } from "../model/version-date.js";
import { msOf, openVersionTimes } from "../model/version-date.js";
import type { Workspace } from "../runtime/workspace.js";
import { workspaceLayoutState } from "../workspace/index.js";

/** What a sort by `versionDate` reads: the time of each element, and the warnings of the order. */
export interface VersionTimesOf {
  readonly versionTimes: (element: ElementRecord) => number | undefined;
  readonly problems: readonly Problem[];
}

/** An element whose time no sort kept. */
interface Asked extends SortedVersion {
  readonly element: ElementRecord;
}

/**
 * Asks Git for the times of `asked`, by repository, and sets them in `times`; gives how many Git did not
 * date in time per repository, and the versions without a time.
 */
const askTimes = async (
  opened: ReadonlyMap<string, VersionTimes>,
  asked: ReadonlyMap<string, readonly Asked[]>,
  times: Map<ElementRecord, number>,
): Promise<{
  readonly late: ReadonlyMap<string, number>;
  readonly undated: ReadonlyMap<UndatedVersion, ElementRecord>;
}> => {
  const late = new Map<string, number>();
  const undated = new Map<UndatedVersion, ElementRecord>();
  const answered = await Promise.all(
    [...asked].map(async ([repository, list]) => ({
      repository,
      list,
      answers: await opened.get(repository)?.find(list),
    })),
  );
  for (const { repository, list, answers } of answered) {
    for (const [i, { element, request }] of list.entries()) {
      const answer = answers?.[i];
      const time = msOf(answer);
      if (time !== undefined) {
        times.set(element, time);
      } else if (answer?.kind === "late") {
        late.set(repository, (late.get(repository) ?? 0) + 1);
      } else {
        undated.set({ repository, id: element.id, element, version: request.version }, element);
      }
    }
  }
  return { late, undated };
};

/** The time of the version of each of `elements` and the warnings of the order (see the file comment). */
export const versionTimesOf = async (
  workspace: Workspace,
  elements: readonly ElementRecord[],
): Promise<VersionTimesOf> => {
  const [layout, metamodel, versionOf] = await Promise.all([
    workspace.get(workspaceLayoutState),
    workspace.get(metamodelState),
    currentVersionLookup(workspace, elements),
  ]);
  const context = { workspace, layout, metamodel };
  const opened = new Map(
    await Promise.all(
      [...new Set(elements.map((element) => element.repository))].map(
        async (name) => [name, await openVersionTimes(context, name)] as const,
      ),
    ),
  );
  // A copy of the kept times: another sort may keep others meanwhile.
  const times = new Map<ElementRecord, number>();
  const asked = new Map<string, Asked[]>();
  for (const element of elements) {
    const entry = versionOf(element);
    if (entry?.kind !== "version") {
      continue;
    }
    const { repository, file, id } = element;
    const kept = opened.get(repository)?.kept(entry);
    if (kept !== undefined) {
      times.set(element, kept);
    } else {
      const list = asked.get(repository) ?? [];
      asked.set(repository, list);
      list.push({ element, of: entry, request: { repository, file, id, version: entry.forms[NORMAL_FORM] } });
    }
  }
  const { late, undated } = await askTimes(opened, asked, times);
  // Without a time: not committed in a shallow clone or a repository without a commit is newer too; for the
  // others, the reason of SR-254 AK2 per repository (SR-075 AK5).
  const classified = await classifyUndated(workspace, [...undated.keys()]);
  const uncommitted = new Set(classified.flatMap((repository) => repository.uncommitted));
  for (const [version, element] of undated) {
    if (uncommitted.has(version)) {
      times.set(element, Number.POSITIVE_INFINITY);
    }
  }
  return {
    versionTimes: (element) => times.get(element),
    problems: [
      ...sortReasonProblems(classified),
      ...[...late].map(([repository, count]): Problem => ({
        code: "sort.incomplete",
        severity: "warning",
        message: `Git did not give the version dates of ${String(count)} ${count === 1 ? "element" : "elements"} of repository ${repository} in time, so the order by versionDate is not completely determined: they are listed last; a new call asks Git again`,
        repository,
      })),
    ],
  };
};
