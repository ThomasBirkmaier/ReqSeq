// SR-082 AK4 in the performance suite (ADR-0011): `element.list` sorted by the time of the version (SR-075) where every
// repository is a shallow clone, so no committed version has a date (SR-075 AK5, SR-254), in the generated workspace of
// N-036 with 50,000 elements and 200,000 relations. In a file, and so a process, of its own: the limit is one of a server
// with one workspace, and a second one of this size open beside it doubles what a garbage collection inside the
// measured call walks (#2920).
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { GeneratedWorkspace, LargeFixtureWorkspace } from "@reqseq/testkit";
import {
  generateLargeWorkspace,
  measure,
  perfSize,
  thresholdLimit,
  thresholdMessage,
  writeLargeWorkspace,
} from "@reqseq/testkit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FullList } from "../../src/commands/list.test-helper.js";
import { getCommandRuntime, invoke } from "../../src/runtime/invoke.js";
import { warmWorkspace } from "../../src/runtime/warm.js";
import { Workspace } from "../../src/runtime/workspace.js";
import { standardModel, versionOf } from "./core-version.js";

// The size of the run (#2037): N-036's 50,000 elements and 200,000 relations unless REQSEQ_PERF_ELEMENTS is set.
const { elements: ELEMENTS, relations: RELATIONS } = perfSize();
/** SR-082 AK4. */
const RESULT_MS = 500;

describe("sort by the time of the version in shallow clones with 50,000 elements (SR-075, N-036)", () => {
  let tree: GeneratedWorkspace;
  let fixture: LargeFixtureWorkspace | undefined;

  beforeAll(async () => {
    const version = versionOf(await standardModel());
    tree = generateLargeWorkspace({ version, elements: ELEMENTS, relations: RELATIONS });
    fixture = await writeLargeWorkspace(tree, { git: true });
    getCommandRuntime();
  }, 600_000);

  afterAll(async () => {
    await fixture?.cleanup();
  });

  it("[SR-082/AK-h27y] [SR-258/AK-jg42] [SR-262/AK-dq5d] sorts every element of shallow clones by the time of its version within the bound of SR-082 AK4 (SR-075 AK5, SR-254)", async () => {
    const root = String(fixture?.root);
    // Each repository cloned with one commit, beside the others as in the workspace file; one element changed.
    for (const { folder } of tree.repositories) {
      await fixture?.git(
        [
          "clone",
          "--quiet",
          "--depth",
          "1",
          pathToFileURL(path.join(root, folder)).href,
          path.join("shallow", folder),
        ],
        ".",
      );
    }
    const changed = tree.elements[0];
    const folderOf = tree.repositories.find((r) => r.name === changed?.repository)?.folder;
    const changedFile = path.join(root, "shallow", String(folderOf), ...String(changed?.file).split("/"));
    await fs.appendFile(changedFile, "\nChanged in the clone.\n");
    const shallowRoot = path.join(root, "shallow", path.relative(root, fixture?.workspaceRoot ?? root));
    const shallow = new Workspace(shallowRoot);
    try {
      await warmWorkspace(shallow);
      const sortedList = async (): Promise<FullList> =>
        (await invoke(
          "element.list",
          { sort: [{ by: "versionDate", order: "desc" }] },
          { workspace: shallow },
        )) as FullList;
      await measure(
        "sort: all elements of shallow clones by versionDate, first page: first sort",
        sortedList,
        {
          basis: "SR-075 AK5, SR-254 (recorded)",
        },
      );
      const { result: sorted, measurement } = await measure(
        "sort: all elements of shallow clones by versionDate, first page",
        sortedList,
        {
          basis: "SR-082 AK4 (element.list sorted by versionDate in shallow clones, SR-075 AK5)",
          thresholdMs: RESULT_MS,
        },
      );
      expect(sorted.total).toBe(ELEMENTS);
      expect(new Set(sorted.problems?.map((p) => p.code))).toEqual(new Set(["version.date-unavailable"]));
      expect(sorted.problems).toHaveLength(tree.repositories.length);
      expect(measurement.ms, thresholdMessage(measurement)).toBeLessThanOrEqual(thresholdLimit(RESULT_MS));
      // The changed element is not committed, so newest; the others have no date a shallow clone can give.
      expect(sorted.elements[0]?.id).toBe(changed?.id);
    } finally {
      await shallow.close();
    }
  }, 600_000);
});
