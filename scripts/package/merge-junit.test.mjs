import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { mergeJunit, mergeParts } from "./merge-junit.mjs";

describe("mergeJunit", () => {
  it("adds the suites of the second file and sums the counts of the root", () => {
    const into = [
      '<?xml version="1.0" encoding="UTF-8" ?>',
      '<testsuites name="vitest tests" tests="2" failures="1" errors="0" time="1.5">',
      '    <testsuite name="a.test.ts" tests="2"><testcase name="x"/></testsuite>',
      "</testsuites>",
      "",
    ].join("\n");
    const from = [
      '<testsuites name="vitest tests" tests="1" failures="0" errors="0" time="0.2">',
      '    <testsuite name="b.test.ts" tests="1">',
      '        <testcase name="$y"/>',
      "    </testsuite>",
      "</testsuites>",
    ].join("\n");
    expect(mergeJunit(into, from)).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8" ?>',
        '<testsuites name="vitest tests" tests="3" failures="1" errors="0" time="1.5">',
        '    <testsuite name="a.test.ts" tests="2"><testcase name="x"/></testsuite>',
        '    <testsuite name="b.test.ts" tests="1">\n        <testcase name="$y"/>\n    </testsuite>',
        "</testsuites>",
        "",
      ].join("\n"),
    );
  });

  it("refuses a file without a root to merge into", () => {
    expect(() => mergeJunit("<testsuite/>", "")).toThrow("no </testsuites>");
  });
});

describe("the parts of a suite", () => {
  const part = (name, project) =>
    `<testsuites id="" name="" tests="1" failures="0" skipped="0" errors="0" time="1">\n<testsuite name="${name}" hostname="${project}" tests="1">\n<testcase name="x"/>\n</testsuite>\n</testsuites>`;

  /** Runs the script with `--all` on files with these contents, undefined being one that is missing. */
  const merge = (...contents) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "reqseq-junit-"));
    onTestFinished(() => fs.rmSync(folder, { recursive: true }));
    const out = path.join(folder, "out.xml");
    const files = contents.map((content, i) => {
      const file = path.join(folder, `${String(i)}.xml`);
      if (content !== undefined) {
        fs.writeFileSync(file, content);
      }
      return file;
    });
    const script = path.join(import.meta.dirname, "merge-junit.mjs");
    const { status } = spawnSync(process.execPath, [script, "--all", out, ...files]);
    return { status, written: fs.existsSync(out) ? fs.readFileSync(out, "utf8") : undefined };
  };

  it("become one file with every suite", () => {
    const { status, written } = merge(part("a", "spec"), part("a", "orbit"), part("b", "spec"));
    expect(status).toBe(0);
    expect(written).toContain('<testsuites id="" name="" tests="3" failures="0"');
    expect(written?.match(/<testsuite name="\w" hostname="\w+"/g)).toEqual([
      '<testsuite name="a" hostname="spec"',
      '<testsuite name="a" hostname="orbit"',
      '<testsuite name="b" hostname="spec"',
    ]);
  });

  it("give no file when one is missing", () => {
    expect(merge(part("a", "spec"), undefined)).toEqual({ status: 1, written: undefined });
  });

  it("must not overlap", () => {
    expect(() => mergeParts([part("a", "spec"), part("a", "spec")])).toThrow(
      "the suite a of spec is in two parts",
    );
  });
});
