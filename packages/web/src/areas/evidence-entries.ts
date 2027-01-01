// The pieces of evidence of an element as its page shows them: each test case or record of a row of `evidence.list`
// (`display`) with its records, by what it ran on, and what the same test said before.
import type { DataExportEvidenceRecord, ElementGetOutput, EvidenceListOutput } from "@reqseq/core";
import { shortCommits } from "../commits.js";
import { dateText, dateTimeText } from "../dates.js";
import type { EvidenceRow } from "../evidence-words.js";
import { itemParts, newestOf, testName } from "../evidence-words.js";
import { cap } from "../meaning.js";
import { el, hasVariants, store, variantName } from "../store.js";

type Result = EvidenceRow["cases"][number]["result"];

/** One piece of evidence: a line of the page, which opens beside it. */
export interface Entry {
  /** Names it across a redraw of the page. */
  readonly key: string;
  /** What it is evidence for: "Criterion 2". */
  readonly covers: string;
  /** What was done: "Test", "Inspection", "Validation". */
  readonly kind: string;
  /** The name of the test without the reference it carries; none for a record without one. */
  readonly name: { readonly full: string; readonly short: string } | undefined;
  /** The name as the result file has it. */
  readonly testCase: string | undefined;
  readonly className: string | undefined;
  readonly result: Result;
  /** When the newest record with this result was made. */
  readonly date: string;
  /** Whether the element has changed since: nothing of it is for its current version. */
  readonly isOutdated: boolean;
  readonly records: readonly DataExportEvidenceRecord[];
  /** What the same test said before, newest first. */
  readonly before: readonly DataExportEvidenceRecord[];
}

/** The records of one piece of evidence that were made on the same item at the same time with the same result. */
export interface Execution {
  /** Names it across a redraw of the page. */
  readonly key: string;
  readonly label: string;
  readonly records: readonly DataExportEvidenceRecord[];
  readonly first: DataExportEvidenceRecord;
}

export const RESULT_WORDS: Readonly<Record<Result, string>> = {
  passed: "Passed",
  failed: "Failed",
  inconclusive: "Inconclusive",
};
/** The results from worst to best, as `display` orders them. */
const RESULTS: readonly Result[] = ["failed", "inconclusive", "passed"];
const worst = (records: readonly DataExportEvidenceRecord[]): Result =>
  RESULTS.find((result) => records.some((r) => r.result === result)) ?? "passed";

export const rowKey = (row: EvidenceRow): string => `${row.kind}:${row.key ?? String(row.criterion ?? "")}`;

/** Names a test: a verification and a validation of one name are two. */
const testKey = (
  kind: EvidenceRow["kind"],
  x: { readonly testCase?: string; readonly className?: string },
): string => `${kind}\n${x.className ?? ""}\n${x.testCase ?? ""}`;

/** Names a record without a test case by where it stands, which a further record does not change. */
const recordKey = (r: DataExportEvidenceRecord | undefined): string =>
  ["#", r?.repository, r?.file, r?.source === "junit" ? r.line : undefined, r?.variant].join("\n");

export const kindOf = (r: DataExportEvidenceRecord | undefined): string =>
  r?.kind === "validation" ? "Validation" : cap(r?.method ?? "check");

export const viewWords = (views: readonly string[]): readonly string[] => views.map(variantName);

/** The positions in `records` of the records that bear no status any more. */
const olderOf = (list: EvidenceListOutput): readonly DataExportEvidenceRecord[] =>
  list.display.older.flatMap((run) => run.records.flatMap((at) => list.records[at] ?? []));

function entry(
  key: string,
  covers: string,
  records: readonly DataExportEvidenceRecord[],
  before: readonly DataExportEvidenceRecord[],
  isOutdated: boolean,
): Entry {
  const [first] = records;
  const result = worst(records);
  const newest = newestOf(records.filter((r) => r.result === result));
  const testCase = first?.testCase;
  return {
    key,
    covers,
    kind: kindOf(newest),
    name: testCase === undefined ? undefined : testName(testCase, (id) => el(id) !== undefined),
    testCase,
    className: first?.className,
    result,
    date: newest?.date ?? "",
    isOutdated,
    records,
    before,
  };
}

/** What the page says a row is about: its criterion, or the element as a whole. */
const coversOf = (row: EvidenceRow, noun: string): string =>
  row.criterion === undefined ? `The whole ${noun}` : `Criterion ${String(row.criterion)}`;

/**
 * Whether the records of `row` for the views `views` are for an earlier version: ReqSeq says so by the status of these
 * views. The versions themselves do not, since a record can carry the current one in another notation.
 */
function isOutdatedIn(row: EvidenceRow, views: readonly string[]): boolean {
  const statuses = (row.views ?? []).filter(({ view }) => views.includes(view)).map((v) => v.status);
  return statuses.length === 0
    ? row.status === "outdated"
    : statuses.every((status) => status === "outdated");
}

/** The evidence of each of `rows`, and the older records of tests and checks none of them has. */
export function entriesOf(
  list: EvidenceListOutput,
  rows: readonly EvidenceRow[],
  got: ElementGetOutput,
  noun: string,
): { readonly of: ReadonlyMap<EvidenceRow, readonly Entry[]>; readonly earlier: readonly Entry[] } {
  const { version } = got.element;
  const older = new Map<string, DataExportEvidenceRecord[]>();
  const alone: DataExportEvidenceRecord[] = [];
  for (const r of olderOf(list)) {
    if (r.testCase === undefined) {
      alone.push(r);
    } else {
      const test = testKey(r.kind, r);
      older.set(test, [...(older.get(test) ?? []), r]);
    }
  }
  const shown = new Set<string>();
  const of = new Map(
    rows.map((row) => [
      row,
      row.cases.map((c) => {
        const test = testKey(row.kind, c);
        const records = c.records.flatMap((at) => list.records[at] ?? []);
        const isOutdated = isOutdatedIn(row, c.views);
        if (c.testCase === undefined) {
          const key = `${rowKey(row)}\n${recordKey(records[0])}`;
          return entry(key, coversOf(row, noun), records, [], isOutdated);
        }
        shown.add(test);
        const before = older.get(test) ?? [];
        return entry(`${rowKey(row)}\n${test}`, coversOf(row, noun), records, before, isOutdated);
      }),
    ]),
  );
  const isEarlier = (records: readonly DataExportEvidenceRecord[]): boolean =>
    records.every((r) => r.version !== version);
  // Of a test that no row has any more, the newest run stands for it, and the others are what it said before.
  const gone = [...older].flatMap(([test, all]) => {
    const date = newestOf(all)?.date;
    const newest = all.filter((r) => r.date === date);
    const before = all.filter((r) => r.date !== date);
    return shown.has(test)
      ? []
      : [entry(`older\n${test}`, "Earlier check", newest, before, isEarlier(newest))];
  });
  const single = alone.map((r) => entry(`older\n${recordKey(r)}`, "Earlier check", [r], [], isEarlier([r])));
  return {
    of,
    earlier: [...gone, ...single].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)),
  };
}

export const viewsOf = (records: readonly DataExportEvidenceRecord[]): readonly string[] => [
  ...new Set(records.map((r) => r.variant ?? "core")),
];

/** What the same test said on one day about one item under test, whatever the number of systems. */
export interface Earlier {
  /** The result, the day and the item in words, which also names it. */
  readonly text: string;
  readonly records: readonly DataExportEvidenceRecord[];
}

/** The records `before` by day and item, newest first. */
export function earlierOf(before: readonly DataExportEvidenceRecord[]): readonly Earlier[] {
  const by = new Map<string, DataExportEvidenceRecord[]>();
  for (const r of [...before].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))) {
    const item = r.item === undefined ? "" : ` with ${shortCommits(itemParts(r.item).base)}`;
    const text = `${RESULT_WORDS[r.result]} on ${dateText(r.date)}${item}`;
    by.set(text, [...(by.get(text) ?? []), r]);
  }
  return [...by].map(([text, records]) => ({ text, records }));
}

/** The executions in `records`, those that did not pass first; each is named by its system, else by its item under test. */
export function executionsOf(of: readonly DataExportEvidenceRecord[]): readonly Execution[] {
  const by = new Map<string, DataExportEvidenceRecord[]>();
  for (const r of of) {
    const key = `${r.item ?? ""}\n${r.date}\n${r.result}\n${r.version}`;
    by.set(key, [...(by.get(key) ?? []), r]);
  }
  const all = [...by].flatMap(([key, records]) => {
    const [first] = records;
    if (first === undefined) {
      return [];
    }
    const { base = "", system } = first.item === undefined ? {} : itemParts(first.item);
    return [
      { key, first, records, label: system ?? (base === "" ? dateTimeText(first.date) : shortCommits(base)) },
    ];
  });
  const isShared = (label: string): boolean => all.filter((each) => each.label === label).length > 1;
  return all
    .map((each) => {
      const more =
        hasVariants() && store.variants.length > 0
          ? viewWords(viewsOf(each.records)).join(", ")
          : dateTimeText(each.first.date);
      return isShared(each.label) ? { ...each, label: `${each.label}, ${more}` } : each;
    })
    .sort((a, b) => RESULTS.indexOf(a.first.result) - RESULTS.indexOf(b.first.result));
}
