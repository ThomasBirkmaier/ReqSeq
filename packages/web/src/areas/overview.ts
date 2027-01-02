// The overview (`#/q/overview`): what needs a look or a decision, as ReqSeq reports it. It lists the head of each
// queue next to the verification degree of the workspace, the packages with something open and the changes since the
// newest baseline; a row opens the element page. The page of one queue (`#/q/<queue>`) is in `queue.ts`.
import "../css/overview.css";
import type { DataExportVerificationDegree } from "@reqseq/core";
import type { InputOf } from "../api.js";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import { h } from "../dom.js";
import { addRailSection, frame, prepareRail } from "../layout.js";
import { VERIFICATION, rowBar } from "../marks.js";
import {
  initialStatus,
  isInitial,
  isInvalid,
  packageWord,
  propKey,
  reqWords,
  statusName,
  typeDef,
  typesWith,
  typeName,
} from "../meaning.js";
import { dateText } from "../dates.js";
import { animateValues, swap } from "../motion.js";
import type { Newest } from "./changes.js";
import { newestChanges } from "./changes.js";
import { renderQueue } from "./queue.js";
import { firstSteps, isStarting, startPage } from "./start.js";
import { unreadLinks } from "./unread-results.js";
import type { QueueRow } from "../queues.js";
import { allQueues, countOf, degreeOf, isRead, queueData, queueOf, rowsOf } from "../queues.js";
import type { Route } from "../router.js";
import { HOME, addRoute, hashOf, isCurrent, fromOf } from "../router.js";
import {
  el,
  hasVariants,
  refOf,
  shownId,
  store,
  variantName,
  verificationOf,
  viewSelection,
} from "../store.js";
import { leadingBack } from "../way-back.js";

const OVERVIEW = "overview";

/** Where a row leads: the element page beside the queue `from`. */
const rowHref = (row: QueueRow, from: string): string => {
  const e = el(row.id) ?? row.fallback;
  return leadingBack(hashOf("e", e === undefined ? row.id : refOf(e)), fromOf("q", from));
};

const item = (row: QueueRow, from: string, withType: boolean): HTMLElement => {
  const e = el(row.id);
  const shown = e ?? row.fallback;
  const label = shown === undefined ? row.id : refOf(shown);
  return h(
    "div",
    { role: "listitem" },
    h(
      "a",
      { href: rowHref(row, from), "data-id": row.id, class: "it row" },
      h("span", { class: "id" }, shownId(shown)),
      h("span", { class: "t", "data-vt": label }, shown?.title ?? row.id),
      withType
        ? h("span", { class: "m" }, [typeName(store.mm, e?.type), " ", row.meta])
        : row.meta === undefined || row.meta === ""
          ? null
          : h("span", { class: "m" }, row.meta),
      rowBar(verificationOf(row.id)?.status),
    ),
  );
};

const listHead = (title: string, sub: string, extra?: Child): HTMLElement =>
  h("div", { class: "lh" }, h("h1", { id: "list-h" }, title), sub === "" ? null : h("p", null, sub), extra);

const empty = (text: string): HTMLElement => h("div", { class: "empty" }, h("strong", null, text));

/** Whether `rows` are elements of several types, so that each says which it is. */
const hasTypes = (rows: readonly QueueRow[]): boolean => new Set(rows.map(({ id }) => el(id)?.type)).size > 1;

/** The list of the overview: the head of each queue with something in it. */
function overviewList(degree: DataExportVerificationDegree, changes: Newest): HTMLElement {
  const groups = allQueues()
    .map((queue) => ({ queue, rows: rowsOf(queue) }))
    .filter(({ rows }) => rows.length > 0);
  const noId = groups.every(({ rows }) => rows.every((r) => shownId(el(r.id) ?? r.fallback) === ""));
  return h(
    "section",
    { class: `list${noId ? " noid" : ""}`, "aria-labelledby": "list-h" },
    listHead(
      "Overview",
      "What needs a look or a decision.",
      h(
        "p",
        { class: "ov-mini" },
        isStarting() ? null : verifiedSentence(degree),
        changes.count === undefined || changes.name === undefined
          ? null
          : [
              " ",
              h(
                "a",
                { href: hashOf("c") },
                `${String(changes.count)} ${changes.count === 1 ? "change" : "changes"} since ${changes.name}.`,
              ),
            ],
      ),
    ),
    h(
      "div",
      { class: "lscroll" },
      // Where the panel is hidden, its steps stand here.
      isStarting() ? h("div", { class: "ov-steps" }, firstSteps()) : null,
      groups.length === 0 ? empty("Nothing needs a look or a decision.") : null,
      groups.map(({ queue, rows }) => [
        h(
          "h2",
          { class: "group" },
          h("a", { href: hashOf("q", queue.key) }, queue.title()),
          h("b", null, rows.length),
        ),
        h(
          "div",
          { role: "list" },
          rows.slice(0, queue.head ?? 3).map((r) => item(r, queue.key, hasTypes(rows))),
        ),
        rows.length > (queue.head ?? 3)
          ? h("a", { class: "more", href: hashOf("q", queue.key) }, `Show all ${String(rows.length)}`)
          : null,
      ]),
    ),
  );
}

const verifiedSentence = (d: DataExportVerificationDegree): string =>
  `${String(d.counts.verified + d.counts.indirect)} of ${String(d.total)} ${reqWords(store.mm)} are verified.`;

interface PackageDegree {
  /** `null` for the requirements in no package. */
  readonly id: string | null;
  readonly title: string;
  readonly degree: DataExportVerificationDegree;
}

let packageDegrees:
  { readonly epoch: number; readonly view: string; readonly rows: readonly PackageDegree[] } | undefined;

/**
 * The verification degree of each package, as ReqSeq gives it per package: of a retired one only while it holds
 * something open. Requirements in no package stand in a row of their own, so nothing open is left out.
 */
async function packagesDegree(): Promise<readonly PackageDegree[]> {
  if (packageDegrees?.epoch === store.epoch && packageDegrees.view === store.view) {
    return packageDegrees.rows;
  }
  const packages = [...store.byId.values()].filter((e) =>
    typesWith(store.mm, "package").includes(e.type ?? ""),
  );
  const property = propKey(store.mm, "packages");
  const degree = async (
    selection: NonNullable<InputOf<"evidence.degree">["selection"]>,
  ): Promise<DataExportVerificationDegree> =>
    (await call("evidence.degree", { selection: { ...selection, ...viewSelection() } })).degree;
  const rows = await Promise.all([
    ...packages.map(async (p) => ({
      id: p.id,
      title: p.title ?? p.shortId,
      retired: isInvalid(store.mm, p.status),
      degree: await degree({ package: p.id }),
    })),
    ...(packages.length === 0 || property === undefined
      ? []
      : [
          (async () => ({
            id: null,
            title: `Without a ${packageWord(store.mm).toLowerCase()}`,
            retired: false,
            degree: await degree({ where: { property, op: "unfilled" } }),
          }))(),
        ]),
  ]);
  const shown = rows.filter((r) => r.degree.total > 0 && (!r.retired || openOf(r.degree) > 0));
  packageDegrees = { epoch: store.epoch, view: store.view, rows: shown };
  return shown;
}

const SEGMENTS = [
  ["verified", "var(--ok)"],
  ["indirect", "var(--ok-soft)"],
  ["outdated", "var(--warn-mark)"],
  ["failed", "var(--bad-mark)"],
  ["open", "var(--open-mark)"],
] as const;

const segmentWord = (status: string): string =>
  status === "indirect" ? "verified through children" : (VERIFICATION[status] ?? status).toLowerCase();

const swatch = (colour: string, cls: string): HTMLElement => {
  const i = h("i", { class: cls, "aria-hidden": "true" });
  i.style.setProperty("background", colour);
  return i;
};

/** What the degree counts neither as verified nor as verified through children. */
const OPEN = ["failed", "outdated", "open"] as const;
const openOf = (d: DataExportVerificationDegree): number =>
  OPEN.reduce((sum, status) => sum + d.counts[status], 0);

/**
 * The list of the requirements the degree counts with one of `verification`, in the whole workspace, in one package
 * or in none (`null`): it leaves the retired ones out.
 */
export function verificationList(verification: readonly string[], packageId?: string | null): string {
  const types = typesWith(store.mm, "requirement");
  const only = types.length === 1 ? types[0] : undefined;
  const statuses = new Set(types.flatMap((type) => typeDef(store.mm, type)?.statuses ?? []));
  const inPackage = typeof packageId === "string";
  const byType = !inPackage && only !== undefined;
  const params = new URLSearchParams([
    ...(byType ? [] : types.map((key) => ["type", key])),
    ...[...statuses].filter((key) => !isInvalid(store.mm, key)).map((key) => ["status", key]),
    ...verification.map((status) => ["verification", status]),
    // As the facet "No value" of the list.
    ...(packageId === null ? [[`p.${propKey(store.mm, "packages") ?? ""}`, "null"]] : []),
  ]);
  const list = inPackage
    ? hashOf("l", "package", packageId)
    : byType
      ? hashOf("l", "type", only)
      : hashOf("l", "all");
  return `${list}?${params.toString()}`;
}

/** Whether the `open` requirements all have the status new elements get: then nothing settled is missing evidence. */
function onlyInitialOpen(open: number): boolean {
  const types = typesWith(store.mm, "requirement");
  const left = [...store.byId.values()].filter(
    (e) =>
      types.includes(e.type ?? "") &&
      !isInvalid(store.mm, e.status) &&
      (OPEN as readonly string[]).includes(verificationOf(e.id)?.status ?? ""),
  );
  return left.length === open && left.every((e) => isInitial(store.mm, e.status));
}

/** The verification degree as a sentence and a bar, and what the bar shows besides the verified ones. */
function degreePart(degree: DataExportVerificationDegree): Child {
  const c = degree.counts;
  const segments = SEGMENTS.map(([status, colour]) => ({ status, colour, n: c[status] })).filter(
    (x) => x.n > 0,
  );
  const open = openOf(degree);
  return [
    h(
      "h2",
      { class: "headline" },
      h("span", { "data-num": "deg:v" }, c.verified + c.indirect),
      " of ",
      h("span", { "data-num": "deg:t" }, degree.total),
      ` ${reqWords(store.mm)} are verified.`,
    ),
    h(
      "div",
      {
        class: "bar",
        role: "img",
        "aria-label": segments.map((x) => `${String(x.n)} ${segmentWord(x.status)}`).join(", "),
      },
      segments.map((x) => {
        const i = swatch(x.colour, "");
        i.dataset["bar"] = `deg:${x.status}`;
        i.dataset["prop"] = "flex-grow";
        i.style.setProperty("flex-grow", String(x.n));
        return i;
      }),
    ),
    h(
      "p",
      { class: "legend" },
      segments
        .filter((x) => x.status !== "verified")
        .map((x) =>
          h(
            "a",
            { href: verificationList([x.status]) },
            swatch(x.colour, ""),
            h("b", { "data-num": `leg:${x.status}` }, x.n),
            segmentWord(x.status),
          ),
        ),
      open > 0 && onlyInitialOpen(open)
        ? h(
            "span",
            null,
            `${open === 1 ? "The open one is" : `The ${String(open)} open ones are`} still ${statusName(store.mm, initialStatus(store.mm))}.`,
          )
        : null,
    ),
    hasVariants() && store.view !== "core"
      ? h("p", { class: "note" }, `Counted for ${variantName(store.view)}.`)
      : null,
  ];
}

/** The packages with something open, most open first, each a link to exactly these elements. */
function openPart(packages: readonly PackageDegree[], degree: DataExportVerificationDegree): Child {
  if (packages.length === 0) {
    return null;
  }
  const rows = packages
    .map((p) => ({ ...p, open: openOf(p.degree), total: p.degree.total }))
    .sort((a, b) => b.open - a.open || b.open / b.total - a.open / a.total || a.title.localeCompare(b.title));
  const open = rows.filter((p) => p.open > 0);
  const complete = rows
    .filter((p) => p.open === 0 && p.id !== null)
    .sort((a, b) => a.title.localeCompare(b.title));
  const all = openOf(degree);
  const word = packageWord(store.mm).toLowerCase();
  return h(
    "section",
    { class: "ov-open", "aria-labelledby": "open-h" },
    h("h3", { id: "open-h" }, all === 0 ? `Verified, by ${word}` : "Where something is open"),
    open.length === 0
      ? all === 0
        ? null
        : h(
            "p",
            { class: "note" },
            h("a", { href: verificationList(OPEN) }, `${String(all)} open`),
            `, in no ${word}.`,
          )
      : h(
          "ul",
          null,
          open.map((p) => {
            const fill = h("i", { "data-bar": `pk:${p.id ?? "none"}` });
            fill.style.setProperty("width", `${(((p.total - p.open) / p.total) * 100).toFixed(1)}%`);
            return h(
              "li",
              null,
              h(
                "a",
                { href: verificationList(OPEN, p.id), "data-id": p.id ?? undefined },
                h("span", { class: "pn" }, p.title),
                h("span", { class: "pb", "aria-hidden": "true" }, fill),
                h(
                  "span",
                  { class: "pv num" },
                  h("span", { "data-num": `pko:${p.id ?? "none"}` }, p.open),
                  ` of ${String(p.total)} open`,
                ),
              ),
            );
          }),
        ),
    complete.length === 0
      ? null
      : h("p", { class: "note" }, `Complete: ${complete.map((p) => p.title).join(", ")}.`),
  );
}

/** What the comparison with the newest baseline leaves open: then "nothing has changed" would claim too much. */
const notCompared = (changes: Newest): string =>
  [
    changes.missing === undefined || changes.missing === 0
      ? ""
      : `${String(changes.missing)} of its elements ${changes.missing === 1 ? "was" : "were"} not found.`,
    changes.inaccessible === undefined || changes.inaccessible === 0
      ? ""
      : `${String(changes.inaccessible)} could not be compared, because their repository is not on this machine.`,
    changes.selectionKnown === false ? "It does not say whether elements were added or removed." : "",
  ]
    .filter((text) => text !== "")
    .join(" ");

/** One line on the changes since the newest baseline. */
function sincePart(changes: Newest): Child {
  if (changes.count === undefined || changes.name === undefined) {
    return null;
  }
  const when = changes.date === undefined ? "" : ` of ${dateText(changes.date)}`;
  const rest = notCompared(changes);
  return h(
    "section",
    { class: "ov-since", "aria-labelledby": "since-h" },
    h("h3", { id: "since-h" }, `Since baseline ${changes.name}`),
    h(
      "p",
      { class: "note" },
      changes.count === 0 && rest === ""
        ? [`Nothing has changed since the baseline${when}. `, h("a", { href: hashOf("c") }, "Compare")]
        : [
            h(
              "a",
              { href: hashOf("c") },
              h("span", { "data-num": "f:changes" }, changes.count),
              changes.count === 1 ? " change" : " changes",
            ),
            ` since the baseline${when}.`,
            rest === "" ? null : ` ${rest}`,
          ],
    ),
  );
}

/** The panel of the overview: how much is verified, where something is open, and what changed. */
const overviewPanel = (
  degree: DataExportVerificationDegree,
  packages: readonly PackageDegree[],
  changes: Newest,
): HTMLElement =>
  h(
    "div",
    { class: "ov" },
    isStarting()
      ? [h("h2", { class: "headline" }, "First steps"), firstSteps()]
      : [degreePart(degree), openPart(packages, degree)],
    sincePart(changes),
  );

async function render(root: HTMLElement, route: Route): Promise<void> {
  const key = route.parts[1] ?? OVERVIEW;
  if (key !== OVERVIEW) {
    const queue = queueOf(key);
    if (queue === undefined) {
      location.replace(`#${HOME}`);
      return;
    }
    await renderQueue(root, route, queue);
    return;
  }
  await prepareRail();
  const start = await startPage();
  if (start !== undefined) {
    if (isCurrent(route)) {
      root.replaceChildren(frame(OVERVIEW, start, { wide: true }));
      document.title = "Overview · ReqSeq";
    }
    return;
  }
  const degree = degreeOf();
  const [packages, changes] = await Promise.all([
    propKey(store.mm, "packages") === undefined ? [] : packagesDegree(),
    newestChanges(),
  ]);
  // A page that finishes after the person moved on must not draw over the new one.
  if (!isCurrent(route)) {
    return;
  }
  await swap(
    root,
    frame(OVERVIEW, [overviewList(degree, changes), overviewPanel(degree, packages, changes)]),
  );
  document.title = "Overview · ReqSeq";
  animateValues(root);
}

addRoute("q", render);

addRailSection({
  order: 10,
  key: "inbox",
  title: "Inbox",
  prepare: async () => {
    await queueData();
  },
  links: () => [
    { href: hashOf("q", OVERVIEW), key: OVERVIEW, name: "Overview" },
    ...unreadLinks(),
    // The page of an element shows the rail before the queues were read (`drawRail`).
    ...(isRead() ? allQueues() : [])
      .map((queue) => ({ queue, count: countOf(queue) }))
      .filter(({ count }) => count > 0)
      .map(({ queue, count }) => ({
        href: hashOf("q", queue.key),
        key: queue.key,
        name: (queue.short ?? queue.title)(),
        count,
        warn: queue.warn === true,
      })),
  ],
});
