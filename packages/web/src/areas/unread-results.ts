// Test results that lie in an evidence folder but count for nothing yet, because no test case has the version of the
// requirement it names (`evidence.not-enriched` of `workspace.check`): the evidence of an element and a page of their
// own name the files and read them in with `evidence.enrichJunit`; the inbox and an element that is not verified lead there.
import "../css/unread-results.css";
import type { EvidenceEnrichJunitOutput, Problem } from "@reqseq/core";
import { call } from "../api.js";
import { h } from "../dom.js";
import { focusNotice } from "../focus.js";
import type { RailLink } from "../layout.js";
import { REDRAW, errorBox } from "../layout.js";
import { hashOf, parseHash } from "../router.js";
import { loadAfterWrite, store } from "../store.js";
import { checkWorkspace, checkedNow } from "../workspace-check.js";
import { readable } from "./problems.js";

/** A file whose results are not read in: as ReqSeq names it, and its path for the command. */
interface ResultFile {
  readonly shown: string;
  readonly path: string;
}

/** Files the notice names; the rest is counted. */
const NAMED = 5;

function filesOf(problems: readonly Problem[]): readonly ResultFile[] {
  const files = new Map<string, ResultFile>();
  for (const { code, file, repository } of problems) {
    if (code === "evidence.not-enriched" && file !== undefined) {
      const root = repository === undefined ? undefined : store.repositoryPaths.get(repository);
      const path = root === undefined ? file : `${root}/${file}`;
      files.set(path, { shown: file, path });
    }
  }
  return [...files.values()];
}

/** How many files with results are not read in, as far as the check of the workspace answered. */
export const unreadCount = (): number => filesOf(checkedNow()?.problems ?? []).length;

/** The entry of the inbox while there are such files. */
export const unreadLinks = (): readonly RailLink[] => {
  const count = unreadCount();
  return count === 0
    ? []
    : [{ href: hashOf("w", "results"), key: "w-results", name: "New test results", count, warn: true }];
};

const here = (): string => parseHash(location.hash).hash;

/**
 * What the person typed and what a reading does, kept while the page is drawn again: files that arrive, also those
 * the reading writes, draw it again at any time.
 */
let item = "";
let isOneRun = true;
let isRunning = false;
/** The files the page named last, so that the form is there at once when it is drawn again. */
let known: readonly ResultFile[] = [];
let workspace = "";
/**
 * The date of the run of which a refusal left files over: they still get it, if the person says that they are from that
 * run. Another page with such files forgets it.
 */
let runDate: string | undefined;
/** What the last reading did, shown on the page it was asked on until the person leaves it. */
let done:
  | {
      readonly hash: string;
      readonly outputs: readonly EvidenceEnrichJunitOutput[];
      readonly error?: unknown;
      isNew: boolean;
    }
  | undefined;

/** Reads `files` in as results for `tested`, one after the other, until ReqSeq refuses one. */
async function readIn(files: readonly ResultFile[], tested: string): Promise<void> {
  const hash = here();
  // Of results with one date a failed one decides; with a date each, a passed one could hide it.
  const isShared = isOneRun && (files.length > 1 || runDate !== undefined);
  const date = isShared ? (runDate ?? new Date().toISOString()) : undefined;
  const outputs: EvidenceEnrichJunitOutput[] = [];
  let failed: { readonly error: unknown } | undefined;
  for (const { path } of files) {
    try {
      outputs.push(
        await call("evidence.enrichJunit", {
          file: path,
          item: tested,
          ...(date === undefined ? {} : { date }),
        }),
      );
      known = known.filter((file) => file.path !== path);
    } catch (error) {
      failed = { error };
      break;
    }
  }
  if (failed === undefined) {
    item = "";
    isOneRun = true;
    runDate = undefined;
  } else if (outputs.length > 0) {
    runDate = date;
  }
  done = { hash, outputs, ...failed, isNew: true };
  // What is written counts, also when a later file was refused.
  await loadAfterWrite().catch(() => undefined);
}

/** What was read in, what ReqSeq says of test cases it left out, and why it stopped. */
function doneNotice({ outputs, error }: NonNullable<typeof done>): HTMLElement {
  const count = outputs.reduce((sum, out) => sum + out.testCases, 0);
  const problems = outputs.flatMap((out) => out.problems);
  const isFine = problems.length === 0 && error === undefined;
  return h(
    "div",
    // It can take the focus, so that a page drawn again meanwhile gives it back to it.
    { id: "read-in", tabindex: -1 },
    outputs.length === 0
      ? null
      : h(
          "div",
          { class: `notice ${isFine ? "ok" : "bad"}`, role: "status" },
          `Read in ${String(count)} ${count === 1 ? "test case" : "test cases"}.`,
          problems.length === 0
            ? null
            : h(
                "ul",
                null,
                problems.map((p) => h("li", null, readable(p))),
              ),
        ),
    error === undefined ? null : errorBox(error),
  );
}

/** The form for the files `now` gives; `show` draws what depends on them, without the field a person types in. */
function form(): { readonly element: HTMLElement; readonly show: () => void } {
  const field = h("input", {
    id: "read-in-item",
    name: "read-in-item",
    type: "text",
    autocomplete: "off",
    required: true,
    value: item,
    "aria-describedby": "read-in-hint",
  });
  const button = h("button", { type: "submit", class: "btn primary" }, "Read in");
  const status = h("div", { role: "status" });
  const heading = h("h2", { id: "unread-h" });
  const names = h("p");
  const box = h("input", {
    type: "checkbox",
    name: "read-in-run",
    checked: isOneRun,
    "aria-describedby": "read-in-run-hint",
  });
  box.addEventListener("change", () => {
    isOneRun = box.checked;
  });
  const runName = h("span");
  const run = h(
    "div",
    { class: "unread-run" },
    h("label", null, box, " ", runName),
    h(
      "span",
      { class: "fh", id: "read-in-run-hint" },
      "All of one run then gets one date, that of reading in, and a passed result does not hide a failed one. Otherwise a file keeps the date it has.",
    ),
  );
  const element = h(
    "form",
    { class: "notice unread", "aria-labelledby": "unread-h", novalidate: true },
    heading,
    names,
    h(
      "div",
      { class: "unread-item" },
      h(
        "div",
        { class: "fld" },
        h("label", { class: "fl", for: "read-in-item" }, "Item under test"),
        field,
        h(
          "span",
          { class: "fh", id: "read-in-hint" },
          "What the tests ran on: a build or version, for example build-42.",
        ),
      ),
      button,
    ),
    run,
    status,
  );
  const show = (): void => {
    const rest = known.length - NAMED;
    const isOne = known.length === 1;
    element.hidden = known.length === 0;
    heading.textContent = isOne ? "New test results" : `New test results in ${String(known.length)} files`;
    names.replaceChildren(
      ...h(
        "p",
        null,
        known.slice(0, NAMED).map((f, at) => [at === 0 ? "" : ", ", h("code", null, f.shown)]),
        rest > 0 ? ` and ${String(rest)} more` : null,
        isOne ? " names" : " name",
        " requirements, but the results do not count yet. Read them in to tie them to the requirements as they are now.",
      ).childNodes,
    );
    run.hidden = isOne && runDate === undefined;
    runName.textContent =
      runDate === undefined
        ? "These files are from one test run"
        : `${isOne ? "This file is" : "These files are"} from the same test run as what was read in before`;
    button.setAttribute("aria-disabled", String(isRunning));
  };
  field.addEventListener("input", () => {
    item = field.value;
    field.removeAttribute("aria-invalid");
    status.replaceChildren();
  });
  element.addEventListener("submit", (event) => {
    event.preventDefault();
    if (isRunning) {
      return;
    }
    const tested = field.value.trim();
    if (tested === "") {
      field.setAttribute("aria-invalid", "true");
      status.replaceChildren(h("p", { class: "miss" }, "Fill in what the tests ran on."));
      field.focus();
      return;
    }
    isRunning = true;
    show();
    void readIn(known, tested).finally(() => {
      isRunning = false;
      window.dispatchEvent(new Event(REDRAW));
    });
  });
  show();
  return { element, show };
}

/**
 * The place of the notice on a page: empty while every result is read in. The check of a large workspace takes a
 * while, so the page does not wait for it and starts with what it knew.
 */
export function unreadResults(): HTMLElement {
  const place = h("div", { class: "unread-place" });
  if (done !== undefined && done.hash !== here()) {
    done = undefined;
    runDate = undefined;
    isOneRun = true;
  }
  if (done !== undefined) {
    const shown = done;
    const notice = doneNotice(shown);
    place.append(notice);
    requestAnimationFrame(() => {
      // A drawing that a newer one overtook is not on the page.
      if (shown.isNew && notice.isConnected) {
        shown.isNew = false;
        focusNotice(notice);
      }
    });
  }
  if (workspace !== store.workspaceName) {
    workspace = store.workspaceName;
    known = [];
  }
  const { element, show } = form();
  place.append(element);
  const { epoch } = store;
  void checkWorkspace().then(
    ({ problems }) => {
      // Of a check that was overtaken, a file read in meanwhile would come back.
      if (epoch === store.epoch) {
        known = filesOf(problems);
        show();
      }
    },
    () => undefined,
  );
  return place;
}
