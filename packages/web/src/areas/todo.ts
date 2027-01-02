// "To do" on the page of an element: a numbered line for each thing a person settles (`todo-items.ts`), with what is
// up, what to do and the button that does it. The change behind a line opens below it, old wording against new, where
// a baseline has the old one (`older-wording.ts`). The review pages show the same lines for the links of an element.
import "../css/todo.css";
import type { DataExportElement, Problem } from "@reqseq/core";
import { call } from "../api.js";
import { dateText } from "../dates.js";
import type { Child } from "../dom.js";
import { announce, h } from "../dom.js";
import { sectBar } from "../element-rows.js";
import { tabHref } from "../element-tabs.js";
import { REDRAW } from "../layout.js";
import { statusName } from "../meaning.js";
import type { Change } from "../older-wording.js";
import { isToRead, knownChange, readChange } from "../older-wording.js";
import { PAGE } from "../pages.js";
import { isWrittenIn } from "../problem-words.js";
import { CHANGED_SINCE_STATUS } from "../queues.js";
import { hashOf, parseHash } from "../router.js";
import { el, loadAfterWrite, refOf, shownId, store } from "../store.js";
import type { Item } from "../todo-items.js";
import { EVIDENCE_OUTDATED, hasMore, isApproval, isLinkItem, itemsOf, wordsOf } from "../todo-items.js";
import { leadingBack, wayBack } from "../way-back.js";
import { wantWriting } from "../writing/writing.js";
import type { Written } from "./changes.js";
import { plural, problemBox, setStatuses, wordingDifference, written } from "./changes.js";
import { wantRecord } from "./evidence.js";
import { isNote, readable } from "./problems.js";

/** The element whose lines are drawn, as far as they need it. */
export type Doer = Pick<DataExportElement, "id" | "shortId"> &
  Partial<Pick<DataExportElement, "identifier" | "title" | "type" | "status" | "version" | "readOnly">>;

interface Options {
  /** What the page does after one was settled, in place of saying so and showing the element again. */
  readonly done?: Written | undefined;
  /** Whether the lines are on the page of the element, below its text; only there it can be written on. */
  readonly isOnPage?: boolean;
  /** Whether the button of the first line stands out as the next thing to do on the page. */
  readonly isLeading?: boolean;
}

type Lines = Options & { readonly done: Written };

/** How far a line is: a person was asked, the write runs or is through, or ReqSeq refused it. */
interface State {
  readonly phase: "asked" | "running" | "written" | "failed";
  readonly error?: unknown;
}

/** The lines that are neither new nor settled. They outlive a page that is drawn again after a change. */
const states = new Map<string, State>();
/** The changes a person opened or closed; else the one of the first line is open. */
const folds = new Map<string, boolean>();

/** Names the line of `item` for the versions that the person read, so that a question falls away with them. */
const stateKey = (e: Doer, item: Item): string =>
  [e.id, e.version, item.key, ...item.problems.flatMap((p) => [p.storedVersion, p.currentVersion])].join(" ");

const isBusy = (key: string): boolean => ["running", "written"].includes(states.get(key)?.phase ?? "");

/** After a write on the page `hash`; a person who left it meanwhile is told, and the page they are on stays. */
const writtenOn =
  (hash: string): Written =>
  (text, problems) => {
    if (parseHash(location.hash).hash === hash) {
      written(text, problems);
      return;
    }
    announce(text);
    void loadAfterWrite()
      .catch(() => undefined)
      .then(() => {
        window.dispatchEvent(new Event(REDRAW));
      });
  };

const nameOf = (e: Doer): string => (shownId(e) === "" ? `“${e.title ?? e.shortId}”` : shownId(e));

/** What draws a section again. A page can be made and thrown away while another one shows, so each has its own. */
const redraws = new WeakMap<Element, () => HTMLElement>();

/**
 * Draws the lines again where they stand, with the focus on the control `focus`, or where it was. A row with more
 * messages stays open; for a change `folds` says it.
 */
function redrawLines(focus?: string): void {
  const box = document.querySelector(".todo");
  const again = box === null ? undefined : redraws.get(box);
  if (box === null || again === undefined) {
    return;
  }
  const { activeElement } = document;
  const had = activeElement instanceof HTMLElement && box.contains(activeElement) ? activeElement : undefined;
  const control = focus ?? had?.dataset["ctl"];
  const opened = box.querySelectorAll<HTMLElement>('details[open] > [data-ctl^="todo-more "]');
  const next = again();
  for (const { dataset } of opened) {
    next
      .querySelector(`[data-ctl="${CSS.escape(dataset["ctl"] ?? "")}"]`)
      ?.closest("details")
      ?.toggleAttribute("open", true);
  }
  box.replaceWith(next);
  if (control !== undefined) {
    next.querySelector<HTMLElement>(`[data-ctl="${CSS.escape(control)}"]`)?.focus({ preventScroll: true });
  }
}

function setState(key: string, state: State | undefined, focus?: string): void {
  if (state === undefined) {
    states.delete(key);
  } else {
    states.set(key, state);
  }
  redrawLines(focus);
}

/** Runs `write` for the line `key`; the message of a refusal stands below the line. */
function run(key: string, write: () => Promise<void>): void {
  if (isBusy(key)) {
    return;
  }
  setState(key, { phase: "running" });
  write().then(
    () => {
      states.set(key, { phase: "written" });
    },
    (error: unknown) => {
      setState(key, { phase: "failed", error });
    },
  );
}

const button = (words: string, ctl: string, act: () => void, isPrimary = false): HTMLButtonElement => {
  const b = h(
    "button",
    { type: "button", class: `btn sm${isPrimary ? " primary" : ""}`, "data-ctl": ctl },
    words,
  );
  b.addEventListener("click", act);
  return b;
};

/** Begins writing on the page of `e`, as "Edit" in its top bar does. */
function edit(e: Doer): void {
  const control = document.querySelector<HTMLElement>('[data-ctl="edit"]');
  if (control === null) {
    wantWriting(e.id);
    window.dispatchEvent(new Event(REDRAW));
  } else {
    control.click();
  }
}

/** Marks the links of `item` as reviewed, or of all `items`. */
const confirmLinks = (items: readonly Item[], done: Written) => async (): Promise<void> => {
  const hintIds = [...new Set(items.flatMap(({ problems }) => problems.flatMap((p) => p.hintId ?? [])))];
  await call("hint.confirm", { hintIds, expected: hintIds.length });
  done(`Marked ${plural(hintIds.length, "link", "links")} as reviewed.`);
};

/** The buttons of the line `item`, which is about `about`. */
function actsOf(
  e: Doer,
  item: Item,
  about: string,
  { done, isOnPage = false }: Lines,
  isFirst: boolean,
): Child {
  const key = stateKey(e, item);
  const isRunning = isBusy(key);
  const ctl = (name: string): string => `todo-${name} ${item.key}`;
  const shown = (words: string, name: string, act: () => void, isPrimary = false): HTMLElement => {
    const b = button(words, ctl(name), act, isPrimary);
    if (isRunning) {
      b.setAttribute("aria-busy", "true");
    }
    return b;
  };
  if (e.readOnly === true) {
    return null;
  }
  // Several lines have a button of these words, so its name says for which one it is.
  const named = (control: HTMLElement): HTMLElement => {
    control.setAttribute("aria-label", `${control.textContent}: ${about}`);
    return control;
  };
  const toEdit = (isPrimary: boolean): HTMLElement | null =>
    isOnPage
      ? named(
          shown(
            "Edit",
            "edit",
            () => {
              edit(e);
            },
            isPrimary,
          ),
        )
      : null;
  if (isLinkItem(item)) {
    return [
      item.problems.some((p) => p.hintId !== undefined)
        ? named(
            shown(
              "Still fits",
              "fits",
              () => {
                run(key, confirmLinks([item], done));
              },
              isFirst,
            ),
          )
        : null,
      toEdit(false),
    ];
  }
  if (item.code === CHANGED_SINCE_STATUS && e.status !== undefined) {
    const { status } = e;
    const name = statusName(store.mm, status);
    return states.has(key)
      ? [
          shown(
            `Set to ${name}`,
            "yes",
            () => {
              run(key, async () => {
                done(`${nameOf(e)} is set to ${name} again.`, await setStatuses([{ id: e.id, status }]));
              });
            },
            true,
          ),
          isRunning
            ? null
            : shown("Cancel", "no", () => {
                setState(key, undefined, ctl("again"));
              }),
        ]
      : shown(
          isApproval(name) ? "Approve again" : `Set to ${name} again`,
          "again",
          () => {
            setState(key, { phase: "asked" }, ctl("no"));
          },
          isFirst,
        );
  }
  if (item.code === EVIDENCE_OUTDATED) {
    const href = tabHref("evidence", { ...e }, wayBack(parseHash(location.hash)));
    const link = h(
      "a",
      { class: `btn sm${isFirst ? " primary" : ""}`, href, "data-ctl": ctl("record") },
      "Record a check",
    );
    link.addEventListener("click", (event) => {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
        wantRecord(e.id);
      }
    });
    return link;
  }
  return isWrittenIn(item.problems[0]) || item.code.startsWith("relation.") ? toEdit(isFirst) : null;
}

/** Since when it differs, for a change that is committed. */
const dateLine = ({ date, older }: Change): string =>
  [
    date === undefined ? "" : `Changed on ${dateText(date)}.`,
    older === undefined ? "" : `Compared with baseline ${older.baseline}.`,
  ]
    .filter((x) => x !== "")
    .join(" ");

const noneLine = ({ hasFailed }: Change): string =>
  hasFailed ? "The text from before could not be read." : "No baseline has the text from before.";

/** What changed, old against new; the date alone where no baseline has the old wording. */
function changeOf(e: Doer, item: Item, isFirst: boolean): Child {
  const [problem] = item.problems;
  const change = knownChange(problem);
  const parts = change?.older === undefined ? [] : wordingDifference(change.older.difference);
  const dated = change === undefined ? "" : dateLine(change);
  const key = stateKey(e, item);
  const isNone = change !== undefined && parts.length === 0;
  if (isNone && folds.get(key) !== true) {
    return change.date === undefined ? null : h("p", { class: "since" }, dated);
  }
  const fold = h(
    "details",
    {
      class: "see",
      "data-open-key": `todo:${item.key}`,
      open: change !== undefined && (folds.get(key) ?? isFirst),
    },
    h("summary", { "data-ctl": `todo-see ${item.key}` }, "See what changed"),
    h(
      "div",
      { class: "diff" },
      parts,
      h(
        "p",
        { class: "since" },
        change === undefined ? "Reading…" : isNone ? `${dated} ${noneLine(change)}`.trim() : dated,
      ),
    ),
  );
  fold.addEventListener("toggle", () => {
    folds.set(key, fold.open);
    // Read after the line was drawn, or to be read now.
    if (fold.open && change === undefined) {
      void (knownChange(problem) === undefined ? readChange(problem) : Promise.resolve()).then(() => {
        redrawLines();
      });
    }
  });
  return fold;
}

/** What is up, in one sentence; a link names the element that changed and leads to it. */
function titleOf(item: Item, title: string): Child {
  const [{ targetId, targetTitle, severity }] = item.problems;
  const target = el(targetId);
  const word = severity === "error" ? [h("span", { class: "sev" }, "Error:"), " "] : null;
  if (!isLinkItem(item)) {
    return [word, title];
  }
  const name =
    target === undefined ? (targetTitle ?? "") : [shownId(target), target.title ?? ""].join(" ").trim();
  const shown =
    target === undefined
      ? name
      : h(
          "a",
          { class: "link", href: leadingBack(hashOf("e", refOf(target)), parseHash(location.hash).hash) },
          name,
        );
  // "The need has changed" with its name after the type.
  const at = title.lastIndexOf(" has changed");
  return [word, title.slice(0, at), " “", shown, "”", title.slice(at)];
}

/** The line of `item`, the one with the number `n`. */
function lineOf(e: Doer, item: Item, n: number, options: Lines): HTMLElement {
  const isFirst = n === 1;
  const state = states.get(stateKey(e, item));
  const { title, what } = wordsOf(item, e.type, e.status);
  const heading = h("h3", null, titleOf(item, title));
  const isAsked = state !== undefined && item.code === CHANGED_SINCE_STATUS;
  // Several of one kind, and what the sentence leaves out, such as the criteria whose evidence is outdated.
  const isSeveral = item.problems.length > 1;
  const isMore = item.title === title ? isSeveral : hasMore(item);
  const question = `Set ${nameOf(e)} to ${statusName(store.mm, e.status)} again? It then holds for the text as it is now.`;
  const fits = options.isOnPage === true ? "Does the text above still fit?" : "Does it still fit?";
  return h(
    "li",
    { class: "do", "data-code": item.code, "data-severity": item.severity },
    h("span", { class: "n", "aria-hidden": "true" }, n),
    h(
      "div",
      null,
      heading,
      isAsked
        ? h("p", null, question)
        : what === undefined
          ? null
          : h("p", null, isLinkItem(item) ? `${what} ${fits}` : what),
      isMore
        ? h(
            "details",
            { class: "see", "data-open-key": `todo:${item.key}` },
            h(
              "summary",
              { "data-ctl": `todo-more ${item.key}` },
              isSeveral ? ["Show all ", h("b", null, item.problems.length)] : "Show details",
            ),
            h(
              "ul",
              { class: "diff" },
              item.problems.map((p) => h("li", null, readable(p))),
            ),
          )
        : null,
      isLinkItem(item) || item.code === CHANGED_SINCE_STATUS ? changeOf(e, item, isFirst) : null,
      state?.phase === "failed" ? problemBox(state.error) : null,
    ),
    h(
      "div",
      { class: "acts" },
      actsOf(e, item, heading.textContent, options, isFirst && options.isLeading !== false),
    ),
  );
}

/** From how many links on they can be marked as reviewed together. */
const MANY = 3;

/** The button that marks the links of all lines as reviewed; its refusal stands at the first of them. */
function allFit(e: Doer, items: readonly Item[], { done }: Lines): HTMLElement | null {
  const links = items.filter((x) => isLinkItem(x) && x.problems.some((p) => p.hintId !== undefined));
  const [first] = links;
  return first === undefined || links.length < MANY || e.readOnly === true
    ? null
    : button(`All ${String(links.length)} links still fit`, "todo-all", () => {
        run(stateKey(e, first), confirmLinks(links, done));
      });
}

/** "To do" of `e` from its `problems`, and below it what ReqSeq only notes; nothing without either. */
export function todoOf(
  e: Doer,
  problems: readonly Problem[] | undefined = [],
  given: Options = {},
): HTMLElement | null {
  const options = { ...given, done: given.done ?? writtenOn(parseHash(location.hash).hash) };
  const items = itemsOf(problems);
  const notes = problems.filter(isNote);
  if (items.length + notes.length === 0) {
    return null;
  }
  for (const [key, { phase }] of states) {
    if (phase === "written") {
      states.delete(key);
    }
  }
  const again = (): HTMLElement => {
    const box = h(
      "section",
      { class: "todo", "aria-label": "To do" },
      items.length === 0 ? null : sectBar("To do", items.length, allFit(e, items, options)),
      items.length === 0
        ? null
        : h(
            "ol",
            null,
            items.map((item, at) => lineOf(e, item, at + 1, options)),
          ),
      notes.map((p) => h("p", { class: "none note" }, readable(p))),
    );
    redraws.set(box, again);
    return box;
  };
  return again();
}

/** When the pointer was pressed last, by the clock of `performance.now()`. */
let pressedAt = 0;
document.addEventListener(
  "pointerdown",
  () => {
    pressedAt = performance.now();
  },
  { capture: true },
);

/** How long after the page was drawn the change of its first line still opens by itself. */
const OPENS_MS = 700;

/**
 * Reads the changes behind the lines of `e` once its page is drawn, so that opening it waits for no Git. The one of
 * the first line opens, unless it comes so late that a person can be about to press what it moves.
 */
export async function fillChanges(e: Doer, problems: readonly Problem[]): Promise<void> {
  if (store.byId.size > PAGE) {
    return;
  }
  const since = performance.now();
  const items = itemsOf(problems);
  for (const item of items.filter((x) => isLinkItem(x) || x.code === CHANGED_SINCE_STATUS)) {
    const [problem] = item.problems;
    if (!isToRead(problem)) {
      continue;
    }
    const isNew = knownChange(problem) === undefined;
    await readChange(problem);
    const key = stateKey(e, item);
    if (item !== items[0] || !isNew || folds.has(key)) {
      continue;
    }
    if (performance.now() - since < OPENS_MS && pressedAt < since) {
      redrawLines();
    } else {
      folds.set(key, false);
    }
  }
}
