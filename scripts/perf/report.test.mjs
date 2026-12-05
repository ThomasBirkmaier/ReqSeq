import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { THRESHOLD_FAILURE as TESTKIT_THRESHOLD_FAILURE } from "../../packages/testkit/src/perf.ts";
import {
  THRESHOLD_FAILURE,
  completeRun,
  duration,
  exceeded,
  machineOf,
  main,
  parseResults,
  renderReport,
} from "./report.mjs";

/** A Vitest JUnit report with the given test cases inside one suite. */
const junit = (cases, { errors = 0 } = {}) =>
  `<?xml version="1.0" encoding="UTF-8" ?>\n<testsuites name="vitest tests" tests="${cases.length}" errors="${errors}">\n<testsuite name="perf" errors="${errors}" skipped="0">\n${cases.join("\n")}\n</testsuite>\n</testsuites>\n`;
const PASSED = '<testcase name="loads">\n</testcase>';
const THRESHOLD =
  '<testcase name="[SR-020/AK1] checks">\n<failure message="perf threshold exceeded: reqseq check &lt;cold&gt;: expected 61000 to be less than or equal to 60000" type="AssertionError">\n</failure>\n</testcase>';
const WRONG =
  '<testcase name="finds nothing">\n<failure message="expected [ 1 ] to deeply equal []" type="AssertionError">\n</failure>\n</testcase>';

const COLD = { name: "cold load", basis: "N-036, SR-082 AK2", ms: 40867.9, thresholdMs: 30000 };
const CHECK = { name: "checks", basis: "SR-020", ms: 1289.3, thresholdMs: 60000 };
const OPEN = { name: "open", basis: "SR-082 AK3", ms: 38.2, thresholdMs: 200 };
const WRITE = { name: "write", basis: "D-055 generator", ms: 5316.2 };
const MACHINE = { os: "Linux 6 (x64)", cores: 4, memoryGb: 16, node: "v22.12.0" };

const folders = [];
const temp = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "reqseq-perf-report-"));
  folders.push(folder);
  return folder;
};
afterEach(() => {
  vi.restoreAllMocks();
  for (const folder of folders.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

describe("perf report", () => {
  it("reads one measurement per line and rejects anything else", () => {
    expect(parseResults(`${JSON.stringify(COLD)}\n\n${JSON.stringify(WRITE)}\n`)).toEqual([COLD, WRITE]);
    expect(() => parseResults('{"name":"x"}\n')).toThrow(/line 1: not a measurement/);
    expect(() => parseResults("null\n")).toThrow(/not a measurement/);
  });

  it("finds the times over their threshold", () => {
    expect(exceeded([COLD, CHECK, WRITE])).toEqual([COLD]);
  });

  it("writes a count without a unit, and a measurement without a value as exceeded", () => {
    const splits = { name: "splits", basis: "SR-211 AK1", ms: 1, thresholdMs: 0, unit: "count" };
    const none = { name: "slide", basis: "SR-211 AK1", ms: 0, thresholdMs: 200, failed: "every swipe split" };
    const fine = { name: "kept", basis: "SR-211", ms: 3, unit: "count" };
    expect(parseResults(`${JSON.stringify(splits)}\n${JSON.stringify(none)}\n`)).toEqual([splits, none]);
    expect(() => parseResults('{"name":"x","basis":"y","ms":1,"unit":"s"}\n')).toThrow(/not a measurement/);
    expect(() => parseResults('{"name":"x","basis":"y","ms":1,"failed":true}\n')).toThrow(
      /not a measurement/,
    );
    expect(exceeded([splits, none, fine])).toEqual([splits, none]);
    const report = renderReport({ measurements: [splits, none, fine], machine: MACHINE, commit: "abc123" });
    expect(report).toContain("| splits | SR-211 AK1 | 1 | 0 | **exceeded** |");
    expect(report).toContain("| slide | SR-211 AK1 | none: every swipe split | 200 ms | **exceeded** |");
    expect(report).toContain("| kept | SR-211 | 3 |  | no threshold |");
  });

  it("writes a table with basis, time, threshold and result, and the run it comes from", () => {
    const report = renderReport({
      measurements: [COLD, CHECK, WRITE],
      machine: MACHINE,
      commit: "abc123",
      runUrl: "https://github.com/o/r/actions/runs/1",
      date: "2026-10-24",
    });
    expect(report).toContain("Verification method: Analyse");
    expect(report).toContain(
      "The reference machine of the performance SRs has 4 cores, 16 GB and an SSD, for macOS a Mac with Apple M1 Pro, 16 GB and an SSD (D-087);",
    );
    expect(report).toContain("**Not confirmed.**");
    expect(report).toContain("- Commit: abc123\n- Run: https://github.com/o/r/actions/runs/1\n");
    expect(report).toContain("- Machine: Linux 6 (x64), 4 cores, 16 GB, Node v22.12.0");
    expect(report).toContain("| cold load | N-036, SR-082 AK2 | 40.9 s | 30.0 s | **exceeded** |");
    expect(report).toContain("| checks | SR-020 | 1290 ms | 60.0 s | within |");
    expect(report).toContain("| write | D-055 generator | 5317 ms |  | no threshold |");
    expect(report).toContain("Result: 1 of 3 measurements over their threshold: cold load.");
    const within = renderReport({ measurements: [CHECK, OPEN], machine: MACHINE, date: "2026-10-24" });
    expect(within).toContain("- Commit: unknown\n- Machine");
    expect(within).toContain("| open | SR-082 AK3 | 39 ms | 200 ms | within |");
    expect(within).toContain("Result: every measured time is within its threshold.");
  });

  it("shows times under 10 s in ms and longer ones in s", () => {
    expect(duration(0)).toBe("0 ms");
    expect(duration(0.4)).toBe("1 ms");
    expect(duration(38.4)).toBe("39 ms");
    expect(duration(200.4)).toBe("201 ms");
    expect(duration(200)).toBe("200 ms");
    expect(duration(9999)).toBe("9999 ms");
    expect(duration(9999.1)).toBe("10.0 s");
    expect(duration(40867.9)).toBe("40.9 s");
    expect(duration(60040)).toBe("60.1 s");
    expect(duration(297.6, 1)).toBe("297.6 ms");
    expect(duration(297.7, 1)).toBe("297.7 ms");
    expect(duration(198.4 * 1.5, 1)).toBe("297.6 ms");
  });

  it("shows a threshold that is no whole millisecond and the time of its row to 0.1 ms (D-086, ADR-0018)", () => {
    // A relative bound scaled for Windows: (median 123.4 ms + 75 ms) * 1.5 = 297.6 ms.
    const over = { name: "save", basis: "ADR-0018", ms: 297.7, thresholdMs: 297.6 };
    const at = { name: "save again", basis: "ADR-0018", ms: 297.6, thresholdMs: 297.6 };
    expect(exceeded([over, at])).toEqual([over]);
    const report = renderReport({ measurements: [over, at], machine: MACHINE, date: "2026-12-03" });
    expect(report).toContain("| save | ADR-0018 | 297.7 ms | 297.6 ms | **exceeded** |");
    expect(report).toContain("| save again | ADR-0018 | 297.6 ms | 297.6 ms | within |");
    expect(report).toContain(
      "The thresholds of a run on Windows are 1.5 times those the tests name (D-086).",
    );
  });

  it("describes the machine it runs on", () => {
    expect(machineOf()).toEqual({
      os: expect.any(String),
      cores: os.cpus().length,
      memoryGb: expect.any(Number),
      node: process.version,
    });
  });

  it("writes the record, the step summary and the number exceeded for the workflow", () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const folder = temp();
    const results = path.join(folder, "perf.jsonl");
    fs.writeFileSync(results, `${JSON.stringify(COLD)}\n${JSON.stringify(CHECK)}\n`);
    const out = path.join(folder, "verification", "performance.md");
    const summary = path.join(folder, "summary.md");
    const output = path.join(folder, "output.txt");
    const args = [
      "--results",
      results,
      "--out",
      out,
      "--commit",
      "abc",
      "--summary",
      summary,
      "--github-output",
      output,
    ];
    expect(main(args, new Date("2026-10-24T03:00:00Z"))).toBe(1);
    const report = fs.readFileSync(out, "utf8");
    expect(report).toContain("- Date: 2026-10-24\n- Commit: abc\n- Machine");
    expect(fs.readFileSync(summary, "utf8")).toBe(report);
    expect(fs.readFileSync(output, "utf8")).toBe("exceeded=1\n");
    fs.writeFileSync(results, "");
    expect(() => main(["--results", results, "--out", out])).toThrow(/has no measurements/);
  });

  it("uses the threshold marker of the testkit", () => {
    expect(THRESHOLD_FAILURE).toBe(TESTKIT_THRESHOLD_FAILURE);
  });

  it("calls a run complete when its only failures are threshold assertions", () => {
    expect(completeRun(junit([PASSED]))).toBe(true);
    expect(completeRun(junit([PASSED, THRESHOLD]))).toBe(true);
    expect(completeRun(junit([PASSED, THRESHOLD, WRONG]))).toBe(false);
    expect(completeRun(junit([WRONG]))).toBe(false);
    expect(completeRun(junit(['<testcase name="x">\n<failure type="Error">\n</failure>\n</testcase>']))).toBe(
      false,
    );
    expect(completeRun(junit([PASSED, '<testcase name="later">\n<skipped/>\n</testcase>']))).toBe(false);
    expect(completeRun(junit([PASSED], { errors: 1 }))).toBe(false);
    expect(completeRun(junit([]))).toBe(false);
    expect(completeRun(undefined)).toBe(false);
  });

  it("writes whether the run is complete for the workflow when given the JUnit report", () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const folder = temp();
    const results = path.join(folder, "perf.jsonl");
    fs.writeFileSync(results, `${JSON.stringify(CHECK)}\n`);
    const out = path.join(folder, "performance.md");
    const output = path.join(folder, "output.txt");
    const report = path.join(folder, "junit-perf.xml");
    fs.writeFileSync(report, junit([PASSED, THRESHOLD]));
    const args = ["--results", results, "--out", out, "--github-output", output, "--junit", report];
    expect(main(args)).toBe(0);
    expect(fs.readFileSync(output, "utf8")).toBe("exceeded=0\ncomplete=true\n");
    fs.rmSync(report);
    main(args);
    expect(fs.readFileSync(output, "utf8")).toBe("exceeded=0\ncomplete=true\nexceeded=0\ncomplete=false\n");
  });

  it("is complete only when every JUnit report is (one per suite)", () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const folder = temp();
    const results = path.join(folder, "perf.jsonl");
    fs.writeFileSync(results, `${JSON.stringify(CHECK)}\n`);
    const out = path.join(folder, "performance.md");
    const output = path.join(folder, "output.txt");
    const vitest = path.join(folder, "junit-perf.xml");
    const other = path.join(folder, "junit-perf-other.xml");
    fs.writeFileSync(vitest, junit([PASSED, THRESHOLD]));
    fs.writeFileSync(other, junit([PASSED]));
    const args = [
      "--results",
      results,
      "--out",
      out,
      "--github-output",
      output,
      "--junit",
      vitest,
      "--junit",
      other,
    ];
    main(args);
    fs.writeFileSync(other, junit([WRONG]));
    main(args);
    fs.rmSync(other);
    main(args);
    expect(fs.readFileSync(output, "utf8")).toBe(
      "exceeded=0\ncomplete=true\nexceeded=0\ncomplete=false\nexceeded=0\ncomplete=false\n",
    );
  });
});
