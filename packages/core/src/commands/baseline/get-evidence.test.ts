// baseline.get with withEvidence (SR-094) on fixtures/SR-094/baseline; its README lists the
// elements, the baselines „Release 1“ (core) and „Alpine 1“ (view Alpine), both dated
// 2026-11-02T14:00:00Z, and the records. CLI end to end: packages/cli/test/e2e/baseline-get.test.ts.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import type { EvidenceRecord } from "../../evidence/index.js";
import { evidenceRecordsState } from "../../evidence/index.js";
import { currentFormsOf, currentVersionsState, NORMAL_FORM } from "../../model/index.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import * as variants from "../../variants/index.js";

vi.mock("../../variants/index.js", async (importOriginal) => {
  const original = await importOriginal<typeof variants>();
  return { ...original, resolveView: vi.fn(original.resolveView) };
});

type Output = CommandOutput<"baseline.get">;
type Entry = Output["elements"][number];
type Status = NonNullable<Entry["verification"]>[number]["status"];

const P = "94094094-0000-4000-8000-0000000000";
const ALPINE = `${P}c1`;
const COASTAL = `${P}c2`;
const V = { b1: "n1:8e4ad117d2db675a", b3: "n1:9ef6067b7d2e918b", olderB2: "n1:2222222222222222" };

const opened = async (
  files: Readonly<Record<string, string>> = {},
): Promise<{ readonly fixture: FixtureWorkspace; readonly workspace: Workspace }> => {
  const fixture = await createFixtureWorkspace({ fixture: "SR-094/baseline", files });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { fixture, workspace };
};

const get = async (workspace: Workspace, baseline: string, withEvidence = true): Promise<Output> =>
  (await invoke("baseline.get", { baseline, withEvidence }, { workspace })) as Output;

/** The views of a row: `core`, `alpine`, `coastal`. */
const VIEW_NAMES: Readonly<Record<string, string>> = {
  core: "core",
  [ALPINE]: "alpine",
  [COASTAL]: "coastal",
};

/** The rows of each entry by the last two characters of its UUID, as `view status` (`+n`: n later records). */
const rowsOf = (out: Output): Record<string, string[] | undefined> =>
  Object.fromEntries(
    out.elements.map((e) => [
      e.id.slice(-2),
      e.verification?.map(
        (r) =>
          `${String(VIEW_NAMES[r.view])} ${r.status}${r.later === undefined ? "" : ` +${String(r.later.length)}`}`,
      ),
    ]),
  );

/** The entry of `out` whose UUID ends with `tail`. */
const entry = (out: Output, tail: string): Entry => {
  const found = out.elements.find((e) => e.id.endsWith(tail));
  if (found === undefined) {
    throw new Error(`no entry ${tail}`);
  }
  return found;
};

/** The status of the core row of the entry ending with `tail`. */
const coreStatus = (out: Output, tail: string): Status | undefined =>
  entry(out, tail).verification?.find((r) => r.view === "core")?.status;

/** A baseline file dated like the fixture's, with `selection` lines and the entries `ids`. */
const baselineText = (name: string, selection: readonly string[], ids: readonly string[]): string =>
  [
    "reqseq-baseline: 1",
    `name: ${name}`,
    "date: 2026-11-02T14:00:00Z",
    ...(selection.length === 0 ? [] : ["selection:", ...selection]),
    "repositories:",
    "  - { name: system, commit: 94a094a094a094a094a094a094a094a094a094a0 }",
    "elements:",
    ...ids.map((id) => `  - { id: ${P}${id}, version: ${V.b1} }`),
    "",
  ].join("\n");

/** Replaces the records of the workspace (ThomasBirkmaier/ReqSeq-archive#127 option 1). */
const recordsAre = async (workspace: Workspace, records: readonly EvidenceRecord[]): Promise<void> => {
  await workspace.replace(
    evidenceRecordsState,
    workspace.get(evidenceRecordsState),
    Promise.resolve(records),
  );
};

describe("baseline.get withEvidence in a repository marked variant-independent (SR-173)", () => {
  it("counts the records without variant in every variant row, and merges the later ones newest first", async () => {
    const { fixture, workspace } = await opened();
    const file = await fs.readFile(fixture.path("reqseq-workspace.yaml"), "utf8");
    await fixture.write(
      "reqseq-workspace.yaml",
      file.replace("main: true", "main: true, variant-independent: true"),
    );
    const out = await get(workspace, "Release 1");
    expect(rowsOf(out)).toEqual({
      a1: undefined,
      a2: undefined,
      b1: ["core verified +1", "alpine verified +2", "coastal verified +1"],
      b2: ["core outdated +1", "alpine outdated +1"],
      b3: ["core open", "alpine open"],
      b5: ["core open", "alpine open", "coastal open"],
      b6: ["core verified", "alpine verified", "coastal verified"],
      b7: ["coastal verified"],
    });
    // Alpine's failed record at 16:00 before the core's at 15:00 (index order, newest first).
    const later = entry(out, "b1").verification?.find((r) => r.view === ALPINE)?.later;
    expect(later?.map((r) => [r.variant, r.date])).toEqual([
      [ALPINE, "2026-11-02T16:00:00Z"],
      [undefined, "2026-11-02T15:00:00Z"],
    ]);
  });
});

describe("baseline.get withEvidence of a JUnit test case for the core and a variant (SR-093 AK5)", () => {
  it("names one execution once in the later records of a variant row of a variant-independent repository", async () => {
    const { fixture, workspace } = await opened();
    const file = await fs.readFile(fixture.path("reqseq-workspace.yaml"), "utf8");
    await fixture.write(
      "reqseq-workspace.yaml",
      file.replace("main: true", "main: true, variant-independent: true"),
    );
    const run = (date: string, line: number, variant?: string): EvidenceRecord => ({
      element: `${P}b1`,
      version: V.b1,
      kind: "verification",
      method: "test",
      item: "build-45",
      result: "passed",
      date,
      testCase: "t",
      source: "junit",
      repository: "system",
      file: "evidence/run.xml",
      line,
      ...(variant === undefined ? {} : { variant }),
    });
    await recordsAre(workspace, [
      run("2026-11-02T17:00:00Z", 4),
      run("2026-11-02T17:00:00Z", 4, ALPINE),
      run("2026-11-02T15:00:00Z", 9),
    ]);
    const rows = entry(await get(workspace, "Release 1"), "b1").verification ?? [];
    expect(rows.map((r) => [VIEW_NAMES[r.view], r.later?.map((l) => [l.line, l.variant])])).toEqual([
      [
        "core",
        [
          [4, undefined],
          [9, undefined],
        ],
      ],
      [
        "alpine",
        [
          [4, ALPINE],
          [9, undefined],
        ],
      ],
      [
        "coastal",
        [
          [4, undefined],
          [9, undefined],
        ],
      ],
    ]);
  });
});

describe("baseline.get withEvidence", () => {
  it("[SR-094/AK-wm63] baseline.get withEvidence gives each requirement's status for its baseline version", async () => {
    const { fixture, workspace } = await opened();
    const out = await get(workspace, "Release 1");
    expect(rowsOf(out)).toEqual({
      a1: undefined, // needs: no verification status
      a2: undefined,
      b1: ["core verified +1", "alpine verified +1", "coastal open"],
      b2: ["core outdated +1", "alpine open"],
      b3: ["core open", "alpine open"],
      b5: ["core open", "alpine open", "coastal open"],
      b6: ["core verified", "alpine open", "coastal open"],
      b7: ["coastal verified"],
    });
    // The variants the rows name are named (ThomasBirkmaier/ReqSeq-archive#588).
    expect(out.names.map((n) => n.id)).toEqual(expect.arrayContaining([ALPINE, COASTAL]));
    const without = await get(workspace, "Release 1", false);
    expect(without.elements.some((e) => "verification" in e || "validation" in e)).toBe(false);
    // SR-0000b2 at an older version: its record of that version decides, not the current version's.
    await fixture.write(
      "baselines/older.yaml",
      baselineText("Older", [], []).replace(
        "elements:\n",
        `elements:\n  - { id: ${P}b2, version: ${V.olderB2} }\n`,
      ),
    );
    const older = await get(workspace, "Older");
    expect(older.elements[0]).toMatchObject({ state: "changed", version: V.olderB2 });
    expect(coreStatus(older, "b2")).toBe("verified");
  });

  it("[SR-094/AK-wm63] a record of the other normal form counts while the baseline version is the current one (ADR-0005)", async () => {
    const { fixture, workspace } = await opened();
    const versions = await workspace.get(currentVersionsState);
    const b1 = versions.store.byId.get(`${P}b1`)?.[0];
    const forms = b1 === undefined ? undefined : currentFormsOf(versions, b1);
    const n2 = forms?.n2;
    expect(n2).toMatch(/^n2:/);
    const at = (version: string) =>
      baselineText("N2", [], []).replace(
        "elements:\n",
        `elements:\n  - { id: ${P}b1, version: ${version} }\n`,
      );
    // The baseline stores n2 of the current version; the records store n1: they count.
    await fixture.write("baselines/n2.yaml", at(String(n2)));
    const current = await get(workspace, "N2");
    expect(current.elements[0]).toMatchObject({ state: "unchanged", version: n2 });
    expect(current.elements[0]).not.toHaveProperty("current");
    expect(coreStatus(current, "b1")).toBe("verified");
    // Another n2: no record is of it.
    await fixture.write("baselines/n2.yaml", at("n2:0000000000000000"));
    const other = await get(workspace, "N2");
    expect(other.elements[0]).toMatchObject({ state: "changed", current: forms?.[NORMAL_FORM] });
    expect(coreStatus(other, "b1")).toBe("outdated");
  });

  it("[SR-094/AK-vpcs] records are compared to the baseline by date and time, by day when one has no time, later ones of its version named", async () => {
    const { workspace } = await opened();
    const out = await get(workspace, "Release 1");
    // SR-0000b1: passed at 13:00 counts, failed at 15:00 does not and is named in its view.
    const b1 = entry(out, "b1").verification ?? [];
    expect(b1[0]).toMatchObject({ view: "core", status: "verified" });
    expect(b1[0]?.later?.map((r) => [r.date, r.result, r.file, r.evidenceSource])).toEqual([
      [
        "2026-11-02T15:00:00Z",
        "failed",
        "evidence/2026-11-02-SR-0000b1-b.md",
        "system/evidence/2026-11-02-SR-0000b1-b.md:1",
      ],
    ]);
    expect(b1[1]).toMatchObject({ view: ALPINE, status: "verified" });
    expect(b1[1]?.later?.map((r) => [r.date, r.variant])).toEqual([["2026-11-02T16:00:00Z", ALPINE]]);
    // SR-0000b2: the record of its version from the day after is named; the older version's is not.
    expect(entry(out, "b2").verification?.[0]?.later?.map((r) => r.date)).toEqual(["2026-11-03T09:00:00Z"]);
    // A record without time counts on the baseline's day (the day after: counting.test.ts); records
    // of another version dated after the baseline are not named.
    const record = (date: string, result: EvidenceRecord["result"], version = V.b3): EvidenceRecord => ({
      element: `${P}b3`,
      version,
      kind: "verification",
      method: "test",
      item: "build-44",
      result,
      date,
    });
    await recordsAre(workspace, [
      record("2026-11-03T08:00:00Z", "failed"),
      record("2026-11-04T09:00:00Z", "failed", V.olderB2),
      record("2026-11-02", "passed"),
      record("2026-11-01T09:00:00Z", "failed"),
    ]);
    const b3 = entry(await get(workspace, "Release 1"), "b3").verification?.[0];
    expect(b3).toMatchObject({ view: "core", status: "verified" });
    expect(b3?.later?.map((r) => r.date)).toEqual(["2026-11-03T08:00:00Z"]);
  });

  it("[SR-094/AK-chwr] without a counting record of the baseline version the status is outdated with older ones, else open", async () => {
    const { workspace } = await opened();
    const out = await get(workspace, "Release 1");
    // SR-0000b2: a record of an older version counts; the one of its version is dated after.
    expect(coreStatus(out, "b2")).toBe("outdated");
    expect(coreStatus(out, "b3")).toBe("open");
  });

  it("[SR-094/AK-xt47] a baseline without a variant in its selection gives a row for the core and every variant the requirement applies in", async () => {
    const { fixture, workspace } = await opened();
    const out = await get(workspace, "Release 1");
    expect(out.view).toBeUndefined();
    // Coastal excludes SR-0000b3 and replaces SR-0000b2 by SR-0000b7: no Coastal row for them, and
    // the replacing requirement has its own; SR-0000b7 is no core requirement: no core row.
    const rows = rowsOf(out);
    expect(rows["b2"]).toEqual(["core outdated +1", "alpine open"]);
    expect(rows["b3"]).toEqual(["core open", "alpine open"]);
    expect(rows["b7"]).toEqual(["coastal verified"]);
    // The rows are those of evidence.status (SR-047 AK3) when every record predates the baseline.
    const now = (await invoke(
      "evidence.status",
      { selection: { ids: [`${P}b6`, `${P}b7`] } },
      { workspace },
    )) as CommandOutput<"evidence.status">;
    expect(now.elements.map((e) => e.verification)).toEqual([
      entry(out, "b6").verification,
      entry(out, "b7").verification,
    ]);
    // A stored view core is no variant: every row.
    await fixture.write("baselines/core.yaml", baselineText("Core", ["  view: core"], ["b1"]));
    expect(rowsOf(await get(workspace, "Core"))["b1"]).toEqual(rows["b1"]);
  });

  it("[SR-094/AK-g0b5] a baseline with a variant in its selection gives only that variant's row", async () => {
    const { fixture, workspace } = await opened();
    const out = await get(workspace, "Alpine 1");
    expect(out.view).toBe(ALPINE);
    expect(rowsOf(out)).toEqual({ b1: ["alpine verified +1"], b4: ["alpine verified"] });
    // A requirement that does not apply in the variant: no row.
    await fixture.write(
      "baselines/coastal.yaml",
      baselineText("Coastal 1", [`  view: { id: ${COASTAL}, title: Coastal }`], ["b1", "b3"]),
    );
    expect(rowsOf(await get(workspace, "Coastal 1"))).toEqual({ b1: ["coastal open"], b3: [] });
  });

  it("[SR-047/AK-kp30] a baseline over its view keeps the rows of a variant with an invalid status, one without a view has none", async () => {
    // Alpine is obsolete, a status the metamodel marks invalid.
    const { workspace } = await opened({
      "variants/VAR-0000000000c1.md": `---\nid: ${ALPINE}\ntype: variant\nstatus: obsolete\ntitle: Alpine\n---\n`,
    });
    // Without a view as the requirement's status shows it (SR-094 AK4, SR-047 AK3): no Alpine row.
    const rows = rowsOf(await get(workspace, "Release 1"));
    expect([rows["b1"], rows["b2"], rows["b7"]]).toEqual([
      ["core verified +1", "coastal open"],
      ["core outdated +1"],
      ["coastal verified"],
    ]);
    // Over Alpine's view: its rows, as before (SR-094 AK5).
    expect(rowsOf(await get(workspace, "Alpine 1"))).toEqual({
      b1: ["alpine verified +1"],
      b4: ["alpine verified"],
    });
  });

  it("[SR-094/AK-t5wy] a baseline's status has no indirect verification", async () => {
    const { workspace } = await opened();
    // SR-0000b5 has no record; its child SR-0000b6 passed: indirect now, open in the baseline.
    const now = (await invoke(
      "element.get",
      { ref: `${P}b5` },
      { workspace },
    )) as CommandOutput<"element.get">;
    expect(now.element.verification?.[0]).toEqual({ view: "core", status: "indirect" });
    const out = await get(workspace, "Release 1");
    expect(coreStatus(out, "b5")).toBe("open");
    expect(coreStatus(out, "b6")).toBe("verified");
  });

  it("[SR-094/AK-gdxy] a baseline gives the validation status at the baseline version by the date rule, without view", async () => {
    const { workspace } = await opened();
    const out = await get(workspace, "Release 1");
    // N-0000a1: validated at 13:00 counts, failed at 15:00 is named; N-0000a2, a need without
    // records, is open (SR-038); requirements without validation records have none.
    expect(entry(out, "a1")).toMatchObject({ validation: "validated" });
    expect(entry(out, "a1").validationLater?.map((r) => [r.date, r.result, r.evidenceSource])).toEqual([
      ["2026-11-02T15:00:00Z", "failed", "system/evidence/2026-11-02-N-0000a1-b.md:1"],
    ]);
    expect(entry(out, "a2")).toMatchObject({ validation: "open" });
    expect(entry(out, "a2").validationLater).toBeUndefined();
    expect(entry(out, "b1").validation).toBeUndefined();
    // A requirement with validation records has one too; only records of the core count (D-026),
    // and a record of another version dated after is not named.
    const record = (date: string, result: EvidenceRecord["result"], more = {}): EvidenceRecord => ({
      element: `${P}b3`,
      version: V.b3,
      kind: "validation",
      result,
      date,
      ...more,
    });
    await recordsAre(workspace, [
      record("2026-11-03T09:00:00Z", "passed", { variant: ALPINE }),
      record("2026-11-03T08:00:00Z", "passed", { version: V.olderB2 }),
      record("2026-11-02T09:00:00Z", "failed"),
    ]);
    const b3 = entry(await get(workspace, "Release 1"), "b3");
    expect(b3.validation).toBe("failed");
    expect(b3.validationLater).toBeUndefined();
  });

  it("a baseline gives an inconclusive validation at the baseline version with its reason (SR-094 AK7, SR-172)", async () => {
    const { workspace } = await opened();
    const record = (date: string, result: EvidenceRecord["result"], more = {}): EvidenceRecord => ({
      element: `${P}b3`,
      version: V.b3,
      kind: "validation",
      result,
      date,
      ...more,
    });
    await recordsAre(workspace, [
      record("2026-11-03T09:00:00Z", "passed"),
      record("2026-11-02T09:00:00Z", "inconclusive", { reason: "No frost yet" }),
    ]);
    const b3 = entry(await get(workspace, "Release 1"), "b3");
    expect([b3.validation, b3.validationReason, b3.validationLater?.length]).toEqual([
      "inconclusive",
      "No frost yet",
      1,
    ]);
  });

  it("takes the stored view alone when the selection cannot be resolved, and leaves the rows out when that cannot be either", async () => {
    const { fixture, workspace } = await opened();
    await fixture.write(
      "baselines/gone-filter.yaml",
      baselineText("Gone filter", ["  filter: gone", `  view: { id: ${ALPINE}, title: Alpine }`], ["b1"]),
    );
    await fixture.write(
      "baselines/gone-view.yaml",
      baselineText("Gone view", [`  view: { id: ${P}ff, title: Gone }`], ["a1", "b1"]).replace(
        `${P}a1, version: ${V.b1}`,
        `${P}a1, version: n1:0f4eeb8cbba2ffee`,
      ),
    );
    await fixture.write("baselines/gone-core.yaml", baselineText("Gone core", ["  filter: gone"], ["b1"]));
    await fixture.write("baselines/ids.yaml", baselineText("Ids", ["  ids:", `    - ${P}b1`], ["b1"]));
    expect(rowsOf(await get(workspace, "Ids"))["b1"]).toEqual([
      "core verified +1",
      "alpine verified +1",
      "coastal open",
    ]);
    const filter = await get(workspace, "Gone filter");
    expect(rowsOf(filter)["b1"]).toEqual(["alpine verified +1"]);
    // Without Git, each output also says why the versions have no date (SR-254).
    expect(filter.problems?.map((p) => p.code)).toEqual(["baseline.invalid", "version.date-unavailable"]);
    expect(rowsOf(await get(workspace, "Gone core"))["b1"]).toHaveLength(3);
    const view = await get(workspace, "Gone view");
    expect(rowsOf(view)).toEqual({ a1: undefined, b1: undefined });
    // The validation status has no view: it stays.
    expect(entry(view, "a1").validation).toBe("validated");
    expect(view.problems?.map((p) => p.message)).toEqual([
      expect.stringContaining("stored selection"),
      expect.stringContaining("the evidence is left out"),
      expect.stringContaining("Git cannot read repository"),
    ]);
    vi.mocked(variants.resolveView).mockImplementationOnce(() => {
      throw new Error("bug");
    });
    await expect(get(workspace, "Gone filter")).rejects.toThrow("Internal error in baseline.get");
  });

  it("gives every row open while the metamodel is not valid", async () => {
    const { fixture, workspace } = await opened();
    await fixture.write("metamodel/broken.yaml", "properties: [\n");
    const out = await get(workspace, "Release 1");
    expect(entry(out, "b1").verification?.every((r) => r.status === "open" && r.later === undefined)).toBe(
      true,
    );
  });
});

// fixtures/SR-031/criteria (see its README) with a baseline of the current versions, dated after its
// records: the rows count the acceptance criteria of the baseline's version as evidence.status does.
describe("baseline.get withEvidence per acceptance criterion (SR-031, SR-094)", () => {
  const E = "31313131-0000-4000-8000-3131310000e";
  const VERSIONS: Readonly<Record<string, string>> = {
    "1": "n2:1875398a745affa9",
    "2": "n2:2ad5addba93438af",
    "4": "n2:a2088bc3e2819093",
  };
  const BASELINE =
    [
      "reqseq-baseline: 1",
      "name: Criteria 1",
      "date: 2026-11-04T10:00:00Z",
      "repositories:",
      "  - { name: system, commit: 31a031a031a031a031a031a031a031a031a031a0 }",
      "elements:",
      ...Object.entries(VERSIONS).map(([n, version]) => `  - { id: ${E}${n}, version: ${version} }`),
    ].join("\n") + "\n";
  const E1 =
    "---\nid: 31313131-0000-4000-8000-3131310000e1\ntype: system-requirement\nstatus: draft\ntitle: Show wind speed\n" +
    "requirement-type: functional\nacceptance-criteria:\n  - Given wind, then the speed shows.\n  - Given no wind, then 0 shows.\n" +
    "  - Given a gust, then the peak shows.\n  - Given a storm, then a warning shows.\n---\n\nShow wind speed.\n";

  const openCriteria = async (git: boolean) => {
    const fixture = await createFixtureWorkspace({
      fixture: "SR-031/criteria",
      files: { "baselines/criteria-1.yaml": BASELINE },
      ...(git ? { git: true as const } : {}),
    });
    onTestFinished(() => fixture.cleanup());
    return fixture;
  };
  const criteriaRows = async (root: string) => {
    const workspace = new Workspace(root);
    onTestFinished(() => workspace.close());
    const out = await get(workspace, "Criteria 1");
    return Object.fromEntries(out.elements.map((e) => [e.id.slice(-2), e.verification]));
  };

  it("[SR-031/AK-yscc] a baseline of the current version counts the criteria its records verify, 2 of 3", async () => {
    const fixture = await openCriteria(false);
    expect(await criteriaRows(fixture.root)).toEqual({
      e1: [
        {
          view: "core",
          status: "open",
          criteria: {
            verified: 2,
            total: 3,
            notVerified: [{ criterion: 3, text: expect.any(String) as string }],
          },
        },
      ],
      e2: [{ view: "core", status: "verified", criteria: { verified: 2, total: 2 } }],
      e4: [
        {
          view: "core",
          status: "failed",
          criteria: {
            verified: 1,
            total: 2,
            notVerified: [{ criterion: 2, text: expect.any(String) as string }],
          },
        },
      ],
    });
  });

  it("counts the criteria of an older baseline version from Git, not those of the file now", async () => {
    const fixture = await openCriteria(true);
    // A fourth criterion: a new version, the baseline still holds the one with three.
    await fixture.write("requirements/SR-3131310000e1.md", E1);
    await fixture.commit();
    const rows = await criteriaRows(fixture.root);
    expect(rows["e1"]).toEqual([
      {
        view: "core",
        status: "open",
        criteria: {
          verified: 2,
          total: 3,
          notVerified: [{ criterion: 3, text: expect.any(String) as string }],
        },
      },
    ]);
  });

  it("without the criteria of the version gives no count: open, verified by records for all, failed (#985)", async () => {
    const fixture = await openCriteria(false);
    await fixture.write("requirements/SR-3131310000e1.md", E1);
    await fixture.write(
      "requirements/SR-3131310000e2.md",
      "---\nid: 31313131-0000-4000-8000-3131310000e2\ntype: system-requirement\nstatus: draft\ntitle: Show wind direction\n" +
        "requirement-type: functional\nacceptance-criteria:\n  - Given wind, then the direction shows.\n---\n\nChanged.\n",
    );
    await fixture.write(
      "requirements/SR-3131310000e4.md",
      "---\nid: 31313131-0000-4000-8000-3131310000e4\ntype: system-requirement\nstatus: draft\ntitle: Show humidity\n" +
        "requirement-type: functional\n---\n\nChanged.\n",
    );
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    const out = await get(workspace, "Criteria 1");
    expect(
      Object.fromEntries(out.elements.map((e) => [e.id.slice(-2), [e.verification, e.criteriaUnknown]])),
    ).toEqual({
      e1: [[{ view: "core", status: "open" }], true],
      e2: [[{ view: "core", status: "verified" }], true],
      e4: [[{ view: "core", status: "failed" }], true],
    });
  });
});

// fixtures/SR-261/views (see its README): a baseline of SR-0000d1, then a commit in which AK2 (ktwo) holds
// `not-in` Coast instead of `only-in` Coast; the passed record for Mountain names AK1 (kone).
describe("baseline.get withEvidence with a criterion validity changed since (SR-094 AK8)", () => {
  const D1 = "26126126-0000-4000-8000-0000000000d1";
  const COAST = "26126126-0000-4000-8000-0000000000a1";
  const BASELINE =
    "reqseq-baseline: 1\nname: Views 1\ndate: 2026-12-02T10:00:00Z\nrepositories:\n" +
    "  - { name: system, commit: 26a026a026a026a026a026a026a026a026a026a0 }\nelements:\n" +
    `  - { id: ${D1}, version: n2:d34c9e129eb2c7e0 }\n`;
  const changed = async (git: boolean) => {
    const fixture = await createFixtureWorkspace({
      fixture: "SR-261/views",
      files: { "baselines/views-1.yaml": BASELINE },
      ...(git ? { git: true as const } : {}),
    });
    onTestFinished(() => fixture.cleanup());
    const file = fixture.path("requirements/SR-0000000000d1.md");
    await fixture.write(
      "requirements/SR-0000000000d1.md",
      (await fs.readFile(file, "utf8")).replace("only-in:", "not-in:"),
    );
    if (git) {
      await fixture.commit();
    }
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    const out = await get(workspace, "Views 1");
    const [d1] = out.elements;
    return { out, d1 };
  };
  const rows = (d1: Entry | undefined) =>
    d1?.verification?.map((r) => [
      r.view === "core" ? "core" : r.view === COAST ? "coast" : "mountain",
      r.status,
      r.criteria?.verified,
      r.criteria?.total,
    ]);

  it("[SR-094/AK-d34z] status and share per view count the criteria that hold there by the validity of the baseline's version", async () => {
    const { out, d1 } = await changed(true);
    // Then AK2 held only in Coast: the core counts AK1 and AK3, Mountain only AK1, which its record verifies.
    // Now it would be 0 of 3 in the core and 1 of 2 in Mountain.
    expect(rows(d1)).toEqual([
      ["core", "open", 0, 2],
      ["coast", "open", 0, 3],
      ["mountain", "verified", 1, 1],
    ]);
    expect(d1?.criteriaUnknown).toBeUndefined();
    expect(String((out as { answer?: unknown }).answer)).not.toContain("criteriaUnknown");
  });

  it("[SR-094/AK-d34z] without the baseline's version in Git each criterion holds wherever the requirement holds, and the output says so", async () => {
    const { out, d1 } = await changed(false);
    expect(d1?.criteriaUnknown).toBe(true);
    expect(d1?.versionDate).toBeNull();
    // The criteria the records name, without validity: Mountain's record of AK1 counts; no share is given.
    expect(rows(d1)).toEqual([
      ["core", "open", undefined, undefined],
      ["coast", "open", undefined, undefined],
      ["mountain", "open", undefined, undefined],
    ]);
    expect(String((out as { answer?: unknown }).answer)).toContain(
      "the acceptance criteria of 1 entry on this page cannot be read from the Git history, so each counts in every view its requirement applies in (criteriaUnknown)",
    );
  });
});
