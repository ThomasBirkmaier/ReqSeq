// `reqseq evidence enrich-junit` end to end (SR-029, ADR-0009): the built binary on fixtures/SR-029/enrich
// (see its README), from the root of the workspace, with relative paths (the CLI makes them absolute
// from its current folder). Run after `pnpm build` with `pnpm test:e2e`.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace, withoutVerificationGaps } from "@reqseq/testkit";
import { afterEach, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import type { Run } from "../support/reqseq.js";
import { reqseq, requireBuiltCli } from "../support/reqseq.js";

const LOGIN = "0b9e7a3c-1d2f-4a5b-8c6d-825b7146fb54";
const SPEC = "29000000-0000-4000-8000-0000000d0038";
const DATE = "2026-10-27T10:00:00Z";

interface Problem {
  readonly code: string;
  readonly severity: string;
  readonly file?: string;
  readonly line?: number;
}

interface Output {
  readonly testCases: number;
  readonly withoutReference: number;
  readonly notInView: number;
  readonly unknown: readonly { readonly testCase: string; readonly line: number; readonly ref: string }[];
  readonly files: readonly string[];
  readonly problems: readonly Problem[];
}

const fixtures: FixtureWorkspace[] = [];
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((f) => f.cleanup()));
});

beforeAll(() => {
  requireBuiltCli("pnpm test:e2e");
});

const open = async (): Promise<FixtureWorkspace> => {
  const ws = await createFixtureWorkspace({ fixture: "SR-029/enrich" });
  fixtures.push(ws);
  return ws;
};

const OUTSIDE = "evidence.outside-location";

/**
 * The `--json` output without `evidence.outside-location`: most tests enrich a file of `results/` in
 * place, which lies in no evidence location (SR-230 AK3, its own test below).
 */
const inside = (stdout: string): Output => {
  const out = JSON.parse(stdout) as Output;
  return { ...out, problems: out.problems.filter((p) => p.code !== OUTSIDE) };
};

/** `reqseq evidence enrich-junit <file> <item> …` in the root of `ws`. */
const enrich = (ws: FixtureWorkspace, args: readonly string[]): Promise<Run> =>
  reqseq(["evidence", "enrich-junit", ...args], { cwd: ws.root });

const decode = (s: string): string =>
  s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

/**
 * The `reqseq:*` properties of each test case of a JUnit file, read with a small regex (the JUnit model
 * is no public export of `@reqseq/core`): enough for the files enrich writes.
 */
const properties = (xml: string): Record<string, Record<string, string[]>> => {
  const out: Record<string, Record<string, string[]>> = {};
  for (const [, attributes = "", body = ""] of xml.matchAll(
    /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g,
  )) {
    const name = decode(/\bname="([^"]*)"/.exec(attributes)?.[1] ?? "");
    const found: Record<string, string[]> = {};
    for (const [, key = "", value = ""] of body.matchAll(
      /<property name="(reqseq:[a-z]+)" value="([^"]*)"/g,
    )) {
      (found[key] ??= []).push(decode(value));
    }
    out[name] = found;
  }
  return out;
};

describe("reqseq evidence enrich-junit (SR-029)", () => {
  it("[SR-029/AK-x1rh] reqseq evidence enrich-junit writes UUID, version, item and date into each test case of a pytest file", async () => {
    const ws = await open();
    const run = await enrich(ws, ["results/pytest.xml", "build-512", "--date", DATE, "--json"]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect(inside(run.stdout)).toEqual({
      answer: "Enriched 3 test cases; 5 test cases without an element; 1 file written; 1 problem.",
      testCases: 3,
      withoutReference: 5,
      notInView: 0,
      unknown: [],
      files: ["results/pytest.xml"],
      problems: [],
    });
    const props = properties(await fs.readFile(ws.path("results/pytest.xml"), "utf8"));
    const enriched = Object.entries(props).filter(([, p]) =>
      ["reqseq:element", "reqseq:version", "reqseq:item", "reqseq:date"].every(
        (key) => (p[key]?.length ?? 0) > 0,
      ),
    );
    // Exactly the test cases that name a requirement, each with all four.
    expect(enriched.map(([name]) => name)).toEqual([
      "test_login_by_property",
      "test_named[SR-46fb54]",
      "test_named[SR-036]",
    ]);
    for (const [, p] of enriched) {
      expect(p["reqseq:version"]?.[0]).toMatch(/^n2:[0-9a-f]{16}$/);
      expect([p["reqseq:item"], p["reqseq:date"]]).toEqual([["build-512"], [DATE]]);
    }
    expect(enriched.map(([, p]) => p["reqseq:element"])).toEqual([[LOGIN], [LOGIN], [SPEC]]);
    expect(props["test_add[1-2]"]).toEqual({});
  });

  it("[SR-029/AK-nyrs] reqseq evidence enrich-junit names the test case with an unknown short ID and exits with code 1", async () => {
    const ws = await open();
    const json = await enrich(ws, ["results/unknown.xml", "build-512", "--date", DATE, "--json"]);
    expect(json.code).toBe(1);
    const out = inside(json.stdout);
    expect(out.unknown.map((u) => [u.testCase, u.line, u.ref])).toEqual([
      ["[SR-ffffff] names no element", 4, "SR-ffffff"],
      ["a typo in the property", 5, "SR-0366"],
    ]);
    expect(out.problems.map((p) => [p.code, p.severity, p.file, p.line])).toEqual([
      ["evidence.unknown-element", "error", "results/unknown.xml", 4],
      ["evidence.unknown-element", "error", "results/unknown.xml", 5],
    ]);
    // Readable output names the test case too, and the exit code is the same.
    const other = await open();
    const readable = await enrich(other, ["results/unknown.xml", "build-512", "--date", DATE]);
    expect(readable.code).toBe(1);
    expect(readable.stdout + readable.stderr).toContain("[SR-ffffff] names no element");
  });

  it("[SR-029/AK-pbxf] reqseq workspace check and evidence coverage read the enriched file without further input", async () => {
    const ws = await open();
    const coverage = async (): Promise<readonly string[] | undefined> => {
      const run = await reqseq(["evidence", "coverage", "--json"], { cwd: ws.root });
      expect(run.code).toBe(0);
      const out = JSON.parse(run.stdout) as {
        levels: readonly { type: string; elements: Readonly<Record<string, readonly string[]>> }[];
      };
      return out.levels.find((l) => l.type === "system-requirement")?.elements["withEvidence"];
    };
    expect(await coverage()).toEqual([]);
    const run = await enrich(ws, ["results/vitest.xml", "build-512", "--output", "evidence/ci/vitest.xml"]);
    expect(run.code).toBe(0);
    const check = await reqseq(["workspace", "check", "--json"], { cwd: ws.root });
    const problems = (JSON.parse(check.stdout) as { problems: readonly Problem[] }).problems;
    // Besides the count of open requirements (SR-230 AK2).
    expect(withoutVerificationGaps(problems).filter((p) => p.code.startsWith("evidence."))).toEqual([]);
    expect([...((await coverage()) ?? [])].sort()).toEqual([LOGIN, SPEC].sort());
  });

  it("prints the written file and the number of test cases as readable output", async () => {
    const ws = await open();
    const run = await enrich(ws, ["results/two.xml", "build-512", "--date", DATE]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect(run.stdout).toContain("results/two.xml");
    expect(run.stdout).toMatch(/testCases:\s*3/);
  });

  it("writes --output after an in-place enrich, when the input has nothing left to change", async () => {
    const ws = await open();
    expect((await enrich(ws, ["results/vitest.xml", "build-512", "--date", DATE])).code).toBe(0);
    const enriched = await fs.readFile(ws.path("results/vitest.xml"));
    const run = await enrich(ws, [
      "results/vitest.xml",
      "build-512",
      "--output",
      "evidence/ci/vitest.xml",
      "--json",
    ]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect((JSON.parse(run.stdout) as Output).files).toEqual(["evidence/ci/vitest.xml"]);
    expect(await fs.readFile(ws.path("evidence/ci/vitest.xml"))).toEqual(enriched);
  });

  it("writes to an --output outside the workspace and leaves the input unchanged", async () => {
    const ws = await open();
    const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-enrich-e2e-")));
    onTestFinished(() => fs.rm(outside, { recursive: true, force: true }));
    const target = path.join(outside, "pytest.xml");
    const before = await fs.readFile(ws.path("results/pytest.xml"));
    const run = await enrich(ws, [
      "results/pytest.xml",
      "build-512",
      "--date",
      DATE,
      "--output",
      target,
      "--json",
    ]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect((JSON.parse(run.stdout) as Output).files).toEqual([target]);
    expect(
      Object.values(properties(await fs.readFile(target, "utf8"))).filter((p) => p["reqseq:version"]),
    ).toHaveLength(3);
    expect(await fs.readFile(ws.path("results/pytest.xml"))).toEqual(before);
  });

  it("[SR-029/AK-pb9c] [SR-029/AK-h0h5] reqseq evidence enrich-junit names a test case whose variant does not fit and exits with code 1", async () => {
    const ws = await createFixtureWorkspace({
      fixture: "SR-043/example",
      files: {
        "results/run.xml":
          '<testsuites><testsuite name="s"><testcase name="[SR-0000a3] rain">' +
          '<properties><property name="reqseq:variant" value="VAR-0000c2"/></properties></testcase>' +
          '<testcase name="[SR-0000a2] wind"/></testsuite></testsuites>',
      },
    });
    fixtures.push(ws);
    const run = await enrich(ws, ["results/run.xml", "build-631", "--date", DATE, "--variant", "VAR-0000c1"]);
    expect(run.code).toBe(1);
    expect(run.stdout + run.stderr).toContain(
      'reqseq:variant "VAR-0000c2" names a view that is not among the given ones (VAR-0000c1)',
    );
    expect(run.stdout + run.stderr).toContain("SR-0000a2 is excluded in VAR-0000c1");
  });

  it("[SR-029/AK-f30f] reqseq evidence enrich-junit names a test case whose named criteria hold in none of one of its views, leaves the file unchanged and exits with code 1", async () => {
    // fixtures/SR-261/views: AK3 (kthr) of SR-0000d1 holds in the core, not in Mountain (VAR-0000b2).
    const xml =
      '<testsuites><testsuite name="s"><testcase name="[SR-0000d1/AK-kthr] fog"/></testsuite></testsuites>';
    const ws = await createFixtureWorkspace({ fixture: "SR-261/views", files: { "results/run.xml": xml } });
    fixtures.push(ws);
    const args = [
      "results/run.xml",
      "build-261",
      "--date",
      DATE,
      "--variant",
      "core",
      "--variant",
      "VAR-0000b2",
    ];
    const run = await enrich(ws, args);
    expect(run.code).toBe(1);
    expect(run.stdout + run.stderr).toContain(
      "SR-0000d1 names only acceptance criteria that do not hold in the variant VAR-0000b2 (AK3 (kthr))",
    );
    expect(await fs.readFile(ws.path("results/run.xml"), "utf8")).toBe(xml);
  });

  it("[SR-029/AK-r1s7] [SR-029/AK-djjh] reqseq evidence enrich-junit takes --variant repeated with core, and with --skip-not-in-view leaves out a requirement of another variant and exits with 0", async () => {
    const ws = await createFixtureWorkspace({
      fixture: "SR-043/example",
      files: {
        "results/run.xml":
          '<testsuites><testsuite name="s"><testcase name="[SR-0000a3] [SR-0000b2] rain and storm"/>' +
          '<testcase name="[SR-0000b2] storm"/></testsuite></testsuites>',
      },
    });
    fixtures.push(ws);
    const args = [
      "results/run.xml",
      "build-1315",
      "--date",
      DATE,
      "--variant",
      "core",
      "--variant",
      "VAR-0000c2",
    ];
    const before = await fs.readFile(ws.path("results/run.xml"));
    const strict = await enrich(ws, args);
    expect(strict.code).toBe(1);
    expect(strict.stdout + strict.stderr).toContain("SR-0000b2 does not apply in core");
    await fs.writeFile(ws.path("results/run.xml"), before);
    const run = await enrich(ws, [...args, "--skip-not-in-view", "--json"]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect(inside(run.stdout)).toMatchObject({ testCases: 1, notInView: 2, problems: [] });
    const written = await fs.readFile(ws.path("results/run.xml"), "utf8");
    expect(written.match(/reqseq:(element|variant)" value="[^"]*"/g)).toEqual([
      'reqseq:element" value="43043043-0000-4000-8000-0000000000a3"',
      'reqseq:variant" value="core"',
      'reqseq:variant" value="43043043-0000-4000-8000-0000000000c2"',
    ]);
  });

  it("[SR-029/AK-hx47] reqseq evidence enrich-junit --skip-not-in-view marks a test case of only another variant with each given view, and a re-run leaves the file byte for byte", async () => {
    const ws = await createFixtureWorkspace({
      fixture: "SR-043/example",
      files: {
        "results/run.xml":
          '<testsuites><testsuite name="s"><testcase name="[SR-0000b2] storm"/>' +
          '<testcase name="[SR-0000a3] rain"/></testsuite></testsuites>',
      },
    });
    fixtures.push(ws);
    const args = [
      "results/run.xml",
      "build-1343",
      "--date",
      DATE,
      "--variant",
      "core",
      "--variant",
      "VAR-0000c2",
      "--skip-not-in-view",
      "--json",
    ];
    const run = await enrich(ws, args);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect(inside(run.stdout)).toMatchObject({ testCases: 1, notInView: 1, problems: [] });
    const written = await fs.readFile(ws.path("results/run.xml"));
    expect(written.toString("utf8")).toContain(
      '<testcase name="[SR-0000b2] storm"><properties><property name="reqseq:not-in-view" value="core"/>' +
        '<property name="reqseq:not-in-view" value="43043043-0000-4000-8000-0000000000c2"/></properties></testcase>',
    );
    const again = await enrich(ws, args);
    expect([again.code, again.stderr]).toEqual([0, ""]);
    expect(inside(again.stdout)).toMatchObject({ files: [], notInView: 1, problems: [] });
    expect(await fs.readFile(ws.path("results/run.xml"))).toEqual(written);
  });

  it("[SR-029/AK-srmd] reqseq evidence enrich-junit prints the number of test cases that name no requirement", async () => {
    const ws = await open();
    const run = await enrich(ws, ["results/pytest.xml", "build-512", "--date", DATE]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    // test_add[1-2], test_add[3-4], test_fails, test_skipped and test_error.
    expect(run.stdout).toMatch(/withoutReference:\s*5\b/);
    expect(run.stdout).toMatch(/testCases:\s*3\b/);
  });

  it("reqseq evidence enrich-junit --name-pattern assigns Rust test cases and enriches them as in AK1", async () => {
    const ws = await open();
    const run = await enrich(ws, [
      "results/nextest.xml",
      "build-512",
      "--date",
      DATE,
      "--name-pattern",
      "{prefix}_{id}_ak_{ak}",
      "--json",
    ]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect(inside(run.stdout)).toEqual({
      answer: "Enriched 2 test cases; 2 test cases without an element; 1 file written; 1 problem.",
      testCases: 2,
      withoutReference: 2,
      notInView: 0,
      unknown: [],
      files: ["results/nextest.xml"],
      problems: [],
    });
    const props = properties(await fs.readFile(ws.path("results/nextest.xml"), "utf8"));
    const named = props["tests::sr_46fb54_ak_gdrb_accepts_a_valid_password"];
    expect(named?.["reqseq:element"]).toEqual([LOGIN]);
    expect(named?.["reqseq:version"]?.[0]).toMatch(/^n2:[0-9a-f]{16}$/);
    expect([named?.["reqseq:item"], named?.["reqseq:date"]]).toEqual([["build-512"], [DATE]]);
    expect(
      props["tests::sr_0b0036_ak_jpy8_and_sr_0c0037_ak_nx88_report_a_failure"]?.["reqseq:element"],
    ).toHaveLength(2);
    expect(props["tests::adds_two_numbers"]).toEqual({});
  });

  it("reqseq evidence enrich-junit writes the acceptance criterion the test case name gives by its key", async () => {
    const ws = await open();
    await fs.writeFile(
      ws.path("results/criterion.xml"),
      '<testsuites><testsuite name="s"><testcase name="[SR-46fb54/AK-gdrb] accepts a valid password"/>' +
        '<testcase name="tests::sr_46fb54_ak_gdrb_locks_the_account"/></testsuite></testsuites>',
    );
    const run = await enrich(ws, [
      "results/criterion.xml",
      "build-512",
      "--date",
      DATE,
      "--name-pattern",
      "{prefix}_{id}_ak_{ak}",
    ]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    const props = properties(await fs.readFile(ws.path("results/criterion.xml"), "utf8"));
    expect(props["[SR-46fb54/AK-gdrb] accepts a valid password"]?.["reqseq:criterion"]).toEqual([
      `${LOGIN}:gdrb`,
    ]);
    expect(props["tests::sr_46fb54_ak_gdrb_locks_the_account"]?.["reqseq:criterion"]).toEqual([
      `${LOGIN}:gdrb`,
    ]);
  });

  it("[SR-029/AK-zvy0] reqseq evidence enrich-junit names a test case that names a criterion by number or by an unknown key, leaves it unchanged and exits with code 1", async () => {
    const ws = await open();
    const xml =
      '<testsuites><testsuite name="s"><testcase name="[SR-46fb54/AK1] accepts a valid password"/>' +
      '<testcase name="tests::sr_46fb54_ak1_locks_the_account"/><testcase name="[SR-46fb54/AK-kzzz] logs out"/></testsuite></testsuites>';
    await fs.writeFile(ws.path("results/criterion.xml"), xml);
    const run = await enrich(ws, [
      "results/criterion.xml",
      "build-512",
      "--date",
      DATE,
      "--name-pattern",
      "{prefix}_{id}_ak{ak}",
    ]);
    expect(run.code).toBe(1);
    const said = run.stdout + run.stderr;
    expect(said.match(/evidence\.invalid-criterion-name/g)).toHaveLength(3);
    expect(said).toContain(
      '"[SR-46fb54/AK1]" names an acceptance criterion by its number; name it by its criterion key, [SR-46fb54/AK-gdrb]',
    );
    expect(said).toContain(
      '"sr_46fb54_ak1" (read by the name pattern) names an acceptance criterion by its number',
    );
    expect(said).toContain('"[SR-46fb54/AK-kzzz]" names the criterion key kzzz');
    expect(await fs.readFile(ws.path("results/criterion.xml"), "utf8")).toBe(xml);
  });

  it("reqseq evidence enrich-junit --name-pattern names a test case whose short ID names no element and exits with code 1, and refuses a bad pattern", async () => {
    const ws = await open();
    await fs.writeFile(
      ws.path("results/rust.xml"),
      '<testsuites><testsuite name="s"><testcase name="tests::sr_ffffff_ak1_unknown"/></testsuite></testsuites>',
    );
    const run = await enrich(ws, ["results/rust.xml", "build-512", "--name-pattern", "{prefix}_{id}_ak{ak}"]);
    expect(run.code).toBe(1);
    expect(run.stdout + run.stderr).toContain(
      'no element has the reference "SR-ffffff" (read as "sr_ffffff_ak1" by the name pattern)',
    );
    const bad = await enrich(ws, ["results/rust.xml", "build-512", "--name-pattern", "{prefix}_{id}{ak}"]);
    expect(bad.code).not.toBe(0);
    expect(bad.stderr).toContain("has {id} and {ak} next to each other");
  });
});

describe("reqseq evidence enrich-junit and the evidence locations (SR-230 AK3)", () => {
  it("[SR-230/AK-z4yt] warns about a file enriched outside every evidence location, writes it, and keeps the exit code", async () => {
    const ws = await open();
    const run = await enrich(ws, ["results/pytest.xml", "build-512", "--date", DATE, "--json"]);
    expect([run.code, run.stderr]).toEqual([0, ""]);
    const out = JSON.parse(run.stdout) as Output;
    expect(out.files).toEqual(["results/pytest.xml"]);
    expect(out.problems.map((p) => [p.code, p.severity, p.file])).toEqual([
      [OUTSIDE, "warning", "results/pytest.xml"],
    ]);
    expect(await fs.readFile(ws.path("results/pytest.xml"), "utf8")).toContain("reqseq:item");
    // Readable output names it, exit code 0 as before.
    const other = await open();
    const readable = await enrich(other, ["results/pytest.xml", "build-512", "--date", DATE]);
    expect(readable.code).toBe(0);
    expect(readable.stdout + readable.stderr).toContain("results/pytest.xml lies in no evidence location");
    // With an error the exit code is 1, with the warning and without it (an output in the location).
    const unknown = await enrich(ws, ["results/unknown.xml", "build-512", "--date", DATE, "--json"]);
    const located = await enrich(other, [
      "results/unknown.xml",
      "build-512",
      "--date",
      DATE,
      "--output",
      "evidence/ci/unknown.xml",
      "--json",
    ]);
    expect([unknown.code, located.code]).toEqual([1, 1]);
    expect((JSON.parse(unknown.stdout) as Output).problems.map((p) => p.code)).toContain(OUTSIDE);
    expect((JSON.parse(located.stdout) as Output).problems.map((p) => p.code)).not.toContain(OUTSIDE);
  });
});
