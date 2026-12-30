// evidence.enrichJunit through `invoke` (SR-029) on fixtures/SR-029/enrich: one repository `system`
// with SR-46fb54, SR-0b0036, SR-0c0037 and SR-0d0038 (identifier SR-036), an empty evidence folder
// `evidence/` and the result files in `results/` (see the fixture's README). The same output on every
// access: packages/cli/test/cross-access.test.ts; the CLI: packages/cli/test/e2e/evidence-enrich-junit.test.ts.
import { readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFixtureWorkspace, withoutVerificationGaps } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { evidenceReadState, evidenceRecordsState, readJunitRecords } from "../../evidence/index.js";
import {
  criteriaOutOfVariantOf,
  outOfVariantOf,
  resolverOf,
  variantResolverOf,
} from "../../evidence/enrich-lookups.js";
import { junitTestCases } from "../../evidence/junit-model.js";
import type { ElementRecord } from "../../model/index.js";
import { metamodelState } from "../../metamodel/index.js";
import { elementStoreState, shortIdState } from "../../model/index.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { validityTarget } from "../../variants/index.js";

type Output = CommandOutput<"evidence.enrichJunit">;

const LOGIN = "0b9e7a3c-1d2f-4a5b-8c6d-825b7146fb54";
const REPORT = "93000000-0000-4000-8000-0000000b0036";
const LOG = "93000000-0000-4000-8000-0000000c0037";
const SPEC = "29000000-0000-4000-8000-0000000d0038";
const DATE = "2026-10-27T10:00:00Z";

const open = async (
  files: Readonly<Record<string, string>> = {},
): Promise<{ fixture: FixtureWorkspace; workspace: Workspace }> => {
  const fixture = await createFixtureWorkspace({ fixture: "SR-029/enrich", files });
  const workspace = new Workspace(fixture.root);
  onTestFinished(async () => {
    await workspace.close();
    await fixture.cleanup();
  });
  return { fixture, workspace };
};

const OUTSIDE = "evidence.outside-location";

/** The call, as invoke gives it (`enrich` leaves out the warning of SR-230 AK3). */
const enrichAll = (workspace: Workspace, input: Record<string, unknown>): Promise<Output> =>
  invoke(
    "evidence.enrichJunit",
    { item: "build-512", date: DATE, ...input },
    { workspace },
  ) as Promise<Output>;

/**
 * The call without `evidence.outside-location`: most tests enrich a file of `results/` in place, which
 * lies in no evidence location (SR-230 AK3, its own tests below).
 */
const enrich = async (workspace: Workspace, input: Record<string, unknown>): Promise<Output> => {
  const out = await enrichAll(workspace, input);
  return { ...out, problems: out.problems.filter((p) => p.code !== OUTSIDE) };
};

const failure = async (workspace: Workspace, input: Record<string, unknown>): Promise<CommandError> => {
  try {
    await enrich(workspace, input);
  } catch (error) {
    if (error instanceof CommandError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected a CommandError");
};

const bytesOf = (fixture: FixtureWorkspace, file: string): Promise<Buffer> => fs.readFile(fixture.path(file));

/** Each test case of a JUnit file with its `reqseq:*` properties as `name=value`. */
const properties = (bytes: Uint8Array): [string, string[]][] => {
  const read = junitTestCases(bytes);
  if (read.kind !== "junit") {
    throw new Error(`expected JUnit, got ${read.kind}`);
  }
  return read.file.testCases.map((t) => [
    t.name,
    t.properties.filter((p) => p.name.startsWith("reqseq:")).map((p) => `${p.name}=${p.value}`),
  ]);
};

/** The test cases with UUID, version, item and date (N1: the set must be exactly those that name a requirement). */
const enrichedNames = (bytes: Uint8Array): string[] =>
  properties(bytes)
    .filter(([, list]) =>
      ["reqseq:element=", "reqseq:version=", "reqseq:item=build-512", `reqseq:date=${DATE}`].every((start) =>
        list.some((p) => p.startsWith(start)),
      ),
    )
    .map(([name]) => name);

/** The records the reader gives for a file, as [test case, element]. */
const recordsOf = (bytes: Uint8Array): [string | undefined, string][] =>
  readJunitRecords({ repository: "system", file: "x.xml" }, bytes).records.map((r) => [
    r.testCase,
    r.element,
  ]);

describe("evidence.enrichJunit (SR-029)", () => {
  it("[SR-029/AK-x1rh] enriches the pytest and Vitest files of the real tools: each test case that names a requirement has UUID, version, item and date", async () => {
    const { fixture, workspace } = await open();
    const pytest = await enrich(workspace, { file: "results/pytest.xml" });
    expect(pytest).toEqual({
      answer: "Enriched 3 test cases; 5 test cases without an element; 1 file written; 1 problem.",
      testCases: 3,
      withoutReference: 5,
      notInView: 0,
      unknown: [],
      files: ["results/pytest.xml"],
      problems: [],
    });
    const pytestBytes = await bytesOf(fixture, "results/pytest.xml");
    expect(enrichedNames(pytestBytes)).toEqual([
      "test_login_by_property",
      "test_named[SR-46fb54]",
      "test_named[SR-036]",
    ]);
    expect(recordsOf(pytestBytes)).toEqual([
      ["test_login_by_property", LOGIN],
      ["test_named[SR-46fb54]", LOGIN],
      ["test_named[SR-036]", SPEC],
    ]);
    const vitest = await enrich(workspace, { file: "results/vitest.xml" });
    expect(vitest).toEqual({
      answer: "Enriched 2 test cases; 3 test cases without an element; 1 file written; 1 problem.",
      testCases: 2,
      withoutReference: 3,
      notInView: 0,
      unknown: [],
      files: ["results/vitest.xml"],
      problems: [],
    });
    const vitestBytes = await bytesOf(fixture, "results/vitest.xml");
    expect(enrichedNames(vitestBytes)).toEqual([
      "login > [SR-46fb54/AK-gdrb] accepts a valid password",
      "login > [SR-036] reports a failure",
    ]);
    // The parameter lists stay as they were.
    expect(properties(vitestBytes).filter(([name]) => name.startsWith("login > adds"))).toEqual([
      ["login > adds [1, 2]", []],
      ["login > adds [3, 4]", []],
    ]);
  });

  it("[SR-029/AK-nyrs] reports each test case with an unknown short ID as an error and still enriches the known ones", async () => {
    const { fixture, workspace } = await open();
    const output = await enrich(workspace, { file: "results/unknown.xml" });
    expect(output.unknown).toEqual([
      { testCase: "[SR-ffffff] names no element", className: "station", line: 4, ref: "SR-ffffff" },
      { testCase: "a typo in the property", className: "station", line: 5, ref: "SR-0366" },
    ]);
    expect(output.problems.map((p) => [p.code, p.severity, p.file, p.line, p.message])).toEqual([
      [
        "evidence.unknown-element",
        "error",
        "results/unknown.xml",
        4,
        'Test case "[SR-ffffff] names no element" (line 4): no element has the reference "SR-ffffff"',
      ],
      [
        "evidence.unknown-element",
        "error",
        "results/unknown.xml",
        5,
        'Test case "a typo in the property" (line 5): no element has the reference "SR-0366"',
      ],
    ]);
    // The file is written with the known test case enriched (spec question ThomasBirkmaier/ReqSeq-archive#529 Q1).
    expect(output).toMatchObject({ testCases: 1, files: ["results/unknown.xml"] });
    expect(enrichedNames(await bytesOf(fixture, "results/unknown.xml"))).toEqual(["[SR-46fb54] logs in"]);
  });

  it("[SR-029/AK-pbxf] the same workspace reads the enriched file from its evidence folder without a reset", async () => {
    const { fixture, workspace } = await open();
    expect(await workspace.get(evidenceRecordsState)).toEqual([]);
    const before = await bytesOf(fixture, "results/two.xml");
    const output = await enrich(workspace, { file: "results/two.xml", output: "evidence/ci/two.xml" });
    expect(output).toEqual({
      answer: "Enriched 3 test cases; 1 file written.",
      testCases: 3,
      withoutReference: 0,
      notInView: 0,
      unknown: [],
      files: ["evidence/ci/two.xml"],
      problems: [],
    });
    // The input stays as it was; the evidence folder now holds the records.
    expect(await bytesOf(fixture, "results/two.xml")).toEqual(before);
    const records = await workspace.get(evidenceRecordsState);
    expect(records.map((r) => [r.testCase, r.element, r.result, r.file])).toEqual([
      ["[SR-0b0036] [SR-0c0037] reports a failure", REPORT, "failed", "evidence/ci/two.xml"],
      ["[SR-0b0036] [SR-0c0037] reports a failure", LOG, "failed", "evidence/ci/two.xml"],
      ["[SR-46fb54] logs in", LOGIN, "passed", "evidence/ci/two.xml"],
    ]);
    expect(new Set(records.map((r) => r.version)).size).toBe(3);
    expect((await workspace.get(evidenceReadState)).skipped.map((s) => s.name)).toEqual([
      "[SR-46fb54] is skipped",
    ]);
  });

  it("[SR-029/AK-srmd] counts the test cases that name no requirement", async () => {
    const { workspace } = await open();
    const output = await enrich(workspace, { file: "results/pytest.xml" });
    // test_add[1-2], test_add[3-4], test_fails, test_skipped and test_error.
    expect([output.testCases, output.withoutReference]).toEqual([3, 5]);
  });

  it("enriches and reads the test cases the Node test runner writes directly below <testsuites> (#670)", async () => {
    const xml = [
      "<testsuites>",
      '  <testcase name="[SR-46fb54] logs in" classname="test" time="0.1"/>',
      '  <testcase name="no requirement" classname="test" time="0.1"/>',
      "</testsuites>",
      "",
    ].join("\n");
    const { fixture, workspace } = await open({ "results/node.xml": xml });
    const output = await enrich(workspace, { file: "results/node.xml" });
    expect([output.testCases, output.withoutReference]).toEqual([1, 1]);
    const after = await bytesOf(fixture, "results/node.xml");
    expect(enrichedNames(after)).toEqual(["[SR-46fb54] logs in"]);
    expect(recordsOf(after)).toEqual([["[SR-46fb54] logs in", LOGIN]]);
  });

  it("assigns the Rust test cases of a nextest file through a name pattern and enriches them as in AK1", async () => {
    const { fixture, workspace } = await open();
    const output = await enrich(workspace, {
      file: "results/nextest.xml",
      namePattern: "{prefix}_{id}_ak_{ak}",
    });
    expect(output).toEqual({
      answer: "Enriched 2 test cases; 2 test cases without an element; 1 file written; 1 problem.",
      testCases: 2,
      withoutReference: 2,
      notInView: 0,
      unknown: [],
      files: ["results/nextest.xml"],
      problems: [],
    });
    const bytes = await bytesOf(fixture, "results/nextest.xml");
    expect(enrichedNames(bytes)).toEqual([
      "tests::sr_46fb54_ak_gdrb_accepts_a_valid_password",
      "tests::sr_0b0036_ak_jpy8_and_sr_0c0037_ak_nx88_report_a_failure",
    ]);
    expect(recordsOf(bytes)).toEqual([
      ["tests::sr_46fb54_ak_gdrb_accepts_a_valid_password", LOGIN],
      ["tests::sr_0b0036_ak_jpy8_and_sr_0c0037_ak_nx88_report_a_failure", REPORT],
      ["tests::sr_0b0036_ak_jpy8_and_sr_0c0037_ak_nx88_report_a_failure", LOG],
    ]);
  });

  it("refuses a name pattern that is no template before it reads the file, and leaves the file unchanged", async () => {
    const { fixture, workspace } = await open();
    const before = await bytesOf(fixture, "results/nextest.xml");
    for (const namePattern of ["sr_{id}", "{prefix}_{id}{ak}", "{prefix}_{name}"]) {
      const error = await failure(workspace, { file: "results/nextest.xml", namePattern });
      expect([error.code, error.details?.["reason"]]).toEqual(["input.invalid", "name-pattern"]);
    }
    // The catalog refuses one too long or with a control character.
    for (const namePattern of [`{prefix}_{id}${"x".repeat(100)}`, "{prefix}_{id}\n"]) {
      expect((await failure(workspace, { file: "results/nextest.xml", namePattern })).code).toBe(
        "input.invalid",
      );
    }
    expect(
      (await failure(workspace, { file: "results/gone.xml", namePattern: "{id}" })).details?.["reason"],
    ).toBe("name-pattern");
    expect(await bytesOf(fixture, "results/nextest.xml")).toEqual(before);
  });

  it("keeps the byte order mark and CRLF of a hand-written file, and takes the time of the call for a suite timestamp without time zone", async () => {
    const { fixture, workspace } = await open();
    const output = await enrich(workspace, { file: "results/two.xml", date: undefined });
    expect(output.files).toEqual(["results/two.xml"]);
    const after = await bytesOf(fixture, "results/two.xml");
    expect([...after.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    // Nine lines as before, each ending in CRLF: the properties are written on the line of the test case.
    expect(after.toString("utf8").split("\r\n")).toHaveLength(10);
    expect(after.toString("utf8").replaceAll("\r\n", "")).not.toContain("\n");
    const dates = properties(after).flatMap(([, list]) => list.filter((p) => p.startsWith("reqseq:date=")));
    expect(dates).toHaveLength(3);
    for (const date of dates) {
      expect(Math.abs(Date.parse(date.slice("reqseq:date=".length)) - Date.now())).toBeLessThan(60_000);
    }
  });

  it("[SR-031/AK-cffh] gives every test case without a date the same time of the call, so a passed one after a failed one does not hide it", async () => {
    // As the Node test runner writes it: no timestamp anywhere.
    const { fixture, workspace } = await open({
      "results/node.xml":
        "<testsuites>\n" +
        '<testcase name="[SR-46fb54] locks in the API" classname="test"><failure message="1 == 2"/></testcase>\n' +
        '<testcase name="[SR-46fb54] locks in the page" classname="test"/>\n' +
        "</testsuites>\n",
    });
    // A clock that moves on each time it is read.
    const RealDate = Date;
    let time = RealDate.parse(DATE);
    vi.stubGlobal(
      "Date",
      class extends RealDate {
        constructor(...given: [] | [number | string]) {
          super(given[0] ?? (time += 1000));
        }
      },
    );
    try {
      await enrich(workspace, { file: "results/node.xml", output: "evidence/node.xml", date: undefined });
    } finally {
      vi.unstubAllGlobals();
    }
    const dates = properties(await bytesOf(fixture, "evidence/node.xml")).map(([, list]) =>
      list.find((p) => p.startsWith("reqseq:date=")),
    );
    expect(dates).toHaveLength(2);
    expect(new Set(dates).size).toBe(1);
    await workspace.reset(evidenceReadState);
    const status = (await invoke(
      "evidence.status",
      { selection: { ids: [LOGIN] } },
      { workspace },
    )) as CommandOutput<"evidence.status">;
    expect(status.elements[0]?.verification?.[0]?.status).toBe("failed");
  });

  it("refuses an in-place enrich when the input changed after it was read, and keeps the change (N5 of the PR ThomasBirkmaier/ReqSeq-archive#584 review)", async () => {
    const { fixture, workspace } = await open();
    const file = fixture.path("results/pytest.xml");
    const changed = Buffer.concat([await fs.readFile(file), Buffer.from("<!-- changed meanwhile -->\n")]);
    // The store is first asked after the input is read: the input changes right then, before the write.
    const store = workspace.get(elementStoreState);
    let armed = false;
    const changing = new Proxy(await store, {
      get: (target, key, receiver): unknown => {
        if (armed) {
          armed = false;
          writeFileSync(file, changed);
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    expect(await workspace.replace(elementStoreState, store, Promise.resolve(changing))).toBe(true);
    armed = true;
    const error = await failure(workspace, { file: "results/pytest.xml" });
    expect([error.code, armed]).toEqual(["file.changed-on-disk", false]);
    expect(await fs.readFile(file)).toEqual(changed);
  });

  it("is refused with workspace.read-only while the metamodel is faulty, and writes nothing (ThomasBirkmaier/ReqSeq-archive#142 point b)", async () => {
    const { fixture, workspace } = await open({
      "metamodel/broken.yaml": "reqseq-metamodel: 1\ntypes: [ { key: x } ]\n",
    });
    const before = await bytesOf(fixture, "results/pytest.xml");
    expect((await failure(workspace, { file: "results/pytest.xml" })).code).toBe("workspace.read-only");
    expect(await bytesOf(fixture, "results/pytest.xml")).toEqual(before);
  });

  it("replaces an existing JUnit output, and refuses one that is no JUnit file or no XML, leaving it unchanged", async () => {
    const { fixture, workspace } = await open({
      "evidence/ci/old.xml": "<testsuites/>",
      "pom.xml": "<project/>",
      "README.md": "# not XML\n",
    });
    expect(
      (await enrich(workspace, { file: "results/vitest.xml", output: "evidence/ci/old.xml" })).files,
    ).toEqual(["evidence/ci/old.xml"]);
    expect(enrichedNames(await bytesOf(fixture, "evidence/ci/old.xml"))).toHaveLength(2);
    for (const output of ["pom.xml", "README.md"]) {
      const before = await bytesOf(fixture, output);
      const error = await failure(workspace, { file: "results/vitest.xml", output });
      expect([error.code, error.message]).toEqual([
        "file.faulty",
        `Not written: ${output} is not a JUnit XML file; ReqSeq replaces only JUnit files`,
      ]);
      expect(await bytesOf(fixture, output)).toEqual(before);
    }
    await fs.symlink(fixture.path("evidence/ci/old.xml"), fixture.path("evidence/ci/link.xml"));
    const linked = await failure(workspace, { file: "results/vitest.xml", output: "evidence/ci/link.xml" });
    expect([linked.code, linked.message]).toEqual([
      "file.faulty",
      "Not written: link.xml cannot be replaced: Cannot read file: it is a symbolic link; ReqSeq does not follow links to its files",
    ]);
  });

  it("refuses an input that is missing, a link, not JUnit or not well-formed, and writes nothing", async () => {
    const { fixture, workspace } = await open({
      "results/pom.xml": "<project/>",
      "results/broken.xml": "<testsuites>\n<testsuite>\n",
    });
    await fs.symlink(fixture.path("results/pytest.xml"), fixture.path("results/link.xml"));
    const cases: [string, string, string][] = [
      ["results/gone.xml", "input.invalid", "The file gone.xml does not exist"],
      [
        "results/link.xml",
        "input.invalid",
        "Cannot enrich link.xml: Cannot read file: it is a symbolic link; ReqSeq does not follow links to its files",
      ],
      [
        "results/pom.xml",
        "input.invalid",
        "pom.xml is not a JUnit XML file: its root is <project>, not <testsuites> or <testsuite>",
      ],
    ];
    for (const [file, code, message] of cases) {
      const error = await failure(workspace, { file });
      expect([file, error.code, error.message]).toEqual([file, code, message]);
    }
    const broken = await failure(workspace, { file: "results/broken.xml" });
    expect([broken.code, broken.details]).toEqual(["file.faulty", { file: "broken.xml", line: 2 }]);
    expect((await bytesOf(fixture, "results/broken.xml")).toString("utf8")).toBe(
      "<testsuites>\n<testsuite>\n",
    );
  });

  it("writes a file outside the workspace and gives its absolute path, leaving the input unchanged", async () => {
    const { fixture, workspace } = await open();
    const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-enrich-")));
    onTestFinished(() => fs.rm(outside, { recursive: true, force: true }));
    const target = path.join(outside, "enriched.xml");
    const before = await bytesOf(fixture, "results/pytest.xml");
    const output = await enrich(workspace, { file: "results/pytest.xml", output: target });
    expect(output.files).toEqual([target]);
    expect(enrichedNames(await fs.readFile(target))).toHaveLength(3);
    expect(await bytesOf(fixture, "results/pytest.xml")).toEqual(before);
    // An input outside the workspace is named by its absolute path in the problems.
    await fs.writeFile(path.join(outside, "unknown.xml"), await bytesOf(fixture, "results/unknown.xml"));
    const unknown = await enrich(workspace, { file: path.join(outside, "unknown.xml") });
    expect(new Set(unknown.problems.map((p) => p.file))).toEqual(
      new Set([path.join(outside, "unknown.xml")]),
    );
    expect(unknown.files).toEqual([path.join(outside, "unknown.xml")]);
  });

  it("[SR-083/AK-s4q9] never writes into a .git folder, in any case and through a linked folder (D-036)", async () => {
    const { fixture, workspace } = await open({ ".git/results.xml": "<testsuites/>", ".GIT/x/keep": "" });
    await fs.symlink(fixture.path(".git"), fixture.path("results/hooks"));
    for (const input of [
      { file: ".git/results.xml" },
      { file: "results/pytest.xml", output: ".GIT/x/out.xml" },
      { file: "results/pytest.xml", output: "results/hooks/out.xml" },
    ]) {
      const error = await failure(workspace, input);
      expect([error.code, error.details?.["reason"]]).toEqual(["input.invalid", "git-folder"]);
    }
    // On a case-insensitive file system (macOS, Windows) `.GIT/x` is the folder `x` inside `.git`.
    const inGit = (await fs.readdir(fixture.path(".git"))).filter((name) => name !== "x");
    expect(inGit).toEqual(["results.xml"]);
    expect(await fs.readdir(fixture.path(".GIT/x"))).toEqual(["keep"]);
  });

  it("refuses an output whose folder does not exist (file.folder-missing)", async () => {
    const { workspace } = await open();
    const error = await failure(workspace, { file: "results/pytest.xml", output: "nowhere/out.xml" });
    expect([error.code, error.message]).toEqual([
      "file.folder-missing",
      "Not written: the folder of out.xml does not exist",
    ]);
  });

  it("writes nothing when nothing changes: files is empty and the file keeps its time", async () => {
    const { fixture, workspace } = await open();
    await enrich(workspace, { file: "results/vitest.xml" });
    const { mtimeMs } = await fs.stat(fixture.path("results/vitest.xml"));
    const again = await enrich(workspace, { file: "results/vitest.xml", item: "build-513" });
    expect(again).toEqual({
      answer: "Enriched 2 test cases; 3 test cases without an element; no file written; 1 problem.",
      testCases: 2,
      withoutReference: 3,
      notInView: 0,
      unknown: [],
      files: [],
      problems: [],
    });
    expect((await fs.stat(fixture.path("results/vitest.xml"))).mtimeMs).toBe(mtimeMs);
  });

  it("warns about a test case that names a need, as workspace.check does for its record, and still enriches it (#843)", async () => {
    const need = "84300000-0000-4000-8000-0000000e0843";
    const { fixture, workspace } = await open({
      "needs/N-0000000e0843.md": `---\nid: ${need}\ntype: need\nstatus: draft\ntitle: See the need\n---\n`,
      "results/need.xml":
        '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="station">\n' +
        '  <testcase classname="station" name="[N-0e0843] [SR-0b0036] shows the need"/>\n' +
        '  <testcase classname="station" name="[SR-0c0037] logs"/>\n</testsuite>\n',
    });
    const warning = {
      code: "evidence.kind-mismatch",
      severity: "warning",
      file: "results/need.xml",
      line: 3,
      targetId: need,
      targetRepository: "system",
      message: `Test case "[N-0e0843] [SR-0b0036] shows the need" (line 3) names element ${need} of type Need, so its record counts for no status: a verification record names a requirement`,
    };
    const first = await enrich(workspace, { file: "results/need.xml" });
    expect(first).toMatchObject({ testCases: 2, files: ["results/need.xml"], problems: [warning] });
    expect(recordsOf(await bytesOf(fixture, "results/need.xml"))).toEqual([
      ["[N-0e0843] [SR-0b0036] shows the need", need],
      ["[N-0e0843] [SR-0b0036] shows the need", REPORT],
      ["[SR-0c0037] logs", LOG],
    ]);
    // Kept on a repeat call (D-026), with the same warning; workspace.check gives it for the record.
    const again = await enrich(workspace, { file: "results/need.xml", output: "evidence/need.xml" });
    expect(again).toMatchObject({ testCases: 2, files: ["evidence/need.xml"], problems: [warning] });
    const check = (await invoke("workspace.check", {}, { workspace })) as CommandOutput<"workspace.check">;
    expect(
      check.problems.filter((p) => p.code === "evidence.kind-mismatch").map((p) => [p.targetId, p.severity]),
    ).toEqual([[need, "warning"]]);
  });

  it("writes the input unchanged to a new output when nothing changes: an enriched input and one that names nothing", async () => {
    const { fixture, workspace } = await open({
      "results/plain.xml":
        '<testsuites><testsuite name="s"><testcase name="test_add[1-2]"/></testsuite></testsuites>\n',
    });
    await enrich(workspace, { file: "results/vitest.xml" });
    const enriched = await bytesOf(fixture, "results/vitest.xml");
    expect(await workspace.get(evidenceRecordsState)).toEqual([]);
    const again = await enrich(workspace, { file: "results/vitest.xml", output: "evidence/ci/vitest.xml" });
    expect(again).toEqual({
      answer: "Enriched 2 test cases; 3 test cases without an element; 1 file written.",
      testCases: 2,
      withoutReference: 3,
      notInView: 0,
      unknown: [],
      files: ["evidence/ci/vitest.xml"],
      problems: [],
    });
    expect(await bytesOf(fixture, "evidence/ci/vitest.xml")).toEqual(enriched);
    expect((await workspace.get(evidenceRecordsState)).map((r) => r.element)).toEqual([LOGIN, SPEC]);
    const plain = await enrich(workspace, { file: "results/plain.xml", output: "evidence/ci/plain.xml" });
    expect(plain).toEqual({
      answer: "Enriched 0 test cases; 1 test case without an element; 1 file written.",
      testCases: 0,
      withoutReference: 1,
      notInView: 0,
      unknown: [],
      files: ["evidence/ci/plain.xml"],
      problems: [],
    });
    expect(await bytesOf(fixture, "evidence/ci/plain.xml")).toEqual(
      await bytesOf(fixture, "results/plain.xml"),
    );
  });

  it("writes nothing when the output already holds the same bytes", async () => {
    const { fixture, workspace } = await open();
    await enrich(workspace, { file: "results/vitest.xml", output: "evidence/ci/vitest.xml" });
    const { mtimeMs } = await fs.stat(fixture.path("evidence/ci/vitest.xml"));
    const again = await enrich(workspace, { file: "results/vitest.xml", output: "evidence/ci/vitest.xml" });
    expect(again).toEqual({
      answer: "Enriched 2 test cases; 3 test cases without an element; no file written.",
      testCases: 2,
      withoutReference: 3,
      notInView: 0,
      unknown: [],
      files: [],
      problems: [],
    });
    expect((await fs.stat(fixture.path("evidence/ci/vitest.xml"))).mtimeMs).toBe(mtimeMs);
  });

  it("refuses an item that is blank, padded or holds a control character, and keeps tab, line feed and & < \" ' unchanged", async () => {
    const { fixture, workspace } = await open();
    for (const item of ["", "  ", " build", "build ", "a\u0001b"]) {
      expect([item, (await failure(workspace, { file: "results/vitest.xml", item })).code]).toEqual([
        item,
        "input.invalid",
      ]);
    }
    const item = "build\t1\n& <x> \"q\" 'a'";
    await enrich(workspace, { file: "results/vitest.xml", item });
    const read = readJunitRecords(
      { repository: "system", file: "x.xml" },
      await bytesOf(fixture, "results/vitest.xml"),
    );
    expect(read.records.map((r) => r.item)).toEqual([item, item]);
  });

  it("reports an element whose file no longer holds it as having no current version, and leaves its test case unchanged", async () => {
    const { fixture, workspace } = await open();
    await workspace.get(elementStoreState);
    await fixture.write(
      "requirements/SR-0000000c0037.md",
      "---\nid: 29000000-0000-4000-8000-0000000c0099\ntype: system-requirement\ntitle: Other\n---\n",
    );
    const output = await enrich(workspace, { file: "results/two.xml" });
    expect(output.problems.map((p) => [p.code, p.elementId, p.line])).toEqual([["file.faulty", LOG, 5]]);
    expect(output.testCases).toBe(2);
    const after = properties(await bytesOf(fixture, "results/two.xml"));
    expect(after[0]).toEqual(["[SR-0b0036] [SR-0c0037] reports a failure", []]);
  });

  it("[SR-029/AK-zvy0] says that the metamodel holds no acceptance criteria when no property has that meaning, and leaves the test cases unchanged (#2524)", async () => {
    const model = readFileSync(
      new URL("../../../../../fixtures/SR-029/enrich/metamodel/standard-model.yaml", import.meta.url),
      "utf8",
    );
    const xml =
      '<testsuites><testsuite name="s"><testcase name="[SR-46fb54/AK1] a"/><testcase name="[SR-46fb54/AK-gdrb] b"/></testsuite></testsuites>';
    const { fixture, workspace } = await open({
      "metamodel/standard-model.yaml": model.replace("    meaning: acceptance-criteria\n", ""),
      "results/criteria.xml": xml,
    });
    const output = await enrich(workspace, { file: "results/criteria.xml" });
    expect(output.problems.map((p) => [p.code, p.message])).toEqual(
      ["[SR-46fb54/AK1]", "[SR-46fb54/AK-gdrb]"].map((named) => [
        "evidence.invalid-criterion-name",
        expect.stringContaining(
          `"${named}" names an acceptance criterion, but no property of the metamodel with the meaning acceptance-criteria holds a list of texts`,
        ) as unknown,
      ]),
    );
    expect(output.testCases).toBe(0);
    expect((await bytesOf(fixture, "results/criteria.xml")).toString("utf8")).toBe(xml);
  });

  it("reports a reference that names several copies of one UUID with the candidates, and notes a repository that is not on this machine", async () => {
    const workspaceFile = [
      "reqseq-workspace: 1",
      "name: Enrich JUnit",
      "repositories:",
      '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }',
      '  - { name: sensor, url: "git@git.example.com:ws/sensor.git" }',
      "metamodel: { repository: system, path: metamodel }",
      "evidence:",
      "  - { repository: system, path: evidence }",
      "",
    ].join("\n");
    const { fixture, workspace } = await open({ "reqseq-workspace.yaml": workspaceFile });
    await fs.mkdir(fixture.path("copy"));
    await fs.copyFile(
      fixture.path("requirements/SR-825b7146fb54.md"),
      fixture.path("copy/SR-825b7146fb54.md"),
    );
    const output = await enrich(workspace, { file: "results/unknown.xml" });
    expect(output.problems.map((p) => [p.code, p.line, p.message])).toEqual([
      [
        "evidence.unknown-element",
        4,
        'Test case "[SR-ffffff] names no element" (line 4): no element has the reference "SR-ffffff"; the workspace is incomplete, the element may lie in a repository that is not on this machine (sensor)',
      ],
      ["evidence.unknown-element", 5, expect.stringContaining('"SR-0366"; the workspace is incomplete')],
      [
        "evidence.ambiguous-element",
        10,
        `Test case "[SR-46fb54] logs in" (line 10): "SR-46fb54" names more than one element (${LOGIN} in system/copy/SR-825b7146fb54.md, ${LOGIN} in system/requirements/SR-825b7146fb54.md); give the full UUID`,
      ],
    ]);
    expect(output.files).toEqual([]);
  });

  it("passes on an error of the resolver other than ref.unknown and ref.ambiguous", () => {
    const failing = (): ElementRecord => {
      throw new CommandError("internal", "broken store");
    };
    expect(() => resolverOf(failing, new Map())("SR-46fb54")).toThrow("broken store");
  });
});

// Variants (SR-029 AK6 to AK9) on fixtures/SR-043/example: variant Coast (VAR-0000c1, here with the
// identifier `coast`) replaces SR-0000a1 by SR-0000b1, excludes SR-0000a2 and adds SR-0000b2;
// Mountain (VAR-0000c2) changes nothing.
const EXAMPLE = "../../../../../fixtures/SR-043/example/";
const exampleFile = (file: string): string => readFileSync(new URL(EXAMPLE + file, import.meta.url), "utf8");
const uuid43 = (tail: string): string => `43043043-0000-4000-8000-0000000000${tail}`;
const COAST = uuid43("c1");
const MOUNTAIN = uuid43("c2");

/** The example with an identifier for variants, and `results/run.xml` holding `cases`. */
const openExample = async (
  cases: string,
  more: Readonly<Record<string, string>> = {},
): Promise<{ fixture: FixtureWorkspace; workspace: Workspace }> => {
  const model = exampleFile("metamodel/model.yaml")
    .replace("meaning: variant, properties: [title]", "meaning: variant, properties: [title, code]")
    .replace(
      "properties:\n  - { key: title,",
      "properties:\n  - { key: code, name: Code, kind: text, meaning: identifier }\n  - { key: title,",
    );
  const fixture = await createFixtureWorkspace({
    fixture: "SR-043/example",
    files: {
      "metamodel/model.yaml": model,
      "variants/VAR-0000000000c1.md": exampleFile("variants/VAR-0000000000c1.md").replace(
        "title: Coast\n",
        "title: Coast\ncode: coast\n",
      ),
      "results/run.xml": `<testsuites><testsuite name="s">${cases}</testsuite></testsuites>`,
      ...more,
    },
  });
  const workspace = new Workspace(fixture.root);
  onTestFinished(async () => {
    await workspace.close();
    await fixture.cleanup();
  });
  return { fixture, workspace };
};

const variantProperty = (value: string): string =>
  `<properties><property name="reqseq:variant" value="${value}"/></properties>`;

/** The records of `results/run.xml` as [test case, element, variant]. */
const variantRecords = async (
  fixture: FixtureWorkspace,
): Promise<[string | undefined, string, string | undefined][]> =>
  readJunitRecords(
    { repository: "system", file: "x.xml" },
    await bytesOf(fixture, "results/run.xml"),
  ).records.map((r) => [r.testCase, r.element, r.variant]);

describe("evidence.enrichJunit with variants (SR-029)", () => {
  it("[SR-029/AK-r1s7] writes the variant given by UUID, short ID or identifier into each enriched test case", async () => {
    for (const variant of [COAST, "VAR-0000c1", "coast"]) {
      const { fixture, workspace } = await openExample(
        '<testcase name="[SR-0000a3] rain"/><testcase name="[SR-0000b2] storm"/><testcase name="names nothing"/>',
      );
      const output = await enrich(workspace, { file: "results/run.xml", variant: [variant] });
      expect(output).toEqual({
        answer: "Enriched 2 test cases; 1 test case without an element; 1 file written; 1 problem.",
        testCases: 2,
        withoutReference: 1,
        notInView: 0,
        unknown: [],
        files: ["results/run.xml"],
        problems: [],
      });
      expect(await variantRecords(fixture)).toEqual([
        ["[SR-0000a3] rain", uuid43("a3"), COAST],
        ["[SR-0000b2] storm", uuid43("b2"), COAST],
      ]);
    }
  });

  it("[SR-029/AK-r1s7] writes each given view, variants and the core, into each enriched test case, each once", async () => {
    const { fixture, workspace } = await openExample(
      '<testcase name="[SR-0000a3] rain"/><testcase name="[SR-0000a4] temperature"/>',
    );
    const output = await enrich(workspace, {
      file: "results/run.xml",
      variant: ["core", "VAR-0000c2", "coast", COAST, "CORE"],
    });
    expect(output).toMatchObject({ testCases: 2, notInView: 0, problems: [] });
    expect(properties(await bytesOf(fixture, "results/run.xml")).map(([, list]) => list.slice(2, 5))).toEqual(
      [
        ["reqseq:variant=core", `reqseq:variant=${MOUNTAIN}`, `reqseq:variant=${COAST}`],
        ["reqseq:variant=core", `reqseq:variant=${MOUNTAIN}`, `reqseq:variant=${COAST}`],
      ],
    );
    expect(await variantRecords(fixture)).toEqual([
      ["[SR-0000a3] rain", uuid43("a3"), undefined],
      ["[SR-0000a3] rain", uuid43("a3"), MOUNTAIN],
      ["[SR-0000a3] rain", uuid43("a3"), COAST],
      ["[SR-0000a4] temperature", uuid43("a4"), undefined],
      ["[SR-0000a4] temperature", uuid43("a4"), MOUNTAIN],
      ["[SR-0000a4] temperature", uuid43("a4"), COAST],
    ]);
  });

  it("[SR-029/AK-pb9c] takes a test case whose views are among the given ones, a hand-written core too, and reports one with another", async () => {
    const { fixture, workspace } = await openExample(
      `<testcase name="[SR-0000a3] rain">${variantProperty("core")}</testcase>` +
        `<testcase name="[SR-0000a4] temperature">${variantProperty("VAR-0000c2")}</testcase>`,
    );
    const before = await bytesOf(fixture, "results/run.xml");
    const coast = await enrich(workspace, { file: "results/run.xml", variant: ["VAR-0000c1", "VAR-0000c2"] });
    expect(coast.problems.map((p) => p.message)).toEqual([
      'Test case "[SR-0000a3] rain" (line 1) is not enriched: reqseq:variant "core" names a view that is not among the given ones (VAR-0000c1, VAR-0000c2)',
    ]);
    await fixture.write("results/run.xml", before);
    const output = await enrich(workspace, { file: "results/run.xml", variant: ["VAR-0000c2", "core"] });
    expect(output).toMatchObject({ testCases: 2, problems: [] });
    expect(await variantRecords(fixture)).toEqual([
      ["[SR-0000a3] rain", uuid43("a3"), undefined],
      ["[SR-0000a3] rain", uuid43("a3"), MOUNTAIN],
      ["[SR-0000a4] temperature", uuid43("a4"), MOUNTAIN],
      ["[SR-0000a4] temperature", uuid43("a4"), undefined],
    ]);
  });

  it("[SR-029/AK-djjh] with skipNotInView leaves out a requirement of only another variant, counts it and ends without error", async () => {
    // SR-0000b2 applies only in Coast (like SR-145 only on macOS); the run is for the core and Mountain.
    const cases =
      '<testcase name="[SR-0000a3] [SR-0000b2] rain and storm"/><testcase name="[SR-0000b2] storm"/>' +
      '<testcase name="[SR-0000a2] wind"/>';
    const { fixture, workspace } = await openExample(cases);
    const before = await bytesOf(fixture, "results/run.xml");
    const output = await enrich(workspace, {
      file: "results/run.xml",
      variant: ["core", "VAR-0000c2"],
      skipNotInView: true,
    });
    expect(output).toEqual({
      answer: "Enriched 2 test cases; 1 file written; 1 problem.",
      testCases: 2,
      withoutReference: 0,
      notInView: 2,
      unknown: [],
      files: ["results/run.xml"],
      problems: [],
    });
    expect(await variantRecords(fixture)).toEqual([
      ["[SR-0000a3] [SR-0000b2] rain and storm", uuid43("a3"), undefined],
      ["[SR-0000a3] [SR-0000b2] rain and storm", uuid43("a3"), MOUNTAIN],
      ["[SR-0000a2] wind", uuid43("a2"), undefined],
      ["[SR-0000a2] wind", uuid43("a2"), MOUNTAIN],
    ]);
    // SR-0000a2 is excluded in Coast but applies in the core: enriched for both, it counts only in the core.
    await fixture.write("results/run.xml", before);
    const coast = await enrich(workspace, {
      file: "results/run.xml",
      variant: ["core", "VAR-0000c1"],
      skipNotInView: true,
    });
    expect(coast).toMatchObject({ testCases: 3, notInView: 0, problems: [] });
    await fixture.write("results/run.xml", before);
    // Without the option AK9 holds, and the message names the option.
    const strict = await enrich(workspace, { file: "results/run.xml", variant: ["core", "VAR-0000c2"] });
    expect(strict).toMatchObject({ testCases: 1, notInView: 0 });
    expect(strict.problems.map((p) => p.message)).toEqual([
      'Test case "[SR-0000a3] [SR-0000b2] rain and storm" (line 1) is not enriched: SR-0000b2 does not apply in core, so a record for it there would count nowhere; SR-0000b2 does not apply in VAR-0000c2, so a record for it there would count nowhere; give skipNotInView to count it only where its requirements apply',
      'Test case "[SR-0000b2] storm" (line 1) is not enriched: SR-0000b2 does not apply in core, so a record for it there would count nowhere; SR-0000b2 does not apply in VAR-0000c2, so a record for it there would count nowhere; give skipNotInView to count it only where its requirements apply',
    ]);
  });

  it("[SR-029/AK-djjh] with skipNotInView a requirement that applies in one of the given views counts only there", async () => {
    // The core and Coast: SR-0000a2 is excluded in Coast, SR-0000b2 applies only in Coast.
    const { workspace } = await openExample(
      '<testcase name="[SR-0000a2] wind"/><testcase name="[SR-0000b2] storm"/>',
      {
        "reqseq-workspace.yaml": `${exampleFile("reqseq-workspace.yaml")}evidence:\n  - { repository: system, path: evidence }\n`,
        "evidence/ci/.gitkeep": "",
      },
    );
    const output = await enrich(workspace, {
      file: "results/run.xml",
      output: "evidence/ci/run.xml",
      variant: ["core", "VAR-0000c1"],
      skipNotInView: true,
    });
    expect(output).toMatchObject({ testCases: 2, notInView: 0, problems: [] });
    const status = (await invoke(
      "evidence.status",
      { selection: { ids: [uuid43("a2"), uuid43("b2")] } },
      { workspace },
    )) as CommandOutput<"evidence.status">;
    const views = (id: string): Record<string, string> =>
      Object.fromEntries(
        (status.elements.find((e) => e.id === id)?.verification ?? []).map((v) => [v.view, v.status]),
      );
    // SR-0000a2: verified in the core, and Coast, which excludes it, has no status for it.
    expect(views(uuid43("a2"))).toMatchObject({ core: "verified" });
    expect(views(uuid43("a2"))).not.toHaveProperty(COAST);
    // SR-0000b2: verified in Coast; the core view does not hold it.
    expect(views(uuid43("b2"))).toEqual({ [COAST]: "verified" });
  });

  it("[SR-029/AK-hx47] [SR-093/AK-h5pw] marks a test case of only another variant with the given views, and the workspace reads it without a warning", async () => {
    // SR-0000b2 applies only in Coast; the run is for the core and Mountain.
    const { fixture, workspace } = await openExample(
      '<testcase name="[SR-0000b2] storm"/><testcase name="[SR-0000a2] wind"/>',
      {
        "reqseq-workspace.yaml": `${exampleFile("reqseq-workspace.yaml")}evidence:\n  - { repository: system, path: evidence }\n`,
        "evidence/ci/.gitkeep": "",
      },
    );
    const input = {
      file: "results/run.xml",
      output: "evidence/ci/run.xml",
      variant: ["core", "VAR-0000c2"],
      skipNotInView: true,
    };
    expect(await enrich(workspace, input)).toMatchObject({ testCases: 1, notInView: 1, problems: [] });
    const written = await bytesOf(fixture, "evidence/ci/run.xml");
    expect(properties(written)[0]).toEqual([
      "[SR-0000b2] storm",
      ["reqseq:not-in-view=core", `reqseq:not-in-view=${MOUNTAIN}`],
    ]);
    const check = (await invoke("workspace.check", {}, { workspace })) as CommandOutput<"workspace.check">;
    expect(withoutVerificationGaps(check.problems).filter((p) => p.code.startsWith("evidence."))).toEqual([]);
    // A re-run with the same views leaves the file as it is.
    const again = { file: "evidence/ci/run.xml", variant: input.variant, skipNotInView: true };
    expect(await enrich(workspace, again)).toMatchObject({ files: [], notInView: 1, problems: [] });
    expect(await bytesOf(fixture, "evidence/ci/run.xml")).toEqual(written);
  });

  it("refuses skipNotInView without the views given, before it reads the file", async () => {
    const { workspace } = await openExample("");
    const error = await failure(workspace, { file: "results/gone.xml", skipNotInView: true });
    expect([error.code, error.message, error.details]).toEqual([
      "input.invalid",
      "skipNotInView applies only to the views given in variant: give them for the whole file",
      { command: "evidence.enrichJunit", fields: ["skipNotInView"], reason: "skip-without-views" },
    ]);
    expect((await failure(workspace, { file: "results/gone.xml", skipNotInView: false })).message).toBe(
      "The file gone.xml does not exist",
    );
  });

  it("[SR-029/AK-w8pw] turns a reqseq:variant given by short ID or identifier into the variant's UUID", async () => {
    const { fixture, workspace } = await openExample(
      `<testcase name="[SR-0000a3] rain">${variantProperty("VAR-0000c2")}</testcase>` +
        `<testcase name="[SR-0000b2] storm">${variantProperty("coast")}</testcase>`,
    );
    const output = await enrich(workspace, { file: "results/run.xml" });
    expect(output.problems).toEqual([]);
    expect(properties(await bytesOf(fixture, "results/run.xml")).map(([, list]) => list[0])).toEqual([
      `reqseq:variant=${MOUNTAIN}`,
      `reqseq:variant=${COAST}`,
    ]);
    expect(await variantRecords(fixture)).toEqual([
      ["[SR-0000a3] rain", uuid43("a3"), MOUNTAIN],
      ["[SR-0000b2] storm", uuid43("b2"), COAST],
    ]);
  });

  it("[SR-029/AK-pb9c] reports a test case that names another variant than the given one and leaves it unchanged", async () => {
    const { fixture, workspace } = await openExample(
      `<testcase name="[SR-0000a3] rain">${variantProperty("VAR-0000c2")}</testcase><testcase name="[SR-0000a4] temperature"/>`,
    );
    const output = await enrich(workspace, { file: "results/run.xml", variant: ["VAR-0000c1"] });
    expect(output.problems.map((p) => [p.code, p.severity, p.file, p.line, p.message])).toEqual([
      [
        "evidence.invalid-record",
        "error",
        "results/run.xml",
        1,
        'Test case "[SR-0000a3] rain" (line 1) is not enriched: reqseq:variant "VAR-0000c2" names a view that is not among the given ones (VAR-0000c1)',
      ],
    ]);
    expect(await variantRecords(fixture)).toEqual([["[SR-0000a4] temperature", uuid43("a4"), COAST]]);
  });

  it("[SR-029/AK-h0h5] reports a test case that names a requirement excluded, replaced or not valid in its variant, and leaves it unchanged", async () => {
    const { fixture, workspace } = await openExample(
      '<testcase name="[SR-0000a2] wind"/><testcase name="[SR-0000a1] response"/>' +
        `<testcase name="[SR-0000b2] storm">${variantProperty("VAR-0000c2")}</testcase>` +
        '<testcase name="[SR-0000b1] response"/>',
    );
    const before = await bytesOf(fixture, "results/run.xml");
    const output = await enrich(workspace, { file: "results/run.xml", variant: ["core"] });
    // The core given: the test case that names Mountain is another variant (AK8); SR-0000b1 holds only in Coast.
    expect(output.problems.map((p) => p.message)).toEqual([
      'Test case "[SR-0000b2] storm" (line 1) is not enriched: reqseq:variant "VAR-0000c2" names a view that is not among the given ones (core)',
      'Test case "[SR-0000b1] response" (line 1) is not enriched: SR-0000b1 does not apply in core, so a record for it there would count nowhere',
    ]);
    await fixture.write("results/run.xml", before);
    const coast = await enrich(workspace, { file: "results/run.xml", variant: ["VAR-0000c1"] });
    expect(coast.problems.map((p) => p.message)).toEqual([
      'Test case "[SR-0000a2] wind" (line 1) is not enriched: SR-0000a2 is excluded in VAR-0000c1, so a record for it there would count nowhere',
      'Test case "[SR-0000a1] response" (line 1) is not enriched: SR-0000a1 is replaced in VAR-0000c1 by SR-0000b1, so a record for it there would count nowhere; record SR-0000b1 instead',
      'Test case "[SR-0000b2] storm" (line 1) is not enriched: reqseq:variant "VAR-0000c2" names a view that is not among the given ones (VAR-0000c1)',
    ]);
    await fixture.write("results/run.xml", before);
    const own = await enrich(workspace, { file: "results/run.xml" });
    // Without views a test case is for the core, which does not hold SR-0000b1 either (SR-047 AK5).
    expect(own.problems.map((p) => p.message)).toEqual([
      'Test case "[SR-0000b2] storm" (line 1) is not enriched: SR-0000b2 does not apply in VAR-0000c2, so a record for it there would count nowhere',
      'Test case "[SR-0000b1] response" (line 1) is not enriched: SR-0000b1 does not apply in core, so a record for it there would count nowhere',
    ]);
    expect(await variantRecords(fixture)).toEqual([
      ["[SR-0000a2] wind", uuid43("a2"), undefined],
      ["[SR-0000a1] response", uuid43("a1"), undefined],
    ]);
  });

  it("[SR-029/AK-pb9c] reports a test case enriched before for another variant than the given one, and keeps it", async () => {
    const { fixture, workspace } = await openExample('<testcase name="[SR-0000a3] rain"/>');
    expect((await enrich(workspace, { file: "results/run.xml", variant: ["VAR-0000c2"] })).problems).toEqual(
      [],
    );
    const before = await bytesOf(fixture, "results/run.xml");
    const again = await enrich(workspace, { file: "results/run.xml", variant: ["VAR-0000c1"] });
    expect(again.problems.map((p) => [p.code, p.severity, p.message])).toEqual([
      [
        "evidence.invalid-record",
        "error",
        `Test case "[SR-0000a3] rain" (line 1) does not fit: it is enriched already for the variant ${MOUNTAIN}, outside the given views (VAR-0000c1); an enriched test case is never changed`,
      ],
    ]);
    expect(again.files).toEqual([]);
    expect(await bytesOf(fixture, "results/run.xml")).toEqual(before);
  });

  it("[SR-029/AK-h0h5] reports a requirement that does not apply in the given core", async () => {
    const { fixture, workspace } = await openExample('<testcase name="[SR-0000b2] storm"/>');
    const output = await enrich(workspace, { file: "results/run.xml", variant: ["core"] });
    expect(output.problems.map((p) => p.message)).toEqual([
      'Test case "[SR-0000b2] storm" (line 1) is not enriched: SR-0000b2 does not apply in core, so a record for it there would count nowhere',
    ]);
    expect(await variantRecords(fixture)).toEqual([]);
  });

  it("enriches for a variant an element whose type has no validity property, a stray validity notwithstanding (SR-043 AK10, #464)", async () => {
    // The system requirement type without `validity`: SR-0000b2 keeps its entry (Coast), which the views pass over.
    const { fixture, workspace } = await openExample('<testcase name="[SR-0000b2] storm"/>');
    const model = await bytesOf(fixture, "metamodel/model.yaml");
    await fixture.write(
      "metamodel/model.yaml",
      String(model).replace("properties: [title, validity]", "properties: [title]"),
    );
    const output = await enrich(workspace, { file: "results/run.xml", variant: ["VAR-0000c2"] });
    expect(output.problems).toEqual([]);
    expect(await variantRecords(fixture)).toEqual([["[SR-0000b2] storm", uuid43("b2"), MOUNTAIN]]);
  });

  it("reports a reqseq:variant that names no variant, takes core, and refuses a given variant that is none", async () => {
    const { workspace } = await openExample(
      `<testcase name="[SR-0000a3] a">${variantProperty("VAR-ffffff")}</testcase>` +
        `<testcase name="[SR-0000a3] b">${variantProperty("SR-0000a4")}</testcase>` +
        `<testcase name="[SR-0000a3] c">${variantProperty("core")}</testcase>`,
    );
    const output = await enrich(workspace, { file: "results/run.xml" });
    expect(output.problems.map((p) => p.message)).toEqual([
      'Test case "[SR-0000a3] a" (line 1) is not enriched: reqseq:variant "VAR-ffffff" names no variant: No element has the short ID or identifier "VAR-ffffff"',
      'Test case "[SR-0000a3] b" (line 1) is not enriched: reqseq:variant "SR-0000a4" names no variant: SR-0000a4 is no variant: reqseq:variant takes core or a variant, an element whose type has the meaning variant',
    ]);
    // `core` is a view a test case may name (AK8): it is enriched for the core.
    expect(output.testCases).toBe(1);
    const error = await failure(workspace, { file: "results/run.xml", variant: ["core", "SR-0000a4"] });
    expect([error.code, error.message]).toEqual([
      "input.invalid",
      "SR-0000a4 is no variant: variant takes core or a variant, an element whose type has the meaning variant",
    ]);
  });

  it("passes on an error of the variant lookup that is no CommandError, and counts an element or variant it did not find", async () => {
    const { workspace } = await openExample("");
    const views = {
      workspace,
      metamodel: await workspace.get(metamodelState),
      store: await workspace.get(elementStoreState),
      shortIds: await workspace.get(shortIdState),
      independent: new Set<string>(),
      variants: [],
      criterionTargetOf: () => validityTarget,
    };
    const check = outOfVariantOf(views, new Map(), new Map());
    expect(check(uuid43("a2"), COAST)).toBeUndefined();
    expect(
      criteriaOutOfVariantOf(views, new Map(), new Map(), undefined)(uuid43("a2"), COAST, [1]),
    ).toBeUndefined();
    // One lookup per distinct value.
    const resolver = variantResolverOf(views, new Map());
    const first = resolver("VAR-0000c1");
    expect(first).toEqual({ kind: "view", id: COAST });
    expect(resolver("VAR-0000c1")).toBe(first);
    // The note of an incomplete workspace follows only a reference no element has.
    const noted = variantResolverOf(views, new Map(), "; the workspace is incomplete");
    const unknown = noted("VAR-ffffff");
    expect(unknown.kind === "invalid" && unknown.reason.endsWith("; the workspace is incomplete")).toBe(true);
    const noVariant = noted("SR-0000a4");
    expect(noVariant.kind === "invalid" && !noVariant.reason.includes("incomplete")).toBe(true);
    const throwing = new Proxy(
      {},
      {
        get: () => {
          throw new TypeError("broken short IDs");
        },
      },
    );
    const broken = { ...views, shortIds: throwing } as typeof views;
    expect(() => variantResolverOf(broken, new Map())("VAR-0000c1")).toThrow("broken short IDs");
  });
});

/** The workspace file of fixtures/SR-029/enrich with other evidence locations and `ignore` globs. */
const workspaceFile = (locations: string[], ignore: string[]): string =>
  "reqseq-workspace: 1\nname: Enrich JUnit\nrepositories:\n" +
  '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }\n' +
  '  - { name: absent, url: "git@git.example.com:ws/absent.git" }\n' +
  "metamodel: { repository: system, path: metamodel }\nevidence:\n" +
  locations.map((l) => `  - ${l}\n`).join("") +
  `ignore: [${ignore.map((g) => `'${g}'`).join(", ")}]\n`;

describe("evidence.enrichJunit and the evidence locations (SR-230 AK3)", () => {
  it("[SR-230/AK-z4yt] warns about a file enriched in place outside every evidence location, and still enriches it", async () => {
    const { fixture, workspace } = await open();
    const out = await enrichAll(workspace, { file: "results/pytest.xml" });
    expect(out).toMatchObject({ testCases: 3, files: ["results/pytest.xml"] });
    expect(out.problems).toEqual([
      {
        code: OUTSIDE,
        severity: "warning",
        file: "results/pytest.xml",
        message:
          "results/pytest.xml lies in no evidence location, so its results do not count until it lies in one: move it into a folder under evidence of the workspace file, or enrich with an output there",
      },
    ]);
    expect(enrichedNames(await bytesOf(fixture, "results/pytest.xml"))).toHaveLength(3);
    // A second call changes nothing and writes nothing; the file still lies outside.
    const again = await enrichAll(workspace, { file: "results/pytest.xml" });
    expect(again.files).toEqual([]);
    expect(again.problems.map((p) => p.code)).toEqual([OUTSIDE]);
  });

  it("[SR-230/AK-z4yt] gives no warning for an output in an evidence location, a new one or one there already", async () => {
    const { workspace } = await open();
    const out = await enrichAll(workspace, { file: "results/pytest.xml", output: "evidence/ci/pytest.xml" });
    expect(out).toMatchObject({ files: ["evidence/ci/pytest.xml"], problems: [] });
    const again = await enrichAll(workspace, { file: "evidence/ci/pytest.xml" });
    expect(again).toMatchObject({ files: [], problems: [] });
  });

  it("[SR-230/AK-z4yt] warns about a file in an evidence location whose extension the walk does not read", async () => {
    const { workspace } = await open();
    // The walk reads only `.xml` in lower case (file.skipped otherwise).
    const upper = await enrichAll(workspace, {
      file: "results/vitest.xml",
      output: "evidence/ci/VITEST.XML",
    });
    expect(upper.files).toEqual(["evidence/ci/VITEST.XML"]);
    expect(upper.problems.map((p) => [p.code, p.file])).toEqual([[OUTSIDE, "evidence/ci/VITEST.XML"]]);
  });

  it("[SR-230/AK-z4yt] warns about a file below an evidence location that the walk does not read, also when a file there has its name", async () => {
    const { fixture, workspace } = await open({
      "reqseq-workspace.yaml": workspaceFile(
        [
          "{ repository: absent, path: evidence }",
          "{ repository: system, path: missing }",
          "{ repository: system, path: evidence }",
        ],
        ["evidence/drafts/**"],
      ),
      "evidence/drafts/.gitkeep": "",
    });
    await fs.copyFile(fixture.path("results/pytest.xml"), fixture.path("evidence/ci/pytest.xml"));
    const drafts = await enrichAll(workspace, {
      file: "results/pytest.xml",
      output: "evidence/drafts/pytest.xml",
    });
    expect(drafts.files).toEqual(["evidence/drafts/pytest.xml"]);
    expect(drafts.problems.map((p) => [p.code, p.file])).toEqual([[OUTSIDE, "evidence/drafts/pytest.xml"]]);
    expect(enrichedNames(await bytesOf(fixture, "evidence/drafts/pytest.xml"))).toHaveLength(3);
    const read = await enrichAll(workspace, { file: "evidence/ci/pytest.xml" });
    expect(read).toMatchObject({ files: ["evidence/ci/pytest.xml"], problems: [] });
  });
});
