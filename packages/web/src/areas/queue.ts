// The page of one queue (`#/q/<queue>`, `#/q/<queue>/<identifier or short ID>`): its elements in a list and beside it
// one of them whole, with the decisions the element page offers, so a person reads and decides one after the other. A
// status is set only after a confirmation in place that names the element and both statuses (D-030); then the next
// element of the queue is shown. The address names the element shown: without one a wide window goes to the first, and
// a narrow window, which shows the list or the element but not both, shows the list.
import "../css/queue.css";
import { elementPageDisplay, relationGroupLabel } from "@reqseq/core/displays";
import type { DataExportElement, Problem } from "@reqseq/core";
import type { Child } from "../dom.js";
import { explain } from "../api.js";
import { announce, h, icon } from "../dom.js";
import { tabHref } from "../element-tabs.js";
import { keepFocusOn } from "../focus.js";
import { REDRAW, errorBox, frame, prepareRail } from "../layout.js";
import { statusName } from "../meaning.js";
import { animateValues, swap } from "../motion.js";
import type { Queue, QueueRow } from "../queues.js";
import { rowsOf } from "../queues.js";
import type { Route } from "../router.js";
import { fromOf, hashOf, isCurrent, parseHash, redirect } from "../router.js";
import { leadingBack } from "../way-back.js";
import type { ElementPart } from "../store.js";
import { el, loadAfterWrite, refOf, shownId, store } from "../store.js";
import type { StatusTarget, Written } from "./changes.js";
import { decisions, flashBox, label, linksToReview, problemBox, setFlash, setStatuses } from "./changes.js";
import type { ElementCard } from "./element.js";
import { kickLine, writes } from "../element-head.js";
import { elementCard, incomingOf, targetOf } from "./element.js";

/** How many acceptance criteria are verified, as the tab with the evidence says it on the element's page. */
const criteriaVerified = (e: DataExportElement): Child => {
  const criteria = e.verification?.find((v) => v.view === store.view)?.criteria;
  return criteria === undefined
    ? null
    : h("span", null, `${String(criteria.verified)} of ${String(criteria.total)} criteria verified`);
};

/** Where the list and the element no longer fit beside each other; `queue.css` has the same width. */
const narrow = window.matchMedia("(max-width: 1000px)");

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

const hrefOf = (queue: Queue, row: QueueRow): string => hashOf("q", queue.key, refOfRow(row));

/** `href` with the way back to `route`. */
const via = (href: string, route: Route): string => leadingBack(href, route.hash);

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
  readonly rows: readonly QueueRow[];
  readonly box: HTMLElement;
  readonly links: ReadonlyMap<string, HTMLElement>;
  /** Where the list says what the last decision did. */
  readonly done: HTMLElement;
}

let drawnList: List | undefined;

/** The rows of each queue as they were when one of its elements was shown last: what followed an element that left. */
const orders = new Map<string, readonly QueueRow[]>();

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
    { href: hrefOf(queue, row), "data-id": row.id, class: "it" },
    h("span", { class: "id" }, shownId(e)),
    h("span", { class: "t" }, e?.title ?? row.id),
    h("span", null),
    row.meta === undefined || row.meta === "" ? null : h("span", { class: "m" }, row.meta),
  );
}

/** The list of `queue`: the one already drawn for this load of the store, else a new one. */
function listOf(queue: Queue, heading: "h1" | "h2"): List {
  const key = `${String(store.epoch)}|${queue.key}|${heading}`;
  if (drawnList?.key === key) {
    return drawnList;
  }
  const groups = queue.groups().filter((g) => g.rows.length > 0);
  const rows = groups.flatMap((g) => g.rows);
  const noId = rows.length > 0 && rows.every((r) => shownId(elementOf(r)) === "");
  const links = new Map(rows.map((row) => [row.id, rowLink(queue, row)]));
  const done = h("div", { class: "qdone" });
  const box = h(
    "section",
    { class: `list${noId ? " noid" : ""}`, "aria-labelledby": "list-h" },
    h("div", { class: "lh" }, h(heading, { id: "list-h" }, queue.title()), h("p", null, queue.sub())),
    done,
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
  drawnList = { key, rows, box, links, done };
  return drawnList;
}

/** Marks the row of the element shown and brings it into sight. */
function markRow(list: List, id: string | undefined): void {
  for (const link of list.box.querySelectorAll('.it[aria-current="true"]')) {
    link.removeAttribute("aria-current");
  }
  const link = id === undefined ? undefined : list.links.get(id);
  link?.setAttribute("aria-current", "true");
  link?.scrollIntoView({ block: "nearest", behavior: "instant" });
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
  const to = next === undefined ? hashOf("q", queue.key) : hrefOf(queue, next);
  setFlash(parseHash(to).hash, text, problems);
  if (parseHash(to).hash === route.hash) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    // The address of an element that is decided stays no step of the way back.
    location.replace(to);
  }
}

// ---------- The element beside the list ----------

/** The place of `row` in its queue. */
interface At {
  readonly queue: Queue;
  readonly rows: readonly QueueRow[];
  readonly row: QueueRow;
  readonly route: Route;
}

/** The buttons to the elements before and after, and where the element stands in the queue. */
function steps({ queue, rows, row }: At): HTMLElement[] {
  const at = rows.findIndex((r) => r.id === row.id);
  const step = (words: string, sign: string, to: number): HTMLButtonElement => {
    const target = rows[to];
    const button = h(
      "button",
      {
        type: "button",
        "data-ctl": words,
        "aria-label": words,
        title: words,
        disabled: target === undefined,
      },
      h("span", { "aria-hidden": "true" }, sign),
    );
    button.addEventListener("click", () => {
      if (target !== undefined) {
        const href = hrefOf(queue, target);
        // The button keeps the focus, so the queue is walked with one key; at the end the heading takes it.
        keepFocusOn(parseHash(href).hash, `[data-ctl="${words}"]`);
        announce(`${label(elementOf(target), target.id)}, ${String(to + 1)} of ${String(rows.length)}`);
        location.hash = href;
      }
    });
    return button;
  };
  return [
    h(
      "span",
      { class: "qsteps", role: "group", "aria-label": "Elements of this queue" },
      step("Previous", "‹", at - 1),
      step("Next", "›", at + 1),
    ),
    h("span", { class: "qpos" }, `${String(at + 1)} of ${String(rows.length)}`),
  ];
}

/** The question before a status is set, in place of the bar's buttons: it names the element and both statuses. */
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
}

/**
 * The question that is open. It is no part of the panel, which every change of the workspace draws again: the same
 * element gets the same question back, with a write that runs or its error (`putQuestion`).
 */
let asked: Question | undefined;

// A question is left with its page; one whose write runs is kept, so that its error is there on the way back.
window.addEventListener("hashchange", () => {
  if (asked !== undefined && asked.state !== "running" && !isCurrent(asked.at.route)) {
    asked = undefined;
  }
});

/** Puts the buttons of the bar back in place of the question, with the focus on the one that asked. */
function closeQuestion(question: Question, normal: HTMLElement, words: string): void {
  asked = undefined;
  question.box.replaceWith(normal);
  [...normal.querySelectorAll("button")].find((b) => b.textContent === words)?.focus();
}

/** Asks in place of `normal`, the buttons of the bar, whether the element gets the status of `target`. */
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
  const question: Question = { at, target, again, version, status, state: "open", box };
  const close = (): void => {
    if (question.state !== "running") {
      closeQuestion(question, replaced.get(box) ?? normal, words);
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
  replaced.set(box, normal);
  normal.replaceWith(box);
  cancel.focus();
}

/** The buttons of the bar that a question stands in place of, on the panel drawn last. */
const replaced = new WeakMap<HTMLElement, HTMLElement>();

/**
 * Puts the open question into the panel drawn anew for the same element, and returns what gives it its focus back
 * once the panel is on the page. A question the person has not answered yet falls away when the element itself
 * changed: it would be about a text the person has not read.
 */
function putQuestion(panel: HTMLElement, at: At, read: ElementCard | undefined): () => void {
  const normal = panel.querySelector<HTMLElement>(".qnormal");
  if (asked === undefined || normal === null || asked.at.row.id !== at.row.id || !isCurrent(asked.at.route)) {
    return () => undefined;
  }
  const status = el(at.row.id)?.status;
  const changed = status !== asked.status || (read !== undefined && read.element.version !== asked.version);
  if (changed && asked.state === "open") {
    asked = undefined;
    return () => undefined;
  }
  const { box } = asked;
  const focused = box.contains(document.activeElement) ? document.activeElement : null;
  asked.at = at;
  replaced.set(box, normal);
  normal.replaceWith(box);
  return () => {
    if (focused instanceof HTMLElement) {
      focused.focus();
    }
  };
}

/** Keeps the list of links whose review is being written, so that an error has its place. */
function keepReview(root: HTMLElement, panel: HTMLElement, id: string): void {
  const shown = root.querySelector(`.qpanel[data-row="${CSS.escape(id)}"] .qbody > .dsec`);
  if (shown !== null && shown.querySelector("button:disabled") !== null) {
    panel.querySelector(".qbody > .dsec")?.replaceWith(shown);
  }
}

/** The bar over the element: the way through the queue, the decisions on its status, and the ways to its pages. */
function barOf(at: At, read: ElementCard | undefined): HTMLElement {
  const { queue, rows, row, route } = at;
  const bar = h("div", { class: "qbar" });
  const e = el(row.id);
  const settledBy = queue.settledBy ?? "status";
  const version = read?.element.version;
  const done: Written = (text, problems) => {
    void decided(
      queue,
      rows,
      row,
      route,
      {
        said: (fresh) =>
          fresh ? `${nameOf(row)} is now ${statusName(store.mm, el(row.id)?.status)}.` : text,
        goOn: false,
      },
      problems,
    );
  };
  const buttons = decisions(read === undefined ? undefined : e, {
    again: read?.again === true,
    version,
    inPlace: {
      ask: (target) => {
        ask(at, target, version, normal);
      },
      done,
    },
  });
  if (settledBy !== "status") {
    for (const button of buttons) {
      button.classList.remove("primary");
    }
  }
  const link = (words: string, href: string, primary = false): HTMLElement =>
    h("a", { class: `btn sm${primary ? " primary" : ""}`, href }, words);
  const normal = h(
    "div",
    { class: "qnormal" },
    steps(at),
    h(
      "span",
      { class: "qacts" },
      buttons,
      e === undefined
        ? null
        : [
            settledBy === "evidence" ? link("Evidence", tabHref("evidence", e, route.hash), true) : null,
            writes(e, link("Edit", via(hashOf("e", refOf(e)), route), settledBy === "edit")),
            link("Open page", via(hashOf("e", refOf(e)), route)),
          ],
    ),
  );
  bar.append(h("a", { class: "back", href: hashOf("q", queue.key) }, icon.back(), queue.title()), normal);
  return bar;
}

/**
 * What ReqSeq reports in the queue about `row`. Where a status settles it, the card shows it among the problems of the
 * element; every other queue shows it above the element.
 */
const reported = (queue: Queue, row: QueueRow): readonly Problem[] =>
  (queue.settledBy ?? "status") === "status" ? [] : (row.problems ?? []);

/** Whether two problems of one element are the same; the hint of a link has more words in `hint.list`. */
const sameProblem = (a: Problem, b: Problem): boolean =>
  a.code === b.code && (a.hintId === undefined ? a.message === b.message : a.hintId === b.hintId);

/** Why the element is in the queue, in ReqSeq's words, with the button that marks its links as reviewed. */
function whyOf({ queue, rows, row, route }: At): Child {
  const problems = reported(queue, row);
  if (queue.settledBy === "links") {
    return linksToReview(problems, (text, notes) => {
      void decided(queue, rows, row, route, { said: () => text, goOn: false }, notes);
    });
  }
  if (problems.length > 0) {
    return h(
      "ul",
      { class: "problems" },
      problems.map((p) => h("li", { class: p.severity }, p.message)),
    );
  }
  return row.note === undefined ? null : h("ul", { class: "problems" }, h("li", null, row.note));
}

/** Links a group of relations shows at most; the page of the element has all. */
const RELATED = 5;

/** What the element points to and what points to it, one line per kind. */
async function relations(element: DataExportElement, route: Route): Promise<HTMLElement | null> {
  const incoming = await incomingOf(element.id).catch(() => []);
  const groups = [
    ...elementPageDisplay({ element, metamodel: store.mm }, { relations: "outgoing" }).relationGroups.map(
      (g) => ({
        name: g.label,
        count: g.relations.length,
        targets: g.relations.slice(0, RELATED).map(targetOf),
      }),
    ),
    ...incoming.map((g) => ({
      name: relationGroupLabel(
        { kind: g.link === "reference" ? undefined : g.kind, property: g.property === true, direction: "in" },
        store.mm,
      ),
      count: g.count,
      targets: g.elements
        .slice(0, RELATED)
        .map((n) => ({ href: hashOf("e", refOf(n)), shown: shownId(n), title: n.title })),
    })),
  ];
  return groups.length === 0
    ? null
    : h(
        "dl",
        { class: "qrels", "aria-label": "Relations" },
        groups.map((g) =>
          h(
            "div",
            null,
            h("dt", null, g.name),
            h(
              "dd",
              null,
              g.targets.map((t, at) => [
                at === 0 ? null : ", ",
                h("a", { class: "link", href: via(t.href, route) }, `${t.shown} ${t.title}`.trim()),
              ]),
              g.count > g.targets.length
                ? [
                    " and ",
                    h(
                      "a",
                      { class: "link", href: via(hashOf("e", refOf(element)), route) },
                      `${String(g.count - g.targets.length)} more`,
                    ),
                  ]
                : null,
            ),
          ),
        ),
      );
}

const panelBox = (row: string | null, bar: HTMLElement, ...body: Child[]): HTMLElement =>
  h("section", { class: "qpanel", "data-row": row }, bar, h("div", { class: "qbody" }, body));

/** A panel, and the element it shows, where it could be read. */
interface Panel {
  readonly box: HTMLElement;
  readonly at?: At;
  readonly read?: ElementCard;
}

/** The panel of `row`. */
async function panelOf(at: At, done: Child): Promise<Panel> {
  const { queue, row, route } = at;
  try {
    const told = reported(queue, row);
    const read = await elementCard(row.id, fromOf(...route.parts), (p) =>
      told.some((t) => sameProblem(t, p)),
    );
    return {
      box: panelBox(
        row.id,
        barOf(at, read),
        done,
        whyOf(at),
        kickLine(read.element, criteriaVerified(read.element)),
        h(
          "h1",
          { id: "el-title", "data-vt": refOf(read.element) },
          read.element.title || read.element.shortId,
        ),
        read.card,
        await relations(read.element, route),
      ),
      at,
      read,
    };
  } catch (error) {
    return {
      box: panelBox(
        row.id,
        barOf(at, undefined),
        done,
        h("h1", null, elementOf(row)?.title ?? row.id),
        whyOf(at),
        errorBox(error),
      ),
      at,
    };
  }
}

/** The panel for an address whose element is not in the queue, for example because its status was set meanwhile. */
function notHere(queue: Queue, rows: readonly QueueRow[], ref: string, route: Route): HTMLElement {
  const e = el(ref);
  const following = followingIn(orders.get(queue.key) ?? [], e?.id, rows);
  const go = following ?? rows[0];
  return panelBox(
    null,
    h(
      "div",
      { class: "qbar" },
      h("a", { class: "back", href: hashOf("q", queue.key) }, icon.back(), queue.title()),
      h(
        "span",
        { class: "qacts" },
        go === undefined
          ? null
          : h(
              "a",
              { class: "btn sm primary", href: hrefOf(queue, go) },
              following === undefined ? "First of this queue" : "Next in this queue",
            ),
        e === undefined
          ? null
          : h("a", { class: "btn sm", href: via(hashOf("e", refOf(e)), route) }, "Open page"),
      ),
    ),
    h("h1", null, "Not in this queue"),
    h("p", null, `${label(e, ref)} is not listed under “${queue.title()}” now.`),
  );
}

// ---------- The page ----------

/** The list alone: a narrow window, or a queue with nothing in it. */
async function listPage(root: HTMLElement, route: Route, queue: Queue, list: List): Promise<void> {
  list.done.replaceChildren(flashBox(route) ?? "");
  markRow(list, undefined);
  await swap(root, frame(queue.key, list.box, { wide: true }));
  document.title = `${queue.title()} · ReqSeq`;
  animateValues(root);
}

/** Puts the panel beside the list: a list that is on the page already is not drawn again. */
async function putPanel(root: HTMLElement, queue: Queue, list: List, panel: HTMLElement): Promise<void> {
  const shown = root.querySelector(".qpanel");
  if (shown !== null && root.contains(list.box)) {
    shown.replaceWith(panel);
    return;
  }
  // A list read again after a decision or a change keeps its place.
  const scroll = shown === null ? 0 : (root.querySelector(".lscroll")?.scrollTop ?? 0);
  await swap(root, frame(queue.key, [list.box, panel]));
  const lscroll = list.box.querySelector(".lscroll");
  if (lscroll !== null) {
    lscroll.scrollTop = scroll;
  }
  animateValues(root);
}

/** The list with the element `ref` beside it. */
async function elementPage(
  root: HTMLElement,
  route: Route,
  queue: Queue,
  list: List,
  ref: string,
): Promise<void> {
  const id = el(ref)?.id;
  const row = list.rows.find((r) => r.id === id || refOfRow(r) === ref);
  const done = flashBox(route);
  const panel: Panel =
    row === undefined
      ? { box: notHere(queue, list.rows, ref, route) }
      : await panelOf({ queue, rows: list.rows, row, route }, narrow.matches ? done : null);
  // A page that finishes after the person moved on, or after a newer reading was drawn, must not draw over it.
  if (!isCurrent(route) || drawnList !== list) {
    return;
  }
  list.done.replaceChildren(narrow.matches ? "" : (done ?? ""));
  if (row !== undefined) {
    orders.set(queue.key, list.rows);
    keepReview(root, panel.box, row.id);
  }
  const focus = panel.at === undefined ? undefined : putQuestion(panel.box, panel.at, panel.read);
  await putPanel(root, queue, list, panel.box);
  focus?.();
  markRow(list, row?.id);
  document.title = `${row === undefined ? queue.title() : label(elementOf(row), row.id)} · ReqSeq`;
  panel.read?.fill(route);
}

/** Draws the page of `queue` for `route`. */
export async function renderQueue(root: HTMLElement, route: Route, queue: Queue): Promise<void> {
  await ready();
  if (!isCurrent(route)) {
    return;
  }
  const ref = route.parts[2];
  const list = listOf(queue, ref === undefined ? "h1" : "h2");
  const [first] = list.rows;
  if (ref !== undefined) {
    await elementPage(root, route, queue, list, ref);
  } else if (first !== undefined && !narrow.matches) {
    await redirect(hrefOf(queue, first));
  } else {
    await listPage(root, route, queue, list);
  }
}

// A window that becomes wide while it shows a list alone gets the element beside it.
narrow.addEventListener("change", () => {
  const { parts } = parseHash(location.hash);
  if (parts[0] === "q" && parts[1] !== undefined && parts[1] !== "overview" && parts[2] === undefined) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
});
