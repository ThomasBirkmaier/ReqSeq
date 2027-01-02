// The evidence of an element at a glance: one sentence on whether it is verified, then the criteria that still need
// something, then the verified ones, each with its evidence in lines of one form. A line opens beside the page
// (`evidence-aside.ts`).
import type { ElementGetOutput, EvidenceListOutput } from "@reqseq/core";
import { fullOnHover } from "../commits.js";
import { dateText } from "../dates.js";
import type { Child } from "../dom.js";
import { copyButton, h } from "../dom.js";
import { sectBar } from "../element-rows.js";
import type { EvidenceRow } from "../evidence-words.js";
import {
  gapOf,
  isWithoutOwn,
  lastChecked,
  systemsOf,
  validationSentence,
  verificationSentence,
} from "../evidence-words.js";
import { referencesAsWords } from "../marks.js";
import { isNeed } from "../meaning.js";
import { hasVariants, store, variantName } from "../store.js";
import { testReference } from "../test-reference.js";
import { and } from "../writing/words.js";
import type { Entry } from "./evidence-entries.js";
import { RESULT_WORDS, entriesOf, rowKey, viewWords, viewsOf } from "./evidence-entries.js";

/** The statuses of a row in words: the verification ones as everywhere, the validation ones here. */
const ROW_WORDS: Readonly<Record<string, string>> = {
  verified: "Verified",
  open: "Not yet verified",
  outdated: "Evidence outdated",
  failed: "Failed",
  validated: "Validated",
  inconclusive: "Inconclusive",
};
/** The mark (`.st`) of a status or a result that is no verification status. */
export const MARK_CLASS = {
  passed: "verified",
  validated: "verified",
  failed: "failed",
  inconclusive: "outdated",
} as const;
const markClass = (status: NonNullable<EvidenceRow["status"]>): string =>
  status === "validated" || status === "inconclusive" ? MARK_CLASS[status] : status;

/** What a person opened on the page of one element, kept across a redraw: whole texts and long lists of evidence. */
let unfolded: { readonly id: string; readonly keys: Set<string> } | undefined;
const unfoldedOf = (id: string): Set<string> =>
  (unfolded?.id === id ? unfolded : (unfolded = { id, keys: new Set() })).keys;

/** How many lines of evidence a criterion shows before "Show … more", which takes the room of one itself. */
const LINES = 3;

/** What the page does when a person asks for something on it. */
export interface Asked {
  /** Opens the piece of evidence `entry` beside the page, or closes it. */
  readonly open: (entry: Entry) => void;
  /** Opens the form for a check of `row`, or of the whole element. */
  readonly record: (row?: EvidenceRow) => void;
}

export interface EvidenceView {
  readonly body: HTMLElement;
  /** All evidence in the order of the page; the earlier checks are a list of their own. */
  readonly lists: readonly (readonly Entry[])[];
  /** The line of `entry`, unfolded so that it shows. */
  readonly lineOf: (entry: Entry) => HTMLElement | undefined;
  /** Puts the form where it was asked for: into the block of `row`, or below the first heading. */
  readonly place: (form: HTMLElement, row: string | undefined) => void;
}

const link = (button: HTMLButtonElement): HTMLButtonElement => {
  button.className = "link";
  return button;
};
const textButton = (
  text: string,
  then: () => void,
  attrs: Record<string, string> = {},
): HTMLButtonElement => {
  const button = link(h("button", { type: "button", ...attrs }, text));
  button.addEventListener("click", then);
  return button;
};

/** The reference a test name carries for `row`: of its criterion, or of the requirement without criteria. */
const referenceOf = (row: EvidenceRow, got: ElementGetOutput): string | undefined =>
  row.kind === "verification" ? testReference(got, row.criterion) : undefined;

/** In which views `row` stands differently, or the only ones it holds in; nothing where it is the same in `all`. */
function viewsLine(row: EvidenceRow, all: ReadonlySet<string>): HTMLElement | null {
  const views = hasVariants() && store.variants.length > 0 ? (row.views ?? []) : [];
  const statuses = [...new Set(views.map((v) => v.status))];
  const named = (status: string): string =>
    and(viewWords(views.filter((v) => v.status === status).map((v) => v.view)));
  const [only] = statuses;
  if (only === undefined || (statuses.length === 1 && views.length === all.size)) {
    return null;
  }
  return h(
    "p",
    { class: "hint" },
    statuses.length === 1
      ? `Applies only in ${named(only)}.`
      : statuses.map((status) => `${ROW_WORDS[status] ?? status} in ${named(status)}.`).join(" "),
  );
}

/**
 * What the line of `x` says at its end: when it was checked where that differs on the page (`dated`), else on which
 * systems where there are several (`systems`), else the views it holds in where these are not all of its row's.
 */
function aside(x: Entry, row: EvidenceRow | undefined, dated: boolean, systems: number): string {
  if (dated) {
    return dateText(x.date);
  }
  const ran = systemsOf(x.records);
  if (systems > 1 && ran.length > 0) {
    return ran.length === 1 ? (ran[0] ?? "") : `${String(ran.length)} systems`;
  }
  const views = viewsOf(x.records);
  const isEverywhere = (row?.views ?? []).every(({ view }) => views.includes(view));
  return !hasVariants() || isEverywhere ? "" : viewWords(views).join(", ");
}

/** One line: how it ended, what it is, and when or where it was checked. */
function line(x: Entry, end: string, asked: Asked): HTMLButtonElement {
  const label = x.name === undefined ? x.kind : `${x.kind}: ${x.name.short}`;
  const button = h(
    "button",
    {
      type: "button",
      class: "ev",
      "data-ctl": `evidence ${x.key}`,
      "aria-expanded": "false",
    },
    h("span", { class: `st dot ${x.isOutdated ? "outdated" : MARK_CLASS[x.result]}`, "aria-hidden": "true" }),
    h("span", { class: "en", title: x.testCase }, label),
    h(
      "span",
      { class: "ea" },
      x.result === "passed"
        ? h("span", { class: "sr" }, RESULT_WORDS.passed)
        : h("span", { class: `st word ${MARK_CLASS[x.result]}` }, RESULT_WORDS[x.result]),
      x.isOutdated ? h("span", { class: "sr" }, ", outdated") : null,
      end === "" ? null : h("span", null, end),
    ),
  );
  button.addEventListener("click", () => {
    asked.open(x);
  });
  return button;
}

/** The lines `lines`; a long list shows its first ones and a button for the others. */
function linesOf(lines: readonly HTMLElement[], tests: boolean, key: string, keys: Set<string>): HTMLElement {
  const rest = lines.slice(LINES);
  const box = h("div", { class: "evs" }, lines);
  if (rest.length < 2) {
    return box;
  }
  const button = textButton("", () => {
    if (keys.has(key)) {
      keys.delete(key);
    } else {
      keys.add(key);
    }
    show();
  });
  const show = (): void => {
    const all = keys.has(key);
    for (const each of rest) {
      each.hidden = !all;
    }
    button.setAttribute("aria-expanded", String(all));
    button.textContent = all
      ? "Show fewer"
      : `Show ${String(rest.length)} more ${tests ? "tests" : "checks"}`;
  };
  show();
  // A line that is opened from elsewhere shows with all others of its list.
  box.addEventListener("reveal", () => {
    keys.add(key);
    show();
  });
  box.append(h("p", { class: "hint" }, button));
  return box;
}

/** The text of a criterion; a verified one shows its start, and "more" where that is not all. */
function criterionText(row: EvidenceRow, text: string, keys: Set<string>): HTMLElement {
  const key = `text ${rowKey(row)}`;
  const shown = h("h3", { class: "et" }, text);
  if (gapOf(row) !== undefined || row.status === undefined || keys.has(key)) {
    return shown;
  }
  shown.classList.add("cut");
  const more = textButton(
    "more",
    () => {
      keys.add(key);
      shown.classList.remove("cut");
      more.remove();
    },
    {
      "aria-label":
        row.criterion === undefined ? "Show more" : `Show more of criterion ${String(row.criterion)}`,
    },
  );
  more.hidden = true;
  new ResizeObserver(() => {
    more.hidden = !shown.classList.contains("cut") || shown.scrollHeight <= shown.clientHeight + 2;
  }).observe(shown);
  return h("div", { class: "cutbox" }, shown, more);
}

/** The reference for the name of an automated test and the way to the form, for a row that has too little evidence. */
function prove(row: EvidenceRow, reference: string | undefined, asked: Asked): HTMLElement {
  return h(
    "p",
    { class: "prove" },
    reference === undefined
      ? null
      : [
          h("code", null, reference),
          link(
            copyButton(
              "Copy reference",
              row.criterion === undefined
                ? "Copy reference"
                : `Copy reference of criterion ${String(row.criterion)}`,
              reference,
              "Reference copied.",
            ),
          ),
        ],
    recordLink("Record a check", row, asked),
  );
}

const recordLink = (text: string, row: EvidenceRow, asked: Asked): HTMLButtonElement =>
  textButton(
    text,
    () => {
      asked.record(row);
    },
    {
      "data-ctl": `record ${rowKey(row)}`,
      ...(row.criterion === undefined
        ? {}
        : { "aria-label": `${text} for criterion ${String(row.criterion)}` }),
    },
  );

/** That the evidence of `row`, `checks` checks, is for what the element was before, and the way to a new one. */
const changedSince = (row: EvidenceRow, checks: number, noun: string, asked: Asked): HTMLElement =>
  h(
    "p",
    { class: "hint" },
    `The ${noun} has changed since ${checks > 1 ? "these checks" : "this check"}. `,
    recordLink("Record a new check", row, asked),
  );

/** How a row stands, in a word; the heading of the verified ones says it for them. */
const stateOf = (row: EvidenceRow): HTMLElement | null =>
  row.status === undefined || row.status === "verified"
    ? null
    : h(
        "span",
        { class: `st ${markClass(row.status)}` },
        gapOf(row) === "none" ? "No evidence yet" : (ROW_WORDS[row.status] ?? row.status),
      );

/** How an automated test becomes evidence, folded: the page shows what to do, and this how it gets there. */
function testGuide(): HTMLElement {
  const folders = store.evidenceFolders.flatMap((folder, at) => [
    at === 0 ? "" : " or ",
    h("code", null, folder),
  ]);
  return h(
    "details",
    { class: "guide" },
    h("summary", null, "How an automated test becomes evidence"),
    h(
      "ol",
      null,
      h("li", null, "Put the reference of the criterion into the name of the test."),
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

/** The sections of the page in their order, each with the rows it holds; `missing` heads those not verified. */
function sectionsOf(
  rows: readonly EvidenceRow[],
  missing: string,
): readonly (readonly [string, readonly EvidenceRow[]])[] {
  const verification = rows.filter((row) => row.kind === "verification");
  return [
    [missing, verification.filter((row) => gapOf(row) !== undefined)],
    ["Verified", verification.filter((row) => row.status === "verified")],
    // Such a criterion has no status (SR-031 AK16).
    ["Applies in no view", verification.filter((row) => row.status === undefined)],
    ["Validation", rows.filter((row) => row.kind === "validation")],
  ];
}

/** The verification of the element `got` in the chosen view. */
const statusHere = ({ element }: ElementGetOutput): string | undefined =>
  element.verification?.find(({ view }) => view === store.view)?.status;

/** What the page says on the verification of `got` with the rows `rows`, and what heads the rows `missing` evidence. */
function verificationWords(
  rows: readonly EvidenceRow[],
  got: ElementGetOutput,
): { readonly sentence: string; readonly missing: string } {
  const here = statusHere(got);
  const isIndirect = here === "indirect";
  const verifiedIn =
    store.variants.length > 0 && (isIndirect || here === "verified") ? variantName(store.view) : undefined;
  // The rows count what the requirement has of its own, so a view its children verify is a gap in them.
  const all = got.element.verification ?? [];
  const throughChildren = all.every(({ status }) => status === "verified" || status === "indirect")
    ? all.filter(({ status }) => status === "indirect").map(({ view }) => variantName(view))
    : [];
  return {
    sentence: verificationSentence(rows, verifiedIn, isIndirect, throughChildren),
    missing:
      isIndirect && isWithoutOwn(rows)
        ? "Without evidence of its own"
        : throughChildren.length > 0
          ? "Without evidence of its own in some views"
          : verifiedIn === undefined
            ? "Not verified"
            : "Not verified in every view",
  };
}

/** The evidence of the element `got` as `list` gives it, with `rows` for its criteria. */
export function evidenceView(
  list: EvidenceListOutput,
  rows: readonly EvidenceRow[],
  got: ElementGetOutput,
  asked: Asked,
): EvidenceView {
  const keys = unfoldedOf(got.element.id);
  const noun = isNeed(store.mm, got.element.type) ? "need" : "requirement";
  const { of, earlier } = entriesOf(list, rows, got, noun);
  const views = new Set(rows.flatMap((row) => (row.views ?? []).map((v) => v.view)));
  const all = [...of.values()].flat();
  const records = all.flatMap((x) => x.records);
  const days = new Set(all.map((x) => dateText(x.date)));
  const systems = systemsOf(records).length;
  const lines = new Map<Entry, HTMLButtonElement>();
  const blocks = new Map<string, HTMLElement>();
  const drawn = (xs: readonly Entry[], row: EvidenceRow | undefined, dated: boolean, key: string): Child => {
    if (xs.length === 0) {
      return null;
    }
    const made = xs.map((x) => {
      const button = line(x, aside(x, row, dated, systems), asked);
      lines.set(x, button);
      return button;
    });
    return linesOf(
      made,
      xs.every((x) => x.kind === "Test"),
      key,
      keys,
    );
  };

  let isExplained = false;
  const block = (row: EvidenceRow): HTMLElement => {
    const gap = gapOf(row);
    const reference = referenceOf(row, got);
    const explains = gap === "none" && reference !== undefined && !isExplained;
    isExplained ||= explains;
    const made = h(
      "section",
      { class: "ecrit", "data-criterion": row.criterion ?? "", tabindex: -1 },
      row.criterion === undefined
        ? null
        : h("span", { class: "n" }, h("span", { class: "sr" }, "Criterion "), row.criterion),
      h(
        "div",
        { class: "etop" },
        // A reference in the text reads as its words; the element page has the link.
        criterionText(
          row,
          row.criterion === undefined ? `The whole ${noun}` : referencesAsWords(row.text ?? ""),
          keys,
        ),
        stateOf(row),
      ),
      h(
        "div",
        { class: "ebody" },
        viewsLine(row, views),
        explains
          ? h(
              "p",
              { class: "hint" },
              "Put this reference into the name of an automated test, or record a check by hand.",
            )
          : null,
        drawn(of.get(row) ?? [], row, days.size > 1, `lines ${rowKey(row)}`),
        gap === "none" || gap === "partly" ? prove(row, reference, asked) : null,
        row.status === "outdated" ? changedSince(row, (of.get(row) ?? []).length, noun, asked) : null,
      ),
    );
    // Only a link to the criterion gives it the focus, not a click into its text.
    made.addEventListener("pointerdown", () => {
      made.removeAttribute("tabindex");
    });
    blocks.set(rowKey(row), made);
    return made;
  };

  // The first heading has the button for a check of anything.
  let button: HTMLButtonElement | undefined = h(
    "button",
    { type: "button", class: "btn sm rec-open" },
    "Record a check",
  );
  button.addEventListener("click", () => {
    asked.record();
  });
  const heading = (name: string, count: number | undefined): HTMLElement => {
    const bar = sectBar(name, count, button);
    button = undefined;
    return bar;
  };
  const shownOf: (readonly Entry[])[] = [];
  const verification = rows.filter((row) => row.kind === "verification");
  const said = verificationWords(verification, got);
  const sections = sectionsOf(rows, said.missing)
    .filter(([, each]) => each.length > 0)
    .map(([name, each]) => {
      shownOf.push(each.flatMap((row) => of.get(row) ?? []));
      return h(
        "div",
        { class: "ecrits" },
        heading(name, name === "Validation" ? undefined : each.length),
        each.map(block),
      );
    });
  const old =
    earlier.length === 0
      ? null
      : h(
          "div",
          { class: "ecrits" },
          heading("Earlier checks", earlier.length),
          h(
            "div",
            { class: "ecrit older" },
            h("div", { class: "ebody" }, drawn(earlier, undefined, true, "older")),
          ),
        );
  const last = lastChecked(records);
  const body = h(
    "div",
    { class: "evi" },
    h(
      "div",
      null,
      h(
        "p",
        { class: "prose" },
        verification.length > 0 ? said.sentence : validationSentence(rows[0]?.status, noun),
      ),
      last === undefined ? null : h("p", { class: "shared", ...fullOnHover(last.item) }, last.text),
    ),
    sections,
    old,
    verification.some((row) => gapOf(row) === "none") ? testGuide() : null,
  );
  return {
    body,
    lists: [shownOf.flat(), earlier],
    lineOf: (x) => {
      const shown = lines.get(x);
      if (shown?.hidden === true) {
        shown.parentElement?.dispatchEvent(new Event("reveal"));
      }
      return shown;
    },
    place: (form, row) => {
      const at = row === undefined ? undefined : blocks.get(row);
      if (at !== undefined) {
        at.append(form);
        return;
      }
      const bar = body.querySelector(".sect-bar");
      if (bar === null) {
        body.append(form);
      } else {
        bar.after(form);
      }
    },
  };
}
