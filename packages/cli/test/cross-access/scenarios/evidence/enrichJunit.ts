// Cross-access scenarios of evidence.enrichJunit, in addition to the default one (cross-access.test.ts).
import type { FixtureOptions } from "@reqseq/testkit";
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";
import { CRITERION_VARIANT, CRITERION_VIEWS, EVIDENCE } from "../../fixtures.js";

/**
 * The ThomasBirkmaier/ReqSeq-archive#535 workspace with a JUnit file outside the evidence folder that is not enriched yet (SR-029,
 * plan review S3), so evidence.enrichJunit writes on every access.
 */
const RAW_JUNIT: FixtureOptions = {
  ...EVIDENCE,
  files: {
    "results/raw.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="station" timestamp="2026-10-27T09:00:00">\n' +
      '    <testcase classname="station" name="[SR-e88fb3] shows the wind speed"/>\n' +
      '    <testcase classname="station" name="[SR-ffffff] names no element"/>\n' +
      "  </testsuite>\n</testsuites>\n",
  },
};

/**
 * The workspace of SR-029 (`fixtures/SR-029/enrich`), whose requirements have one acceptance criterion each with a criterion
 * key: SR-46fb54 (`0b9e7a3c-…-825b7146fb54`) has `gdrb` (SR-204).
 */
const KEYED: FixtureOptions = { fixture: "SR-029/enrich", git: true };

/**
 * The keyed workspace with a JUnit file of Rust test names that cannot hold brackets (SR-029 AK4, AK5): one names SR-46fb54
 * and its criterion `gdrb` in the form `{prefix}_{id}_ak_{ak}`, one names nothing.
 */
const PATTERN_JUNIT: FixtureOptions = {
  ...KEYED,
  files: {
    "results/rust.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="station" timestamp="2026-10-27T09:00:00">\n' +
      '    <testcase classname="station" name="tests::sr_46fb54_ak_gdrb_accepts_a_valid_password"/>\n' +
      '    <testcase classname="station" name="tests::adds_two_numbers"/>\n' +
      "  </testsuite>\n</testsuites>\n",
  },
};

/**
 * The keyed workspace with a JUnit file whose test case names the acceptance criterion of SR-46fb54 by key in its name and
 * by short ID and number in a hand-written property (SR-029 AK10, #961).
 */
const CRITERION_JUNIT: FixtureOptions = {
  ...KEYED,
  files: {
    "results/criterion.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="station">\n' +
      '  <testcase classname="station" name="[SR-46fb54/AK-gdrb] accepts a valid password">\n' +
      '    <properties><property name="reqseq:criterion" value="SR-46fb54:1"/></properties>\n  </testcase>\n</testsuite>\n',
  },
};

/**
 * The keyed workspace with a JUnit file whose test cases name the criterion of SR-46fb54 by number, by a number a name
 * pattern reads, and by a key no criterion carries (SR-029 AK13).
 */
const NUMBER_JUNIT: FixtureOptions = {
  ...KEYED,
  files: {
    "results/number.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="station">\n' +
      '  <testcase classname="station" name="[SR-46fb54/AK1] accepts a valid password"/>\n' +
      '  <testcase classname="station" name="tests::sr_46fb54_ak1_accepts_a_valid_password"/>\n' +
      '  <testcase classname="station" name="[SR-46fb54/AK-kzzz] locks the account"/>\n</testsuite>\n',
  },
};

/** The ThomasBirkmaier/ReqSeq-archive#535 workspace with a need and a JUnit file whose test case names it (#843). */
const NEED_JUNIT: FixtureOptions = {
  ...EVIDENCE,
  files: {
    "needs/N-0000000e0843.md":
      "---\nid: 84300000-0000-4000-8000-0000000e0843\ntype: need\nstatus: draft\ntitle: See the need\n---\n",
    "results/need.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="station">\n' +
      '  <testcase classname="station" name="[N-0e0843] shows the need"/>\n</testsuite>\n',
  },
};

const OUTSIDE = "evidence.outside-location";

/** The problems of evidence.enrichJunit through core. */
const enrichProblems = (results: Readonly<Record<string, Result>>): { code: string; message: string }[] =>
  (results["core"]?.outcome as { output?: { problems?: { code: string; message: string }[] } }).output
    ?.problems ?? [];

/**
 * The output of evidence.enrichJunit through core, without `evidence.outside-location`: most scenarios
 * enrich a file of `results/`, which lies in no evidence location (SR-230 AK3, its own scenarios).
 */
const enrichOutput = (results: Readonly<Record<string, Result>>): Record<string, unknown> | undefined => {
  const output = (results["core"]?.outcome as { output?: Record<string, unknown> }).output;
  return output === undefined
    ? undefined
    : { ...output, problems: enrichProblems(results).filter((p) => p.code !== OUTSIDE) };
};

const VARIANT_C1 = "43043043-0000-4000-8000-0000000000c1";
const VARIANT_C2 = "43043043-0000-4000-8000-0000000000c2";
/** The problem messages of evidence.enrichJunit through core (SR-029 AK8, AK9). */
const enrichMessages = (results: Readonly<Record<string, Result>>): string[] =>
  enrichProblems(results)
    .filter((p) => p.code !== OUTSIDE)
    .map((p) => p.message);

/**
 * The example of SR-043 with a JUnit file of variant runs (SR-029 AK6 to AK9): SR-0000a3 (core) and
 * SR-0000b2 (only Coast) without variant, SR-0000a3 for Mountain by short ID, and SR-0000a2 (excluded
 * in Coast), SR-0000a1 (replaced in Coast) and SR-0000b2 for Mountain (not valid there).
 */
const VARIANT_JUNIT: FixtureOptions = {
  fixture: "SR-043/example",
  git: true,
  files: {
    "results/run.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="station">\n' +
      '    <testcase classname="station" name="[SR-0000a3] [SR-0000b2] rain and storm"/>\n' +
      '    <testcase classname="station" name="[SR-0000a3] rain on the mountain">\n' +
      '      <properties><property name="reqseq:variant" value="VAR-0000c2"/></properties>\n    </testcase>\n' +
      '    <testcase classname="station" name="[SR-0000a2] wind"/>\n' +
      '    <testcase classname="station" name="[SR-0000a1] response"/>\n' +
      '    <testcase classname="station" name="[SR-0000b2] storm on the mountain">\n' +
      '      <properties><property name="reqseq:variant" value="VAR-0000c2"/></properties>\n    </testcase>\n' +
      "  </testsuite>\n</testsuites>\n",
  },
};

/**
 * The example of SR-043 with a JUnit file of a run for several views (SR-029 AK6, AK8, AK11):
 * SR-0000a3 (core) alone and with SR-0000b2 (only Coast, as SR-145 only on macOS), SR-0000b2 alone,
 * SR-0000a4 (core) with a hand-written `core`, and SR-0000a5, a core requirement Mountain excludes.
 */
const VIEWS_JUNIT: FixtureOptions = {
  fixture: "SR-043/example",
  git: true,
  files: {
    "requirements/SR-0000000000a5.md":
      "---\nid: 43043043-0000-4000-8000-0000000000a5\ntype: system-requirement\nstatus: draft\ntitle: Show the humidity\n---\n",
    "variants/VAR-0000000000c2.md":
      "---\nid: 43043043-0000-4000-8000-0000000000c2\ntype: variant\nstatus: draft\ntitle: Mountain\n" +
      "excludes: [{ id: 43043043-0000-4000-8000-0000000000a5, version: n1:67ebd0624004c969, title: Show the humidity }]\n---\n",
    "results/views.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="station">\n' +
      '    <testcase classname="station" name="[SR-0000a3] rain"/>\n' +
      '    <testcase classname="station" name="[SR-0000a3] [SR-0000b2] rain and storm"/>\n' +
      '    <testcase classname="station" name="[SR-0000b2] storm"/>\n' +
      '    <testcase classname="station" name="[SR-0000a4] temperature">\n' +
      '      <properties><property name="reqseq:variant" value="core"/></properties>\n    </testcase>\n' +
      '    <testcase classname="station" name="[SR-0000a5] humidity"/>\n' +
      "  </testsuite>\n</testsuites>\n",
  },
};

/** The `reqseq:variant` values of each test case of `results/views.xml` as core wrote it. */
const viewsWritten = (results: Readonly<Record<string, Result>>): string[][] =>
  (results["core"]?.files["results/views.xml"] ?? "")
    .split("<testcase ")
    .slice(1)
    .map((testCase) => [...testCase.matchAll(/reqseq:variant" value="([^"]*)"/g)].map((m) => m[1] ?? ""));

/**
 * The criterion views of SR-261 (`CRITERION_VIEWS`) with a JUnit file for SR-0000d1, whose AK1 (kone)
 * holds everywhere, AK2 (ktwo) only in Coast and AK3 (kthr) not in Mountain (SR-029 AK10, AK14): one
 * test case names no criterion, one AK3 (holds in the core only), one AK2 (holds in neither the core
 * nor Mountain).
 */
const CRITERIA_JUNIT: FixtureOptions = {
  ...CRITERION_VIEWS,
  files: {
    "results/criteria.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="station">\n' +
      '    <testcase classname="station" name="[SR-0000d1] wind"/>\n' +
      '    <testcase classname="station" name="[SR-0000d1/AK-kthr] fog"/>\n' +
      '    <testcase classname="station" name="[SR-0000d1/AK-ktwo] waves"/>\n' +
      "  </testsuite>\n</testsuites>\n",
  },
};

/** The test cases of `results/criteria.xml` as written through core, by name. */
const criteriaCases = (results: Readonly<Record<string, Result>>): Record<string, string> =>
  Object.fromEntries(
    (results["core"]?.files["results/criteria.xml"] ?? "")
      .split("<testcase ")
      .slice(1)
      .map((testCase) => [/ name="([^"]*)"/.exec(testCase)?.[1] ?? "", testCase]),
  );

/** A mark of a test case left out for a view (SR-029 AK12). */
const mark = (view: string): string => `<property name="reqseq:not-in-view" value="${view}"/>`;

/**
 * The views workspace with a JUnit file of SR-0000b2 (only Coast): one test case marked for the core
 * and Mountain already, as a run for them wrote it, one not marked yet (SR-029 AK12).
 */
const MARKED_JUNIT: FixtureOptions = {
  ...VIEWS_JUNIT,
  files: {
    ...VIEWS_JUNIT.files,
    "results/marked.xml":
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="station">\n' +
      `  <testcase classname="station" name="[SR-0000b2] storm"><properties>${mark("core")}${mark("43043043-0000-4000-8000-0000000000c2")}</properties></testcase>\n` +
      '  <testcase classname="station" name="[SR-0000b2] gusts">\n    <properties>\n      <property name="reqseq:element" value="SR-0000b2"/>\n    </properties>\n  </testcase>\n' +
      "</testsuite>\n",
  },
};

// `file` and `output` are localPaths (see scenarios/workspace/init.ts). The date is given: without it the
// time of the call would differ between the accesses.
scenariosOf("evidence.enrichJunit", [
  {
    name: "a JUnit file in place, with an unknown short ID listed (SR-029 AK1, AK2)",
    fixture: RAW_JUNIT,
    input: { file: "results/raw.xml", item: "build-513", date: "2026-10-27T10:00:00Z" },
    expect: "output",
  },
  {
    name: "a JUnit file into the evidence folder (SR-029 AK3)",
    fixture: RAW_JUNIT,
    input: {
      file: "results/raw.xml",
      item: "build-513",
      date: "2026-10-27T10:00:00Z",
      output: "evidence/ci/raw.xml",
    },
    tag: "[SR-230/AK-z4yt]",
    expect: "output",
    check: (results) => {
      // In an evidence location: no warning.
      expect(enrichProblems(results).map((p) => p.code)).not.toContain(OUTSIDE);
    },
  },
  {
    name: "a JUnit file enriched outside every evidence location is written, with a warning",
    fixture: RAW_JUNIT,
    input: { file: "results/raw.xml", item: "build-513", date: "2026-10-27T10:00:00Z" },
    tag: "[SR-230/AK-z4yt]",
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({ testCases: 1, files: ["results/raw.xml"] });
      expect(enrichProblems(results).filter((p) => p.code === OUTSIDE)).toEqual([
        {
          code: OUTSIDE,
          severity: "warning",
          file: "results/raw.xml",
          message:
            "results/raw.xml lies in no evidence location, so its results do not count until it lies in one: move it into a folder under evidence of the workspace file, or enrich with an output there",
        },
      ]);
      expect(results["core"]?.files["results/raw.xml"]).toContain('name="reqseq:item" value="build-513"');
    },
  },
  {
    name: "an enriched file is kept as it is (D-026)",
    fixture: EVIDENCE,
    input: { file: "evidence/ci/results.xml", item: "build-513", date: "2026-10-27T10:00:00Z" },
    expect: "output",
  },
  {
    name: "a test case that names a need is enriched, with a warning (#843)",
    fixture: NEED_JUNIT,
    input: { file: "results/need.xml", item: "build-843", date: "2026-11-04T10:00:00Z" },
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({
        testCases: 1,
        problems: [{ code: "evidence.kind-mismatch", severity: "warning", line: 3 }],
      });
    },
  },
  {
    name: "the acceptance criterion a test case name gives is written, a hand-written one kept",
    fixture: CRITERION_JUNIT,
    input: { file: "results/criterion.xml", item: "build-961", date: "2026-11-06T10:00:00Z" },
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({ testCases: 1, problems: [] });
      const file = results["core"]?.files["results/criterion.xml"] ?? "";
      expect(file.match(/reqseq:criterion" value="[^"]*"/g)).toEqual([
        'reqseq:criterion" value="0b9e7a3c-1d2f-4a5b-8c6d-825b7146fb54:1"',
        'reqseq:criterion" value="0b9e7a3c-1d2f-4a5b-8c6d-825b7146fb54:gdrb"',
      ]);
    },
  },
  {
    name: "a criterion named by number or by a key no criterion carries leaves the test case unchanged and is reported",
    fixture: NUMBER_JUNIT,
    input: {
      file: "results/number.xml",
      item: "build-1419",
      date: "2026-11-11T10:00:00Z",
      namePattern: "{prefix}_{id}_ak{ak}",
    },
    tag: "[SR-029/AK-zvy0]",
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({ testCases: 0, files: [] });
      expect(
        (enrichOutput(results)?.["problems"] as { code: string; severity: string }[]).map((p) => [
          p.code,
          p.severity,
        ]),
      ).toEqual(Array.from({ length: 3 }, () => ["evidence.invalid-criterion-name", "error"]));
      expect(enrichMessages(results)).toEqual([
        expect.stringContaining("by its number; name it by its criterion key, [SR-46fb54/AK-gdrb]"),
        expect.stringContaining(
          '"sr_46fb54_ak1" (read by the name pattern) names an acceptance criterion by its number',
        ),
        expect.stringContaining("names the criterion key kzzz, which no acceptance criterion of SR-46fb54"),
      ]);
      expect(results["core"]?.files["results/number.xml"]).not.toContain("reqseq:");
    },
  },
  {
    name: "a file that is not there",
    fixture: EVIDENCE,
    input: { file: "results/gone.xml", item: "build-513" },
    expect: "error",
  },
  {
    name: "a test case named in another form is assigned through a name pattern",
    fixture: PATTERN_JUNIT,
    input: {
      file: "results/rust.xml",
      item: "build-627",
      date: "2026-11-01T10:00:00Z",
      namePattern: "{prefix}_{id}_ak_{ak}",
    },
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({ testCases: 1, unknown: [], problems: [] });
      expect(results["core"]?.files["results/rust.xml"]).toContain(
        'name="tests::sr_46fb54_ak_gdrb_accepts_a_valid_password"><properties><property name="reqseq:element" value="0b9e7a3c-1d2f-4a5b-8c6d-825b7146fb54"/>',
      );
    },
  },
  {
    name: "the number of test cases that name no requirement",
    fixture: PATTERN_JUNIT,
    input: { file: "results/rust.xml", item: "build-627", date: "2026-11-01T10:00:00Z" },
    tag: "[SR-029/AK-srmd]",
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({ testCases: 0, withoutReference: 2 });
    },
  },
  {
    name: "a name pattern that is no template",
    fixture: PATTERN_JUNIT,
    input: { file: "results/rust.xml", item: "build-627", namePattern: "{prefix}_{id}{ak}" },
    expect: "error",
  },
  {
    name: "the given variant goes into each enriched test case",
    fixture: VARIANT_JUNIT,
    input: {
      file: "results/run.xml",
      item: "build-631",
      date: "2026-11-01T10:00:00Z",
      variant: ["VAR-0000c1"],
    },
    tag: "[SR-029/AK-r1s7]",
    expect: "output",
    check: (results) => {
      const run = results["core"]?.files["results/run.xml"] ?? "";
      expect(run.match(/reqseq:variant" value="[^"]*"/g)).toEqual([
        `reqseq:variant" value="${VARIANT_C1}"`,
        'reqseq:variant" value="VAR-0000c2"',
        'reqseq:variant" value="VAR-0000c2"',
      ]);
    },
  },
  {
    name: "each given view, the core and a variant, goes into each enriched test case",
    fixture: VIEWS_JUNIT,
    input: {
      file: "results/views.xml",
      item: "build-1315",
      date: "2026-11-09T10:00:00Z",
      variant: ["core", "VAR-0000c2"],
    },
    tag: "[SR-029/AK-r1s7]",
    expect: "output",
    check: (results) => {
      // SR-0000b2 applies in neither view, SR-0000a5 not in Mountain: those test cases stay unchanged (AK9).
      expect(viewsWritten(results)).toEqual([["core", VARIANT_C2], [], [], ["core", VARIANT_C2], []]);
      expect(enrichOutput(results)).toMatchObject({ testCases: 2, notInView: 0 });
    },
  },
  {
    name: "a hand-written core not among the given views is reported",
    fixture: VIEWS_JUNIT,
    input: {
      file: "results/views.xml",
      item: "build-1315",
      date: "2026-11-09T10:00:00Z",
      variant: ["VAR-0000c1"],
    },
    tag: "[SR-029/AK-pb9c]",
    expect: "output",
    check: (results) => {
      expect(enrichMessages(results)).toEqual([
        'Test case "[SR-0000a4] temperature" (line 7) is not enriched: reqseq:variant "core" names a view that is not among the given ones (VAR-0000c1)',
      ]);
      expect(viewsWritten(results)).toEqual([
        [VARIANT_C1],
        [VARIANT_C1],
        [VARIANT_C1],
        ["core"],
        [VARIANT_C1],
      ]);
    },
  },
  {
    name: "a requirement that applies in none of the given views is left out with skipNotInView, and counted",
    fixture: VIEWS_JUNIT,
    input: {
      file: "results/views.xml",
      item: "build-1315",
      date: "2026-11-09T10:00:00Z",
      variant: ["core", "VAR-0000c2"],
      skipNotInView: true,
    },
    tag: "[SR-029/AK-djjh]",
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({ testCases: 4, notInView: 2, problems: [] });
      const file = results["core"]?.files["results/views.xml"] ?? "";
      // Only SR-0000a3 in the test case that names both; the one with SR-0000b2 alone gets only the
      // marks of the given views (AK12).
      expect(file.match(/reqseq:element" value="[^"]*"/g)).toEqual([
        'reqseq:element" value="43043043-0000-4000-8000-0000000000a3"',
        'reqseq:element" value="43043043-0000-4000-8000-0000000000a3"',
        'reqseq:element" value="43043043-0000-4000-8000-0000000000a4"',
        'reqseq:element" value="43043043-0000-4000-8000-0000000000a5"',
      ]);
      expect(file).toContain(
        `<testcase classname="station" name="[SR-0000b2] storm"><properties><property name="reqseq:not-in-view" value="core"/><property name="reqseq:not-in-view" value="${VARIANT_C2}"/></properties></testcase>`,
      );
      // SR-0000a5 applies only in the core: enriched for both views, its Mountain record counts nowhere.
      expect(viewsWritten(results)[4]).toEqual(["core", VARIANT_C2]);
    },
  },
  {
    name: "a test case whose named criteria hold in none of one of its views is not enriched; one without criteria holds for those that hold (SR-029 AK10, AK14)",
    fixture: CRITERIA_JUNIT,
    input: {
      file: "results/criteria.xml",
      item: "build-261",
      date: "2026-12-02T10:00:00Z",
      variant: ["core", "VAR-0000b2"],
    },
    tag: "[SR-029/AK-f30f] [SR-029/AK-zyp3]",
    expect: "output",
    check: (results) => {
      expect(enrichMessages(results)).toEqual([
        'Test case "[SR-0000d1/AK-kthr] fog" (line 5) is not enriched: SR-0000d1 names only acceptance criteria that do not hold in the variant VAR-0000b2 (AK3 (kthr)), so a record for them there would count for none of them; give skipNotInView to count it only where the acceptance criteria it names hold',
        'Test case "[SR-0000d1/AK-ktwo] waves" (line 6) is not enriched: SR-0000d1 names only acceptance criteria that do not hold in the core (AK2 (ktwo)), so a record for them there would count for none of them; SR-0000d1 names only acceptance criteria that do not hold in the variant VAR-0000b2 (AK2 (ktwo)), so a record for them there would count for none of them; give skipNotInView to count it only where the acceptance criteria it names hold',
      ]);
      const cases = criteriaCases(results);
      // Unchanged: no property added.
      expect(cases["[SR-0000d1/AK-kthr] fog"]).toBe(
        'classname="station" name="[SR-0000d1/AK-kthr] fog"/>\n    ',
      );
      expect(cases["[SR-0000d1/AK-ktwo] waves"]).toBe(
        'classname="station" name="[SR-0000d1/AK-ktwo] waves"/>\n  </testsuite>\n</testsuites>\n',
      );
      // AK10: enriched for both views without a criterion, so it holds for those that hold in each.
      expect(cases["[SR-0000d1] wind"]).toContain(`reqseq:variant" value="${CRITERION_VARIANT("b2")}"`);
      expect(cases["[SR-0000d1] wind"]).not.toContain("reqseq:criterion");
    },
  },
  {
    name: "with skipNotInView a requirement whose named criteria hold in none of the given views is left out, and one whose criteria hold in some keeps its keys (SR-029 AK14)",
    fixture: CRITERIA_JUNIT,
    input: {
      file: "results/criteria.xml",
      item: "build-261",
      date: "2026-12-02T10:00:00Z",
      variant: ["core", "VAR-0000b2"],
      skipNotInView: true,
    },
    tag: "[SR-029/AK-f30f]",
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({ testCases: 2, notInView: 1, problems: [] });
      const cases = criteriaCases(results);
      const d1 = "26126126-0000-4000-8000-0000000000d1";
      expect(cases["[SR-0000d1/AK-kthr] fog"]).toContain(`reqseq:criterion" value="${d1}:kthr"`);
      expect(cases["[SR-0000d1/AK-kthr] fog"]).toContain(
        `reqseq:variant" value="${CRITERION_VARIANT("b2")}"`,
      );
      expect(cases["[SR-0000d1/AK-ktwo] waves"]).toContain(
        `<properties>${mark("core")}${mark(CRITERION_VARIANT("b2"))}</properties>`,
      );
      expect(cases["[SR-0000d1/AK-ktwo] waves"]).not.toContain("reqseq:element");
    },
  },
  {
    name: "a test case whose requirements apply in none of the given views is marked with each of them, once",
    fixture: MARKED_JUNIT,
    input: {
      file: "results/marked.xml",
      item: "build-1343",
      date: "2026-11-10T10:00:00Z",
      variant: ["core", "VAR-0000c2"],
      skipNotInView: true,
    },
    tag: "[SR-029/AK-hx47]",
    expect: "output",
    check: (results) => {
      expect(enrichOutput(results)).toMatchObject({ testCases: 0, notInView: 2, problems: [] });
      // The marked one stays as it was; the other keeps its property and gets the marks after it.
      expect(results["core"]?.files["results/marked.xml"]).toBe(
        '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="station">\n' +
          `  <testcase classname="station" name="[SR-0000b2] storm"><properties>${mark("core")}${mark(VARIANT_C2)}</properties></testcase>\n` +
          '  <testcase classname="station" name="[SR-0000b2] gusts">\n    <properties>\n      <property name="reqseq:element" value="SR-0000b2"/>\n' +
          `      ${mark("core")}\n      ${mark(VARIANT_C2)}\n    </properties>\n  </testcase>\n` +
          "</testsuite>\n",
      );
    },
  },
  {
    name: "skipNotInView without the views given",
    fixture: VIEWS_JUNIT,
    input: { file: "results/views.xml", item: "build-1315", skipNotInView: true },
    expect: "error",
  },
  {
    name: "a reqseq:variant given by short ID becomes its UUID",
    fixture: VARIANT_JUNIT,
    input: { file: "results/run.xml", item: "build-631", date: "2026-11-01T10:00:00Z" },
    tag: "[SR-029/AK-w8pw]",
    expect: "output",
    check: (results) => {
      const run = results["core"]?.files["results/run.xml"] ?? "";
      expect(run.match(/reqseq:variant" value="[^"]*"/g)).toEqual([
        `reqseq:variant" value="${VARIANT_C2}"`,
        'reqseq:variant" value="VAR-0000c2"',
      ]);
    },
  },
  {
    name: "a test case that names another variant than the given one is reported",
    fixture: VARIANT_JUNIT,
    input: {
      file: "results/run.xml",
      item: "build-631",
      date: "2026-11-01T10:00:00Z",
      variant: ["VAR-0000c1"],
    },
    tag: "[SR-029/AK-pb9c]",
    expect: "output",
    check: (results) => {
      expect(enrichMessages(results)).toContain(
        'Test case "[SR-0000a3] rain on the mountain" (line 5) is not enriched: reqseq:variant "VAR-0000c2" names a view that is not among the given ones (VAR-0000c1)',
      );
    },
  },
  {
    name: "a test case that names a requirement excluded, replaced or not valid in its variant is reported",
    fixture: VARIANT_JUNIT,
    input: {
      file: "results/run.xml",
      item: "build-631",
      date: "2026-11-01T10:00:00Z",
      variant: ["VAR-0000c1"],
    },
    tag: "[SR-029/AK-h0h5]",
    expect: "output",
    check: (results) => {
      expect(enrichMessages(results)).toEqual([
        expect.stringContaining('"[SR-0000a3] rain on the mountain" (line 5)'),
        expect.stringContaining("SR-0000a2 is excluded in VAR-0000c1"),
        expect.stringContaining("SR-0000a1 is replaced in VAR-0000c1 by SR-0000b1"),
        expect.stringContaining('"[SR-0000b2] storm on the mountain" (line 10)'),
      ]);
    },
  },
  {
    name: "a requirement not valid in the variant a test case names itself, or in the core without one, is reported",
    fixture: VARIANT_JUNIT,
    input: { file: "results/run.xml", item: "build-631", date: "2026-11-01T10:00:00Z" },
    tag: "[SR-029/AK-h0h5]",
    expect: "output",
    check: (results) => {
      expect(enrichMessages(results)).toEqual([
        'Test case "[SR-0000a3] [SR-0000b2] rain and storm" (line 4) is not enriched: SR-0000b2 does not apply in core, so a record for it there would count nowhere',
        'Test case "[SR-0000b2] storm on the mountain" (line 10) is not enriched: SR-0000b2 does not apply in VAR-0000c2, so a record for it there would count nowhere',
      ]);
    },
  },
]);
