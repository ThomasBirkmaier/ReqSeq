// The evidence of an element (`#/evidence/<ref>`): whether it is verified and what is missing, its criteria with their
// evidence (`evidence-list.ts`), each of which opens beside the page (`evidence-aside.ts`), and a form to record a check
// that is not an automated test (`evidence.record`). Requirements have verification records, needs validation records.
import "../css/evidence.css";
import type { ElementGetOutput, EvidenceListOutput, EvidenceRecordInput } from "@reqseq/core";
import { ReqSeqError, call, explain } from "../api.js";
import { h } from "../dom.js";
import { isWanted, openedId, readBeside, showBeside } from "../beside.js";
import { elementErrorPage, elementPage } from "../element-head.js";
import { addElementTab } from "../element-tabs.js";
import type { EvidenceRow as Row } from "../evidence-words.js";
import { focusNotice, keepFocusOn } from "../focus.js";
import { errorBox } from "../layout.js";
import { isNeed, isReq, propOfType } from "../meaning.js";
import type { Route } from "../router.js";
import { addRoute, isCurrent, parseHash } from "../router.js";
import { hasVariants, shownId, store } from "../store.js";
import { evidenceAside } from "./evidence-aside.js";
import type { Entry } from "./evidence-entries.js";
import { rowKey } from "./evidence-entries.js";
import { evidenceView } from "./evidence-list.js";
import { unreadResults } from "./unread-results.js";

const ROUTE = "evidence";

type Kind = EvidenceRecordInput["kind"];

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
        "Item under test",
        h("input", { name: "item", type: "text", autocomplete: "off", required: true }),
        "The build, sample or document that was checked.",
        "wide v-only",
      ),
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

/** The element whose form is open, and the row it was opened for (`rowKey`); the others show the button for it. */
let recording: { readonly id: string; readonly row: string | undefined } | undefined;

/** The element whose page is to open with the form, as soon as it shows. */
let wanted: string | undefined;
export const wantRecord = (id: string): void => {
  wanted = id;
};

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
 * The form behind the buttons of the page `body`, and what opens it: for one row, in whose block it then stands and
 * which it is set for, or for all. `place` puts it there. It stands open from the start where nothing else stands on
 * the page (a need without evidence), and stays open across a redraw of the page.
 */
function recordPart(
  got: ElementGetOutput,
  body: HTMLElement,
  place: (form: HTMLElement, row: string | undefined) => void,
  empty: boolean,
  rerender: () => Promise<void>,
): (row?: Row) => void {
  const { id } = got.element;
  const button = body.querySelector<HTMLElement>(".rec-open");
  const newForm = (): HTMLElement => {
    const form = recordForm(got, async () => {
      recording = undefined;
      await rerender();
    });
    // What is typed keeps the form open, also when a record from elsewhere ends "no evidence yet".
    form.addEventListener("input", () => {
      if (recording?.id !== id) {
        recording = { id, row: undefined };
      }
    });
    if (!empty) {
      const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
      cancel.addEventListener("click", () => {
        const row = recording?.row;
        recording = undefined;
        draft = undefined;
        refusal = undefined;
        form.remove();
        // The next check starts from an empty form.
        shown = newForm();
        button?.removeAttribute("hidden");
        const opener =
          row === undefined
            ? null
            : body.querySelector<HTMLElement>(`[data-ctl="${CSS.escape(`record ${row}`)}"]`);
        (opener ?? button)?.focus();
      });
      form.querySelector(".actions")?.append(cancel);
    }
    return form;
  };
  let shown = newForm();
  const show = (): void => {
    place(shown, recording?.id === id ? recording.row : undefined);
    button?.setAttribute("hidden", "");
  };
  if (empty || recording?.id === id) {
    show();
  }
  return (row) => {
    recording = { id, row: row === undefined ? undefined : rowKey(row) };
    show();
    if (row !== undefined) {
      setRow(shown, row);
    }
    shown.querySelector<HTMLElement>("input:not([type=hidden]), select")?.focus({ preventScroll: true });
    shown.scrollIntoView({ block: "nearest" });
  };
}

/** A link opened in a new window, or read again, leads to its criterion as the click on it does. */
function focusCriterion(root: HTMLElement, { params, hash }: Route): void {
  const criterion = params.get("criterion");
  if (criterion !== null && root.dataset["route"] === undefined) {
    keepFocusOn(hash, `.ecrit[data-criterion="${CSS.escape(criterion)}"]`);
  }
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
  // The buttons of the page work once it is drawn, and what they do is made from it.
  let open: (entry: Entry) => void = () => undefined;
  const view = evidenceView(list, rows, got, {
    open: (entry) => {
      open(entry);
    },
    record: (row) => {
      record(row);
    },
  });
  const record = recordPart(
    got,
    view.body,
    view.place,
    rows.length === 0 && list.records.length === 0,
    rerender,
  );
  // Without the evidence beside it the page can be shorter, and then the browser moves it.
  const at = window.scrollY;
  const drawn = await showBeside(
    root,
    route,
    pane,
    elementPage(
      got,
      { current: ROUTE, route, name: "Evidence" },
      note === undefined ? null : h("div", { id: "recorded", class: "notice ok", role: "status" }, note),
      unreadResults(),
      view.body,
      list.problems.map((p) => h("p", { class: "note" }, p.message)),
      list.incomplete
        ? h(
            "p",
            { class: "note" },
            "Some evidence folders or baselines lie in a repository that is not on this machine; their records are not shown.",
          )
        : null,
    ),
    e.id,
  );
  if (!drawn) {
    return;
  }
  focusCriterion(root, route);
  open = evidenceAside(root, view, e, isNeed(store.mm, e.type) ? "Need" : "Requirement", at);
  if (wanted === e.id) {
    // Once the page has arrived, which gives the focus to its heading.
    setTimeout(() => {
      record();
    });
  }
  wanted = undefined;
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
