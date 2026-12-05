// `trace.matrix` (SR-125, SR-153) in the performance suite (ADR-0011) on the generated workspace of N-036
// with 50,000 elements and 200,000 relations. The columns and their counts take the whole selection
// (one pass over the records and the incoming index, no file); only the page (`limit`, default 200)
// gets its cells, and only its rows and their available targets get their versions. The first page
// of all elements sorted by type and identifier, and of all system requirements, assert SR-082
// AK4's 500 ms (tagged, ADR-0011) after a warm-up call (the incoming index is built on the first
// call); the derivation tree of all elements and a page of hubs (decisions, whose cells hold many
// relations) are recorded only. Last, the same metamodel with a minimum (a system requirement derives
// from at least one need, SR-153): the first page of all system requirements, whose column pass now
// counts each row against it, asserts the same 500 ms.
import fs from "node:fs/promises";
import type { GeneratedWorkspace, LargeFixtureWorkspace, VersionFunction } from "@reqseq/testkit";
import {
  generateLargeWorkspace,
  measure,
  measureMedian,
  perfSize,
  thresholdLimit,
  thresholdMessage,
  writeLargeWorkspace,
} from "@reqseq/testkit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CommandOutput } from "../../src/catalog.js";
import { elementStoreState } from "../../src/model/index.js";
import { invoke } from "../../src/runtime/invoke.js";
import { warmWorkspace } from "../../src/runtime/warm.js";
import { Workspace } from "../../src/runtime/workspace.js";

// The size of the run (#2037): N-036's 50,000 elements and 200,000 relations unless REQSEQ_PERF_ELEMENTS is set.
const { elements: ELEMENTS, relations: RELATIONS } = perfSize();
/** SR-082 AK4. */
const RESULT_MS = 500;
/** Runs of an asserted time; the median counts. */
const RUNS = 5;
/** The versions stored in relations are all the same, so every relation to an element is outdated. */
const VERSION: VersionFunction = () => "n1:0000000000000000";
/** Sorted by type, then identifier. */
const TYPE_SORT = [
  { by: "type", order: "asc" },
  { by: "identifier", order: "asc" },
];

type Output = CommandOutput<"trace.matrix">;

describe("trace.matrix with 50,000 elements and 200,000 relations (SR-125, N-036)", () => {
  let tree: GeneratedWorkspace;
  let fixture: LargeFixtureWorkspace | undefined;
  let workspace: Workspace | undefined;

  beforeAll(async () => {
    tree = generateLargeWorkspace({ version: VERSION, elements: ELEMENTS, relations: RELATIONS });
    fixture = await writeLargeWorkspace(tree);
    workspace = new Workspace(fixture.workspaceRoot);
    // As a server does it at start (SR-082 AK1, AK2).
    await warmWorkspace(workspace);
    expect((await workspace.get(elementStoreState)).elements).toHaveLength(ELEMENTS);
  }, 600_000);

  afterAll(async () => {
    await workspace?.close();
    await fixture?.cleanup();
  });

  const matrix = async (input: Record<string, unknown>): Promise<Output> => {
    if (workspace === undefined) {
      throw new Error("no workspace");
    }
    return (await invoke("trace.matrix", input, { workspace })) as Output;
  };

  const basis = "SR-125, N-036 (recorded; compare SR-082 AK4, 500 ms)";

  it("[SR-082/AK-h27y] [SR-258/AK-jg42] [SR-262/AK-dq5d] gives the first page of all elements sorted by type and identifier within the bound of SR-082 AK4", async () => {
    // The incoming relation index and the short IDs are built once per store, not per call (ADR-0008).
    await matrix({ sort: TYPE_SORT });
    const { result, measurement } = await measureMedian(
      "matrix: first page (200) of all 50,000 elements, columns over the whole selection, sorted by type and identifier",
      () => matrix({ sort: TYPE_SORT }),
      {
        basis: "SR-082 AK4 (trace.matrix, columns over the selection, one page built)",
        thresholdMs: RESULT_MS,
        runs: RUNS,
      },
    );
    expect(result.total).toBe(ELEMENTS);
    expect(result.rows).toHaveLength(200);
    expect(result.columns.length).toBeGreaterThan(2);
    // The standard model sets no minimum: counts only, no share (SR-153 AK2).
    expect(result.columns.every((c) => c.count > 0 && c.share === undefined)).toBe(true);
    expect(result.incomplete).toBe(false);
    expect(measurement.ms, thresholdMessage(measurement)).toBeLessThanOrEqual(thresholdLimit(RESULT_MS));
  });

  it("[SR-082/AK-h27y] [SR-258/AK-jg42] [SR-262/AK-dq5d] gives the first page of all system requirements within the bound of SR-082 AK4", async () => {
    const input = { selection: { where: { type: ["system-requirement"] } }, sort: TYPE_SORT };
    await matrix(input);
    const { result, measurement } = await measureMedian(
      "matrix: first page (200) of all system requirements, columns over the whole selection",
      () => matrix(input),
      {
        basis: "SR-082 AK4 (trace.matrix, columns over the selection, one page built)",
        thresholdMs: RESULT_MS,
        runs: RUNS,
      },
    );
    expect(result.total).toBeGreaterThan(200);
    expect(result.rows).toHaveLength(200);
    expect(result.columns.map((c) => `${c.kind}/${c.direction}`)).toContain("derives-from/out");
    expect(measurement.ms, thresholdMessage(measurement)).toBeLessThanOrEqual(thresholdLimit(RESULT_MS));
  });

  it("records the first page of all elements as a derivation tree", async () => {
    const { result } = await measure(
      "matrix: first page (200) of all 50,000 elements as a derivation tree",
      () => matrix({ sort: [{ by: "hierarchy" }] }),
      { basis },
    );
    expect(result.rows.every((r) => r.depth !== undefined)).toBe(true);
  });

  it("records the first page of the decisions, whose cells hold many relations", async () => {
    const { result } = await measure(
      "matrix: first page (200) of all decisions, many incoming relations per cell, all outdated",
      () => matrix({ selection: { where: { type: ["decision"] } }, sort: TYPE_SORT }),
      { basis },
    );
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.rows.flatMap((r) => r.cells.flat()).some((l) => l.outdated === true)).toBe(true);
  });

  // Last: it changes the metamodel of the generated workspace and puts it back afterwards.
  it("[SR-082/AK-h27y] [SR-258/AK-jg42] [SR-262/AK-dq5d] gives the first page of all system requirements with a minimum within the bound of SR-082 AK4 (SR-153)", async () => {
    const file = fixture?.path("system/metamodel/standard-model.yaml") ?? "";
    const model = await fs.readFile(file, "utf8");
    const kind = "    target-types: [need, use-case, system-requirement]\n    meaning: derivation\n";
    expect(model).toContain(kind);
    await fs.writeFile(
      file,
      model.replace(
        kind,
        `${kind}    limits:\n      - { source-type: system-requirement, target-type: need, min: 1 }\n`,
      ),
    );
    const limited = new Workspace(fixture?.workspaceRoot ?? "");
    try {
      await warmWorkspace(limited);
      const input = { selection: { where: { type: ["system-requirement"] } }, sort: TYPE_SORT };
      const run = async (): Promise<Output> =>
        (await invoke("trace.matrix", input, { workspace: limited })) as Output;
      await run();
      const { result, measurement } = await measureMedian(
        "matrix: first page (200) of all system requirements, each counted against a minimum (SR-153)",
        run,
        {
          basis: "SR-082 AK4 (trace.matrix, columns and minima over the selection, one page built)",
          thresholdMs: RESULT_MS,
          runs: RUNS,
        },
      );
      const column = result.columns.find((c) => c.kind === "derives-from" && c.direction === "out");
      expect(column?.expected).toBe(result.total);
      expect(column?.share).toBeDefined();
      expect(result.rows).toHaveLength(200);
      expect(measurement.ms, thresholdMessage(measurement)).toBeLessThanOrEqual(thresholdLimit(RESULT_MS));
    } finally {
      await limited.close();
      await fs.writeFile(file, model);
    }
  });
});
