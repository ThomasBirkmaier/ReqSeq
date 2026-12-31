// Test results that lie in an evidence folder but count for nothing yet, because no test case has the version of the
// requirement it names (`evidence.not-enriched` of `workspace.check`): the evidence of an element and the page Problems
// name the files and read them in with `evidence.enrichJunit`.
import "../css/unread-results.css";
import type { EvidenceEnrichJunitOutput, Problem } from "@reqseq/core";
import { call } from "../api.js";
import { h } from "../dom.js";
import { focusNotice } from "../focus.js";
import { REDRAW, errorBox } from "../layout.js";
import { parseHash } from "../router.js";
import { loadAfterWrite, store } from "../store.js";
import { checkWorkspace } from "../workspace-check.js";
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

/** What the person typed, kept while the notice is drawn again. */
let item = "";
/** What the last reading did, shown on the page it was asked on until the person leaves it. */
let done:
  | { readonly hash: string; readonly outputs: readonly EvidenceEnrichJunitOutput[]; isNew: boolean }
  | undefined;

const here = (): string => parseHash(location.hash).hash;

/** Reads `files` in as results for `tested`, one after the other. */
async function readIn(files: readonly ResultFile[], tested: string): Promise<EvidenceEnrichJunitOutput[]> {
  // Files read in together are one run: with one date, a failed result is not hidden by a passed one.
  const date = files.length > 1 ? { date: new Date().toISOString() } : {};
  const outputs: EvidenceEnrichJunitOutput[] = [];
  for (const file of files) {
    outputs.push(await call("evidence.enrichJunit", { file: file.path, item: tested, ...date }));
  }
  return outputs;
}

/** What was read in, and what ReqSeq says of test cases it left out. */
function doneNotice(outputs: readonly EvidenceEnrichJunitOutput[]): HTMLElement {
  const count = outputs.reduce((sum, out) => sum + out.testCases, 0);
  const problems = outputs.flatMap((out) => out.problems);
  return h(
    "div",
    { class: `notice ${problems.length === 0 ? "ok" : "bad"}`, role: "status", id: "read-in" },
    `Read in ${String(count)} ${count === 1 ? "test case" : "test cases"}.`,
    problems.length === 0
      ? null
      : h(
          "ul",
          null,
          problems.map((p) => h("li", null, readable(p))),
        ),
  );
}

function form(files: readonly ResultFile[]): HTMLElement {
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
  const rest = files.length - NAMED;
  const one = files.length === 1;
  const box = h(
    "form",
    { class: "notice unread", "aria-labelledby": "unread-h", novalidate: true },
    h(
      "h2",
      { id: "unread-h" },
      one ? "New test results" : `New test results in ${String(files.length)} files`,
    ),
    h(
      "p",
      null,
      files.slice(0, NAMED).map((f, at) => [at === 0 ? "" : ", ", h("code", null, f.shown)]),
      rest > 0 ? ` and ${String(rest)} more` : null,
      one ? " names" : " name",
      " requirements, but the results do not count yet. Read them in to tie them to the requirements as they are now.",
    ),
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
    status,
  );
  field.addEventListener("input", () => {
    item = field.value;
    field.removeAttribute("aria-invalid");
    status.replaceChildren();
  });
  box.addEventListener("submit", (event) => {
    event.preventDefault();
    if (button.getAttribute("aria-disabled") === "true") {
      return;
    }
    const tested = field.value.trim();
    if (tested === "") {
      field.setAttribute("aria-invalid", "true");
      status.replaceChildren(h("p", { class: "miss" }, "Fill in what the tests ran on."));
      field.focus();
      return;
    }
    button.setAttribute("aria-disabled", "true");
    const hash = here();
    void readIn(files, tested)
      .then(async (outputs) => {
        done = { hash, outputs, isNew: true };
        item = "";
        await loadAfterWrite();
        window.dispatchEvent(new Event(REDRAW));
      })
      .catch((error: unknown) => {
        status.replaceChildren(errorBox(error));
        button.removeAttribute("aria-disabled");
      });
  });
  return box;
}

/**
 * The place of the notice on a page: empty while every result is read in. The check of a large workspace takes a
 * while, so the page does not wait for it.
 */
export function unreadResults(): HTMLElement {
  const place = h("div", { class: "unread-place" });
  if (done !== undefined && done.hash !== here()) {
    done = undefined;
  }
  if (done !== undefined) {
    const shown = done;
    const notice = doneNotice(shown.outputs);
    place.append(notice);
    requestAnimationFrame(() => {
      // A drawing that a newer one overtook is not on the page.
      if (shown.isNew && notice.isConnected) {
        shown.isNew = false;
        focusNotice(notice);
      }
    });
  }
  void checkWorkspace().then(
    ({ problems }) => {
      const files = filesOf(problems);
      if (files.length > 0) {
        place.append(form(files));
      }
    },
    () => undefined,
  );
  return place;
}
