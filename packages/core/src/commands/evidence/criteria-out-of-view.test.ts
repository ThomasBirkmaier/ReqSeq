// Evidence for acceptance criteria outside a view (SR-047 AK7, AK8, SR-029 AK10, AK14) on
// fixtures/SR-261/views: SR-0000d1 has AK1 (kone) without validity, AK2 (ktwo) only in Coast (a1) and
// AK3 (kthr) not in Mountain (b2). The same on every access in packages/cli/test/cross-access.test.ts.
import fs from "node:fs/promises";
import path from "node:path";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

const P = "26126126-0000-4000-8000-0000000000";
const D1 = `${P}d1`;
const MOUNTAIN = `${P}b2`;
const D1_VERSION = "n2:d34c9e129eb2c7e0";
const DATE = "2026-12-02T10:00:00Z";

/** The fixture's workspace file, with `system` marked `variant-independent` (SR-173). */
const INDEPENDENT =
  "reqseq-workspace: 1\nname: Weather station\nrepositories:\n" +
  '  - { name: system, url: "git@git.example.com:ws/system.git", main: true, variant-independent: true }\n' +
  "metamodel: { repository: system, path: metamodel }\nevidence:\n  - { repository: system, path: evidence }\n";

/**
 * SR-0000d4, valid only in Mountain, with AK1 (kfou) only in Coast and AK2 (ksix) without validity: a
 * record of the core counts in Mountain alone through SR-173, where AK1 does not hold.
 */
const D4 = {
  "requirements/SR-0000000000d4.md":
    `---\nid: ${P}d4\ntype: system-requirement\nstatus: draft\ntitle: Show the hail\nrequirement-type: functional\n` +
    `validity:\n  - { id: ${P}b2, version: n2:22b0303ec030d854, title: Mountain }\n` +
    "acceptance-criteria:\n  - key: kfou\n    text: Given the coast, then hail shows.\n    only-in:\n" +
    `      - { id: ${P}a1, version: n2:22b0303ec030d854, title: Coast }\n` +
    "  - key: ksix\n    text: Given hail, then it shows.\n---\n",
};

const open = async (
  files: Readonly<Record<string, string>> = {},
): Promise<{ fixture: FixtureWorkspace; workspace: Workspace }> => {
  const fixture = await createFixtureWorkspace({ fixture: "SR-261/views", files });
  const workspace = new Workspace(fixture.root);
  onTestFinished(async () => {
    await workspace.close();
    await fixture.cleanup();
  });
  return { fixture, workspace };
};

/** A verification record of SR-0000d1 naming `criteria`, for `variant` when given, of `version`. */
const recordFile = (criteria: string, variant?: string, version = D1_VERSION): string =>
  `---\nreqseq-record: 1\nkind: verification\nelement: ${D1}\nversion: ${version}\nmethod: test\n` +
  `${variant === undefined ? "" : `variant: ${variant}\n`}item: build-261\nresult: passed\ndate: ${DATE}\ncriteria: [${criteria}]\n---\n`;

/** The files of the evidence folder. */
const evidenceFiles = async (fixture: FixtureWorkspace): Promise<string[]> =>
  (await fs.readdir(path.join(fixture.root, "evidence"))).sort();

/** `evidence.record` of SR-0000d1 with `criteria`, for `variant` when given. */
const record = (
  workspace: Workspace,
  criteria: readonly string[],
  variant?: string,
): Promise<CommandOutput<"evidence.record">> =>
  invoke(
    "evidence.record",
    {
      ref: "SR-0000d1",
      kind: "verification",
      method: "test",
      item: "build-261",
      result: "passed",
      date: DATE,
      criteria: [...criteria],
      ...(variant === undefined ? {} : { variant }),
    },
    { workspace },
  ) as Promise<CommandOutput<"evidence.record">>;

/** The findings `evidence.criteria-not-applying` of `workspace.check`. */
const findings = async (workspace: Workspace): Promise<CommandOutput<"workspace.check">["problems"]> =>
  ((await invoke("workspace.check", {}, { workspace })) as CommandOutput<"workspace.check">).problems.filter(
    (p) => p.code === "evidence.criteria-not-applying",
  );

/** `evidence.enrichJunit` of `evidence/run.xml` holding the test cases `cases`, with the given views. */
const enrich = async (
  cases: string,
  input: { readonly variant?: readonly string[]; readonly skipNotInView?: boolean } = {},
  files: Readonly<Record<string, string>> = {},
): Promise<{
  readonly out: CommandOutput<"evidence.enrichJunit">;
  readonly written: string;
  readonly before: string;
}> => {
  const before = `<testsuite name="s">${cases}</testsuite>\n`;
  const { fixture, workspace } = await open({ ...files, "evidence/run.xml": before });
  const out = (await invoke(
    "evidence.enrichJunit",
    {
      file: "evidence/run.xml",
      item: "build-261",
      date: DATE,
      ...(input.variant === undefined ? {} : { variant: [...input.variant] }),
      ...(input.skipNotInView === undefined ? {} : { skipNotInView: input.skipNotInView }),
    },
    { workspace },
  )) as CommandOutput<"evidence.enrichJunit">;
  return { out, written: await fs.readFile(path.join(fixture.root, "evidence/run.xml"), "utf8"), before };
};

describe("a record for acceptance criteria outside its view is refused (SR-047 AK7)", () => {
  it("[SR-047/AK-wq7v] evidence.record refuses a record that names only criteria not holding in its view, names the reason and writes nothing", async () => {
    const { fixture, workspace } = await open();
    const files = await evidenceFiles(fixture);
    // AK2 holds only in Coast: not in Mountain, and not in the core.
    for (const variant of ["VAR-0000b2", undefined]) {
      const error = await record(workspace, ["ktwo"], variant).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CommandError);
      expect(error).toMatchObject({
        code: "input.invalid",
        details: {
          fields: ["criteria"],
          reason: "criteria-not-applying",
          ...(variant === undefined ? {} : { variant: MOUNTAIN }),
        },
      });
      expect((error as CommandError).message).toBe(
        `Not written: SR-0000d1 names only acceptance criteria that do not hold in ${variant === undefined ? "the core" : "the variant VAR-0000b2"} (AK2 (ktwo)), so a record for them there would count for none of them`,
      );
    }
    // AK3 does not hold in Mountain either.
    await expect(record(workspace, ["ktwo", "kthr"], "VAR-0000b2")).rejects.toMatchObject({
      details: { reason: "criteria-not-applying" },
    });
    expect(await evidenceFiles(fixture)).toEqual(files);
  });

  it("[SR-047/AK-wq7v] a record that names one criterion holding in its view is written", async () => {
    const { fixture, workspace } = await open();
    const files = await evidenceFiles(fixture);
    await record(workspace, ["ktwo", "kone"], "VAR-0000b2");
    await record(workspace, ["ktwo"], "VAR-0000a1");
    await record(workspace, ["kthr"]);
    expect((await evidenceFiles(fixture)).length).toBe(files.length + 3);
  });

  it("[SR-261/AK-sz9x] writes a record for a criterion whose faulty validity makes it hold wherever the requirement holds", async () => {
    // AK2's only-in also names a variant that does not exist: the check's error, and until it is
    // fixed AK2 holds everywhere, for the refusal as for the status.
    const d1 = await fs.readFile(
      path.join(import.meta.dirname, "../../../../../fixtures/SR-261/views/requirements/SR-0000000000d1.md"),
      "utf8",
    );
    const gone = `      - { id: ${P}e9, version: n2:22b0303ec030d854, title: Gone }\n`;
    const faulty = d1.replace("title: Coast }\n", `title: Coast }\n${gone}`);
    expect(faulty).toContain(gone);
    const { fixture, workspace } = await open({ "requirements/SR-0000000000d1.md": faulty });
    const files = await evidenceFiles(fixture);
    await record(workspace, ["ktwo"], "VAR-0000b2");
    await record(workspace, ["ktwo"]);
    expect((await evidenceFiles(fixture)).length).toBe(files.length + 2);
    const check = (await invoke("workspace.check", {}, { workspace })) as CommandOutput<"workspace.check">;
    expect(check.problems.map((p) => p.code)).toContain("relation.missing-target");
    expect(check.problems.map((p) => p.code)).not.toContain("evidence.criteria-not-applying");
  });

  it("[SR-047/AK-wq7v] a record of the core of a variant-independent requirement counts for a criterion that holds in a variant (SR-173 AK3), so it is written", async () => {
    const { fixture, workspace } = await open({ "reqseq-workspace.yaml": INDEPENDENT });
    const files = await evidenceFiles(fixture);
    await record(workspace, ["ktwo"]);
    expect((await evidenceFiles(fixture)).length).toBe(files.length + 1);
  });
});

describe("criteria outside every view a record of the core counts in (SR-047 AK7, SR-173)", () => {
  it("[SR-047/AK-wq7v] refuses a record of the core of a variant-independent requirement whose criteria hold in none of the variants that hold it", async () => {
    const { fixture, workspace } = await open({ "reqseq-workspace.yaml": INDEPENDENT, ...D4 });
    const files = await evidenceFiles(fixture);
    const input = { kind: "verification", method: "test", item: "build-261", result: "passed", date: DATE };
    await expect(
      invoke("evidence.record", { ref: "SR-0000d4", criteria: ["kfou"], ...input }, { workspace }),
    ).rejects.toMatchObject({
      details: { reason: "criteria-not-applying" },
      message:
        "Not written: SR-0000d4 names only acceptance criteria that do not hold in the core or any variant that holds it (AK1 (kfou)), so a record for them there would count for none of them",
    });
    expect(await evidenceFiles(fixture)).toEqual(files);
  });
});

describe("the check reports a read record for criteria outside its view (SR-047 AK8)", () => {
  it("[SR-047/AK-j8z4] reports a record of the current version that names only criteria not holding in its view, with record, requirement, view and criteria", async () => {
    const { workspace } = await open({
      "evidence/mountain.md": recordFile("ktwo, kthr", MOUNTAIN),
      "evidence/zcore.md": recordFile("ktwo"),
    });
    expect(await findings(workspace)).toEqual([
      {
        code: "evidence.criteria-not-applying",
        severity: "warning",
        message:
          "The verification record of SR-0000d1 for the variant VAR-0000b2 counts for no acceptance criterion: SR-0000d1 names only acceptance criteria that do not hold in the variant VAR-0000b2 (AK2 (ktwo), AK3 (kthr)), so a record for them there would count for none of them",
        repository: "system",
        file: "evidence/mountain.md",
        line: 1,
        targetId: D1,
        targetRepository: "system",
        targetShortId: "SR-0000d1",
        view: MOUNTAIN,
        criteria: [
          expect.objectContaining({
            criterion: 2,
            key: "ktwo",
            validity: {
              kind: "only-in",
              variants: [{ id: `${P}a1`, version: "n2:22b0303ec030d854", title: "Coast" }],
            },
          }),
          expect.objectContaining({
            criterion: 3,
            key: "kthr",
            validity: {
              kind: "not-in",
              variants: [{ id: MOUNTAIN, version: "n2:22b0303ec030d854", title: "Mountain" }],
            },
          }),
        ],
      },
      expect.objectContaining({
        file: "evidence/zcore.md",
        view: "core",
        message:
          "The verification record of SR-0000d1 for the core counts for no acceptance criterion: SR-0000d1 names only acceptance criteria that do not hold in the core (AK2 (ktwo)), so a record for them there would count for none of them",
      }),
    ]);
  });

  it("[SR-047/AK-j8z4] reports nothing for a record that counts for one of its criteria, one of an older version, or one whose test case counts in another view", async () => {
    const junit =
      `<testsuite name="s"><testcase name="fog"><properties>` +
      `<property name="reqseq:element" value="${D1}"/><property name="reqseq:version" value="${D1_VERSION}"/>` +
      `<property name="reqseq:item" value="build-261"/><property name="reqseq:date" value="${DATE}"/>` +
      `<property name="reqseq:variant" value="core"/><property name="reqseq:variant" value="${MOUNTAIN}"/>` +
      `<property name="reqseq:criterion" value="${D1}:kthr"/>` +
      `</properties></testcase></testsuite>\n`;
    const { workspace } = await open({
      "evidence/one-holds.md": recordFile("ktwo, kone", MOUNTAIN),
      "evidence/older.md": recordFile("ktwo", MOUNTAIN, "n2:0000000000000000"),
      "evidence/run.xml": junit,
    });
    expect(await findings(workspace)).toEqual([]);
  });

  it("[SR-047/AK-j8z4] reports both records of one test case for two views when neither counts for a criterion", async () => {
    const junit =
      `<testsuite name="s"><testcase name="waves"><properties>` +
      `<property name="reqseq:element" value="${D1}"/><property name="reqseq:version" value="${D1_VERSION}"/>` +
      `<property name="reqseq:item" value="build-261"/><property name="reqseq:date" value="${DATE}"/>` +
      `<property name="reqseq:variant" value="core"/><property name="reqseq:variant" value="${MOUNTAIN}"/>` +
      `<property name="reqseq:criterion" value="${D1}:ktwo"/>` +
      `</properties></testcase></testsuite>\n`;
    const { workspace } = await open({ "evidence/run.xml": junit });
    expect((await findings(workspace)).map((p) => [p.file, p.view])).toEqual([
      ["evidence/run.xml", "core"],
      ["evidence/run.xml", MOUNTAIN],
    ]);
  });

  it("[SR-047/AK-j8z4] a record of the core of a variant-independent requirement counts for a criterion that holds in a variant (SR-173 AK3)", async () => {
    const { workspace } = await open({
      "reqseq-workspace.yaml": INDEPENDENT,
      "evidence/core.md": recordFile("ktwo"),
    });
    expect(await findings(workspace)).toEqual([]);
  });
});

describe("enriching test cases for criteria outside a view (SR-029 AK10, AK14)", () => {
  it("[SR-029/AK-zyp3] a test case without criterion keys holds for the criteria that hold in its view", async () => {
    const { fixture, workspace } = await open({
      "evidence/run.xml": `<testsuite name="s"><testcase name="[SR-0000d1] wind"/></testsuite>\n`,
    });
    const out = (await invoke(
      "evidence.enrichJunit",
      { file: "evidence/run.xml", item: "build-261", date: DATE, variant: ["VAR-0000b2"] },
      { workspace },
    )) as CommandOutput<"evidence.enrichJunit">;
    expect(out).toMatchObject({ testCases: 1, problems: [] });
    expect(await fs.readFile(path.join(fixture.root, "evidence/run.xml"), "utf8")).not.toContain(
      "reqseq:criterion",
    );
    const status = (await invoke(
      "evidence.status",
      { selection: { ids: [D1] } },
      { workspace },
    )) as CommandOutput<"evidence.status">;
    // In Mountain only AK1 holds: AK2 only in Coast, AK3 not in Mountain.
    const row = status.elements[0]?.verification?.find((v) => v.view === MOUNTAIN);
    expect(row).toMatchObject({ status: "verified", criteria: { total: 1 } });
  });

  it("[SR-029/AK-f30f] without the option refuses a test case whose named criteria hold in none of one of its views, and leaves it unchanged", async () => {
    // AK3 (kthr) holds in the core, not in Mountain.
    const { out, written, before } = await enrich(`<testcase name="[SR-0000d1/AK-kthr] fog"/>`, {
      variant: ["core", "VAR-0000b2"],
    });
    expect(written).toBe(before);
    expect(out.problems).toEqual([
      expect.objectContaining({
        code: "evidence.invalid-record",
        severity: "error",
        message:
          'Test case "[SR-0000d1/AK-kthr] fog" (line 1) is not enriched: SR-0000d1 names only acceptance criteria that do not hold in the variant VAR-0000b2 (AK3 (kthr)), so a record for them there would count for none of them; give skipNotInView to count it only where the acceptance criteria it names hold',
      }),
    ]);
    // Without given views the test case is for the core, where AK2 does not hold.
    const core = await enrich(`<testcase name="[SR-0000d1/AK-ktwo] waves"/>`);
    expect(core.written).toBe(core.before);
    expect(core.out.problems.map((p) => p.code)).toEqual(["evidence.invalid-record"]);
  });

  it("[SR-029/AK-f30f] with the option leaves out a requirement whose named criteria hold in none of the given views, and enriches one whose criteria hold in some with all its keys", async () => {
    const { out, written } = await enrich(
      `<testcase name="[SR-0000d1/AK-ktwo] waves"/>` +
        `<testcase name="[SR-0000d1/AK-kthr] [SR-0000d1/AK-ktwo] fog"/>` +
        `<testcase name="[SR-0000d1/AK-ktwo] [SR-0000d3] [SR-0000d4/AK-kfou] sand"><properties>` +
        `<property name="reqseq:criterion" value="SR-0000d1:ktwo"/></properties></testcase>`,
      { variant: ["core", "VAR-0000b2"], skipNotInView: true },
      D4,
    );
    expect(out).toMatchObject({ testCases: 2, notInView: 3, problems: [] });
    // SR-0000d1 (AK2 in neither view) and SR-0000d4 (only in Mountain, AK1 only in Coast) are left out
    // with their criteria, also the hand-written one; SR-0000d3 is enriched for both views.
    const sand = written.slice(written.indexOf("sand"));
    expect(sand).toContain(`name="reqseq:element" value="${P}d3"`);
    expect(sand).not.toContain("reqseq:criterion");
    expect(sand).not.toContain(D1);
    expect(sand).not.toContain(`${P}d4`);
    // AK2 holds in neither view: no requirement, only the marks of the given views (AK12).
    const waves = written.slice(written.indexOf("waves"), written.indexOf("fog"));
    expect(waves).toContain(`<property name="reqseq:not-in-view" value="core"/>`);
    expect(waves).toContain(`<property name="reqseq:not-in-view" value="${MOUNTAIN}"/>`);
    expect(waves).not.toContain("reqseq:element");
    // AK3 holds in the core: enriched for both views with both keys; each record counts per SR-031 AK14.
    const fog = written.slice(written.indexOf("fog"), written.indexOf("sand"));
    expect(fog).toContain(`value="${D1}:kthr"`);
    expect(fog).toContain(`value="${D1}:ktwo"`);
    expect(fog).toContain(`name="reqseq:variant" value="${MOUNTAIN}"`);
  });

  it("[SR-029/AK-f30f] leaves a hand-written criterion the current version does not have to the check", async () => {
    const { out, written } = await enrich(
      `<testcase name="[SR-0000d1] wind"><properties>` +
        `<property name="reqseq:criterion" value="SR-0000d1:kzzz"/></properties></testcase>`,
      { variant: ["VAR-0000b2"] },
    );
    expect(out).toMatchObject({ testCases: 1, problems: [] });
    expect(written).toContain(`value="${D1}:kzzz"`);
  });

  it("[SR-029/AK-f30f] counts a criterion that holds in a variant through SR-173 for a test case of the core of a variant-independent requirement", async () => {
    const before = `<testsuite name="s"><testcase name="[SR-0000d1/AK-ktwo] waves"/></testsuite>\n`;
    const { fixture, workspace } = await open({
      "reqseq-workspace.yaml": INDEPENDENT,
      "evidence/run.xml": before,
    });
    const out = (await invoke(
      "evidence.enrichJunit",
      { file: "evidence/run.xml", item: "build-261", date: DATE },
      { workspace },
    )) as CommandOutput<"evidence.enrichJunit">;
    expect(out.problems.filter((p) => p.severity === "error")).toEqual([]);
    expect(await fs.readFile(path.join(fixture.root, "evidence/run.xml"), "utf8")).toContain(`${D1}:ktwo`);
  });
});
