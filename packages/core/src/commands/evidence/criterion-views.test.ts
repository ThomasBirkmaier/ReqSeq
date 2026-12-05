// Criterion validity in views and status (SR-261 AK2, SR-031 AK16, SR-028 AK4, SR-093 AK4, SR-136,
// SR-205 AK5, SR-036 AK7, SR-120 AK2) on the example set of SR-261: variants A, B, C; R1 without validity with AK1 without
// validity, AK2 only in A and AK3 not in B; R2 valid in A and B with AK1 not in A; R3 in the core,
// excluded by C, with AK1 only in C. The pure rule is tested in evidence/criterion-views.test.ts; the
// same on every access in packages/cli/test/cross-access.test.ts.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandName, CommandOutput } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

const P = "26126126-0000-4000-8000-0000000000";
const A = `${P}a1`;
const B = `${P}b2`;
const C = `${P}c3`;
const R1 = `${P}d1`;
const R2 = `${P}d2`;
const R3 = `${P}d3`;
const R4 = `${P}d4`;
const R5 = `${P}d5`;
const R6 = `${P}d6`;
const LETTER: Readonly<Record<string, string>> = { core: "core", [A]: "A", [B]: "B", [C]: "C" };

const entry = (id: string, title: string): string =>
  `{ id: ${id}, version: n2:0000000000000000, title: ${title} }`;

const variant = (id: string, title: string, more: readonly string[] = []): string =>
  ["---", `id: ${id}`, "type: variant", "status: draft", `title: ${title}`, ...more, "---", ""].join("\n");

const requirement = (id: string, title: string, lines: readonly string[]): string =>
  [
    "---",
    `id: ${id}`,
    "type: system-requirement",
    "status: draft",
    `title: ${title}`,
    "requirement-type: functional",
    ...lines,
    "---",
    "",
  ].join("\n");

const FILES: Readonly<Record<string, string>> = {
  "reqseq-workspace.yaml": [
    "reqseq-workspace: 1",
    "name: Weather station",
    "repositories:",
    '  - { name: system, url: "git@git.example.com:ws/system.git", main: true, variant-independent: MARK }',
    "metamodel: { repository: system, path: metamodel }",
    "evidence:",
    "  - { repository: system, path: evidence }",
    "",
  ].join("\n"),
  "variants/VAR-0000000000a1.md": variant(A, "Coast"),
  "variants/VAR-0000000000b2.md": variant(B, "Mountain"),
  "variants/VAR-0000000000c3.md": variant(C, "Desert", [`excludes: [${entry(R3, "Gusts")}]`]),
  "requirements/SR-0000000000d1.md": requirement(R1, "Show the wind", [
    "acceptance-criteria:",
    "  - key: kone",
    "    text: Given wind, then it shows.",
    "  - key: ktwo",
    "    text: Given the coast, then waves show.",
    "    only-in:",
    `      - ${entry(A, "Coast")}`,
    "  - key: kthr",
    "    text: Given low ground, then fog shows.",
    "    not-in:",
    `      - ${entry(B, "Mountain")}`,
  ]),
  "requirements/SR-0000000000d2.md": requirement(R2, "Show the snow", [
    `validity: [${entry(A, "Coast")}, ${entry(B, "Mountain")}]`,
    "acceptance-criteria:",
    "  - key: kfou",
    "    text: Given snow, then it shows.",
    "    not-in:",
    `      - ${entry(A, "Coast")}`,
  ]),
  "requirements/SR-0000000000d3.md": requirement(R3, "Show the gusts", [
    "acceptance-criteria:",
    "  - key: kfiv",
    "    text: Given the desert, then sand shows.",
    "    only-in:",
    `      - ${entry(C, "Desert")}`,
  ]),
};

const open = async (
  files: Readonly<Record<string, string>> = {},
  independent = false,
): Promise<{ readonly workspace: Workspace; readonly root: string }> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-001/two-elements",
    files: {
      ...FILES,
      "reqseq-workspace.yaml": (FILES["reqseq-workspace.yaml"] ?? "").replace("MARK", String(independent)),
      ...files,
    },
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { workspace, root: fixture.root };
};

const run = async <N extends CommandName>(
  workspace: Workspace,
  name: N,
  input: Record<string, unknown>,
): Promise<CommandOutput<N>> => (await invoke(name, input, { workspace })) as CommandOutput<N>;

const record = (workspace: Workspace, ref: string, more: Record<string, unknown>): Promise<unknown> =>
  run(workspace, "evidence.record", { ref, kind: "verification", method: "test", item: "build-1", ...more });

/**
 * A verification record of `id` written by hand into the evidence folder of `root`, for a record that
 * `evidence.record` refuses (SR-047 AK7); `workspace` gives the current version and is replaced by the
 * returned one, which reads the file.
 */
const handRecord = async (
  workspace: Workspace,
  root: string,
  name: string,
  id: string,
  fields: Readonly<Record<string, string>>,
): Promise<Workspace> => {
  const version = (await run(workspace, "element.get", { ref: id })).element.version;
  await fs.mkdir(path.join(root, "evidence"), { recursive: true });
  const lines = Object.entries({ date: "2026-12-01T10:00:00Z", ...fields }).map(([k, v]) => `${k}: ${v}`);
  await fs.writeFile(
    path.join(root, "evidence", `${name}.md`),
    [
      "---",
      "reqseq-record: 1",
      "kind: verification",
      `element: ${id}`,
      `version: ${String(version)}`,
      "method: test",
      "item: build-1",
      ...lines,
      "---",
      "",
    ].join("\n"),
  );
  await workspace.close();
  const next = new Workspace(root);
  onTestFinished(() => next.close());
  return next;
};

/** The verification entries of `id` in `evidence.status`, by view letter. */
const statusOf = async (workspace: Workspace, id: string) => {
  const out = await run(workspace, "evidence.status", {});
  const element = out.elements.find((e) => e.id === id);
  return Object.fromEntries((element?.verification ?? []).map((v) => [LETTER[v.view] ?? v.view, v]));
};

const letters = (views: readonly string[] | undefined): string[] => (views ?? []).map((v) => LETTER[v] ?? v);

const COAST = { kind: "only-in", variants: [{ id: A, version: "n2:0000000000000000", title: "Coast" }] };
const MOUNTAIN = { kind: "not-in", variants: [{ id: B, version: "n2:0000000000000000", title: "Mountain" }] };

describe("criterion validity in views (SR-261 AK2)", () => {
  it("[SR-261/AK-j5mf] element.get names for each criterion of the example set the views it holds in", async () => {
    const { workspace } = await open();
    const views = async (id: string) =>
      ((await run(workspace, "element.get", { ref: id })).criterionReferences?.criteria ?? []).map((c) =>
        letters(c.views),
      );
    expect(await views(R1)).toEqual([["core", "A", "B", "C"], ["A"], ["core", "A", "C"]]);
    expect(await views(R2)).toEqual([["B"]]);
    expect(await views(R3)).toEqual([[]]);
    // The variants of the validities and views are named, so a reader shows their short IDs.
    const got = await run(workspace, "element.get", { ref: R1 });
    expect(got.names?.map((n) => n.id)).toEqual(expect.arrayContaining([A, B, C]));
    // element.resolve gives the same criteria.
    const resolved = await run(workspace, "element.resolve", { ref: R1 });
    expect(resolved.criterionReferences).toEqual(got.criterionReferences);
  });
});

describe("the status with criterion validity (SR-031, SR-028, SR-093, SR-136)", () => {
  it("[SR-031/AK-br0b] evidence.status names the criteria that do not hold in a view as not applying, without status, and counts only the others; none holding: no share", async () => {
    const { workspace } = await open();
    await record(workspace, R1, { variant: B, criteria: ["kone"], result: "passed" });
    await record(workspace, R3, { result: "passed" });
    const r1 = await statusOf(workspace, R1);
    expect(r1["B"]).toEqual({
      view: B,
      status: "verified",
      criteria: { verified: 1, total: 1 },
      notApplying: [
        { criterion: 2, key: "ktwo", text: "Given the coast, then waves show.", validity: COAST },
        { criterion: 3, key: "kthr", text: "Given low ground, then fog shows.", validity: MOUNTAIN },
      ],
    });
    // In A every criterion holds; without own record there the children decide (SR-034).
    expect(r1["A"]).toEqual({ view: A, status: "open" });
    // R3: in no view does its criterion hold; a record without criteria decides the core, no share.
    const r3 = await statusOf(workspace, R3);
    expect(r3["core"]).toEqual({
      view: "core",
      status: "verified",
      notApplying: [
        {
          criterion: 1,
          key: "kfiv",
          text: "Given the desert, then sand shows.",
          validity: {
            kind: "only-in",
            variants: [{ id: C, version: "n2:0000000000000000", title: "Desert" }],
          },
        },
      ],
    });
    // The output names every criterion with its validity in the properties (D-072), and the variants by name.
    const out = await run(workspace, "evidence.status", {});
    const shown = out.elements.find((e) => e.id === R1);
    expect((shown?.properties["acceptance-criteria"] as unknown[]).length).toBe(3);
    expect(out.names?.map((n) => n.id)).toEqual(expect.arrayContaining([A, B]));
  });

  it("[SR-028/AK-rmw3] a Markdown record that names a criterion not holding in its view counts only for the holding ones", async () => {
    const first = await open();
    // In the core AK2 does not hold: the record counts for AK3 only, and one for AK2 alone not at all
    // (written by hand: `evidence.record` refuses it, SR-047 AK7).
    await record(first.workspace, R1, { criteria: ["ktwo", "kthr"], result: "passed" });
    const workspace = await handRecord(first.workspace, first.root, "ktwo", R1, {
      result: "failed",
      date: "2026-11-01T10:00:00Z",
      criteria: "[ktwo]",
    });
    expect((await statusOf(workspace, R1))["core"]).toMatchObject({
      status: "open",
      criteria: { verified: 1, total: 2, notVerified: [{ criterion: 1, key: "kone" }] },
    });
    // The evidence section shows AK2 without status in the core and AK3 verified there.
    const list = await run(workspace, "evidence.list", { ref: R1, view: "core" });
    const rows = list.display.rows.map((r) => [r.criterion, r.status, r.views?.map((v) => v.status)]);
    expect(rows).toEqual([
      [1, "open", ["open"]],
      [2, undefined, []],
      [3, "verified", ["verified"]],
    ]);
    // Neither row's cases hold the record for AK2 alone.
    expect(list.display.rows.flatMap((r) => r.cases.flatMap((c) => c.records))).not.toContain(
      list.records.findIndex((r) => r.result === "failed"),
    );
    // The record names its criteria with their validity (SR-205 AK5).
    expect(list.records.find((r) => r.result === "passed")?.criterionNames).toEqual([
      { criterion: 3, key: "kthr", text: "Given low ground, then fog shows.", validity: MOUNTAIN },
      { criterion: 2, key: "ktwo", text: "Given the coast, then waves show.", validity: COAST },
    ]);
    expect(list.display.rows[1]?.validity).toEqual(COAST);
  });

  it("[SR-093/AK-z4kz] a JUnit test case that names a criterion not holding in its view counts only for the holding ones", async () => {
    const first = await open();
    const version = (await run(first.workspace, "element.get", { ref: R1 })).element.version;
    await fs.mkdir(path.join(first.root, "evidence", "ci"), { recursive: true });
    await fs.writeFile(
      path.join(first.root, "evidence", "ci", "run.xml"),
      [
        '<?xml version="1.0" encoding="UTF-8" ?>',
        '<testsuites name="t" tests="1" failures="0" errors="0" time="0.1">',
        '  <testsuite name="wind.test.ts" timestamp="2026-12-01T10:00:00.000Z" tests="1" failures="0" errors="0" skipped="0" time="0.1">',
        '    <testcase classname="wind.test.ts" name="shows the wind" time="0.1">',
        "      <properties>",
        `        <property name="reqseq:element" value="${R1}"/>`,
        `        <property name="reqseq:version" value="${String(version)}"/>`,
        '        <property name="reqseq:item" value="build-2"/>',
        '        <property name="reqseq:date" value="2026-12-01T10:00:00Z"/>',
        `        <property name="reqseq:variant" value="${B}"/>`,
        `        <property name="reqseq:criterion" value="${R1}:kone"/>`,
        `        <property name="reqseq:criterion" value="${R1}:kthr"/>`,
        "      </properties>",
        "    </testcase>",
        "  </testsuite>",
        "</testsuites>",
        "",
      ].join("\n"),
    );
    const workspace = new Workspace(first.root);
    onTestFinished(() => workspace.close());
    // In B AK3 does not hold: the test case counts for AK1 only, which verifies R1 there.
    expect((await statusOf(workspace, R1))["B"]).toMatchObject({
      status: "verified",
      criteria: { verified: 1, total: 1 },
    });
  });

  it("[SR-031/AK-ypb6] a record that names only criteria not holding in its view does not count there; the requirement keeps it as its own record", async () => {
    const first = await open();
    // Written by hand: `evidence.record` refuses it (SR-047 AK7).
    const workspace = await handRecord(first.workspace, first.root, "ktwo-b", R1, {
      variant: B,
      criteria: "[ktwo]",
      result: "failed",
    });
    // Not failed, not outdated: open with none of its one holding criterion verified (SR-034 AK4).
    expect((await statusOf(workspace, R1))["B"]).toMatchObject({
      status: "open",
      criteria: { verified: 0, total: 1 },
    });
  });

  it("[SR-031/AK-xzn1] the evidence section shows the views where no criterion holds in one row without criterion, as the status counts them", async () => {
    const first = await open();
    // R3: AK1 only in C, which excludes R3, so no criterion holds in any of its views. The record for
    // AK1 is written by hand: `evidence.record` refuses it (SR-047 AK7).
    await record(first.workspace, R3, { result: "passed" });
    const workspace = await handRecord(first.workspace, first.root, "kfiv", R3, {
      criteria: "[kfiv]",
      result: "failed",
      date: "2026-11-01T10:00:00Z",
    });
    const list = await run(workspace, "evidence.list", { ref: R3 });
    const passed = list.records.findIndex((r) => r.result === "passed");
    const rows = list.display.rows.map((r) => [
      r.criterion,
      r.status,
      r.views?.map((v) => letters([v.view])[0]),
    ]);
    expect(rows).toEqual([
      [1, undefined, []],
      [undefined, "open", ["core", "A", "B"]],
    ]);
    expect(list.display.rows[1]?.views?.find((v) => v.view === "core")?.status).toBe("verified");
    expect(list.display.rows[1]?.cases.flatMap((c) => c.records)).toEqual([passed]);
    expect(list.bearing).toEqual([passed]);
    expect(list.display.older.flatMap((run) => run.records)).not.toContain(passed);
    expect((await statusOf(workspace, R3))["core"]?.status).toBe("verified");
  });

  it("[SR-136/AK-kvvw] [SR-136/AK-kzmz] a graph node counts only the criteria that hold in the view of the graph, and gives no share where none holds", async () => {
    const { workspace } = await open();
    const node = async (ref: string, view: string) =>
      (await run(workspace, "trace.graph", { ref, view, maxDepth: 0 })).nodes[0];
    expect((await node(R1, B))?.criteria).toEqual({
      verified: 0,
      total: 1,
      notVerified: [{ criterion: 1, key: "kone", text: "Given wind, then it shows." }],
    });
    const r3 = await node(R3, "core");
    expect(r3?.criteria).toBeUndefined();
    expect(r3?.verification?.[0]?.status).toBe("open");
  });

  it("[SR-173/AK-h2j9] a record without variant in a variant-independent repository counts in a variant for the criteria that hold there, also when they do not hold in the core", async () => {
    const { workspace } = await open({}, true);
    await record(workspace, R1, { criteria: ["ktwo"], result: "passed" });
    const rows = await statusOf(workspace, R1);
    expect(rows["A"]).toMatchObject({ criteria: { verified: 1, total: 3 } });
    expect(rows["core"]).toMatchObject({ status: "open", criteria: { verified: 0, total: 2 } });
    // The evidence section shows it as a case of AK2 only, in A.
    const list = await run(workspace, "evidence.list", { ref: R1 });
    expect(list.display.rows.map((r) => [r.criterion, r.cases.length])).toEqual([
      [1, 0],
      [2, 1],
      [3, 0],
    ]);
  });
});

describe("a record that counts for no criterion in a view is still evidence there (SR-036, SR-120, #2792)", () => {
  /**
   * R1 with two passed test records that name only AK2 (only in A), one of B and one without variant: in B
   * and in the core each counts for nothing. Written by hand: `evidence.record` refuses them (SR-047 AK7).
   */
  const onlyOutOfView = async (): Promise<Workspace> => {
    const first = await open();
    const fields = { criteria: "[ktwo]", result: "passed" };
    const inB = await handRecord(first.workspace, first.root, "ktwo-b", R1, { variant: B, ...fields });
    const workspace = await handRecord(inB, first.root, "ktwo-core", R1, fields);
    // Neither record counts in its view (SR-031 AK14): R1 stays open there, no holding criterion verified.
    const status = await statusOf(workspace, R1);
    expect([status["B"], status["core"]]).toMatchObject([
      { status: "open", criteria: { verified: 0, total: 1 } },
      { status: "open", criteria: { verified: 0, total: 2 } },
    ]);
    return workspace;
  };

  it("[SR-036/AK-k9ch] evidence.coverage counts a requirement whose only records in the view count for no criterion there as with evidence", async () => {
    const workspace = await onlyOutOfView();
    // In B, and without a selected variant in the core (AK5); R3 has no record at all: without evidence.
    for (const view of [B, undefined]) {
      const out = await run(workspace, "evidence.coverage", {
        selection: { ...(view === undefined ? {} : { view }), where: { type: ["system-requirement"] } },
      });
      const level = out.levels.find((l) => l.type === "system-requirement");
      expect([
        view,
        level?.elements.withEvidence,
        level?.elements.withoutEvidence?.includes(R1),
        level?.elements.withoutEvidence?.includes(R3),
      ]).toEqual([view, [R1], false, true]);
    }
  });

  it("[SR-120/AK-g1by] evidence.withoutPassedTest leaves out a requirement whose only passed test in the view counts for no criterion there", async () => {
    const workspace = await onlyOutOfView();
    // In B, and without a selected variant in the core; R3 has no passed test: listed.
    for (const input of [{ view: B }, {}]) {
      const listed = (await run(workspace, "evidence.withoutPassedTest", input)).elements.map((e) => e.id);
      expect([input, listed.includes(R1), listed.includes(R3)]).toEqual([input, false, true]);
    }
  });
});

describe("a parent's indirect status in a variant (SR-034, SR-173)", () => {
  const PARENT = `${P}e1`;
  const CHILD = `${P}e2`;
  /** Parent without record; the child's AK2 holds only in, or not in, A. */
  const tree = (kind: "only-in" | "not-in"): Readonly<Record<string, string>> => ({
    "requirements/SR-0000000000e1.md": requirement(PARENT, "Parent", []),
    "requirements/SR-0000000000e2.md": requirement(CHILD, "Child", [
      `derives-from: [${entry(PARENT, "Parent")}]`,
      "acceptance-criteria:",
      "  - key: ksix",
      "    text: Given wind, then it shows.",
      "  - key: ksev",
      "    text: Given the coast, then waves show.",
      `    ${kind}:`,
      `      - ${entry(A, "Coast")}`,
    ]),
  });

  it("[SR-173/AK-h2j9] follows the child's status in a variant its criterion validity names, from a record without variant in a variant-independent repository", async () => {
    // AK2 only in A: the record for AK1 verifies the child in the core, not in A.
    const only = await open(tree("only-in"), true);
    await record(only.workspace, CHILD, { criteria: ["ksix"], result: "passed" });
    const onlyChild = await statusOf(only.workspace, CHILD);
    const onlyParent = await statusOf(only.workspace, PARENT);
    expect([onlyChild["core"]?.status, onlyChild["A"]?.status]).toEqual(["verified", "open"]);
    expect(onlyParent["core"]?.status).toBe("indirect");
    expect(onlyParent["A"]).toMatchObject({ status: "open", missingChildren: [CHILD] });
    expect(onlyParent["B"]?.status).toBe("indirect");
    // AK2 not in A: open in the core, verified in A.
    const not = await open(tree("not-in"), true);
    await record(not.workspace, CHILD, { criteria: ["ksix"], result: "passed" });
    const notParent = await statusOf(not.workspace, PARENT);
    expect(notParent["core"]).toMatchObject({ status: "open", missingChildren: [CHILD] });
    expect(notParent["A"]?.status).toBe("indirect");
    expect(notParent["B"]).toMatchObject({ status: "open", missingChildren: [CHILD] });
  });

  it("[SR-034/AK-qs03] a parent whose only record in a view counts for no criterion there stays open, though its child is verified there", async () => {
    // The parent's AK2 holds only in A; its child has no criteria and no validity.
    const first = await open({
      "requirements/SR-0000000000e1.md": requirement(PARENT, "Parent", [
        "acceptance-criteria:",
        "  - key: kpa1",
        "    text: Given wind, then it shows.",
        "  - key: kpa2",
        "    text: Given the coast, then waves show.",
        "    only-in:",
        `      - ${entry(A, "Coast")}`,
      ]),
      "requirements/SR-0000000000e2.md": requirement(CHILD, "Child", [
        `derives-from: [${entry(PARENT, "Parent")}]`,
      ]),
    });
    await record(first.workspace, CHILD, { variant: B, result: "passed" });
    expect((await statusOf(first.workspace, CHILD))["B"]?.status).toBe("verified");
    // Without an own record in B, the child decides there.
    expect((await statusOf(first.workspace, PARENT))["B"]?.status).toBe("indirect");
    // A record in B that names only AK2 counts for no criterion there (SR-031 AK14). Written by hand:
    // `evidence.record` refuses it (SR-047 AK7).
    const workspace = await handRecord(first.workspace, first.root, "kpa2-b", PARENT, {
      variant: B,
      criteria: "[kpa2]",
      result: "passed",
    });
    const parent = (await statusOf(workspace, PARENT))["B"];
    expect(parent).toMatchObject({ view: B, status: "open", criteria: { verified: 0, total: 1 } });
    expect(parent).not.toHaveProperty("missingChildren");
  });
});

describe("outputs name the validity of a criterion (SR-205 AK5)", () => {
  it("[SR-205/AK-wwx0] evidence.record names each criterion it holds for with its own validity", async () => {
    const { workspace } = await open();
    const out = await run(workspace, "evidence.record", {
      ref: R1,
      kind: "verification",
      method: "test",
      item: "build-1",
      result: "passed",
      variant: A,
      criteria: ["kone", "ktwo"],
    });
    expect(out.criteria?.map((c) => [c.criterion, c.validity])).toEqual([
      [1, undefined],
      [2, COAST],
    ]);
  });

  it("[SR-205/AK-wwx0] data.export names the views of every criterion of a requirement with a criterion validity, search names the validity only", async () => {
    const { workspace } = await open({
      // A second repository that is not on this machine (SR-006 AK2).
      "reqseq-workspace.yaml": (FILES["reqseq-workspace.yaml"] ?? "")
        .replace("MARK", "false")
        .replace("metamodel:", '  - { name: vault, url: "git@git.example.com:ws/vault.git" }\nmetamodel:'),
      "requirements/SR-0000000000d4.md": requirement(R4, "Show the rain", [
        "acceptance-criteria:",
        "  - Given rain, then it shows.",
        "  - text: Given the coast, then puddles show.",
        "    only-in:",
        `      - ${entry(A, "Coast")}`,
      ]),
      // Its only criterion validity names an unknown variant: an error of SR-261 AK4, so it does not count.
      "requirements/SR-0000000000d5.md": requirement(R5, "Show the hail", [
        "acceptance-criteria:",
        "  - key: ksev",
        "    text: Given hail, then it shows.",
        "    only-in:",
        `      - ${entry(`${P}e9`, "Gone")}`,
      ]),
      // Its only criterion validity names a variant of a repository that is not here: not faulty, so it counts.
      "requirements/SR-0000000000d6.md": requirement(R6, "Show the heat", [
        "acceptance-criteria:",
        "  - key: keig",
        "    text: Given heat, then it shows.",
        "    only-in:",
        `      - { id: ${P}f7, version: n2:0000000000000000, title: Far, repository: vault }`,
      ]),
    });
    const problems = (await run(workspace, "workspace.check", {})).problems;
    const errorsAt = (id: string) =>
      problems.filter((p) => p.elementId === id && p.severity === "error").map((p) => p.code);
    expect(errorsAt(R5)).toEqual(["relation.missing-target"]);
    expect(errorsAt(R6)).toEqual([]);
    const exported = await run(workspace, "data.export", {});
    // vault is listed but not here, so R6's entry is the inaccessible case.
    expect(exported.repositories.find((r) => r.name === "vault")).toMatchObject({ available: false });
    const of = (id: string) => exported.elements.find((e) => e.id === id);
    expect(of(R1)?.criterionViews?.map((c) => [c.criterion, c.key, letters(c.views)])).toEqual([
      [1, "kone", ["core", "A", "B", "C"]],
      [2, "ktwo", ["A"]],
      [3, "kthr", ["core", "A", "C"]],
    ]);
    expect(of(R3)?.criterionViews).toEqual([{ criterion: 1, key: "kfiv", views: [] }]);
    // A criterion without key is named by its number only.
    expect(of(R4)?.criterionViews?.map((c) => [c.criterion, c.key, letters(c.views)])).toEqual([
      [1, undefined, ["core", "A", "B", "C"]],
      [2, undefined, ["A"]],
    ]);
    // A faulty validity alone gives no views per criterion; one on a variant that is not here does.
    expect(of(R5)?.criterionViews).toBeUndefined();
    expect(of(R6)?.criterionViews).toEqual([{ criterion: 1, key: "keig", views: [] }]);
    // A requirement without any criterion validity: nothing more.
    const other = exported.elements.find(
      (e) => e.type === "system-requirement" && ![R1, R2, R3, R4, R5, R6].includes(e.id),
    );
    expect(other?.criterionViews).toBeUndefined();
    expect(exported["reqseq-data"]).toBe(6);
    // Search: the criterion with its validity, no views and no marker.
    const found = await run(workspace, "element.search", { query: "waves" });
    const location = found.hits[0]?.snippet;
    expect(location).toMatchObject({ criterion: { criterion: 2, key: "ktwo", validity: COAST } });
  });
});
