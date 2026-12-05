// Turns the measurements of the performance suite (`pnpm test:perf`, JSON lines in
// test-results/perf.jsonl, see packages/testkit/src/perf.ts) into the analysis record
// verification/performance.md (ADR-0011). A time over its threshold is reported and the
// workflow opens an issue (.github/workflows/perf.yml); a test tagged `[SR-xxx/AK-<key>]` also fails on it.
// The thresholds are those of the run's system as the testkit recorded them (on Windows 1.5 times, D-086):
// this script compares and shows them and never scales them itself.
// With --junit, `complete=true` in the GitHub output says that the record may be committed: the suite
// ran, and its only failures are threshold assertions, which come after their time was recorded. Any
// other failure, an error or a skipped test may have left rows out (ThomasBirkmaier/ReqSeq-archive#202), so then `complete=false`.
// `--junit` may be given once per suite: complete only when every report is.
//
// Usage: node scripts/perf/report.mjs --results test-results/perf.jsonl --out verification/performance.md
//        [--commit <sha>] [--run-url <url>] [--summary <file>] [--github-output <file>]
//        [--junit test-results/junit-perf.xml [--junit <another JUnit file>]]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The measurements of a results file, one JSON object per non-empty line. */
export function parseResults(text) {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, i) => {
      const value = JSON.parse(line);
      if (
        typeof value?.name !== "string" ||
        typeof value.basis !== "string" ||
        typeof value.ms !== "number" ||
        (value.unit !== undefined && value.unit !== "count") ||
        (value.failed !== undefined && typeof value.failed !== "string")
      ) {
        throw new Error(`line ${i + 1}: not a measurement: ${line}`);
      }
      return value;
    });
}

/** Measurements whose time (or count) is over their threshold, or that have none (`failed`). */
export const exceeded = (measurements) =>
  measurements.filter((m) => m.failed !== undefined || (m.thresholdMs !== undefined && m.ms > m.thresholdMs));

/**
 * The value of a measurement in the record: a time, a count without a unit, or why it has none. A threshold
 * that is no whole millisecond (a relative bound of ADR-0018, or one scaled for Windows) is shown, with the
 * time of its row, to 0.1 ms, the resolution of both, so that a time over it never reads as equal.
 */
const valueOf = (m, value) =>
  m.unit === "count"
    ? String(value)
    : duration(value, m.thresholdMs === undefined || Number.isInteger(m.thresholdMs) ? 0 : 1);

/** Start of the message of a threshold assertion: THRESHOLD_FAILURE of packages/testkit/src/perf.ts. */
export const THRESHOLD_FAILURE = "perf threshold exceeded:";

const unescapeXml = (text) =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

/**
 * Whether a JUnit report of Vitest shows a complete run: at least one test case, no error, no skipped
 * test, and every failure a threshold assertion. No report (`undefined`) is not complete.
 */
export function completeRun(junit) {
  if (junit === undefined || !/<testcase\b/.test(junit)) {
    return false;
  }
  if (/<(error|skipped)\b/.test(junit) || /\berrors="[1-9]/.test(junit)) {
    return false;
  }
  return [...junit.matchAll(/<failure\b([^>]*)>/g)].every(([, attributes]) => {
    const message = /\bmessage="([^"]*)"/.exec(attributes);
    return message !== null && unescapeXml(message[1]).startsWith(THRESHOLD_FAILURE);
  });
}

/** `value` rounded up to `decimals` places, without the binary noise of the product (297.6 * 10). */
const roundUp = (value, decimals) => {
  const scale = 10 ** decimals;
  return Math.ceil(Number((value * scale).toFixed(6))) / scale;
};

/**
 * A time for the record: under 10 s in milliseconds (whole, or with `decimals` places), so a reader sees how
 * close a short time is to a threshold of 200 ms (#174); from 10 s on in seconds with one decimal. Both
 * round up, so a time over a threshold shown at the same precision never reads as equal to it.
 */
export const duration = (ms, decimals = 0) => {
  const rounded = roundUp(ms, decimals);
  return rounded < 10_000 ? `${rounded.toFixed(decimals)} ms` : `${roundUp(ms / 1000, 1).toFixed(1)} s`;
};

/** The machine the run measured on. */
export const machineOf = () => ({
  os: `${os.type()} ${os.release()} (${os.arch()})`,
  cores: os.cpus().length,
  memoryGb: Math.round(os.totalmem() / 1024 ** 3),
  node: process.version,
});

/** The record as Markdown. */
export function renderReport({ measurements, machine, commit, runUrl, date }) {
  const over = exceeded(measurements);
  const rows = measurements.map((m) => {
    const result =
      m.failed !== undefined || (m.thresholdMs !== undefined && m.ms > m.thresholdMs)
        ? "**exceeded**"
        : m.thresholdMs === undefined
          ? "no threshold"
          : "within";
    const threshold = m.thresholdMs === undefined ? "" : valueOf(m, m.thresholdMs);
    const value = m.failed === undefined ? valueOf(m, m.ms) : `none: ${m.failed}`;
    return `| ${m.name} | ${m.basis} | ${value} | ${threshold} | ${result} |`;
  });
  return [
    "# Performance with 50,000 elements and 200,000 relations (N-036)",
    "",
    "Verification method: Analyse. Record written by the performance job (`scripts/perf/report.mjs`, ADR-0011, ThomasBirkmaier/ReqSeq-archive#126). **Not confirmed.** A human confirms it at stage acceptance.",
    "",
    "Workspace: generated by `generateLargeWorkspace` of `packages/testkit` (D-055) with seed 36: 50,000 elements of the standard model (needs, use cases, decisions, variants, packages, system requirements) in four repositories, 200,000 relation targets with valid versions. Tests: `packages/*/test/perf/` (`pnpm test:perf`).",
    "",
    'The reference machine of the performance SRs has 4 cores, 16 GB and an SSD, for macOS a Mac with Apple M1 Pro, 16 GB and an SSD (D-087); compare the machine below. Tests tagged `[SR-xxx/AK-<key>]` fail when they exceed their threshold, and so do some untagged ones that assert a bound of an ADR or an issue; the others only record. A time over its threshold opens an issue labelled `perf`, unless its basis says "threshold for comparison only" or "not asserted" (ADR-0011). The thresholds of a run on Windows are 1.5 times those the tests name (D-086). "Cold" means without the ReqSeq cache; the files were just written, so the operating system has them in its page cache.',
    "",
    `- Date: ${date}`,
    `- Commit: ${commit ?? "unknown"}`,
    ...(runUrl === undefined ? [] : [`- Run: ${runUrl}`]),
    `- Machine: ${machine.os}, ${machine.cores} cores, ${machine.memoryGb} GB, Node ${machine.node}`,
    "",
    "| Measurement | Basis | Time | Threshold | Result |",
    "|---|---|---|---|---|",
    ...rows,
    "",
    over.length === 0
      ? "Result: every measured time is within its threshold."
      : `Result: ${over.length} of ${measurements.length} measurements over their threshold: ${over.map((m) => m.name).join("; ")}.`,
    "",
  ].join("\n");
}

const option = (args, name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

/** Every value of an option that may be given more than once, in order. */
const options = (args, name) =>
  args.flatMap((arg, i) => (arg === name && i + 1 < args.length ? [args[i + 1]] : []));

/** Runs the command line; returns the number of exceeded thresholds. */
export function main(args, now = new Date()) {
  const results = option(args, "--results") ?? "test-results/perf.jsonl";
  const out = option(args, "--out") ?? "verification/performance.md";
  const measurements = parseResults(fs.readFileSync(results, "utf8"));
  if (measurements.length === 0) {
    throw new Error(`${results} has no measurements`);
  }
  const report = renderReport({
    measurements,
    machine: machineOf(),
    commit: option(args, "--commit"),
    runUrl: option(args, "--run-url"),
    date: now.toISOString().slice(0, 10),
  });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, report);
  const summary = option(args, "--summary");
  if (summary !== undefined) {
    fs.appendFileSync(summary, report);
  }
  const over = exceeded(measurements);
  const output = option(args, "--github-output");
  const junit = options(args, "--junit");
  if (output !== undefined) {
    fs.appendFileSync(output, `exceeded=${over.length}\n`);
    if (junit.length > 0) {
      const complete = junit.every((file) =>
        completeRun(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined),
      );
      fs.appendFileSync(output, `complete=${String(complete)}\n`);
    }
  }
  console.log(`wrote ${out}: ${measurements.length} measurements, ${over.length} over their threshold`);
  return over.length;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
