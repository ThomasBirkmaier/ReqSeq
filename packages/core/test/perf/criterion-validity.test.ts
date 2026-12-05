// Acceptance criteria with a validity of their own (D-020, SR-261, SR-031 AK14 to AK16) in the
// generated workspace of N-036 with the variant rules of variant-view.test.ts and the evidence
// records of `withEvidenceRecords`, in the view of the variant the most criterion validities name.
//
// - 1 % of the system requirements with two or more criteria give the second `only-in` and a third
//   `not-in` one variant: the rows of SR-082 AK3 (element.get) and AK4 (element.list with the
//   condition verification) are tagged and asserted, as in evidence.test.ts; evidence.status and
//   workspace.check are recorded (AK4's 500 ms and SR-020's 60 s for comparison), and so are
//   hint.list of the outdated relations, trace.affected of the variant and a save of it (SR-261 AK5).
// - 25 % with three variants each: the same rows, untagged and recorded only, to compare a dense
//   use of validities with the 1 % rows.
//
// The view criteria are memoised per element by the set of criteria that hold (`ElementCriteria.inView`),
// so a workspace pays per distinct set, not per view.
import type { GeneratedEvidence, LargeFixtureWorkspace } from "@reqseq/testkit";
import {
  DEFAULT_EXCLUSIONS,
  DEFAULT_REPLACEMENTS,
  generateLargeWorkspace,
  measure,
  perfSize,
  scaledCount,
  thresholdLimit,
  thresholdMessage,
  withEvidenceRecords,
  writeLargeWorkspace,
} from "@reqseq/testkit";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CommandName } from "../../src/catalog.js";
import { evidenceIndexState } from "../../src/evidence/index.js";
import type { ElementRecord } from "../../src/model/index.js";
import { elementStoreState } from "../../src/model/index.js";
import { getCommandRuntime, invoke } from "../../src/runtime/invoke.js";
import { warmWorkspace } from "../../src/runtime/warm.js";
import { Workspace } from "../../src/runtime/workspace.js";
import { standardModel, versionOf } from "./core-version.js";
import type { Output } from "../../src/commands/list.test-helper.js";

// The size of the run (#2037): N-036's 50,000 elements and 200,000 relations unless REQSEQ_PERF_ELEMENTS is set.
const { elements: ELEMENTS, relations: RELATIONS } = perfSize();
/** SR-082 AK3. */
const OPEN_MS = 200;
/** SR-082 AK4. */
const RESULT_MS = 500;
/** SR-020 AK1, for `workspace.check` in process (recorded, untagged). */
const CHECK_MS = 60_000;
const COMPARE_AK4 = "untagged; threshold for comparison only (ThomasBirkmaier/ReqSeq-archive#693)";
const REQUIREMENT = "system-requirement";

/** The variants the criterion validities of `element` name, each once per criterion. */
const validityVariants = (element: ElementRecord): string[] => {
  const items: unknown = element.data["acceptance-criteria"];
  return (Array.isArray(items) ? (items as unknown[]) : []).flatMap((item) => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const record = item as Readonly<Record<string, unknown>>;
    const entries: unknown = record["only-in"] ?? record["not-in"];
    return (Array.isArray(entries) ? (entries as { id?: unknown }[]) : []).flatMap((e) =>
      typeof e.id === "string" ? [e.id] : [],
    );
  });
};

interface Setting {
  readonly name: string;
  readonly share: number;
  readonly variants: number;
}

/** One workspace of `setting`, warm, and the variant the most criterion validities name. */
const suite = (setting: Setting) => {
  let evidence: GeneratedEvidence;
  let fixture: LargeFixtureWorkspace | undefined;
  let workspace: Workspace | undefined;
  let cacheFolder = "";
  let variant = "";
  /** System requirements with a criterion validity, in store order. */
  let withValidity: readonly ElementRecord[] = [];

  const ws = (): Workspace => {
    if (workspace === undefined) {
      throw new Error("no workspace");
    }
    return workspace;
  };
  const run = async <K extends CommandName>(
    command: K,
    input: Readonly<Record<string, unknown>>,
  ): Promise<Output<K>> => (await invoke(command, input, { workspace: ws() })) as Output<K>;

  beforeAll(async () => {
    const version = versionOf(await standardModel());
    const tree = generateLargeWorkspace({
      version,
      elements: ELEMENTS,
      relations: RELATIONS,
      variantRules: {
        exclusions: scaledCount(DEFAULT_EXCLUSIONS),
        replacements: scaledCount(DEFAULT_REPLACEMENTS),
      },
      criterionValidity: { share: setting.share, variants: setting.variants },
    });
    expect(tree.criterionValidities).toBeGreaterThan(0);
    evidence = withEvidenceRecords(tree);
    fixture = await writeLargeWorkspace(evidence.workspace);
    cacheFolder = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-criterion-validity-cache-"));
    workspace = new Workspace(fixture.workspaceRoot, { cacheFolder });
    getCommandRuntime();
    await warmWorkspace(workspace, 0);
    await workspace.get(evidenceIndexState);
    const store = await workspace.get(elementStoreState);
    expect(store.elements).toHaveLength(ELEMENTS);
    expect(store.problems).toEqual([]);
    withValidity = store.elements.filter((e) => e.type === REQUIREMENT && validityVariants(e).length > 0);
    const named = new Map<string, number>();
    for (const id of withValidity.flatMap(validityVariants)) {
      named.set(id, (named.get(id) ?? 0) + 1);
    }
    variant = [...named].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  }, 900_000);

  afterAll(async () => {
    await workspace?.close();
    await fixture?.cleanup();
    await fs.rm(cacheFolder, { recursive: true, force: true });
  });

  /** element.list with the condition verification in the variant's view: cold, then warm. */
  const filter = async () => {
    const input = { selection: { view: variant, where: { verification: ["verified"] } } };
    const cold = await measure(
      `${setting.name}: filter verification [verified] in the view of a variant, first page: first after the start (status state built)`,
      () => run("element.list", input),
      { basis: `SR-082 AK4, SR-031 AK14 (cold; ${COMPARE_AK4})`, thresholdMs: RESULT_MS },
    );
    const warm = await measure(
      `${setting.name}: filter verification [verified] in the view of a variant, first page: again`,
      () => run("element.list", input),
      {
        basis: "SR-082 AK4, SR-031 AK14 (element.list with view and the condition verification, warm)",
        thresholdMs: RESULT_MS,
      },
    );
    expect(warm.result).toEqual(cold.result);
    expect(warm.result.total).toBeGreaterThan(0);
    return warm.measurement;
  };

  /** element.get (every view, element.get takes none) of the first requirement whose criterion validity names the variant: once, then measured. */
  const open = async () => {
    const target = withValidity.find((e) => validityVariants(e).includes(variant)) ?? withValidity[0];
    const id = target?.id ?? "";
    await run("element.get", { ref: id });
    const { result, measurement } = await measure(
      `${setting.name}: element.get of a system requirement whose criterion validity names the variant (every view; status state kept)`,
      () => run("element.get", { ref: id }),
      { basis: "SR-082 AK3, SR-261 AK2 (element.get, warm)", thresholdMs: OPEN_MS },
    );
    expect(result.element.id).toBe(id);
    expect(result.element.properties["acceptance-criteria"]).toBeDefined();
    return measurement;
  };

  /** evidence.status of up to 200 requirements with criterion validities, and workspace.check. */
  const recorded = async () => {
    const ids = withValidity.slice(0, 200).map((e) => e.id);
    const { result } = await measure(
      `${setting.name}: evidence.status of ${String(ids.length)} system requirements with criterion validities in the view of a variant`,
      () => run("evidence.status", { selection: { view: variant, ids }, limit: 200 }),
      { basis: `SR-031 AK14 to AK16 (warm; ${COMPARE_AK4})`, thresholdMs: RESULT_MS },
    );
    expect(result.elements.length).toBeGreaterThan(0);
    const { result: check } = await measure(
      `${setting.name}: workspace.check (every finding state)`,
      () => run("workspace.check", {}),
      { basis: "SR-020 (in process; recorded, compare SR-020 AK1)", thresholdMs: CHECK_MS },
    );
    expect(check.ok).toBe(true);
  };

  /**
   * The hints and affected elements of the criterion entries (SR-261 AK5), recorded: hint.list of the
   * outdated relations, trace.affected of the variant, and a save of the variant that counts the
   * requirements whose criteria name it. Last: the save changes the workspace.
   */
  const entries = async () => {
    const { result: hints } = await measure(
      `${setting.name}: hint.list of the outdated relations`,
      () => run("hint.list", { kind: ["relation.outdated"] }),
      { basis: `SR-026, SR-261 AK5 (warm; ${COMPARE_AK4})`, thresholdMs: RESULT_MS },
    );
    expect(hints.total).toBeGreaterThanOrEqual(0);
    const { result: affected } = await measure(
      `${setting.name}: trace.affected of the variant the most criterion validities name, first page`,
      () => run("trace.affected", { ref: variant }),
      { basis: `SR-024, SR-261 AK5 (warm; ${COMPARE_AK4})`, thresholdMs: RESULT_MS },
    );
    expect(affected.total).toBeGreaterThan(0);
    const { fileSha256 } = await run("element.get", { ref: variant });
    const { result: saved } = await measure(
      `${setting.name}: element.update of the text of that variant (affected elements counted)`,
      () =>
        run("element.update", {
          ref: variant,
          expectedFileSha256: fileSha256,
          text: "Changed for the record.",
        }),
      { basis: `SR-024 AK2, SR-261 AK5 (${COMPARE_AK4})`, thresholdMs: RESULT_MS },
    );
    expect(saved.affected).toBeGreaterThan(0);
  };

  return { filter, open, recorded, entries };
};

describe("criteria with a validity of their own in 1 % of the system requirements, 50,000 elements (SR-261, SR-031, N-036)", () => {
  const { filter, open, recorded, entries } = suite({
    name: "criterion validity 1 %",
    share: 0.01,
    variants: 1,
  });

  it("[SR-082/AK-h27y] [SR-258/AK-jg42] [SR-262/AK-dq5d] applies the filter on the verification status in the view of a variant within the bound of SR-082 AK4 (SR-031 AK14)", async () => {
    const measurement = await filter();
    expect(measurement.ms, thresholdMessage(measurement)).toBeLessThanOrEqual(thresholdLimit(RESULT_MS));
  });

  it("[SR-082/AK-tndr] [SR-258/AK-gzkk] [SR-262/AK-yfg7] opens a requirement with criterion validities within the bound of SR-082 AK3 (SR-261 AK2)", async () => {
    const measurement = await open();
    expect(measurement.ms, thresholdMessage(measurement)).toBeLessThanOrEqual(thresholdLimit(OPEN_MS));
  });

  it("records evidence.status and workspace.check", recorded, 300_000);

  it("records the hints and affected elements of the criterion entries", entries, 300_000);
});

describe("criteria with a validity of their own in 25 % of the system requirements, three variants each (comparison only)", () => {
  const { filter, open, recorded, entries } = suite({
    name: "criterion validity 25 %",
    share: 0.25,
    variants: 3,
  });

  it("records the filter on the verification status in the view of a variant", async () => {
    await filter();
  });

  it("records opening a requirement with criterion validities", async () => {
    await open();
  });

  it("records evidence.status and workspace.check", recorded, 300_000);

  it("records the hints and affected elements of the criterion entries", entries, 300_000);
});
