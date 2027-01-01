// The page of one queue (`#/q/<queue>`): a list that stands beside its elements (`beside.ts`), so a person reads and
// decides one after the other. To the page of an element opened from it the queue adds why the element is in it, below
// the head, and the decisions in place: a status is set only after a confirmation that names the element and both
// statuses (D-030); then the next element of the queue is shown. A wide window goes on from the queue to its first
// element, a narrow window, which shows the list or the element but not both, shows the list.
import "../css/queue.css";
import type { Problem } from "@reqseq/core";
import type { Child } from "../dom.js";
import type { AddToPage, ListPane, Opened } from "../beside.js";
import { addListPane, narrow } from "../beside.js";
import { explain } from "../api.js";
import { announce, h } from "../dom.js";
import { hasTab, tabHref } from "../element-tabs.js";
import { REDRAW, frame, prepareRail } from "../layout.js";
import { rowBar } from "../marks.js";
import { statusName } from "../meaning.js";
import { animateValues, swap } from "../motion.js";
import type { Queue, QueueRow } from "../queues.js";
import { queueOf, rowsOf } from "../queues.js";
import type { Route } from "../router.js";
import { fromOf, hashOf, isCurrent, parseHash, redirect } from "../router.js";
import type { ElementPart } from "../store.js";
import { el, loadAfterWrite, refOf, shownId, store, verificationOf } from "../store.js";
import type { StatusTarget, Written } from "./changes.js";
import { problemLines } from "./element.js";
import { flashBox, label, linksToReview, problemBox, setFlash, setStatuses } from "./changes.js";

type Shown = Pick<ElementPart, "identifier" | "shortId" | "title">;

const elementOf = (row: QueueRow): Shown | undefined => el(row.id) ?? row.fallback;

/** How the address names the element of `row`. */
const refOfRow = (row: QueueRow): string => {
  const e = elementOf(row);
  return e === undefined ? row.id : refOf(e);
};

/** The element of `row` in a sentence: its ID, or its title where it has none. */
const nameOf = (row: QueueRow): string => {
  const e = elementOf(row);
  const id = shownId(e);
  return id === "" ? `“${e?.title ?? row.id}”` : id;
};

/** The page of the element of `row` beside its queue: the page `tab` where it has that one, else the element page. */
const hrefOf = (queue: Queue, row: QueueRow, tab = "e"): string => {
  const e = elementOf(row);
  return tabHref(
    e !== undefined && hasTab(tab, el(row.id)?.type) ? tab : "e",
    e ?? { shortId: refOfRow(row) },
    fromOf("q", queue.key),
  );
};

/**
 * Reads what the queues and the rail show, for the store as it is when this returns: a store that was loaded again
 * meanwhile has newer elements than what was read, so it is read again.
 */
async function ready(): Promise<void> {
  let epoch: number;
  do {
    epoch = store.epoch;
    await prepareRail();
  } while (epoch !== store.epoch);
}

// ---------- The list ----------

/** The list of a queue as it was drawn; it stays on the page while the person goes from element to element. */
interface List {
  readonly key: string;
  readonly queue: Queue;
  readonly rows: readonly QueueRow[];
  readonly box: HTMLElement;
  readonly links: ReadonlyMap<string, HTMLElement>;
}

let drawnList: List | undefined;

/** The first of `now` that came after the element `id` in `order`. */
function followingIn(
  order: readonly QueueRow[],
  id: string | undefined,
  now: readonly QueueRow[],
): QueueRow | undefined {
  const at = order.findIndex((r) => r.id === id);
  const left = new Map(now.map((r) => [r.id, r]));
  const next = at === -1 ? undefined : order.slice(at + 1).find((r) => left.has(r.id));
  return next === undefined ? undefined : left.get(next.id);
}

function rowLink(queue: Queue, row: QueueRow): HTMLElement {
  const e = elementOf(row);
  return h(
    "a",
    { href: hrefOf(queue, row), "data-id": row.id, class: "it row" },
    h("span", { class: "id" }, shownId(e)),
    h("span", { class: "t" }, e?.title ?? row.id),
    row.meta === undefined || row.meta === "" ? null : h("span", { class: "m" }, row.meta),
    rowBar(verificationOf(row.id)?.status),
  );
}

/** The list of `queue`: the one already drawn for this load of the store, else a new one. */
function listOf(queue: Queue, heading: "h1" | "h2" = "h2"): List {
  const key = `${String(store.epoch)}|${queue.key}|${heading}`;
  if (drawnList?.key === key) {
    return drawnList;
  }
  const groups = queue.groups().filter((g) => g.rows.length > 0);
  const rows = groups.flatMap((g) => g.rows);
  const noId = rows.length > 0 && rows.every((r) => shownId(elementOf(r)) === "");
  const links = new Map(rows.map((row) => [row.id, rowLink(queue, row)]));
  const box = h(
    "section",
    { class: `list${noId ? " noid" : ""}`, "aria-labelledby": "list-h" },
    h("div", { class: "lh" }, h(heading, { id: "list-h" }, queue.title()), h("p", null, queue.sub())),
    h(
      "div",
      { class: "lscroll" },
      rows.length === 0
        ? h("div", { class: "empty" }, h("strong", null, queue.empty?.() ?? "Nothing here right now."))
        : null,
      groups.map((g) => [
        g.title === null ? null : h("h2", { class: "group" }, g.title, h("b", null, g.rows.length)),
        h(
          "div",
          { role: "list" },
          g.rows.map((row) => h("div", { role: "listitem" }, links.get(row.id))),
        ),
      ]),
    ),
  );
  drawnList = { key, queue, rows, box: h("div", { class: "lv" }, box), links };
  return drawnList;
}

// ---------- After a decision ----------

/**
 * After a decision on `row` was written: reads the workspace again and shows the next element of the queue, or, unless
 * `goOn`, the same one while it is still in the queue. `said` says what was done, once the workspace was read again.
 */
async function decided(
  queue: Queue,
  rows: readonly QueueRow[],
  row: QueueRow,
  route: Route,
  written: { readonly said: (read: boolean) => string; readonly goOn: boolean },
  problems: Parameters<Written>[1] = [],
): Promise<void> {
  const read = await loadAfterWrite()
    .then(ready)
    .then(
      () => true,
      () => false,
    );
  const said = written.said(read);
  if (!isCurrent(route)) {
    // The person moved on: the page shown is drawn again with what was written, and stays as the person left it.
    announce(said);
    window.dispatchEvent(new Event(REDRAW));
    return;
  }
  const now = rowsOf(queue);
  const same = now.find((r) => r.id === row.id);
  const next =
    same !== undefined && !written.goOn ? same : (followingIn(rows, row.id, now) ?? same ?? now.at(-1));
  const text = `${said}${next === undefined || next.id === row.id ? "" : ` Next: ${nameOf(next)}.`}`;
  announce(text);
  const to = next === undefined ? hashOf("q", queue.key) : hrefOf(queue, next, route.parts[0]);
  setFlash(parseHash(to).hash, text, problems);
  if (parseHash(to).hash === route.hash) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    // The address of an element that is decided stays no step of the way back.
    location.replace(to);
  }
}

// ---------- What a queue adds to the page of its elements ----------

/** The place of `row` in its queue. */
interface At {
  readonly queue: Queue;
  readonly rows: readonly QueueRow[];
  readonly row: QueueRow;
  readonly route: Route;
}

/** The question before a status is set, in place of the buttons of the top bar: it names the element and both statuses. */
interface Question {
  /** Where the element stands as it was drawn last. */
  at: At;
  readonly target: StatusTarget;
  /** Whether the element has the status already, so it is set for the current version. */
  readonly again: boolean;
  /** The version and the status the element had when the person was asked. */
  readonly version: string | undefined;
  readonly status: string | undefined;
  state: "open" | "running" | "failed";
  readonly box: HTMLElement;
  /** The buttons it stands in place of, on the page drawn last. */
  normal: HTMLElement;
  /** What had the focus in it before the page was drawn again. */
  focused?: HTMLElement | undefined;
}

/**
 * The question that is open. It is no part of the page, which every change of the workspace draws again: the same
 * element gets the same question back, with a write that runs or its error (`putQuestion`).
 */
let asked: Question | undefined;

// A question is left with its page; one whose write runs is kept, so that its error is there on the way back.
window.addEventListener("hashchange", () => {
  if (asked !== undefined && asked.state !== "running" && !isCurrent(asked.at.route)) {
    asked = undefined;
  }
});

/** Puts the buttons back in place of the question, with the focus on the one that asked. */
function closeQuestion({ box, normal }: Question, words: string): void {
  asked = undefined;
  box.replaceWith(normal);
  [...normal.querySelectorAll("button")].find((b) => b.textContent === words)?.focus();
}

/** Asks in place of `normal`, the buttons of the top bar, whether the element gets the status of `target`. */
function ask(at: At, target: StatusTarget, version: string | undefined, normal: HTMLElement): void {
  const mm = store.mm;
  const { row } = at;
  const status = el(row.id)?.status;
  const again = status === target.status;
  const words = again ? "Approve again" : "Approve";
  const to = h("b", null, statusName(mm, target.status));
  const id = "q-ask";
  const cancel = h("button", { class: "btn sm", type: "button", "aria-describedby": id }, "Cancel");
  const confirm = h(
    "button",
    { class: "btn sm primary", type: "button", "aria-describedby": id },
    `${words}${at.rows.length > 1 ? " and go on" : ""}`,
  );
  const failed = h("div", { class: "qfailed" });
  const box = h(
    "div",
    { class: "qask", role: "group", "aria-labelledby": id },
    h(
      "p",
      { id },
      "Set ",
      h("b", null, nameOf(row)),
      again
        ? [" to ", to, " again? ReqSeq records ", version ?? "the current version", " as the status version."]
        : [status === undefined ? "" : ` from ${statusName(mm, status)}`, " to ", to, "?"],
    ),
    h("span", { class: "qacts" }, cancel, confirm),
    failed,
  );
  const question: Question = { at, target, again, version, status, state: "open", box, normal };
  const close = (): void => {
    if (question.state !== "running") {
      closeQuestion(question, words);
    }
  };
  cancel.addEventListener("click", close);
  box.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      close();
    }
  });
  confirm.addEventListener("click", () => {
    if (question.state === "running") {
      return;
    }
    question.state = "running";
    confirm.setAttribute("aria-busy", "true");
    failed.replaceChildren();
    setStatuses([target]).then(
      (problems) => {
        if (asked === question) {
          asked = undefined;
        }
        const { queue, rows, route } = question.at;
        const name = nameOf(row);
        const said = again
          ? `${name} is set to ${statusName(mm, target.status)} again.`
          : `${name} is now ${statusName(mm, target.status)}.`;
        return decided(queue, rows, row, route, { said: () => said, goOn: true }, problems);
      },
      (error: unknown) => {
        question.state = "failed";
        confirm.removeAttribute("aria-busy");
        failed.replaceChildren(problemBox(error));
        if (!box.isConnected) {
          announce(`The status of ${nameOf(row)} was not set. ${explain(error).what}`);
        }
      },
    );
  });
  asked = question;
  normal.replaceWith(box);
  cancel.focus();
}

/**
 * What stands at the place of `normal`, the buttons of the top bar, on the page drawn anew: the question that is open
 * for the same element, else the buttons. A question the person has not answered yet falls away when the element itself
 * changed: it would be about a text the person has not read.
 */
function putQuestion(at: At, version: string | undefined, normal: HTMLElement): HTMLElement {
  if (asked?.at.row.id !== at.row.id || !isCurrent(asked.at.route)) {
    return normal;
  }
  if (asked.state === "open" && (el(at.row.id)?.status !== asked.status || version !== asked.version)) {
    asked = undefined;
    return normal;
  }
  const { activeElement } = document;
  asked.focused =
    activeElement instanceof HTMLElement && asked.box.contains(activeElement) ? activeElement : undefined;
  asked.at = at;
  asked.normal = normal;
  return asked.box;
}

/** Gives the question on the page drawn anew the focus it had. */
function refocus(): void {
  asked?.focused?.focus();
}

/**
 * What ReqSeq reports in the queue about `row`. Where a status settles it, the element page shows it among the problems
 * of the element; every other queue shows it below the head.
 */
const reported = (queue: Queue, row: QueueRow): readonly Problem[] =>
  (queue.settledBy ?? "status") === "status" ? [] : (row.problems ?? []);

/** Whether two problems of one element are the same; the hint of a link has more words in `hint.list`. */
const sameProblem = (a: Problem, b: Problem): boolean =>
  a.code === b.code && (a.hintId === undefined ? a.message === b.message : a.hintId === b.hintId);

const NEXT = "Next in this queue";

/** The link below why an element is in the queue: to its evidence where that settles it, or to the next element. */
function wayOn({ queue, rows, row, route }: At, isAlone: boolean): HTMLElement | null {
  // The top bar walks from an element ReqSeq could read; from any other the way on is here.
  const next = isAlone && el(row.id) === undefined ? rows[rows.indexOf(row) + 1] : undefined;
  return next !== undefined
    ? h("a", { class: "btn sm", href: hrefOf(queue, next) }, NEXT)
    : queue.settledBy === "evidence" && route.parts[0] !== "evidence"
      ? h("a", { class: "btn sm primary", href: hrefOf(queue, row, "evidence") }, "Show its evidence")
      : null;
}

/** Why the element is in the queue, in plain words or ReqSeq's, with what settles it: its evidence, or its links marked as reviewed. */
function whyOf(at: At, isAlone: boolean): Child {
  const { queue, rows, row, route } = at;
  const problems = isAlone ? (row.problems ?? []) : reported(queue, row);
  if (queue.settledBy === "links" && !isAlone) {
    // The links whose review is being written stay, so that an error has its place.
    const running = document.querySelector(`.qwhy[data-row="${CSS.escape(row.id)}"] > .dsec`);
    if (running?.querySelector("button:disabled")) {
      return running;
    }
    return linksToReview(problems, (text, notes) => {
      void decided(queue, rows, row, route, { said: () => text, goOn: false }, notes);
    });
  }
  const said =
    problems.length > 0
      ? h("div", { class: "probs" }, problemLines(problems))
      : row.note === undefined
        ? null
        : h("p", null, row.note);
  const go = wayOn(at, isAlone);
  return said === null && go === null ? null : [said, go];
}

/** The rows of each queue as they were when one of its elements was shown last: what followed an element that left. */
const orders = new Map<string, readonly QueueRow[]>();

/** What the page of an element says that is not in the queue it was opened from, for example because its status was set. */
function notHere(queue: Queue, rows: readonly QueueRow[], e: Opened, route: Route): Child {
  const following = followingIn(orders.get(queue.key) ?? [], e.id, rows);
  const go = following ?? rows[0];
  return [
    h("p", null, `${label(el(e.id), e.id)} is not listed under “${queue.title()}” now.`),
    go === undefined
      ? null
      : h(
          "a",
          { class: "btn sm primary", href: hrefOf(queue, go, route.parts[0]) },
          following === undefined ? "First of this queue" : NEXT,
        ),
  ];
}

const whyBox = (id: string, ...content: Child[]): HTMLElement =>
  h("div", { class: "qwhy", "data-row": id }, content);

/** What the queue `list` adds to the page `route` of the element `e`. */
const addToPage: AddToPage = (list, route, e) => {
  const queue = queueOf(list.parts[1] ?? "");
  if (queue === undefined) {
    return undefined;
  }
  // Not read anew: the page and the list beside it say the same.
  if (drawnList?.queue.key !== queue.key) {
    return undefined;
  }
  const { rows } = drawnList;
  const row = rows.find((r) => r.id === e.id || refOfRow(r) === e.id);
  if (row === undefined) {
    return { note: () => whyBox(e.id, notHere(queue, rows, e, route)) };
  }
  const at: At = { queue, rows, row, route };
  let normal: HTMLElement | undefined;
  return {
    title: elementOf(row)?.title,
    note: (isAlone = false) => {
      const why = whyOf(at, isAlone);
      return why === null ? null : whyBox(e.id, why);
    },
    isTold: (problem) => reported(queue, row).some((p) => sameProblem(p, problem)),
    settledBy: queue.settledBy ?? "status",
    putActs: (acts) => {
      normal = acts;
      return putQuestion(at, e.version, acts);
    },
    inPlace: {
      ask: (target) => {
        if (normal !== undefined) {
          ask(at, target, e.version, normal);
        }
      },
      done: (text, problems) => {
        const said = (isRead: boolean): string =>
          isRead ? `${nameOf(row)} is now ${statusName(store.mm, el(row.id)?.status)}.` : text;
        void decided(queue, rows, row, route, { said, goOn: false }, problems);
      },
    },
  };
};

// ---------- The page ----------

/** The list of the queue of `route` beside the element `shown`. */
async function readPane(route: Route, shown: ElementPart | undefined): Promise<ListPane | undefined> {
  // The overview shows the heads of all queues.
  const queue = queueOf(route.parts[1] ?? "");
  if (queue === undefined) {
    return undefined;
  }
  try {
    await ready();
  } catch (error) {
    drawnList = undefined;
    throw error;
  }
  const { rows, box, links } = listOf(queue);
  return {
    current: queue.key,
    box,
    rowsOf: (id) => {
      const link = links.get(rows.find((r) => r.id === id || refOfRow(r) === id)?.id ?? "");
      return link === undefined ? [] : [link];
    },
    order: () => rows.map((r) => r.id),
    shown: () => {
      if (rows.some((r) => r.id === shown?.id)) {
        orders.set(queue.key, rows);
      }
      refocus();
    },
  };
}

/** Draws the page of `queue` for `route`: the list alone in a narrow window, or of a queue with nothing in it. */
export async function renderQueue(root: HTMLElement, route: Route, queue: Queue): Promise<void> {
  await ready();
  if (!isCurrent(route)) {
    return;
  }
  const { rows, box } = listOf(queue, "h1");
  const [first] = rows;
  if (first !== undefined && !narrow.matches) {
    await redirect(hrefOf(queue, first));
    return;
  }
  await swap(root, frame(queue.key, h("div", { class: "lv" }, flashBox(route), box), { wide: true }));
  document.title = `${queue.title()} · ReqSeq`;
  animateValues(root);
}

// A window that becomes wide while it shows a list alone gets the element beside it.
narrow.addEventListener("change", () => {
  const { parts } = parseHash(location.hash);
  if (parts[0] === "q" && queueOf(parts[1] ?? "") !== undefined) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
});

addListPane("q", readPane, addToPage);
