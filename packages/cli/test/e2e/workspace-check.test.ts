// `reqseq workspace check` end to end (SR-019, ADR-0009): the built binary with the product commands on
// fixture workspaces, its exit code, its lines and its JSON. Also the CLI tests that SR-025, SR-085,
// SR-086, SR-088, SR-089 and SR-090 handed over to this command (ThomasBirkmaier/ReqSeq-archive#127 option 1).
// Run after `pnpm build` with `pnpm test:e2e`.
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace, defaultFixturesDir, withoutVerificationGaps } from "@reqseq/testkit";
import { PRODUCT_VERSION } from "@reqseq/core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Run } from "../support/reqseq.js";
import { reqseq as run, requireBuiltCli } from "../support/reqseq.js";

const reqseq = (args: readonly string[], cwd: string): Promise<Run> => run(args, { cwd });

interface Problem {
  readonly code: string;
  readonly severity: string;
  readonly repository?: string;
  readonly file?: string;
  readonly line?: number;
  readonly message?: string;
  readonly elementId?: string;
  readonly targetId?: string;
  readonly storedDate?: string | null;
  readonly currentDate?: string | null;
  readonly hintId?: string;
}

interface Output {
  readonly ok: boolean;
  readonly problems: readonly Problem[];
  readonly hidden?: { readonly below: string; readonly warning: number; readonly info: number };
  readonly checkedElements: number;
}

const fixtures: FixtureWorkspace[] = [];
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((f) => f.cleanup()));
});

/**
 * The workspace file of fixture `name` (in its root or in `system/`) with an evidence location in its main
 * repository `system`, and that folder: the tests here are about other findings, so the workspace has no
 * `evidence.no-location` warning (SR-230 AK1, `check-gaps.test.ts`), which would change their exit codes. It pins
 * the running ReqSeq version too, so there is no info that none is pinned (SR-255 AK3, `pinned-version.test.ts`).
 */
const withEvidenceLocation = (name: string): Record<string, string> => {
  const folder = ["", "system/"].find((f) =>
    existsSync(path.join(defaultFixturesDir, name, f, "reqseq-workspace.yaml")),
  );
  const file = `${folder ?? ""}reqseq-workspace.yaml`;
  return {
    [file]: `${readFileSync(path.join(defaultFixturesDir, name, file), "utf8")}evidence:\n  - { repository: system, path: evidence }\nreqseq-version: ${PRODUCT_VERSION}\n`,
    [`${folder ?? ""}evidence/.keep`]: "",
  };
};

/**
 * The metamodel file `metamodel/standard-model.yaml` of fixture `name`, a copy of an older standard model,
 * with a property with the meaning acceptance-criteria that no element holds, on the types that list
 * `acceptance-criteria`: the tests here are about other findings, so such a workspace has no
 * `evidence.no-criteria-property` warning (SR-230 AK5, `check-gaps.test.ts`). None for another metamodel:
 * SR-019/findings and SR-085/value-kinds keep that warning, and the answers count it.
 */
const withCriteriaProperty = (name: string): Record<string, string> => {
  const file = path.join(defaultFixturesDir, name, "metamodel/standard-model.yaml");
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  return text.includes("        acceptance-criteria,\n") && !text.includes("meaning: acceptance-criteria")
    ? {
        "metamodel/standard-model.yaml": text
          .replaceAll("        acceptance-criteria,\n", "        acceptance-criteria,\n        criteria,\n")
          .replace(
            "\nproperties:\n",
            "\nproperties:\n  - { key: criteria, name: Criteria, kind: text, many: true, meaning: acceptance-criteria }\n",
          ),
      }
    : {};
};

/**
 * Fixture `name` with an evidence location (`withEvidenceLocation`) and the property of the acceptance
 * criteria (`withCriteriaProperty`); the requirement files `inspected` get
 * the verification method inspection, which counts to no version, so they are no open requirement of
 * SR-230 AK2 either and the workspace can have no finding at all.
 */
const fixture = async (
  name: string,
  git = false,
  inspected: readonly string[] = [],
): Promise<FixtureWorkspace> => {
  const files = { ...withEvidenceLocation(name), ...withCriteriaProperty(name) };
  for (const file of inspected) {
    files[file] = readFileSync(path.join(defaultFixturesDir, name, file), "utf8").replace(
      "\nrequirement-type: functional\n",
      "\nrequirement-type: functional\nverification-method: inspection\n",
    );
  }
  const ws = await createFixtureWorkspace(
    git ? { fixture: name, git: true, files } : { fixture: name, files },
  );
  fixtures.push(ws);
  return ws;
};

/** The answer of a check without findings (SR-224 AK1). */
const NO_PROBLEM = (checked: number): string => `Checked ${String(checked)} elements and found no problem.`;

/** `run` without the info of SR-230 AK2 about open requirements and its next step, in the lines and in the JSON. */
const GAP_LINE = /^info {2}evidence\.open-requirements .*\n/gm;
const GAP_STEP = /^next:\n {2}reqseq element list .*\n$/m;
const withoutGaps = (result: Run): Run => ({
  ...result,
  stdout: result.stdout.replace(GAP_LINE, "").replace(GAP_STEP, ""),
});

/** Runs the check in `folder` of the fixture, as lines and as JSON, with `args` added. */
const checkBoth = async (
  cwd: string,
  args: readonly string[] = [],
): Promise<{ human: Run; json: Run; output: Output }> => {
  const human = withoutGaps(await reqseq(["workspace", "check", ...args], cwd));
  const json = await reqseq(["workspace", "check", ...args, "--json"], cwd);
  const output = JSON.parse(json.stdout) as Output;
  return { human, json, output: { ...output, problems: withoutVerificationGaps(output.problems) } };
};

/**
 * Warnings end the check with exit code 1 only with `--fail-on warning` (ThomasBirkmaier/ReqSeq-archive#304,
 * option 1). The tests below that ask SR-019 AK2 or SR-025 AK2 for exit code 1 on
 * warnings pass it; both AKs get a new version after the spec moves into ReqSeq.
 */
const FAIL_ON_WARNING = ["--fail-on", "warning"] as const;

/** Kind, file and element of each problem (SR-019 AK2). */
const kinds = (output: Output): (readonly [string, string | undefined, string | undefined])[] =>
  withoutVerificationGaps(output.problems).map((p) => [p.code, p.file, p.elementId] as const);

beforeAll(() => {
  requireBuiltCli("pnpm test:e2e");
});

const NEED = "1a1a1a1a-1111-4111-8111-a0000000000";
const SR = "2b2b2b2b-2222-4222-8222-b0000000000";
/** The elements of fixtures/SR-090/cycle: A (1), B (2) and C (3) form the cycle, D (4) derives from A. */
const CYCLE = "5e9c0a7d-2b4f-4c61-9d08-0b000000000";

describe("reqseq workspace check (SR-019)", () => {
  it("[SR-019/AK-v7nq] ends with exit code 0 for a workspace without findings", async () => {
    const ws = await fixture("SR-072/supersede", false, [
      "requirements/SR-c3d4e5f6a7b8.md",
      "requirements/SR-d4e5f6a7b8c9.md",
      "requirements/SR-e5f6a7b8c9d0.md",
    ]);
    // Its one requirement without a parent gets one (SR-022 AK6).
    const successor = ws.path("requirements/SR-d4e5f6a7b8c9.md");
    const derived = (await fs.readFile(successor, "utf8")).replace(
      "\n---\n",
      "\nderives-from:\n  - { id: 7a1e0c2b-4d3f-4a5b-8c6d-b2c3d4e5f6a7, version: n1:35c6eb1777c77824 }\n---\n",
    );
    await fs.writeFile(successor, derived);
    // Its acceptance criteria get their criterion keys (SR-204).
    for (const file of ["SR-c3d4e5f6a7b8.md", "SR-d4e5f6a7b8c9.md", "SR-e5f6a7b8c9d0.md"]) {
      const path = ws.path(`requirements/${file}`);
      const text = await fs.readFile(path, "utf8");
      await fs.writeFile(
        path,
        text.replace(
          /acceptance-criteria:\n {2}- (.*)\n/u,
          "acceptance-criteria:\n  - key: wind1\n    text: $1\n",
        ),
      );
    }
    const { human, json, output } = await checkBoth(ws.root);
    expect(human).toEqual({
      code: 0,
      stdout: `${NO_PROBLEM(5)}\nok: true\ncheckedElements: 5\nNo problems.\n`,
      stderr: "",
    });
    expect(json.code).toBe(0);
    expect(output).toEqual({ answer: NO_PROBLEM(5), ok: true, problems: [], checkedElements: 5 });
  });

  it("[SR-019/AK-v7nq] ends with exit code 0 when there is only info, such as a repository that is not here", async () => {
    const ws = await fixture("SR-089/missing-targets");
    const { human, output } = await checkBoth(ws.path("system"));
    expect(human.code).toBe(0);
    expect(human.stdout).toContain(
      "info  workspace.repository-missing  Repository vault is not available locally\n",
    );
    expect(output.ok).toBe(true);
  });

  it("[SR-019/AK-pt9j] reports every finding with kind, file and element and ends with exit code 1", async () => {
    const ws = await fixture("SR-019/findings");
    const { human, json, output } = await checkBoth(ws.root);
    expect([human.code, json.code, human.stderr, json.stderr]).toEqual([1, 1, "", ""]);
    expect(kinds(output)).toEqual([
      ["file.invalid-yaml", "requirements/SR-b00000000006.md", undefined],
      ["file.conflict-markers", "requirements/SR-b00000000007.md", undefined],
      ["element.missing-required", "requirements/SR-b00000000002.md", `${SR}2`],
      ["element.unknown-property", "requirements/SR-b00000000003.md", `${SR}3`],
      ["relation.target-superseded", "requirements/SR-b00000000008.md", `${SR}8`],
      ["variant.superseded-in-validity", "requirements/SR-b00000000009.md", `${SR}9`],
      ["element.wrong-value-kind", "requirements/SR-b00000000004.md", `${SR}4`],
      ["relation.not-allowed", "needs/N-a00000000002.md", `${NEED}2`],
      ["element.duplicate-id", "copies/N-a00000000003.md", `${NEED}3`],
      ["element.duplicate-id", "needs/N-a00000000003.md", `${NEED}3`],
      ["relation.missing-target", "requirements/SR-b00000000005.md", `${SR}5`],
    ]);
    const lines = human.stdout.split("\n");
    expect(lines.slice(0, 3)).toEqual([
      "Checked 13 elements and found 5 errors, 7 warnings and 1 info.",
      "ok: false",
      "checkedElements: 13",
    ]);
    expect(lines).toContainEqual(
      expect.stringMatching(
        /^warning {2}element\.wrong-value-kind {2}SR-b00000000004 {2}.* {2}system:requirements\/SR-b00000000004\.md:7$/,
      ),
    );
    expect(lines).toContainEqual(
      expect.stringMatching(
        /^error {2}file\.conflict-markers {2}.* {2}system:requirements\/SR-b00000000007\.md:5$/,
      ),
    );
    // `output` leaves out the gaps of verification, here the type without acceptance criteria (SR-230 AK5).
    expect(
      lines.filter((line) => /^(error|warning) {2}(?!evidence\.no-criteria-property)/.test(line)),
    ).toHaveLength(output.problems.length);
  });

  it("[SR-019/AK-pt9j] reports a relation whose target was removed and ends with exit code 1 (SR-089)", async () => {
    const ws = await fixture("SR-089/missing-targets");
    await fs.rm(ws.path("system/needs/N-2c3d4e5f6a7b.md"));
    const { human, json, output } = await checkBoth(ws.path("system"));
    expect([human.code, json.code]).toEqual([1, 1]);
    const missing = output.problems.filter((p) => p.code === "relation.missing-target");
    expect(missing.length).toBeGreaterThan(0);
    expect(new Set(missing.map((p) => p.targetId))).toEqual(
      new Set(["3b8e1f2a-6c4d-4e7f-9a1b-2c3d4e5f6a7b"]),
    );
    expect(new Set(missing.map((p) => `${p.repository ?? ""}:${p.file ?? ""}`))).toEqual(
      new Set(["system:requirements/SR-c4d5e6f7a8b9.md", "sensor:anemometer/SR-1e0f9a8b7c6d.md"]),
    );
    expect(human.stdout).toContain(
      "which is not in repository system  system:requirements/SR-c4d5e6f7a8b9.md:",
    );
  });

  it("[SR-019/AK-pt9j] reports every element of a cycle in the derivations with kind, file and element and ends with exit code 1 with --fail-on warning (SR-090)", async () => {
    const ws = await fixture("SR-090/cycle");
    const { human, json, output } = await checkBoth(ws.root, FAIL_ON_WARNING);
    expect([human.code, json.code, human.stderr, json.stderr]).toEqual([1, 1, "", ""]);
    expect(kinds(output)).toEqual([
      ["trace.cycle", "requirements/SR-0b0000000001.md", `${CYCLE}1`],
      ["trace.cycle", "requirements/SR-0b0000000002.md", `${CYCLE}2`],
      ["trace.cycle", "requirements/SR-0b0000000003.md", `${CYCLE}3`],
    ]);
    const lines = human.stdout.split("\n");
    expect(lines.slice(0, 3)).toEqual([
      "Checked 5 elements and found 3 warnings and 1 info.",
      "ok: false",
      "checkedElements: 5",
    ]);
    expect(
      lines.filter(
        (line) =>
          line.startsWith("warning  trace.cycle  ") && line.includes("  system:requirements/SR-0b000000000"),
      ),
    ).toHaveLength(3);
  });

  it("[SR-019/AK-zc2v] shows only errors with --severity error, and still ends with exit code 1 for warnings with --fail-on warning", async () => {
    const ws = await fixture("SR-085/value-kinds");
    const args = ["workspace", "check", "--severity", "error", ...FAIL_ON_WARNING];
    const result = await reqseq([...args, "--json"], ws.path("system"));
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({
      // The answer counts the findings left out as well (SR-224 AK1).
      answer: "Checked 4 elements and found 6 warnings and 1 info.",
      ok: false,
      problems: [],
      // The info is the count of open requirements (SR-230 AK2).
      hidden: { below: "error", warning: 6, info: 1 },
      checkedElements: 4,
    });
    const human = await reqseq(args, ws.path("system"));
    expect(human).toEqual({
      code: 1,
      stdout:
        "Checked 4 elements and found 6 warnings and 1 info.\nok: false\ncheckedElements: 4\nNo problems at or above error; 6 warnings and 1 info not shown.\n",
      stderr: "",
    });
  });

  it("[SR-019/AK-kk2m] gives all findings as JSON, exactly the command output", async () => {
    const ws = await fixture("SR-019/findings");
    const { json, output } = await checkBoth(ws.root);
    expect(json.stdout.endsWith("\n")).toBe(true);
    expect(output.ok).toBe(false);
    expect(output.checkedElements).toBe(13);
    expect(output.problems).toHaveLength(11);
    for (const problem of output.problems) {
      expect(Object.keys(problem)).toEqual(expect.arrayContaining(["code", "severity", "message", "file"]));
    }
  });
});

describe("findings handed over to workspace check", () => {
  it("[SR-085/AK-qr81] reports a value of the wrong kind as a finding with code, file and element", async () => {
    const ws = await fixture("SR-085/value-kinds");
    const { human, json, output } = await checkBoth(ws.path("system"), FAIL_ON_WARNING);
    // SR-019 AK2: findings of SR-085 end the check with exit code 1 (warnings: with --fail-on warning).
    expect([human.code, json.code]).toEqual([1, 1]);
    expect(kinds(output)).toEqual([
      ["element.wrong-value-kind", "requirements/SR-9b0f1826503d.md", "234ae95e-f9e5-4d31-9ab2-9b0f1826503d"],
      ["element.wrong-value-kind", "requirements/SR-9b0f1826503d.md", "234ae95e-f9e5-4d31-9ab2-9b0f1826503d"],
      ["element.wrong-value-kind", "requirements/SR-9b0f1826503d.md", "234ae95e-f9e5-4d31-9ab2-9b0f1826503d"],
      ["element.wrong-value-kind", "requirements/SR-9b0f1826503d.md", "234ae95e-f9e5-4d31-9ab2-9b0f1826503d"],
      ["element.wrong-value-kind", "anemometer/SR-b69e094ad34c.md", "c0dcc639-0097-42b7-b926-b69e094ad34c"],
    ]);
    expect(human.stdout).toContain(
      'warning  element.wrong-value-kind  SR-26503d  Property Weight (weight) expects a number; the value is the text "heavy"  system:requirements/SR-9b0f1826503d.md:6\n',
    );
  });

  it("[SR-086/AK-wpfy] workspace check reports a relation between types that are not allowed as a finding", async () => {
    const ws = await fixture("SR-086/relation-types");
    const { human, json, output } = await checkBoth(ws.path("system"), FAIL_ON_WARNING);
    expect([human.code, json.code]).toEqual([1, 1]);
    const relations = output.problems.filter((p) => p.code === "relation.not-allowed");
    expect(relations.map((p) => [p.repository, p.file, p.elementId, p.targetId])).toEqual([
      [
        "system",
        "needs/N-e3e85234824e.md",
        "22a972fd-f4f1-4b95-ba1d-e3e85234824e",
        expect.stringMatching(/b185f3$/),
      ],
      [
        "sensor",
        "anemometer/SSR-4aa95a8571ac.md",
        "67719da8-02aa-4c04-9637-4aa95a8571ac",
        expect.stringMatching(/b185f3$/),
      ],
    ]);
    expect(human.stdout).toContain("from Need N-34824e to System Requirement SR-b185f3 is not allowed");
    expect(human.stdout).toContain(
      "from Safety Requirement SSR-8571ac to System Requirement SR-b185f3 is not allowed",
    );
  });

  it("[SR-088/AK-rst4] ends with exit code 1 for duplicate UUIDs and lists both files", async () => {
    const ws = await fixture("SR-088/copied-file");
    const { human, json, output } = await checkBoth(ws.path("system"));
    expect([human.code, json.code]).toEqual([1, 1]);
    expect(
      output.problems.filter((p) => p.code === "element.duplicate-id").map((p) => [p.severity, p.file]),
    ).toEqual([
      ["error", "copies/N-00606ccf2661.md"],
      ["error", "requirements/N-00606ccf2661.md"],
    ]);
  });

  it("[SR-090/AK-pm0f] reports the cycle of A, B and C, naming all three elements", async () => {
    const ws = await fixture("SR-090/cycle");
    const { human, output } = await checkBoth(ws.root);
    const cycle = output.problems.filter((p) => p.code === "trace.cycle");
    expect(cycle.map((p) => [p.elementId, p.targetId])).toEqual([
      [`${CYCLE}1`, `${CYCLE}2`],
      [`${CYCLE}2`, `${CYCLE}3`],
      [`${CYCLE}3`, `${CYCLE}1`],
    ]);
    // D only derives from A: it is no element of the cycle.
    expect(output.problems.map((p) => p.elementId)).not.toContain(`${CYCLE}4`);
    expect(human.stdout).toContain(
      "warning  trace.cycle  SR-000002 → SR-000003  System Requirement SR-000002 is in a cycle of derivations with 3 elements (System Requirement SR-b0000000001, System Requirement SR-000002, System Requirement SR-000003): its relation Derives from to System Requirement SR-000003 leads back to it  system:requirements/SR-0b0000000002.md:10\n",
    );
  });

  it("[SR-090/AK-n7q5] ends the check from the command line with exit code 1 for a cycle with --fail-on warning", async () => {
    const ws = await fixture("SR-090/cycle");
    // A cycle is a warning: exit code 0 by default (ThomasBirkmaier/ReqSeq-archive#304), 1 with --fail-on warning.
    expect((await reqseq(["workspace", "check"], ws.root)).code).toBe(0);
    const { human, json, output } = await checkBoth(ws.root, FAIL_ON_WARNING);
    expect([human.code, json.code]).toEqual([1, 1]);
    expect(output.ok).toBe(false);
    // Only the cycle's own findings, so the exit code comes from them.
    expect(new Set(output.problems.map((p) => p.code))).toEqual(new Set(["trace.cycle"]));
    // Breaking the cycle ends the check with exit code 0 again: C derives from the need, with the
    // need's current version, so the relation is not outdated (SR-025).
    await fs.writeFile(
      ws.path("requirements/SR-0b0000000003.md"),
      (await fs.readFile(ws.path("requirements/SR-0b0000000003.md"), "utf8")).replace(
        `{ id: ${CYCLE}1, version: n1:e1d275bfedfd8f93 }`,
        "{ id: 5e9c0a7d-2b4f-4c61-9d08-0a0000000001, version: n1:3bb0ba3cfe019202 }",
      ),
    );
    const fixed = await reqseq(["workspace", "check", ...FAIL_ON_WARNING], ws.root);
    expect(fixed.code).toBe(0);
  });
});

/** The elements of fixtures/SR-025/outdated: the need N, requirement A (derives from N, valid in V, references N) and the variant V. */
const OUTDATED = "5e025a7d-2b4f-4c61-9d08-0";
const N_ID = `${OUTDATED}a0000000001`;
const A_ID = `${OUTDATED}b0000000001`;
const V_ID = `${OUTDATED}c0000000001`;

/** The committer date of HEAD in `ws`, as ADR-0005 writes a version date. */
const headDate = async (ws: FixtureWorkspace): Promise<string> =>
  new Date(Number((await ws.git(["show", "-s", "--format=%ct", "HEAD"])).trim()) * 1000)
    .toISOString()
    .replace(".000Z", "Z");

describe("outdated relations in workspace check (SR-025)", () => {
  it("[SR-025/AK-rvw7] reports nothing and ends with exit code 0 when every relation is current", async () => {
    const ws = await fixture("SR-025/outdated", true, [
      "requirements/SR-0b0000000001.md",
      "requirements/SR-0b0000000002.md",
    ]);
    const { human, json, output } = await checkBoth(ws.root);
    expect(human).toEqual({
      code: 0,
      stdout: `${NO_PROBLEM(4)}\nok: true\ncheckedElements: 4\nNo problems.\n`,
      stderr: "",
    });
    expect(json.code).toBe(0);
    expect(output).toEqual({ answer: NO_PROBLEM(4), ok: true, problems: [], checkedElements: 4 });
  });

  it("[SR-025/AK-zmvt] [SR-019/AK-pt9j] names source, target and the dates of both versions and ends with exit code 1", async () => {
    const ws = await fixture("SR-025/outdated", true);
    const stored = await headDate(ws);
    const storedCommit = (await ws.head()).slice(0, 12);
    // The need and the variant get a new text after A's relations to them were set, and are committed.
    for (const file of ["needs/N-0a0000000001.md", "variants/V-0c0000000001.md"]) {
      await fs.writeFile(ws.path(file), `${await fs.readFile(ws.path(file), "utf8")}Changed.\n`);
    }
    await ws.commit();
    const current = await headDate(ws);
    const currentCommit = (await ws.head()).slice(0, 12);
    // "der Exit-Code ist ungleich 0": the outdated relations are warnings, so with --fail-on warning.
    expect((await reqseq(["workspace", "check"], ws.root)).code).toBe(0);
    const { human, json, output } = await checkBoth(ws.root, FAIL_ON_WARNING);
    expect([human.code, json.code, human.stderr, json.stderr]).toEqual([1, 1, "", ""]);
    expect(output.ok).toBe(false);
    expect(
      output.problems.map((p) => [
        p.code,
        p.file,
        p.line,
        p.elementId,
        p.targetId,
        p.storedDate,
        p.currentDate,
      ]),
    ).toEqual([
      ["relation.outdated", "requirements/SR-0b0000000001.md", 10, A_ID, V_ID, stored, current],
      ["relation.outdated", "requirements/SR-0b0000000001.md", 12, A_ID, N_ID, stored, current],
      ["relation.outdated", "requirements/SR-0b0000000001.md", 15, A_ID, N_ID, stored, current],
    ]);
    expect(output.problems.map((p) => p.hintId)).toEqual([
      expect.stringMatching(
        new RegExp(
          `^relation\\.outdated/system/requirements%2FSR-0b0000000001\\.md/${A_ID}/validity/${V_ID}\\?version=n1:`,
        ),
      ),
      expect.stringMatching(
        new RegExp(
          `^relation\\.outdated/system/requirements%2FSR-0b0000000001\\.md/${A_ID}/derives-from/${N_ID}\\?version=n1:`,
        ),
      ),
      expect.stringMatching(
        new RegExp(
          `^relation\\.outdated/system/requirements%2FSR-0b0000000001\\.md/${A_ID}/@text/${N_ID}\\?version=n1:.*&n=1$`,
        ),
      ),
    ]);
    expect(human.stdout).toContain(
      `warning  relation.outdated  SR-b0000000001 → N-a0000000001  Relation Derives from (derives-from) of System Requirement SR-b0000000001 points to an older version of Need N-a0000000001: stored version from ${stored} (${storedCommit}), current version from ${current} (${currentCommit})  system:requirements/SR-0b0000000001.md:12\n`,
    );
  });

  // About eleven CLI processes in sequence: on the Windows runner they took 33 s, above the 30 s default (#2904).
  it("[SR-019/AK-x4q3] [SR-025/AK-b8r6] reports a confirmed hint no more, and ends with exit code 0 when nothing else is left", async () => {
    const ws = await fixture("SR-025/outdated", true, [
      "requirements/SR-0b0000000001.md",
      "requirements/SR-0b0000000002.md",
    ]);
    // The need gets a new text after A's derivation and reference to it were set.
    const need = "needs/N-0a0000000001.md";
    await fs.writeFile(ws.path(need), `${await fs.readFile(ws.path(need), "utf8")}Changed.\n`);
    // With --fail-on warning, so that the exit code tells whether a hint is left (ThomasBirkmaier/ReqSeq-archive#304).
    const first = await checkBoth(ws.root, FAIL_ON_WARNING);
    expect([first.human.code, first.json.code]).toEqual([1, 1]);
    const [derives, link] = first.output.problems;
    // One line below the fixture's: the requirement has a verification method (`fixture`).
    expect([derives?.line, link?.line]).toEqual([13, 16]);
    // Confirm the derivation: the check reports only the reference.
    const confirmed = await reqseq(
      ["hint", "confirm", "--hint-ids", derives?.hintId ?? "", "--json"],
      ws.root,
    );
    expect([confirmed.code, confirmed.stderr]).toEqual([0, ""]);
    const second = await checkBoth(ws.root, FAIL_ON_WARNING);
    expect([second.human.code, second.json.code]).toEqual([1, 1]);
    expect(second.output.problems.map((p) => p.hintId)).toEqual([link?.hintId]);
    expect(second.human.stdout).not.toContain("SR-0b0000000001.md:13");
    expect(second.human.stdout).toContain("SR-0b0000000001.md:16");
    // Confirm the reference too: A's text changes, so B's refinement of A is outdated now (ADR-0004).
    await reqseq(["hint", "confirm", "--hint-ids", link?.hintId ?? ""], ws.root);
    const third = await checkBoth(ws.root, FAIL_ON_WARNING);
    expect(third.output.problems.map((p) => [p.elementId, p.targetId])).toEqual([
      ["5e025a7d-2b4f-4c61-9d08-0b0000000002", A_ID],
    ]);
    // Confirm that one as well: nothing is left, and the check ends with exit code 0.
    await reqseq(["hint", "confirm", "--hint-ids", third.output.problems[0]?.hintId ?? ""], ws.root);
    const last = await checkBoth(ws.root, FAIL_ON_WARNING);
    expect([last.human.code, last.json.code, last.output]).toEqual([
      0,
      0,
      { answer: NO_PROBLEM(4), ok: true, problems: [], checkedElements: 4 },
    ]);
    expect(last.human.stdout).toBe(`${NO_PROBLEM(4)}\nok: true\ncheckedElements: 4\nNo problems.\n`);
  }, 90_000);
});

describe("which findings fail the check: --fail-on, apart from --severity (ThomasBirkmaier/ReqSeq-archive#304)", () => {
  it("ends with exit code 0 for warnings by default, and with 1 from --fail-on warning on", async () => {
    const ws = await fixture("SR-085/value-kinds");
    const cwd = ws.path("system");
    const warnings = await checkBoth(cwd);
    expect([warnings.human.code, warnings.json.code, warnings.output.ok]).toEqual([0, 0, true]);
    expect(warnings.human.stdout.split("\n").slice(0, 3)).toEqual([
      "Checked 4 elements and found 6 warnings and 1 info.",
      "ok: true",
      "checkedElements: 4",
    ]);
    expect(warnings.output.problems.map((p) => p.severity)).toEqual(Array(5).fill("warning"));
    expect((await reqseq(["workspace", "check", "--fail-on", "error"], cwd)).code).toBe(0);
    expect((await reqseq(["workspace", "check", "--fail-on", "warning"], cwd)).code).toBe(1);
    expect((await reqseq(["workspace", "check", "--fail-on", "info"], cwd)).code).toBe(1);
  });

  it("ends with exit code 1 for info only from --fail-on info on", async () => {
    const ws = await fixture("SR-089/missing-targets");
    const cwd = ws.path("system");
    expect((await reqseq(["workspace", "check", "--fail-on", "warning"], cwd)).code).toBe(0);
    const info = await reqseq(["workspace", "check", "--fail-on", "info", "--severity", "warning"], cwd);
    expect(info).toEqual({
      code: 1,
      stdout:
        "Checked 4 elements and found 2 info.\nok: false\ncheckedElements: 4\nNo problems at or above warning; 2 info not shown.\n",
      stderr: "",
    });
  });

  it("does not say No problems. with --severity error while warnings are left out", async () => {
    const ws = await fixture("SR-085/value-kinds");
    const human = await reqseq(["workspace", "check", "--severity", "error"], ws.path("system"));
    expect(human).toEqual({
      code: 0,
      stdout:
        "Checked 4 elements and found 6 warnings and 1 info.\nok: true\ncheckedElements: 4\nNo problems at or above error; 6 warnings and 1 info not shown.\n",
      stderr: "",
    });
    const yaml = await reqseq(["workspace", "check", "--severity", "error", "--yaml"], ws.path("system"));
    expect(yaml.stdout.endsWith("No problems at or above error; 6 warnings and 1 info not shown.\n")).toBe(
      true,
    );
    // After shown errors, the warnings left out are counted as well.
    const findings = await fixture("SR-019/findings");
    const errors = await reqseq(["workspace", "check", "--severity", "error"], findings.root);
    expect(errors.code).toBe(1);
    expect(errors.stdout).toMatch(/\n7 warnings and 1 info below error not shown\.\n$/);
  });

  it("[SR-072/AK-y5gr] ends with exit code 0 after a supersede with a successor, whose own relation gets no hint", async () => {
    // The successor's succession relation records the supersede and gets no hint (#170); the other
    // relations to the superseded element get one each, warnings that must not fail the workspace.
    const ws = await fixture("SR-072/supersede");
    const supersede = await reqseq(
      [
        "element",
        "supersede",
        "7a1e0c2b-4d3f-4a5b-8c6d-a1b2c3d4e5f6",
        "obsolete",
        "--successor",
        "7a1e0c2b-4d3f-4a5b-8c6d-b2c3d4e5f6a7",
      ],
      ws.root,
    );
    expect(supersede.code).toBe(0);
    const { human, json, output } = await checkBoth(ws.root);
    expect([human.code, json.code, output.ok]).toEqual([0, 0, true]);
    const superseded = output.problems.filter((p) => p.code === "relation.target-superseded");
    expect(superseded.map((p) => p.file)).toEqual([
      "requirements/SR-c3d4e5f6a7b8.md",
      "requirements/SR-e5f6a7b8c9d0.md",
    ]);
    expect(new Set(output.problems.map((p) => p.severity))).toEqual(new Set(["warning"]));
    expect((await reqseq(["workspace", "check", ...FAIL_ON_WARNING], ws.root)).code).toBe(1);
  });

  it("refuses an unknown --fail-on value with exit code 2", async () => {
    const ws = await fixture("SR-072/supersede");
    const result = await reqseq(["workspace", "check", "--fail-on", "hint"], ws.root);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^error input\.invalid: .*--fail-on/);
  });
});

describe("workspace check restricted to a merge request (SR-092)", () => {
  const B_FILE = "requirements/SR-0b0000000002.md";

  it("[SR-092/AK-jzpz] reports only the findings of the changed element and its targets with --changed-since", async () => {
    const ws = await fixture("SR-025/outdated", true);
    // On the target branch: B gets a finding of its own; B has nothing to do with N.
    const b = await fs.readFile(ws.path(B_FILE), "utf8");
    await fs.writeFile(ws.path(B_FILE), b.replace("\ntitle: ", "\nodd-key: 1\ntitle: "));
    await ws.commit();
    await ws.git(["tag", "target"]);
    // The merge request changes the need N: A's relation and reference to it are outdated.
    await fs.writeFile(
      ws.path("needs/N-0a0000000001.md"),
      `${await fs.readFile(ws.path("needs/N-0a0000000001.md"), "utf8")}Changed in the merge request.\n`,
    );
    await ws.commit();
    const full = await reqseq(["workspace", "check", "--json"], ws.root);
    expect(kinds(JSON.parse(full.stdout) as Output)).toEqual([
      ["element.unknown-property", B_FILE, `${OUTDATED}b0000000002`],
      ["relation.outdated", "requirements/SR-0b0000000001.md", A_ID],
      ["relation.outdated", "requirements/SR-0b0000000001.md", A_ID],
    ]);
    // The outdated relations are warnings: exit code 0 by default (ThomasBirkmaier/ReqSeq-archive#304), 1 with --fail-on warning.
    expect((await reqseq(["workspace", "check", "--changed-since", "target"], ws.root)).code).toBe(0);
    const json = await reqseq(
      ["workspace", "check", "--changed-since", "target", ...FAIL_ON_WARNING, "--json"],
      ws.root,
    );
    expect([json.code, json.stderr]).toEqual([1, ""]);
    const output = JSON.parse(json.stdout) as Output;
    expect(output.problems.map((p) => [p.code, p.elementId, p.targetId])).toEqual([
      ["relation.outdated", A_ID, N_ID],
      ["relation.outdated", A_ID, N_ID],
    ]);
    expect(output.checkedElements).toBe(1);
    // With a file named directly: the same restriction.
    const named = await reqseq(
      ["workspace", "check", "--changed-files", "needs/N-0a0000000001.md", "--json"],
      ws.root,
    );
    expect((JSON.parse(named.stdout) as Output).problems).toEqual(output.problems);
    // Nothing changed since HEAD: exit code 0.
    const none = await reqseq(["workspace", "check", "--changed-since", "HEAD"], ws.root);
    expect(none).toEqual({
      code: 0,
      stdout: `${NO_PROBLEM(0)}\nok: true\ncheckedElements: 0\nNo problems.\n`,
      stderr: "",
    });
  });

  it("[SR-092/AK-fh11] says that a commit is not available locally and ends with exit code 4", async () => {
    const ws = await fixture("SR-025/outdated", true);
    const missing = "0123456789abcdef0123456789abcdef01234567";
    const message = `Commit ${missing} is not available locally in any repository of the workspace: fetch it, or deepen a shallow clone`;
    const human = await reqseq(["workspace", "check", "--changed-since", missing], ws.root);
    expect(human).toEqual({ code: 4, stdout: "", stderr: `error git.commit-not-found: ${message}\n` });
    const json = await reqseq(["workspace", "check", "--changed-since", "no-such-branch", "--json"], ws.root);
    expect(json.code).toBe(4);
    expect(JSON.parse(json.stderr)).toMatchObject({ code: "git.commit-not-found" });
  });
});

describe("the gaps of verification in workspace check (SR-230)", () => {
  it("[SR-230/AK-k09q] gives the number in the info and the call that lists exactly them as the next step, and the call runs as given", async () => {
    // fixtures/SR-126/matrix has an evidence location; b04 (skipped test) and b06 (no evidence) are open.
    const ws = await createFixtureWorkspace({ fixture: "SR-126/matrix" });
    fixtures.push(ws);
    const check = await reqseq(["workspace", "check"], ws.root);
    expect(check.code).toBe(0);
    expect(check.stdout).toContain(
      "info  evidence.open-requirements  2 requirement(s) with the verification method test have the verification status open in the core  reqseq-workspace.yaml\n",
    );
    // The step is the last part of the output, without --workspace: it runs in the folder checked. "Pin ReqSeq
    // version" comes first, since the fixture pins no ReqSeq version (SR-255 AK3).
    const step =
      /\nnext:\n {2}reqseq workspace pin-version +Pin ReqSeq version\n {2}reqseq (element list) --where '(.*)' {2}List elements\n$/.exec(
        check.stdout,
      );
    expect(step?.[1]).toBe("element list");
    const listed = await reqseq([...(step?.[1] ?? "").split(" "), "--where", step?.[2] ?? ""], ws.root);
    expect(listed).toEqual({
      code: 0,
      stdout:
        "Listed 2 elements.\nelements:\n  SR-126b04  draft  Show gusts\n  SR-126b06  draft  Warn of strong wind\ntotal: 2\n",
      stderr: "",
    });
    expect((await reqseq(["workspace", "check", "--fail-on", "info"], ws.root)).code).toBe(1);
    // A severity selection that hides the info drops the step too (SR-019 AK5).
    const warnings = await reqseq(["workspace", "check", "--severity", "warning"], ws.root);
    expect(warnings.stdout).not.toContain("evidence.open-requirements");
    expect(warnings.stdout).not.toContain("next:");
  });

  it("[SR-230/AK-qymg] warns at the workspace file without an evidence location, and only in a full check", async () => {
    const ws = await createFixtureWorkspace({ fixture: "SR-001/two-elements", git: true });
    fixtures.push(ws);
    const full = await reqseq(["workspace", "check", "--fail-on", "warning"], ws.root);
    expect(full.code).toBe(1);
    expect(full.stdout).toContain(
      "warning  evidence.no-location  The workspace file names no evidence location, so no test result counts: add an entry under evidence, such as evidence: [{ repository: system, path: evidence }]  reqseq-workspace.yaml\n",
    );
    const restricted = await reqseq(["workspace", "check", "--changed-since", "HEAD"], ws.root);
    expect(restricted.stdout).not.toContain("evidence.no-location");
  });
});
