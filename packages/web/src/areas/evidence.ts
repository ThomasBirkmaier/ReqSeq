// The evidence of an element (`#/evidence/<ref>`): what was checked, per acceptance criterion, test case and
// view, as `evidence.list` lays it out (`display`), the older runs below, and a form to record a check that is
// not an automated test (`evidence.record`). Requirements have verification records, needs validation records.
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
import { h } from "../dom.js";
import { addElementTab, elementPage } from "../element-tabs.js";
import { focusNotice } from "../focus.js";
import { errorBox } from "../layout.js";
import { statusPill, verificationMark } from "../marks.js";
import { cap, isNeed, isReq, propOfType, typeName } from "../meaning.js";
import type { Route } from "../router.js";
import { addRoute, isCurrent, parseHash } from "../router.js";
import { el, hasVariants, shownId, store, variantName } from "../store.js";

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

/** The records of `positions`, one table row each. */
function recordTable(
  records: readonly DataExportEvidenceRecord[],
  positions: readonly number[],
): HTMLElement {
  const shown = positions.flatMap((at) => (records[at] === undefined ? [] : [records[at]]));
  const views = hasVariants() && shown.some((r) => r.variant !== undefined);
  return h(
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
}

/** One test case of a row: its name, its result and views, and its records. */
const caseLine = (c: Case, records: readonly DataExportEvidenceRecord[]): HTMLElement =>
  h(
    "details",
    { class: "case" },
    h(
      "summary",
      null,
      h("span", { class: "cn" }, c.testCase ?? "Record without test case"),
      c.className === undefined ? null : h("span", { class: "cc" }, c.className),
      resultMark(c.result),
      hasVariants() ? h("span", { class: "cv" }, c.views.map(viewWord).join(", ")) : null,
      h("span", { class: "cr" }, c.records.length === 1 ? "1 record" : `${String(c.records.length)} records`),
    ),
    recordTable(records, c.records),
  );

/** A row of the section: an acceptance criterion (or the requirement, or its validation) with its test cases. */
function rowBlock(row: Row, records: readonly DataExportEvidenceRecord[]): HTMLElement {
  const name =
    row.kind === "validation"
      ? "Validation"
      : row.criterion === undefined
        ? "Verification"
        : `Criterion ${String(row.criterion)}`;
  const views = (row.views ?? []).filter(() => hasVariants());
  const tests = row.cases.length === 1 ? "1 test case" : `${String(row.cases.length)} test cases`;
  return h(
    "section",
    // A criterion that holds in none of the views has no status (SR-031 AK16); the app shows its validity with #2777.
    { class: `erow ${row.status ?? ""}`, "data-criterion": row.criterion ?? "" },
    h(
      "div",
      { class: "eh" },
      h("h2", null, name),
      row.status === undefined ? null : mark(row.status),
      h("span", { class: "cr" }, tests),
    ),
    row.text === undefined ? null : h("p", { class: "et" }, row.text),
    views.length > 1
      ? h(
          "ul",
          { class: "eviews", "aria-label": "By view" },
          views.map((v) => h("li", null, h("span", null, viewWord(v.view)), mark(v.status))),
        )
      : null,
    row.cases.length === 0
      ? h("p", { class: "none" }, "No test case or record covers it yet.")
      : row.cases.map((c) => caseLine(c, records)),
  );
}

/** What every shown record has in common, once. */
const sharedLine = (shared: Display["shared"]): HTMLElement | null => {
  const parts = [
    shared.date === undefined ? null : `Checked ${dateTimeText(shared.date)}`,
    shared.item === undefined ? null : `item ${shortCommits(shared.item)}`,
    shared.version === undefined ? null : `version ${shared.version}`,
    shared.baselines === undefined || shared.baselines.length === 0
      ? null
      : `in ${shared.baselines.join(", ")}`,
  ].filter((p): p is string => p !== null);
  return parts.length === 0
    ? null
    : h("p", { class: "shared", ...fullOnHover(shared.item ?? "") }, `${parts.join(" · ")}.`);
};

/** The evidence section: the rows, then the older runs. */
function evidenceSection(list: EvidenceListOutput): Child {
  const display = list.display;
  if (list.records.length === 0) {
    return h(
      "div",
      { class: "empty" },
      h("strong", null, "No evidence yet."),
      h("p", null, "Test results that name this element, and checks recorded here, show up here."),
    );
  }
  return [
    sharedLine(display.shared),
    display.rows.map((row) => rowBlock(row, list.records)),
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
        ? h("span", { class: "ed-req", "aria-hidden": "true" }, " required")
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
        "Required: the build, sample or document that was checked.",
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
      field("Date of the check", h("input", { name: "date", type: "datetime-local" }), "Empty: now."),
      field(
        "Test case",
        h("input", { name: "testCase", type: "text", autocomplete: "off" }),
        "Optional: a name or ID of the check.",
      ),
      field(
        "Evidence document",
        h("input", { name: "evidence", type: "text", autocomplete: "off" }),
        "Optional: the path or address of the report or log. ReqSeq writes it as given and never opens it.",
        "wide",
      ),
      field(
        "Reason",
        h("textarea", { name: "reason", rows: 2, required: true }),
        "Why the validation was inconclusive.",
        "wide r-only",
      ),
      field(
        "Folder",
        h("input", { name: "folder", type: "text", autocomplete: "off" }),
        "Optional: an evidence folder of the workspace or one below it. Empty: the first evidence folder.",
        "wide",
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
  form.addEventListener("input", (event) => {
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
        status.replaceChildren(refused(form, error));
        button?.removeAttribute("aria-disabled");
      });
  });
  sync();
  return form;
}

/** The head of the page: ID, type, status and the verification in the chosen view, then the title. */
function head(got: ElementGetOutput): HTMLElement {
  const e = got.element;
  const entry = e.verification?.find((v) => v.view === store.view);
  return h(
    "div",
    { class: "sub-head" },
    h(
      "div",
      { class: "kick" },
      shownId(e) === "" ? null : h("b", null, shownId(e)),
      h("span", null, typeName(store.mm, e.type)),
      statusPill(e.status),
      entry === undefined
        ? null
        : verificationMark(
            entry.status,
            entry.criteria === undefined
              ? undefined
              : `${ROW_WORDS[entry.status] ?? entry.status}, ${String(entry.criteria.verified)} of ${String(entry.criteria.total)} criteria verified`,
          ),
      hasVariants() && store.view !== "core" ? h("span", null, `in ${variantName(store.view)}`) : null,
    ),
    h("h1", null, "Evidence: ", e.title),
  );
}

async function render(root: HTMLElement, route: Route): Promise<void> {
  const ref = route.parts[1] ?? "";
  let got: ElementGetOutput;
  let list: EvidenceListOutput;
  try {
    [got, list] = await Promise.all([call("element.get", { ref }), call("evidence.list", { ref })]);
  } catch (error) {
    if (isCurrent(route)) {
      root.replaceChildren(
        elementPage(el(ref), ROUTE, route, h("h1", { class: "sr" }, "Evidence"), errorBox(error)),
      );
    }
    return;
  }
  if (!isCurrent(route)) {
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
      await render(root, route);
      const notice = root.querySelector<HTMLElement>("#recorded");
      if (notice !== null) {
        focusNotice(notice);
      }
    }
  };
  root.replaceChildren(
    elementPage(
      e,
      ROUTE,
      route,
      head(got),
      note === undefined ? null : h("div", { id: "recorded", class: "notice ok", role: "status" }, note),
      evidenceSection(list),
      list.problems.map((p) => h("p", { class: "note" }, p.message)),
      list.incomplete
        ? h(
            "p",
            { class: "note" },
            "Some evidence folders or baselines lie in a repository that is not on this machine; their records are not shown.",
          )
        : null,
      recordForm(got, rerender),
    ),
  );
  document.title = `Evidence · ${shownId(e) === "" ? "" : `${shownId(e)} `}${e.title} · ReqSeq`;
}

addRoute(ROUTE, render);
addElementTab({
  route: ROUTE,
  name: "Evidence",
  order: 10,
  applies: (type) => isReq(store.mm, type) || isNeed(store.mm, type),
});
