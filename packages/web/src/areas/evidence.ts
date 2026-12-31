// The evidence of an element (`#/evidence/<ref>`): one line per acceptance criterion, which opens to its views and
// test cases as `evidence.list` lays them out (`display`), the older runs below, and a form to record a check that
// is not an automated test (`evidence.record`). Requirements have verification records, needs validation records.
import "../css/evidence.css";
import type {
  DataExportEvidenceRecord,
  ElementGetOutput,
  EvidenceListOutput,
  EvidenceRecordInput,
} from "@reqseq/core";
import { ReqSeqError, call, explain } from "../api.js";
import { fullOnHover, shortCommits } from "../commits.js";
import { dateTimeText } from "../dates.js";
import type { Child } from "../dom.js";
import { copyButton, h } from "../dom.js";
import { isWanted, openedId, readBeside, showBeside } from "../beside.js";
import { elementErrorPage, elementPage } from "../element-head.js";
import { addElementTab } from "../element-tabs.js";
import { focusNotice } from "../focus.js";
import { errorBox } from "../layout.js";
import { cap, isNeed, isReq, propOfType } from "../meaning.js";
import { referencesAsWords } from "../marks.js";
import type { Route } from "../router.js";
import { addRoute, isCurrent, parseHash } from "../router.js";
import { el, hasVariants, shownId, store, variantName } from "../store.js";
import { unreadResults } from "./unread-results.js";

const ROUTE = "evidence";

type Display = NonNullable<EvidenceListOutput["display"]>;
type Row = Display["rows"][number];
type Case = Row["cases"][number];
type Kind = EvidenceRecordInput["kind"];

/** The statuses of a row of the evidence section in words: verification ones as everywhere, validation ones here. */
const ROW_WORDS: Readonly<Record<string, string>> = {
  verified: "Verified",
  open: "Not yet verified",
  outdated: "Evidence outdated",
  failed: "Failed",
  validated: "Validated",
  inconclusive: "Inconclusive",
};
/** The colour of a status mark (`marks.ts` knows the verification statuses). */
const MARK_CLASS: Readonly<Record<string, string>> = { validated: "verified", inconclusive: "outdated" };

const mark = (status: string, text?: string): HTMLElement =>
  h("span", { class: `st ${MARK_CLASS[status] ?? status}` }, text ?? ROW_WORDS[status] ?? status);

const RESULT_WORDS: Readonly<Record<string, string>> = {
  passed: "Passed",
  failed: "Failed",
  inconclusive: "Inconclusive",
};
const resultMark = (result: string): HTMLElement =>
  h("span", { class: `res ${result}` }, RESULT_WORDS[result] ?? result);

const viewWord = (view: string): string => (view === "core" ? "Core" : variantName(view));

/** The records of `positions`, one table row each; a narrow window scrolls the table on its own. */
function recordTable(
  records: readonly DataExportEvidenceRecord[],
  positions: readonly number[],
): HTMLElement {
  const shown = positions.flatMap((at) => (records[at] === undefined ? [] : [records[at]]));
  const views = hasVariants() && shown.some((r) => r.variant !== undefined);
  const table = h(
    "table",
    { class: "recs" },
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", { scope: "col" }, "Date"),
        h("th", { scope: "col" }, "Result"),
        h("th", { scope: "col" }, "Method"),
        h("th", { scope: "col" }, "Item"),
        views ? h("th", { scope: "col" }, "View") : null,
        h("th", { scope: "col" }, "Version"),
        h("th", { scope: "col" }, "Evidence"),
      ),
    ),
    h(
      "tbody",
      null,
      shown.map((r) =>
        h(
          "tr",
          null,
          h("td", { class: "short" }, dateTimeText(r.date)),
          h(
            "td",
            { class: "short" },
            resultMark(r.result),
            r.reason === undefined ? null : h("span", { class: "why" }, r.reason),
          ),
          h("td", { class: "short" }, r.kind === "validation" ? "Validation" : cap(r.method ?? "")),
          h("td", { class: "long", ...fullOnHover(r.item ?? "") }, shortCommits(r.item ?? "")),
          views ? h("td", { class: "short" }, viewWord(r.variant ?? "core")) : null,
          h("td", { class: "num short" }, r.version),
          h(
            "td",
            { class: "src long", ...fullOnHover(r.evidenceSource ?? "") },
            shortCommits(r.evidenceSource ?? ""),
            (r.baselines ?? []).length === 0
              ? null
              : h("span", { class: "bl" }, `In ${(r.baselines ?? []).join(", ")}`),
          ),
        ),
      ),
    ),
  );
  return h("div", { class: "recbox", role: "region", "aria-label": "Records", tabindex: 0 }, table);
}

/** How many test cases of one file a row shows before "Show … more". */
const CASES = 6;

const casesText = (n: number): string => (n === 1 ? "1 test case" : `${String(n)} test cases`);
/** What a row holds: its test cases, and the records without one. */
function rowCount(cases: readonly Case[]): string {
  const named = cases.filter((c) => c.testCase !== undefined).length;
  const others = cases.length - named;
  const records = `${String(others)} ${others === 1 ? "record" : "records"}`;
  return others === 0 ? casesText(named) : named === 0 ? records : `${casesText(named)}, ${records}`;
}
const PASSED = "passed";

/** A reference to an element or its criterion at the start of a test name. */
const REFERENCE = /^\s*\[([^\]/]+)(?:\/[^\]]+)?\]\s*/;

/** The name of a test case without the references it starts with: the row it stands in says what it covers. */
function plainName(testCase: string): string {
  let name = testCase;
  for (let m = REFERENCE.exec(name); m !== null && el(m[1]) !== undefined; m = REFERENCE.exec(name)) {
    name = name.slice(m[0].length);
  }
  return name === "" ? testCase : name;
}

/** One test case of a row: its name, what differs from the rest of its row, and on opening its records. */
function caseLine(c: Case, row: Row, records: readonly DataExportEvidenceRecord[]): HTMLElement {
  const everyView = (row.views ?? []).every((v) => c.views.includes(v.view));
  const line = h(
    "details",
    { class: "case" },
    h(
      "summary",
      null,
      h(
        "span",
        { class: "cn", title: c.testCase },
        c.testCase === undefined ? "Record without test case" : plainName(c.testCase),
      ),
      c.result === PASSED ? null : resultMark(c.result),
      hasVariants() && !everyView ? h("span", { class: "cv" }, c.views.map(viewWord).join(", ")) : null,
      h("span", { class: "cr" }, c.records.length === 1 ? "1 record" : `${String(c.records.length)} records`),
    ),
  );
  // An element can have thousands of records: a table is made when it is opened.
  line.addEventListener("toggle", () => {
    if (line.open && line.querySelector(".recs") === null) {
      line.append(recordTable(records, c.records));
    }
  });
  return line;
}

/** "3 passed", "1 failed, 2 passed": how the test cases of a file ended. */
const resultsText = (cases: readonly Case[]): string => {
  const counts = new Map<string, number>();
  for (const c of cases) {
    counts.set(c.result, (counts.get(c.result) ?? 0) + 1);
  }
  return [...counts]
    .sort(([a], [b]) => Number(a === PASSED) - Number(b === PASSED))
    .map(([result, n]) => `${String(n)} ${(RESULT_WORDS[result] ?? result).toLowerCase()}`)
    .join(", ");
};

/**
 * What a person opened or closed on the page of one element, kept across a redraw of the page: the rows, and the
 * files whose test cases all show.
 */
let unfolded:
  { readonly id: string; readonly rows: Map<string, boolean>; readonly all: Set<string> } | undefined;

const unfoldedOf = (id: string): NonNullable<typeof unfolded> =>
  unfolded?.id === id ? unfolded : (unfolded = { id, rows: new Map(), all: new Set() });

const rowKey = (row: Row): string => `${row.kind}:${row.key ?? String(row.criterion ?? "")}`;

/** The test cases of one file (or the checks without one): first those that did not pass, a long list cut. */
function caseGroup(
  name: string | undefined,
  cases: readonly Case[],
  row: Row,
  records: readonly DataExportEvidenceRecord[],
  id: string,
): HTMLElement {
  const key = `${rowKey(row)}\n${name ?? ""}`;
  const sorted = [...cases].sort((a, b) => Number(a.result === PASSED) - Number(b.result === PASSED));
  // One more line takes no more room than the button.
  const first = sorted.length <= CASES + 1 || unfoldedOf(id).all.has(key) ? sorted.length : CASES;
  const group = h(
    "div",
    { class: "cases" },
    h(
      "h3",
      null,
      h("span", { class: "cc" }, name ?? "Recorded checks"),
      h("span", { class: "cr" }, resultsText(cases)),
    ),
    sorted.slice(0, first).map((c) => caseLine(c, row, records)),
  );
  if (sorted.length > first) {
    const more = h("button", { type: "button", class: "more" }, `Show ${String(sorted.length - first)} more`);
    more.addEventListener("click", () => {
      unfoldedOf(id).all.add(key);
      const rest = sorted.slice(first).map((c) => caseLine(c, row, records));
      more.replaceWith(...rest);
      rest[0]?.querySelector("summary")?.focus();
    });
    group.append(more);
  }
  return group;
}

/** The test cases of `row` by the file or class that holds them, in ReqSeq's order. */
function casesByFile(row: Row): ReadonlyMap<string | undefined, readonly Case[]> {
  const by = new Map<string | undefined, Case[]>();
  for (const c of row.cases) {
    by.set(c.className, [...(by.get(c.className) ?? []), c]);
  }
  return by;
}

/** The status of a row in each view it holds in: one sentence where it is the same in all of them. */
function viewsLine(row: Row): HTMLElement | null {
  const views = store.variants.length > 0 ? (row.views ?? []) : [];
  const [first] = views;
  if (first === undefined) {
    return null;
  }
  return views.every((v) => v.status === first.status)
    ? h(
        "p",
        { class: "eviews" },
        `${ROW_WORDS[first.status] ?? first.status} in ${views.map((v) => viewWord(v.view)).join(", ")}.`,
      )
    : h(
        "ul",
        { class: "eviews", "aria-label": "By view" },
        views.map((v) => h("li", null, h("span", null, viewWord(v.view)), mark(v.status))),
      );
}

/** Whether a row shows its test cases from the start: something is missing, or it is the only one. */
const opensItself = (row: Row, rows: readonly Row[]): boolean =>
  rows.length === 1 || !["verified", "validated", undefined].includes(row.status);

/** A button that copies the reference a test name carries, of criterion `n` or of the whole requirement. */
const copyReference = (reference: string, n?: number): HTMLButtonElement =>
  copyButton(
    "Copy",
    n === undefined ? "Copy the reference" : `Copy the reference of criterion ${String(n)}`,
    reference,
    "Reference copied.",
  );

/**
 * A line of the section: an acceptance criterion (or the requirement, or its validation) with its status and the
 * number of its test cases. Opened, as from the start when a link `asked` for it, it shows the whole text, the views
 * and the test cases by file.
 */
function rowBlock(
  row: Row,
  rows: readonly Row[],
  records: readonly DataExportEvidenceRecord[],
  id: string,
  asked: boolean,
  record: (row: Row) => void,
  reference: string | undefined,
): HTMLElement {
  const name = row.kind === "validation" ? "Validation" : "Verification";
  const kept = unfoldedOf(id).rows.get(rowKey(row));
  const block = h(
    "details",
    // A criterion that holds in none of the views has no status (SR-031 AK16); the app shows its validity with #2777.
    {
      class: `erow ${row.status ?? ""}`,
      "data-criterion": row.criterion ?? "",
      open: kept ?? (asked || opensItself(row, rows)),
    },
    h(
      "summary",
      null,
      h(
        "h2",
        null,
        row.criterion === undefined
          ? name
          : [
              h("span", { class: "sr" }, "Criterion "),
              h("span", { class: "en num" }, row.criterion),
              // A reference in the text reads as its words; the element page has the link.
              h("span", { class: "et" }, referencesAsWords(row.text ?? "")),
            ],
      ),
      row.status === undefined ? h("span", null) : mark(row.status),
      h("span", { class: "cr" }, rowCount(row.cases)),
    ),
    h(
      "div",
      { class: "ein" },
      viewsLine(row),
      row.cases.length === 0
        ? h("p", { class: "none" }, "No test case or record covers it yet.")
        : [...casesByFile(row)].map(([file, cases]) => caseGroup(file, cases, row, records, id)),
    ),
  );
  const add = h(
    "button",
    { type: "button", class: "btn sm" },
    row.criterion === undefined ? "Record a check" : "Record a check for this criterion",
  );
  add.addEventListener("click", () => {
    record(row);
  });
  block
    .querySelector(".ein")
    ?.append(
      h(
        "div",
        { class: "prove" },
        add,
        reference === undefined
          ? null
          : h(
              "p",
              { class: "refs" },
              "For an automated test, put ",
              h("code", null, reference),
              copyReference(reference, row.criterion),
              " into its name.",
            ),
      ),
    );
  block.addEventListener("toggle", () => {
    unfoldedOf(id).rows.set(rowKey(row), block.open);
  });
  return block;
}

/** What every shown record has in common, once; its version stands in the table of the records. */
const sharedText = (shared: Display["shared"]): string => {
  const parts = [
    shared.date === undefined ? null : `Checked ${dateTimeText(shared.date)}`,
    shared.item === undefined ? null : `item ${shortCommits(shared.item)}`,
    shared.baselines === undefined || shared.baselines.length === 0
      ? null
      : `in ${shared.baselines.join(", ")}`,
  ].filter((p): p is string => p !== null);
  return parts.length === 0 ? "" : `${parts.join(" · ")}.`;
};

/** The results from worst to best, as `display` orders them. */
const RESULTS: readonly string[] = ["failed", "inconclusive", PASSED];

/**
 * The test cases of all rows, one that covers several criteria once: each row holds the records of the views its
 * criterion holds in, so a test case has all of them and the worst of their results.
 */
function allCases(
  rows: readonly Row[],
): readonly { readonly named: boolean; readonly result: string; readonly records: ReadonlySet<number> }[] {
  const by = new Map<string, { named: boolean; result: string; records: Set<number> }>();
  for (const c of rows.flatMap((row) => row.cases)) {
    const key = `${c.className ?? ""}\n${c.testCase ?? `#${String(c.records[0])}`}`;
    const known = by.get(key);
    by.set(key, {
      named: c.testCase !== undefined,
      result:
        known !== undefined && RESULTS.indexOf(known.result) < RESULTS.indexOf(c.result)
          ? known.result
          : c.result,
      records: new Set([...(known?.records ?? []), ...c.records]),
    });
  }
  return [...by.values()];
}

/** One line on the whole section: how many test cases there are, how they ended, and when the last one ran. */
function summaryLine(list: EvidenceListOutput): HTMLElement | null {
  const { rows, shared } = list.display;
  const cases = allCases(rows);
  if (cases.length === 0) {
    return null;
  }
  const named = cases.filter((c) => c.named).length;
  const others = cases.length - named;
  const counted = [
    named === 0 ? "" : casesText(named),
    others === 0 ? "" : `${String(others)} ${others === 1 ? "record" : "records"} without test case`,
  ].filter((part) => part !== "");
  const open = cases.filter((c) => c.result !== PASSED).length;
  const ended = open > 0 ? `${String(open)} not passed` : cases.length === 1 ? "passed" : "all passed";
  const last = cases
    .flatMap((c) => [...c.records].map((at) => list.records[at]?.date ?? ""))
    .reduce((a, b) => (a === "" || Date.parse(b) > Date.parse(a) ? b : a), "");
  return h(
    "p",
    { class: "shared", ...fullOnHover(shared.item ?? "") },
    `${counted.join(" and ")}, ${ended}. `,
    shared.date !== undefined || last === "" ? null : `Last run ${dateTimeText(last)}. `,
    sharedText(shared),
  );
}

/**
 * The rows of the section. `evidence.list` gives them once there is a verification record; before, each criterion of a
 * requirement stands there all the same, since it is what a test or a check has to cover.
 */
function rowsOf(list: EvidenceListOutput, got: ElementGetOutput): readonly Row[] {
  const { rows } = list.display;
  if (!isReq(store.mm, got.element.type) || rows.some((row) => row.kind === "verification")) {
    return rows;
  }
  const references = got.criterionReferences?.criteria ?? [];
  const open = (views: readonly string[]): Pick<Row, "status" | "views"> => ({
    status: "open",
    views: views.map((view) => ({ view, status: "open" })),
  });
  // Where none of the criteria holds, a check of the whole requirement decides (SR-031 AK15).
  const others = (got.element.verification ?? [])
    .map(({ view }) => view)
    .filter((view) => !references.some((c) => c.views?.includes(view) === true));
  const criteria = criteriaOf(got).map(({ n, text }): Row => {
    const entry = references.find((c) => c.criterion === n);
    return {
      kind: "verification",
      criterion: n,
      ...(entry?.key === undefined ? {} : { key: entry.key }),
      text,
      // A criterion that holds in no view has no status, as in the rows of ReqSeq.
      ...(entry?.views?.length === 0 ? {} : open(entry?.views ?? [])),
      cases: [],
    };
  });
  return [
    ...criteria,
    ...(criteria.length > 0 && others.length === 0
      ? []
      : [{ kind: "verification" as const, ...open(others), cases: [] }]),
    ...rows,
  ];
}

/**
 * The reference a test name carries for `row`: of its criterion, or of the requirement without criteria. It names the
 * requirement by its short ID, since the check of the workspace finds results that are not read in by short IDs and
 * UUIDs only (SR-093 AK8). A criterion ReqSeq gives no reference for has no key of its own.
 */
function referenceOf(row: Row, got: ElementGetOutput): string | undefined {
  const { shortId } = got.element;
  if (row.kind !== "verification" || row.criterion === undefined) {
    return row.kind === "verification" ? `[${shortId}]` : undefined;
  }
  const entry = got.criterionReferences?.criteria.find((c) => c.criterion === row.criterion);
  return entry?.key === undefined || entry.reference === undefined
    ? undefined
    : `[${shortId}/AK-${entry.key}]`;
}

/** The evidence section: the rows, then the older runs. `record` opens the form for one of them. */
function evidenceSection(
  list: EvidenceListOutput,
  rows: readonly Row[],
  got: ElementGetOutput,
  asked: string | undefined,
  record: (row: Row) => void,
): Child {
  const { display } = list;
  const { id } = got.element;
  if (rows.length === 0 && display.older.length === 0) {
    return h(
      "div",
      { class: "empty" },
      h("strong", null, "No evidence yet."),
      h("p", null, "Checks recorded here show up here."),
    );
  }
  return [
    summaryLine(list),
    h(
      "div",
      { class: "erows" },
      rows.map((row) =>
        rowBlock(row, rows, list.records, id, asked === String(row.criterion), record, referenceOf(row, got)),
      ),
    ),
    display.older.length === 0
      ? null
      : h(
          "section",
          { class: "older" },
          h("h2", { class: "sect" }, "Older runs"),
          display.older.map((run) =>
            h(
              "details",
              { class: "case" },
              h(
                "summary",
                null,
                h("span", { class: "cn" }, dateTimeText(run.date)),
                h("span", { class: "cc" }, `version ${run.version}`),
                h(
                  "span",
                  { class: "cr" },
                  run.records.length === 1 ? "1 record" : `${String(run.records.length)} records`,
                ),
              ),
              recordTable(list.records, run.records),
            ),
          ),
        ),
  ];
}

/**
 * How an automated test becomes evidence, in the three steps a person takes. It stands open while no test case covers
 * the requirement.
 */
function testGuide(rows: readonly Row[], got: ElementGetOutput): HTMLElement | null {
  const verification = rows.filter((row) => row.kind === "verification");
  if (verification.length === 0) {
    return null;
  }
  const whole = `[${got.element.shortId}]`;
  const tested = verification.some((row) => row.cases.some((c) => c.testCase !== undefined));
  const folders = store.evidenceFolders.flatMap((folder, at) => [
    at === 0 ? "" : " or ",
    h("code", null, folder),
  ]);
  return h(
    "details",
    { class: "guide", open: !tested },
    h("summary", null, h("h2", null, "Show it with an automated test")),
    h(
      "ol",
      null,
      h(
        "li",
        null,
        verification.some((row) => row.criterion !== undefined && referenceOf(row, got) !== undefined)
          ? "Put the reference of the criterion into the name of the test. Each criterion above has a button that copies it."
          : ["Put ", h("code", null, whole), copyReference(whole), " into the name of the test."],
      ),
      h(
        "li",
        null,
        folders.length === 0
          ? "Name a folder for test results under evidence in the workspace file, and let the test tool write its JUnit XML file there."
          : ["Let the test tool write its results as a JUnit XML file into the folder ", folders, "."],
      ),
      h(
        "li",
        null,
        "This page then shows the new results. Read them in, and they count. In a pipeline, ",
        h("code", null, "reqseq evidence enrich-junit"),
        " does this step.",
      ),
    ),
  );
}

/** A criterion the form offers: the value of its checkbox, its number and its text. */
interface CriterionChoice {
  /** The criterion key, which stays when the list changes; the number where no key names this criterion alone. */
  readonly value: string;
  readonly n: number;
  readonly text: string;
}

/**
 * What the person typed into the form, kept across a redraw of the page (another change of the workspace), and the
 * criteria the form offered, so that a ticked one the element no longer has can be named.
 */
let draft:
  | {
      readonly id: string;
      readonly values: Readonly<Record<string, string>>;
      readonly criteria: readonly CriterionChoice[];
    }
  | undefined;
/** What the last record wrote, shown once on the page of its element. */
let recorded: { readonly hash: string; readonly text: string } | undefined;
/** ReqSeq's refusal of the last record, kept across a redraw of the page until the person changes the form. */
let refusal: { readonly id: string; readonly error: unknown } | undefined;
/** Shows `refusal` on the form that stands on the page; a redraw can have replaced the one that asked. */
let showRefusal = (): void => undefined;

const field = (label: string, control: HTMLElement, hint?: string, cls = ""): HTMLElement =>
  h(
    "label",
    { class: `fld${cls === "" ? "" : ` ${cls}`}` },
    h(
      "span",
      { class: "fl" },
      label,
      // The control says it itself (`required`).
      control.hasAttribute("required")
        ? h("span", { class: "req", "aria-hidden": "true" }, " required")
        : null,
    ),
    control,
    hint === undefined ? null : h("span", { class: "fh" }, hint),
  );

const select = (name: string, options: readonly (readonly [string, string])[]): HTMLSelectElement =>
  h(
    "select",
    { name },
    options.map(([value, text]) => h("option", { value }, text)),
  );

/** The criteria of the element's current version, for the form, with the keys `element.get` gives as valid. */
const criteriaOf = (got: ElementGetOutput): CriterionChoice[] => {
  const property = propOfType(store.mm, got.element.type, "acceptance-criteria");
  const value = property === undefined ? undefined : got.element.properties[property];
  const keys = (got.criterionReferences?.criteria ?? []).map((c) => c.key);
  return (Array.isArray(value) ? (value as unknown[]) : []).map((item, at) => {
    const key = keys[at];
    const text =
      typeof item === "object" && item !== null ? (item as { readonly text?: unknown }).text : item;
    return {
      value: key !== undefined && keys.indexOf(key) === keys.lastIndexOf(key) ? key : String(at + 1),
      n: at + 1,
      text: typeof text === "string" ? text : "",
    };
  });
};

/** Before the value of a criterion that is gone, so that no criterion of the list has it. */
const GONE = "gone:";

/**
 * The ticks of the kept form of the element `id`, for the list `criteria`: `ticked` those that stay, `gone` the
 * criteria whose tick has no place any more. A key keeps its tick; a number only while its text is the same, since
 * after a change it can name another criterion.
 */
function keptTicks(
  id: string,
  criteria: readonly CriterionChoice[],
): { readonly ticked: readonly string[]; readonly gone: readonly CriterionChoice[] } {
  if (draft?.id !== id) {
    return { ticked: [], gone: [] };
  }
  const values = (draft.values["criteria"] ?? "").split("\n");
  const before = draft.criteria.filter((c) => values.includes(c.value));
  const stays = (c: CriterionChoice): boolean =>
    criteria.some((now) => now.value === c.value && (now.value !== String(now.n) || now.text === c.text));
  return {
    ticked: before.filter(stays).map((c) => c.value),
    gone: before
      .filter((c) => !stays(c))
      .map((c) => ({ ...c, value: c.value.startsWith(GONE) ? c.value : `${GONE}${c.value}` })),
  };
}

/** The row of a criterion in the form; one the element no longer has (`gone`) has no number. */
const criterionRow = (c: CriterionChoice, gone = false): HTMLElement =>
  h(
    "label",
    { class: "check" },
    h("input", { type: "checkbox", name: "criteria", value: c.value, "data-gone": gone }),
    h("b", null, gone ? "\u2013" : String(c.n)),
    h("span", null, c.text),
  );

/** The text of the field `name`, or undefined when it is empty. */
const textOf = (data: FormData, name: string): string | undefined => {
  const value = data.get(name);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
};

/** The optional text fields of the form, each left out when empty, so ReqSeq takes its default. */
const OPTIONAL = ["item", "evidence", "testCase", "folder"] as const;

/** The fields folded in the form: none of them is needed for a record. */
const MORE = ["date", "testCase", "evidence", "folder"] as const;

/** The input of `evidence.record` from the form; empty fields are left out, so ReqSeq takes its defaults. */
function inputOf(form: HTMLFormElement, id: string): EvidenceRecordInput {
  const data = new FormData(form);
  const kind = (textOf(data, "kind") ?? "verification") as Kind;
  const result = (textOf(data, "result") ?? "passed") as EvidenceRecordInput["result"];
  const date = textOf(data, "date");
  const reason = result === "inconclusive" ? textOf(data, "reason") : undefined;
  const optional = Object.fromEntries(
    OPTIONAL.flatMap((name) => {
      const value = textOf(data, name);
      return value === undefined ? [] : [[name, value]];
    }),
  );
  const base: EvidenceRecordInput = {
    ref: id,
    kind,
    result,
    ...optional,
    ...(reason === undefined ? {} : { reason }),
    ...(date === undefined ? {} : { date: new Date(date).toISOString().replace(/\.\d{3}Z$/, "Z") }),
  };
  return kind === "verification" ? { ...base, ...verificationOf(data) } : base;
}

/** The fields only a verification record has: method, variant and criteria. */
function verificationOf(data: FormData): Pick<EvidenceRecordInput, "method" | "variant" | "criteria"> {
  const variant = textOf(data, "variant");
  // A key starts with a letter (SR-204); everything else is the number of a criterion without a key of its own.
  const criteria = data
    .getAll("criteria")
    .filter((v) => typeof v === "string")
    .map((v) => (/^\d+$/.test(v) ? Number(v) : v));
  return {
    method: (textOf(data, "method") ?? "test") as NonNullable<EvidenceRecordInput["method"]>,
    ...(variant === undefined || variant === "core" ? {} : { variant }),
    ...(criteria.length > 0 ? { criteria } : {}),
  };
}

/** Shows the fields the kind and result of the form ask for, and gives what the form holds by field name. */
function syncForm(form: HTMLFormElement): Record<string, string> {
  const data = new FormData(form);
  const verification = (data.get("kind") ?? "verification") === "verification";
  // Inconclusive is a result of a validation only (SR-172); a verification offers passed and failed.
  const result = form.querySelector<HTMLSelectElement>("select[name=result]");
  const option = result?.querySelector<HTMLOptionElement>("option[value=inconclusive]");
  if (option !== null && option !== undefined) {
    option.hidden = verification;
    option.disabled = verification;
    if (verification && result?.value === "inconclusive") {
      result.value = "passed";
    }
  }
  const inconclusive = !verification && result?.value === "inconclusive";
  form.querySelectorAll<HTMLElement>(".v-only").forEach((x) => {
    x.hidden = !verification;
  });
  form.querySelectorAll<HTMLElement>(".r-only").forEach((x) => {
    x.hidden = !inconclusive;
  });
  const values: Record<string, string> = {};
  for (const [name, value] of data) {
    if (typeof value === "string") {
      values[name] = name in values ? `${values[name] ?? ""}\n${value}` : value;
    }
  }
  return values;
}

/** Puts `values` (as `syncForm` gives them) back into the form. */
function restore(form: HTMLFormElement, values: Readonly<Record<string, string>>): void {
  for (const control of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    "[name]",
  )) {
    const value = values[control.name];
    if (control instanceof HTMLInputElement && (control.type === "radio" || control.type === "checkbox")) {
      if (value !== undefined || control.type === "checkbox") {
        control.checked = (value ?? "").split("\n").includes(control.value);
      }
    } else if (value !== undefined && control.type !== "hidden") {
      control.value = value;
    }
  }
}

/** The names of the inputs ReqSeq refused as missing. */
const missingOf = (error: unknown): string[] => {
  const details = error instanceof ReqSeqError ? (error.details as { errors?: unknown } | null) : null;
  return (Array.isArray(details?.errors) ? (details.errors as unknown[]) : []).flatMap((x) => {
    const { keyword, field: name } = x as { keyword?: unknown; field?: unknown };
    return keyword === "required" && typeof name === "string" ? [name] : [];
  });
};

/** ReqSeq's refusal of a record. A field it misses is named as the form names it, marked, and takes the focus. */
function refused(form: HTMLFormElement, error: unknown): HTMLElement {
  const missing = missingOf(error).flatMap((name) => {
    const control = form.querySelector<HTMLElement>(`.fld [name="${CSS.escape(name)}"]`);
    const words = control?.closest(".fld")?.querySelector(".fl")?.firstChild?.textContent;
    return control === null || typeof words !== "string" ? [] : [{ control, words }];
  });
  const [first] = missing;
  if (first === undefined) {
    return errorBox(error);
  }
  for (const { control } of missing) {
    control.setAttribute("aria-invalid", "true");
    control.setAttribute("aria-describedby", "rec-status");
  }
  first.control.focus();
  return h(
    "div",
    { class: "notice bad", role: "alert" },
    h("strong", null, `Fill in ${missing.map((x) => x.words).join(", ")}.`),
    h("details", null, h("summary", null, "Details from ReqSeq"), h("pre", null, explain(error).detail)),
  );
}

/** Takes the mark of `refused` from the fields. */
const unmark = (fields: Iterable<Element>): void => {
  for (const x of fields) {
    x.removeAttribute("aria-invalid");
    x.removeAttribute("aria-describedby");
  }
};

/** The form to record a check that is not an automated test. */
function recordForm(got: ElementGetOutput, rerender: () => Promise<void>): HTMLElement {
  const e = got.element;
  const kinds: (readonly [Kind, string])[] = [
    ...(isReq(store.mm, e.type)
      ? [["verification", "Verification: does it meet the requirement?"] as const]
      : []),
    ["validation", "Validation: is it what is needed?"],
  ];
  const criteria = criteriaOf(got);
  const { ticked, gone } = keptTicks(e.id, criteria);
  const status = h("div", { class: "rec-status", id: "rec-status", role: "status" });
  const more = h(
    "details",
    // What was typed into it shows again after a redraw.
    {
      class: "more-fields",
      open: draft?.id === e.id && MORE.some((name) => (draft?.values[name] ?? "") !== ""),
    },
    h("summary", null, "Date, document and more"),
    h(
      "div",
      { class: "grid" },
      field("Date of the check", h("input", { name: "date", type: "datetime-local" }), "Empty: now."),
      field(
        "Test case",
        h("input", { name: "testCase", type: "text", autocomplete: "off" }),
        "A name or ID of the check.",
      ),
      field(
        "Evidence document",
        h("input", { name: "evidence", type: "text", autocomplete: "off" }),
        "The path or address of the report or log. ReqSeq writes it as given and never opens it.",
        "wide",
      ),
      field(
        "Folder",
        h("input", { name: "folder", type: "text", autocomplete: "off" }),
        "An evidence folder of the workspace or one below it. Empty: the first evidence folder.",
        "wide",
      ),
    ),
  );
  const form = h(
    "form",
    { class: "rec", "aria-labelledby": "rec-h", novalidate: true },
    h("h2", { class: "sect", id: "rec-h" }, "Record a check"),
    h(
      "p",
      { class: "fh" },
      "For a check that is not an automated test: an inspection, an analysis, a demonstration or a review with the people who need it. ReqSeq writes a record file with the element's current version.",
    ),
    kinds.length > 1
      ? h(
          "fieldset",
          { class: "kinds" },
          h("legend", null, "What was checked"),
          kinds.map(([value, text], at) =>
            h(
              "label",
              { class: "radio" },
              h("input", { type: "radio", name: "kind", value, checked: at === 0 }),
              text,
            ),
          ),
        )
      : h("input", { type: "hidden", name: "kind", value: kinds[0]?.[0] ?? "validation" }),
    h(
      "div",
      { class: "grid" },
      field(
        "Result",
        select("result", [
          ["passed", "Passed"],
          ["failed", "Failed"],
          ["inconclusive", "Inconclusive"],
        ]),
      ),
      field(
        "Method",
        select("method", [
          ["inspection", "Inspection"],
          ["analysis", "Analysis"],
          ["demonstration", "Demonstration"],
          ["test", "Test"],
        ]),
        undefined,
        "v-only",
      ),
      field(
        "Item under test",
        h("input", { name: "item", type: "text", autocomplete: "off", required: true }),
        "The build, sample or document that was checked.",
        "v-only",
      ),
      hasVariants() && store.variants.length > 0
        ? field(
            "Holds for",
            select("variant", [
              ["core", "Core"],
              ...store.variants.map((v) => [v.id, v.title ?? v.shortId] as const),
            ]),
            undefined,
            "v-only",
          )
        : null,
      field(
        "Reason",
        h("textarea", { name: "reason", rows: 2, required: true }),
        "Why the validation was inconclusive.",
        "wide r-only",
      ),
    ),
    criteria.length + gone.length === 0
      ? null
      : h(
          "fieldset",
          { class: "crits v-only" },
          h("legend", null, "Criteria it covers"),
          h("p", { class: "fh" }, "None chosen: every criterion."),
          criteria.map((c) => criterionRow(c)),
          gone.length === 0
            ? null
            : h(
                "div",
                { class: "notice bad", role: "alert" },
                "The criteria changed, and the ticks below no longer belong to one of them. Choose again what the check covers.",
              ),
          gone.map((c) => criterionRow(c, true)),
        ),
    more,
    status,
    h("div", { class: "actions" }, h("button", { class: "btn primary", type: "submit" }, "Record the check")),
  );
  const sync = (): void => {
    draft = { id: e.id, values: syncForm(form), criteria: [...criteria, ...gone] };
  };
  // A redraw keeps what the person typed.
  if (draft?.id === e.id) {
    restore(form, {
      ...draft.values,
      criteria: [...ticked, ...gone.map((c) => c.value)].join("\n"),
    });
  }
  showRefusal = () => {
    if (refusal?.id === e.id) {
      status.replaceChildren(refused(form, refusal.error));
    }
  };
  showRefusal();
  form.addEventListener("input", (event) => {
    refusal = undefined;
    if (event.target instanceof Element && event.target.getAttribute("aria-invalid") === "true") {
      unmark([event.target]);
    }
    sync();
  });
  form.addEventListener("change", sync);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    // Not `disabled`, which would take the focus from the button; a second press while it runs does nothing.
    if (button?.getAttribute("aria-disabled") === "true") {
      return;
    }
    button?.setAttribute("aria-disabled", "true");
    refusal = undefined;
    status.replaceChildren();
    unmark(form.querySelectorAll("[aria-invalid]"));
    // Without the criterion that is gone, the record would hold for every criterion.
    const left = form.querySelector<HTMLElement>(".crits:not([hidden]) [data-gone]:checked");
    if (left !== null) {
      status.replaceChildren(
        h(
          "div",
          { class: "notice bad", role: "alert" },
          h("strong", null, "Not recorded."),
          " Untick what no longer belongs to a criterion.",
        ),
      );
      left.focus();
      button?.removeAttribute("aria-disabled");
      return;
    }
    void Promise.resolve()
      .then(() => call("evidence.record", inputOf(form, e.id)))
      .then((out) => {
        draft = undefined;
        recorded = {
          hash: parseHash(location.hash).hash,
          text: `Recorded. ReqSeq wrote ${out.files.join(", ")}.`,
        };
        return rerender();
      })
      .catch((error: unknown) => {
        refusal = { id: e.id, error };
        showRefusal();
        button?.removeAttribute("aria-disabled");
      });
  });
  sync();
  return form;
}

/** The element whose form is open; the others show the button for it. */
let recording: string | undefined;

/**
 * Sets the form for a check of `row`: its kind, only its criterion ticked, and a view it holds in, since ReqSeq
 * refuses a record of a criterion for a view in which it does not hold.
 */
function setRow(form: HTMLElement, row: Row): void {
  form.querySelectorAll<HTMLInputElement>("input[type=radio][name=kind]").forEach((radio) => {
    radio.checked = radio.value === row.kind;
  });
  // The rows of the criteria stand in their order, whatever the value of their boxes is.
  form.querySelectorAll<HTMLInputElement>(".crits input[name=criteria]").forEach((box, at) => {
    box.checked = at + 1 === row.criterion;
  });
  const views = (row.views ?? []).map((v) => v.view);
  const variant = form.querySelector<HTMLSelectElement>("select[name=variant]");
  if (variant !== null && views.length > 0) {
    variant.value = views.includes(store.view) ? store.view : (views[0] ?? "core");
  }
  form.dispatchEvent(new Event("change"));
}

/**
 * The form behind its button, and what opens it: for one row of the section, which it is then set for, or for all.
 * It stands open from the start where nothing else stands on the page (a need without evidence), and stays open across
 * a redraw of the page.
 */
function recordPart(
  got: ElementGetOutput,
  empty: boolean,
  rerender: () => Promise<void>,
): { readonly part: HTMLElement; readonly record: (row?: Row) => void } {
  const id = got.element.id;
  const button = h("button", { type: "button", class: "btn rec-open" }, "Record a check");
  const newForm = (): HTMLElement => {
    const form = recordForm(got, async () => {
      recording = undefined;
      await rerender();
    });
    // What is typed keeps the form open, also when a record from elsewhere ends "no evidence yet".
    form.addEventListener("input", () => {
      recording = id;
    });
    if (!empty) {
      const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
      cancel.addEventListener("click", () => {
        recording = undefined;
        draft = undefined;
        refusal = undefined;
        // The next check starts from an empty form.
        const next = newForm();
        form.replaceWith(next);
        shown = next;
        show(false);
        button.focus();
      });
      form.querySelector(".actions")?.append(cancel);
    }
    return form;
  };
  let shown = newForm();
  const show = (open: boolean): void => {
    shown.hidden = !open;
    button.hidden = open;
  };
  const record = (row?: Row): void => {
    recording = id;
    show(true);
    if (row !== undefined) {
      setRow(shown, row);
    }
    shown.querySelector<HTMLElement>("input:not([type=hidden]), select")?.focus();
    shown.scrollIntoView({ block: "nearest" });
  };
  button.addEventListener("click", () => {
    record();
  });
  show(empty || recording === id);
  return { part: h("div", null, button, shown), record };
}

async function render(root: HTMLElement, route: Route): Promise<void> {
  const ref = route.parts[1] ?? "";
  const reading = readBeside(route);
  let got: ElementGetOutput;
  let list: EvidenceListOutput;
  try {
    [got, list] = await Promise.all([call("element.get", { ref }), call("evidence.list", { ref })]);
  } catch (error) {
    const pane = await reading;
    if (isWanted(route)) {
      const page = elementErrorPage(ROUTE, route, "Evidence", errorBox(error));
      await showBeside(root, route, pane, page, openedId(route));
    }
    return;
  }
  const pane = await reading;
  if (!isWanted(route)) {
    return;
  }
  const e = got.element;
  // The notice stays while the page shows the same route; the redraw after the record file appeared keeps it.
  if (recorded !== undefined && recorded.hash !== route.hash) {
    recorded = undefined;
  }
  const note = recorded?.text;
  const rerender = async (): Promise<void> => {
    if (isCurrent(route)) {
      await render(root, { ...route });
      const notice = root.querySelector<HTMLElement>("#recorded");
      if (notice !== null) {
        focusNotice(notice);
      }
    }
  };
  const rows = rowsOf(list, got);
  const { part, record } = recordPart(got, rows.length === 0 && list.records.length === 0, rerender);
  const drawn = await showBeside(
    root,
    route,
    pane,
    elementPage(
      got,
      { current: ROUTE, route, name: "Evidence" },
      note === undefined ? null : h("div", { id: "recorded", class: "notice ok", role: "status" }, note),
      unreadResults(),
      evidenceSection(list, rows, got, route.params.get("criterion") ?? undefined, record),
      list.problems.map((p) => h("p", { class: "note" }, p.message)),
      list.incomplete
        ? h(
            "p",
            { class: "note" },
            "Some evidence folders or baselines lie in a repository that is not on this machine; their records are not shown.",
          )
        : null,
      part,
      testGuide(rows, got),
    ),
    e.id,
  );
  if (!drawn) {
    return;
  }
  document.title = `Evidence · ${shownId(e) === "" ? "" : `${shownId(e)} `}${e.title} · ReqSeq`;
}

addRoute(ROUTE, render);
addElementTab({
  route: ROUTE,
  name: "Evidence",
  order: 10,
  applies: (type) => isReq(store.mm, type) || isNeed(store.mm, type),
  count: ({ verification }) => {
    const criteria = verification?.find((v) => v.view === store.view)?.criteria;
    if (criteria === undefined) {
      return undefined;
    }
    const [verified, total] = [String(criteria.verified), String(criteria.total)];
    return { text: `${verified}/${total}`, words: `${verified} of ${total} criteria verified` };
  },
});
