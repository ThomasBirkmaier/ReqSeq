// What the page of the evidence says in words: whether the requirement is verified and what is missing, what was
// checked last and on which systems, and the name of a test without the reference it carries.
import type { DataExportEvidenceRecord, EvidenceListOutput } from "@reqseq/core";
import { shortCommits } from "./commits.js";
import { dateTimeText } from "./dates.js";
import { and } from "./writing/words.js";

export type EvidenceRow = EvidenceListOutput["display"]["rows"][number];

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six"];
const inWords = (n: number): string => NUMBERS[n] ?? String(n);

/** What keeps a row from being verified, worst first; undefined where nothing does, or where it holds in no view. */
export type Gap = "failed" | "outdated" | "none" | "partly";
export function gapOf(row: Pick<EvidenceRow, "status" | "cases">): Gap | undefined {
  if (row.status === "failed" || row.status === "outdated") {
    return row.status;
  }
  return row.status !== "open" ? undefined : row.cases.length === 0 ? "none" : "partly";
}

/** A gap of one thing and of several, after the thing and, in a list, on its own. */
const GAPS: readonly (readonly [Gap, one: string, several: string])[] = [
  ["failed", "fails", "fail"],
  ["outdated", "has outdated evidence", "have outdated evidence"],
  ["none", "has no evidence", "have no evidence"],
  ["partly", "lacks evidence in some views", "lack evidence in some views"],
];

/** What is missing for the counted rows `counted`, part by part. */
function gapParts(counted: readonly EvidenceRow[], criteria: readonly EvidenceRow[]): readonly string[] {
  const parts: string[] = [];
  for (const [gap, one, several] of GAPS) {
    const n = criteria.filter((row) => gapOf(row) === gap).length;
    if (n > 0) {
      const noun = parts.length > 0 ? "" : n === 1 ? " criterion" : " criteria";
      parts.push(`${inWords(n)}${noun} ${n === 1 ? one : several}`);
    }
  }
  for (const row of counted.filter(({ criterion }) => criterion === undefined)) {
    const gap = GAPS.find(([each]) => each === gapOf(row));
    if (gap !== undefined) {
      parts.push(`${criteria.length === 0 ? "the requirement" : "the requirement as a whole"} ${gap[1]}`);
    }
  }
  return parts;
}

const verifiedSentence = (criteria: number): string =>
  criteria === 0
    ? "The requirement is verified."
    : criteria === 1
      ? "Its criterion is verified."
      : `${criteria === 2 ? "Both" : `All ${inWords(criteria)}`} criteria are verified.`;

/** Whether none of `rows` has evidence, in any view. */
export const isWithoutOwn = (rows: readonly EvidenceRow[]): boolean =>
  rows.every((row) => row.status === undefined || gapOf(row) === "none");

/**
 * One sentence on a requirement with the verification rows `rows`, which count in every view: whether it is verified,
 * and if not, what is missing. `verifiedIn` names the chosen view where the requirement is verified there;
 * `isIndirect`: there its children verify it, which they do only where it has no evidence of its own (SR-034); another
 * view can have some. `throughChildren` names the views its children verify, where it is verified in every view.
 */
export function verificationSentence(
  rows: readonly EvidenceRow[],
  verifiedIn?: string,
  isIndirect = false,
  throughChildren: readonly string[] = [],
): string {
  if (isIndirect && isWithoutOwn(rows)) {
    return "Verified through its children, without evidence of its own.";
  }
  if (throughChildren.length > 0) {
    return `Verified in every view, in ${and(throughChildren)} through its children.`;
  }
  const counted = rows.filter((row) => row.status !== undefined);
  const criteria = counted.filter((row) => row.criterion !== undefined);
  const gaps = counted.map(gapOf).filter((gap) => gap !== undefined);
  if (counted.length === 0) {
    return "Nothing to verify: no criterion applies in any view.";
  }
  if (gaps.length === 0) {
    return verifiedSentence(criteria.length);
  }
  if (criteria.length > 1 && gaps.length === counted.length && gaps.every((gap) => gap === "none")) {
    return "Not verified yet: there is no evidence for any criterion.";
  }
  const parts = gapParts(counted, criteria);
  return verifiedIn === undefined
    ? `Not verified yet: ${and(parts)}.`
    : `Verified ${isIndirect ? "through its children " : ""}in ${verifiedIn}, but not in every view: ${and(parts).replaceAll(" in some views", "")}.`;
}

/** One sentence on an element that is validated only, such as a need; `noun` names it. */
export function validationSentence(status: EvidenceRow["status"], noun: string): string {
  const gaps: Partial<Record<NonNullable<typeof status>, string>> = {
    failed: "the last check failed",
    inconclusive: "the last check was inconclusive",
    outdated: `the ${noun} has changed since the last check`,
  };
  return status === "validated"
    ? `The ${noun} is validated.`
    : `Not validated yet: ${(status === undefined ? undefined : gaps[status]) ?? "there is no evidence"}.`;
}

/** An item under test and the system it ran on, where the item ends with one in brackets: `build-42 (macos-26)`. */
export function itemParts(item: string): { readonly base: string; readonly system?: string } {
  const [, base, system] = /^(.*\S) \(([^()]+)\)$/.exec(item) ?? [];
  return base === undefined || system === undefined ? { base: item } : { base, system };
}

/** The systems the records `records` ran on, each once, in order. */
export const systemsOf = (records: readonly DataExportEvidenceRecord[]): readonly string[] =>
  [
    ...new Set(records.flatMap(({ item }) => (item === undefined ? [] : (itemParts(item).system ?? [])))),
  ].sort();

/** Of two records the one with the later date. */
export const newestOf = (
  records: readonly DataExportEvidenceRecord[],
): DataExportEvidenceRecord | undefined =>
  records.reduce<DataExportEvidenceRecord | undefined>(
    (a, b) => (a !== undefined && Date.parse(a.date) >= Date.parse(b.date) ? a : b),
    undefined,
  );

/** When the newest of `records` was made and with which item under test, on every system that item was checked on. */
export function lastChecked(
  records: readonly DataExportEvidenceRecord[],
): { readonly text: string; readonly item: string } | undefined {
  const last = newestOf(records);
  if (last === undefined) {
    return undefined;
  }
  const when = `Last checked ${dateTimeText(last.date)}`;
  if (last.item === undefined) {
    return { text: `${when}.`, item: "" };
  }
  const { base, system } = itemParts(last.item);
  const systems =
    system === undefined
      ? []
      : systemsOf(records.filter(({ item }) => item !== undefined && itemParts(item).base === base));
  const on = systems.length === 0 ? "" : ` on ${and(systems)}`;
  return { text: `${when} with ${shortCommits(base)}${on}.`, item: last.item };
}

/** A reference to an element or its criterion at the start of a part of a test name. */
const REFERENCE = /^\s*\[([^\]/]+)(?:\/[^\]]+)?\]\s*/;

/** Between the groups of a test and its own name in the result files of Vitest and other test tools. */
const GROUP = " > ";

/**
 * The name of a test without the references it carries, since the page says what it covers: `full` with the groups it
 * stands in, and `short` from the part with the reference on. `isElement` says whether an ID names an element.
 */
export function testName(
  testCase: string,
  isElement: (id: string) => boolean,
): { readonly full: string; readonly short: string } {
  let first = -1;
  const parts = testCase.split(GROUP).map((part, at) => {
    let name = part;
    for (let m = REFERENCE.exec(name); m !== null && isElement(m[1] ?? ""); m = REFERENCE.exec(name)) {
      name = name.slice(m[0].length);
      first = first < 0 ? at : first;
    }
    return name;
  });
  const join = (from: number): string =>
    parts
      .slice(from)
      .filter((part) => part !== "")
      .join(GROUP);
  const full = join(0) === "" ? testCase : join(0);
  const short = first < 0 ? full : join(first);
  return { full, short: short === "" ? full : short };
}
