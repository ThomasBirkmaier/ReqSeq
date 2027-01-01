// Lists (`#/l/...`): every element, the elements of a type or a package, a saved filter, a perspective, and the
// search. Each list can be narrowed by facets (the row of `list-filters.ts`), sorted by its columns and grouped by
// what `element.list` and `element.search` take, and saved as a filter or a perspective; a saved one can be changed,
// renamed and deleted. What a list shows besides its base lives in the parameters of its route (`list-state.ts`).
// The elements whose status the metamodel marks invalid stand folded at the end, unless the list asks for them.
//
// A wide window shows a list beside one of its elements (`beside.ts`): its address leads on to the first one. With
// `table` in it, the list has the page for itself, with its columns; a narrow window has room for that alone.
//
// Routes: `#/l/all`, `#/l/type/<type key>`, `#/l/package/<short ID>`, `#/l/filter/<name>`,
// `#/l/perspective/<name>`, `#/l/search?q=<words>`, each with the parameters of `list-state.ts`.
import "../css/lists.css";
import type { InputOf, OutputOf } from "../api.js";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import type { ListPane } from "../beside.js";
import { addListPane, listBeside, narrow } from "../beside.js";
import { announce, h } from "../dom.js";
import { keepFocusOn, passFocusOn, rememberOpener } from "../focus.js";
import { tellOtherTabs } from "../events.js";
import { addRailSection, errorBox, frame, prepareRail } from "../layout.js";
import type { Condition, ListState, SortKey } from "../list-state.js";
import { allOf, changesList, namesInvalid, parseState, pickConditions, queryOf } from "../list-state.js";
import { statusPill, verificationMark, verificationWord } from "../marks.js";
import {
  cap,
  firstSentence,
  inText,
  isInvalid,
  isOnlySettled,
  packageWord,
  propDef,
  propKey,
  sentence,
  statusName,
  typeDef,
  typeName,
  typePlural,
  listOrder,
} from "../meaning.js";
import { STAYED } from "../leaving.js";
import { swap } from "../motion.js";
import { PAGE, allPages } from "../pages.js";
import type { Route } from "../router.js";
import { addRoute, hashOf, isCurrent, parseHash, redirect } from "../router.js";
import { addPlace, hasTab, tabHref } from "../element-tabs.js";
import { leadingBack, ownParams } from "../way-back.js";
import { closePopover, popover } from "../popover.js";
import type { Choice, Facets, FacetsRead, Select, Selection } from "./list-filters.js";
import { isPackage } from "./package-members.js";
import { choiceList, filterButton, filterButtons, readFacets, valueLabel } from "./list-filters.js";
import type { ElementPart } from "../store.js";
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

type SavedFilter = OutputOf<"filter.list">["filters"][number];
type Perspective = OutputOf<"perspective.list">["perspectives"][number];
type Group = NonNullable<OutputOf<"element.list">["groups"]>[number];
type StoredSort = NonNullable<SavedFilter["sort"]>[number];
type Marks = NonNullable<OutputOf<"element.search">["hits"][number]["titleMarks"]>;

/** The most search hits a list shows: they come best first, so more words narrow it instead. */
const SEARCH_MOST = 2000;
const SEARCH_PAGE = 500;

// ---------- What every list page reads: saved filters, perspectives, the facets of the workspace ----------

interface Saved {
  readonly epoch: number;
  readonly view: string;
  readonly filters: readonly SavedFilter[];
  readonly perspectives: readonly Perspective[];
  readonly facets: Facets;
  readonly generation: number;
}

let saved: Saved | undefined;
let reading: { readonly key: string; readonly data: Promise<Saved> } | undefined;
/** Grows when the page wrote: a read that started before keeps out of `saved`. */
let written = 0;

/** The saved filters, perspectives and facets of the workspace, read once per load of the store and view. */
export async function savedData(): Promise<Saved> {
  if (saved?.epoch === store.epoch && saved.view === store.view) {
    return saved;
  }
  const key = `${String(store.epoch)}:${store.view}`;
  if (reading?.key !== key) {
    const epoch = store.epoch;
    const view = store.view;
    const generation = written;
    const read = Promise.all([
      call("filter.list"),
      call("perspective.list"),
      call("element.facets", { selection: viewSelection() }),
    ]).then(([f, p, facets]) => ({
      epoch,
      view,
      generation,
      filters: f.filters,
      perspectives: p.perspectives,
      facets,
    }));
    reading = { key, data: read };
    void read
      .catch(() => undefined)
      .finally(() => {
        if (reading?.data === read) {
          reading = undefined;
        }
      });
  }
  const read = await reading.data;
  if (read.epoch === store.epoch && read.view === store.view && read.generation === written) {
    saved = read;
  }
  return read;
}

/** After the page saved, renamed or deleted something: read again. */
function forgetSaved(): void {
  written += 1;
  saved = undefined;
  reading = undefined;
}

const sameName = (a: string, b: string): boolean =>
  a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

const filterNamed = (data: Saved, name: string | undefined): SavedFilter | undefined =>
  name === undefined ? undefined : data.filters.find((f) => sameName(f.name, name));
const perspectiveNamed = (data: Saved, name: string | undefined): Perspective | undefined =>
  name === undefined ? undefined : data.perspectives.find((p) => sameName(p.name, name));

const packagesFacet = (facets: Facets): Facets["properties"][number] | undefined => {
  const key = propKey(store.mm, "packages");
  return key === undefined ? undefined : facets.properties.find((p) => p.key === key);
};

// ---------- The base of a list ----------

type BaseKind = "all" | "type" | "package" | "filter" | "perspective" | "search";

interface Base {
  readonly kind: BaseKind;
  /** The second part of the route: the type key, package, name; empty for all and search. */
  readonly arg: string;
  readonly title: string;
  /** A line under the title: what the elements of a type are, the way to a package, the description of a saved list. */
  readonly note?: Child;
  /** What `element.list` and `element.facets` select, before the picks. */
  readonly selection: Selection;
  /** The perspective `element.list` lists as. */
  readonly perspective?: string;
  /** The conditions of the base as a saved filter holds them. */
  readonly where: readonly Condition[];
  /** The view a saved filter of this base keeps. */
  readonly view?: string;
  /** The saved filter a perspective of this base uses, and the conditions it adds to it. */
  readonly perspectiveFilter?: string;
  readonly perspectiveWhere: readonly Condition[];
  readonly storedSort?: readonly StoredSort[];
  /** The sort of the saved filter that a perspective without a sort of its own lists in. */
  readonly filterSort?: readonly StoredSort[];
  readonly storedGroup?: string;
}

const KINDS: readonly BaseKind[] = ["all", "type", "package", "filter", "perspective", "search"];
const isKind = (part: string | undefined): part is BaseKind => KINDS.includes(part as BaseKind);

const TITLES: Readonly<Record<BaseKind, (arg: string, route: Route) => string>> = {
  all: () => "All elements",
  type: (arg) => (typeDef(store.mm, arg) === undefined ? arg : typePlural(store.mm, arg)),
  package: (arg) => el(arg)?.title ?? arg,
  filter: (arg) => arg,
  perspective: (arg) => arg,
  search: (_, route) => {
    const q = route.params.get("q") ?? "";
    return q.trim() === "" ? "Search" : `Search for “${q}”`;
  },
};

/** What a way back and the rail call the list of `route`; also when the list itself cannot be read. */
function titleOfList(route: Route): string | undefined {
  const [, kind, arg = ""] = route.parts;
  return isKind(kind) ? TITLES[kind](arg, route) : undefined;
}

type Plain = Pick<Base, "kind" | "arg" | "title">;

/** How each kind of list finds its base: the base, or a sentence why there is none. */
const BASES: Readonly<Record<BaseKind, (plain: Plain, data: Saved, state: ListState) => Base | string>> = {
  all: (plain) => ({ ...plain, selection: {}, where: [], perspectiveWhere: [] }),
  type: (plain) => {
    if (typeDef(store.mm, plain.arg) === undefined) {
      return `The metamodel has no type ${plain.arg}.`;
    }
    // As the rail and the type facet count it: the elements of exactly this type.
    const where: Condition = { type: [plain.arg], subtypes: false };
    return {
      ...plain,
      note: firstSentence(typeDef(store.mm, plain.arg)?.description),
      selection: { where },
      where: [where],
      perspectiveWhere: [where],
    };
  },
  package: (plain, _data, state) => {
    const e = el(plain.arg);
    if (e === undefined) {
      return `There is no element ${plain.arg}.`;
    }
    const where: Condition = { package: e.id };
    // The way back is this list as it stands, with what narrows, sorts and groups it.
    const list = listHref(parseHash(hashOf("l", "package", plain.arg)), { ...state, table: undefined });
    return {
      ...plain,
      note: [
        `Elements that name this ${inText(packageWord(store.mm))}. `,
        h(
          "a",
          { class: "link", href: leadingBack(hashOf("e", refOf(e)), parseHash(list).hash) },
          `About ${titleOf(e)}`,
        ),
      ],
      selection: { package: e.id },
      where: [where],
      perspectiveWhere: [where],
    };
  },
  filter: (plain, data) => {
    const f = filterNamed(data, plain.arg);
    if (f === undefined) {
      return `There is no saved filter named “${plain.arg}”.`;
    }
    return {
      ...plain,
      title: f.name,
      ...(f.description === undefined ? {} : { note: f.description }),
      selection: { filter: f.name },
      where: [f.where],
      ...(f.view === undefined ? {} : { view: f.view }),
      perspectiveFilter: f.name,
      perspectiveWhere: [],
      ...(f.sort === undefined ? {} : { storedSort: f.sort }),
    };
  },
  perspective: (plain, data) => {
    const p = perspectiveNamed(data, plain.arg);
    if (p === undefined) {
      return `There is no perspective named “${plain.arg}”.`;
    }
    const used = filterNamed(data, p.filter);
    return {
      ...plain,
      title: p.name,
      ...(p.description === undefined ? {} : { note: p.description }),
      selection: { ...(p.filter === undefined ? {} : { filter: p.filter }), where: p.where },
      perspective: p.name,
      where: [p.where, ...(used === undefined ? [] : [used.where])],
      ...(used?.view === undefined ? {} : { view: used.view }),
      ...(p.filter === undefined ? {} : { perspectiveFilter: p.filter }),
      perspectiveWhere: [p.where],
      ...(p.sort === undefined ? {} : { storedSort: p.sort }),
      ...(p.sort !== undefined || used?.sort === undefined ? {} : { filterSort: used.sort }),
      ...(p.group === undefined ? {} : { storedGroup: p.group }),
    };
  },
  search: (plain, _, state) => {
    const where: Condition[] = state.query === undefined ? [] : [{ text: state.query }];
    return { ...plain, selection: {}, where, perspectiveWhere: where };
  },
};

/** The base of `route`, or a sentence why there is none. */
function baseOf(route: Route, data: Saved, state: ListState): Base | string {
  const [, kind, arg = ""] = route.parts;
  if (!isKind(kind)) {
    return "This list does not exist.";
  }
  return BASES[kind]({ kind, arg, title: TITLES[kind](arg, route) }, data, state);
}

/** The selection of `base` with the picks of `state` and the conditions `and`, in the chosen view. */
function selectionOf(base: Base, state: ListState, ...[except, and = []]: Parameters<Select>): Selection {
  const more = [...pickConditions(state, except), ...and];
  const where = base.selection.where === undefined ? more : [base.selection.where, ...more];
  return {
    ...viewSelection(),
    ...base.selection,
    ...(where.length === 0 ? {} : { where: allOf(where) }),
  };
}

// ---------- Reading the rows ----------

interface Row {
  readonly id: string;
  readonly shortId: string;
  readonly identifier?: string;
  readonly title: string;
  readonly type?: string | undefined;
  readonly status?: string | undefined;
  readonly depth?: number;
  readonly titleMarks?: Marks;
  readonly snippet?: { readonly text: string; readonly marks?: Marks };
}

interface Rows {
  readonly rows: readonly Row[];
  /** Elements (or hits), each once. */
  readonly total: number;
  readonly groups?: readonly Group[];
  /** The list shows fewer hits than there are. */
  readonly cut?: boolean;
}

/** The fields each row reads. */
const FIELDS: NonNullable<InputOf<"element.list">["fields"]> = ["identifier", "title", "type", "status"];

/** A grouped list pages over its rows, which can be more than its elements; `elements` keeps their number. */
const byRows = <T extends { readonly total: number; readonly rows?: number }>(
  page: T,
): T & { readonly elements: number } => ({ ...page, total: page.rows ?? page.total, elements: page.total });

/** Whether the list is a saved filter or a perspective. */
const isSaved = (base: Base): boolean => base.kind === "filter" || base.kind === "perspective";

/** The sort of a list without a choice or a stored sort: by identifier, or by title where the type has none. */
const defaultSort = (base: Base): "identifier" | "title" | undefined =>
  (base.storedSort ?? base.filterSort) !== undefined
    ? undefined
    : listOrder(store.mm, base.kind === "type" ? base.arg : undefined);

/** The rows of a list; `and` holds the condition on the status where its invalid elements stand folded. */
async function readList(base: Base, state: ListState, and: readonly Condition[]): Promise<Rows> {
  const own = state.sort?.by ?? defaultSort(base);
  const sort = own === undefined ? {} : { sort: [{ by: own, order: state.sort?.order ?? ("asc" as const) }] };
  const group = state.group === undefined ? {} : { group: state.group };
  const pages = await allPages(
    async (offset) =>
      byRows(
        await call("element.list", {
          // A perspective brings its own filter and conditions; given again in the selection, the stored sort
          // of its filter would win over the perspective's (element.list `sort`).
          selection:
            base.perspective === undefined
              ? selectionOf(base, state, undefined, and)
              : selectionOf({ ...base, selection: {} }, state, undefined, and),
          ...(base.perspective === undefined ? {} : { perspective: base.perspective }),
          ...sort,
          ...group,
          fields: FIELDS,
          limit: PAGE,
          offset,
        }),
      ),
    (page) => page.partial?.length ?? 0,
  );
  const first = pages[0];
  const depths = pages.flatMap((p) => p.tree ?? []).map((t) => t.depth);
  const rows = pages
    .flatMap((p) => p.partial ?? [])
    .map((e, at) => ({
      id: e.id,
      shortId: e.shortId,
      ...(e.identifier === undefined ? {} : { identifier: e.identifier }),
      title: e.title ?? "",
      type: e.type,
      status: e.status,
      ...(depths[at] === undefined ? {} : { depth: depths[at] }),
    }));
  return {
    rows,
    total: first?.elements ?? 0,
    ...(first?.groups === undefined ? {} : { groups: first.groups }),
  };
}

async function readSearch(
  base: Base,
  state: ListState,
  query: string,
  and: readonly Condition[],
): Promise<Rows> {
  const input = {
    query,
    selection: selectionOf(base, state, undefined, and),
    ...(state.group === undefined ? {} : { group: state.group }),
    limit: SEARCH_PAGE,
  };
  const first = await call("element.search", { ...input, offset: 0 });
  const rowsTotal = first.rows ?? first.total;
  const offsets: number[] = [];
  for (let offset = SEARCH_PAGE; offset < Math.min(rowsTotal, SEARCH_MOST); offset += SEARCH_PAGE) {
    offsets.push(offset);
  }
  const rest = await Promise.all(offsets.map((offset) => call("element.search", { ...input, offset })));
  const hits = [first, ...rest].flatMap((p) => p.hits);
  return {
    rows: hits.map((hit) => ({
      id: hit.id,
      shortId: hit.shortId,
      ...(hit.identifier === undefined ? {} : { identifier: hit.identifier }),
      title: hit.title,
      type: hit.type,
      status: hit.status,
      ...(hit.titleMarks === undefined ? {} : { titleMarks: hit.titleMarks }),
      ...(hit.snippet === undefined ? {} : { snippet: hit.snippet }),
    })),
    total: first.total,
    // Past the cut, a group shows the rows that are there.
    ...(first.groups === undefined
      ? {}
      : {
          groups: first.groups
            .filter((g) => g.offset < hits.length)
            .map((g) => ({ ...g, count: Math.min(g.count, hits.length - g.offset) })),
        }),
    cut: rowsTotal > hits.length,
  };
}

// ---------- Drawing ----------

/** The key that opens the finder (palette.ts), in the words of the system. */
export const finderKey = (): string => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl+K");

/** The list of `route` without what narrows, sorts and groups it. */
const placeOf = (route: Route): string => route.parts.join("/");

/** The list of `route` with `state` instead of its own. */
const listHref = (route: Route, state: ListState): string => `${hashOf(...route.parts)}${queryOf(state)}`;

/** The page shown with the list of the address `list` beside its element; that list alone on a page without one. */
function besideShown(list: string): string {
  const shown = parseHash(location.hash);
  const own = new URLSearchParams(ownParams(shown)).toString();
  return listBeside(shown) === undefined
    ? list
    : leadingBack(`${hashOf(...shown.parts)}${own === "" ? "" : `?${own}`}`, parseHash(list).hash);
}

/**
 * Where the page goes with `state`, keeping its base; the first of `focus` it has keeps the focus. The element the
 * list stands beside stays, and `readPane` leads on to another one when the list no longer has it.
 */
function go(route: Route, state: ListState, ...focus: readonly string[]): void {
  const list = listHref(route, state);
  location.hash = besideShown(list);
  changedTo = parseHash(list).hash;
  keepFocusOn(parseHash(location.hash).hash, ...focus, "[data-ctl]");
}
/** The name of an element in a sentence or the rail: its title, or its short ID without one (the store holds ""). */
const titleOf = (e: ElementPart): string => (e.title ?? "") || e.shortId;

/** The list as the person just narrowed, searched or sorted it: its count is announced once it is drawn. */
let changedTo: string | undefined;

/** `text` with the matched words in `<mark>`, as text nodes. */
function marked(text: string, marks: Marks | undefined): Child[] {
  if (marks === undefined || marks.length === 0) {
    return [text];
  }
  const out: Child[] = [];
  let at = 0;
  for (const m of marks) {
    if (m.start > at) {
      out.push(text.slice(at, m.start));
    }
    out.push(h("mark", null, text.slice(m.start, m.end)));
    at = m.end;
  }
  out.push(text.slice(at));
  return out;
}

/** What the rows of a list carry beside the title, each in its own column on a wide page. */
interface Columns {
  readonly type: boolean;
  readonly verification: boolean;
  /** Folded: the head of the fold names the status when they all have the same one. */
  readonly folded?: "one" | "several";
}

/** A text for assistive technology only. */
const spoken = (text: string): HTMLElement => h("span", { class: "sr" }, text);

/** The verification of a row: a verified element has only the mark, any other status its words as well. */
function rowVerification(status: string | undefined): HTMLElement | null {
  const word = verificationWord("verified");
  return status === "verified"
    ? h("span", { class: "st verified", title: word }, spoken(word))
    : verificationMark(status);
}

/** Whether the status needs no words: the one its type settles in, or the one the head of the fold names. */
const isPlain = (row: Pick<Row, "type" | "status">, columns: Columns): boolean =>
  columns.folded === "one" || isOnlySettled(store.mm, row.type, row.status);

/** What stands beside the title of a row, in the columns of the list. */
function rowMarks(row: Row, verification: string | undefined, plain: boolean, columns: Columns): HTMLElement {
  return h(
    "span",
    { class: "m" },
    columns.type ? h("span", { class: "ty" }, typeName(store.mm, row.type)) : null,
    columns.verification ? h("span", { class: "ve" }, rowVerification(verification)) : null,
    h(
      "span",
      // The column can cut a long name.
      { class: "sta", title: plain ? undefined : statusName(store.mm, row.status) },
      plain && row.status !== undefined ? spoken(statusName(store.mm, row.status)) : statusPill(row.status),
    ),
  );
}

function rowItem(row: Row, from: string, columns: Columns): HTMLElement {
  const shown = el(row.id) ?? row;
  // What is no longer valid needs no evidence.
  const verification = columns.folded === undefined ? verificationOf(row.id)?.status : undefined;
  const plain = row.status === undefined || isPlain(row, columns);
  // Without words beside it, the mark stands on the line of the title also where there is little room.
  const quiet = plain && !columns.type && (verification ?? "verified") === "verified";
  const a = h(
    "a",
    {
      href: `${hashOf("e", refOf(shown))}?from=${encodeURIComponent(from)}`,
      class: ["it", ...(row.depth === undefined ? [] : ["tree"]), ...(quiet ? ["quiet"] : [])].join(" "),
      "data-id": row.id,
    },
    h("span", { class: "id" }, shownId(shown)),
    h("span", { class: "t", "data-vt": refOf(shown) }, marked(row.title, row.titleMarks)),
    rowMarks(row, verification, plain, columns),
    row.snippet === undefined || row.snippet.text === ""
      ? null
      : h("span", { class: "snip" }, marked(row.snippet.text, row.snippet.marks)),
  );
  if (row.depth !== undefined && row.depth > 0) {
    a.style.setProperty("--depth", String(Math.min(row.depth, 12)));
  }
  return h("div", { role: "listitem" }, a);
}

// The last group of a grouping by a property, the elements whose type does not have it (SR-149 AK1),
// keeps its label when it counts elements whose targets are not available.
const groupLabel = (g: Group): string =>
  g.notOfType === true
    ? "Not a property of the type"
    : g.value === undefined
      ? g.unavailable === undefined
        ? "No value"
        : "No value, or not available"
      : valueLabel({ ...g, value: g.value });

function rowsBlock(rows: Rows, from: string, columns: Columns): Child {
  if (rows.groups === undefined) {
    return rows.rows.length === 0
      ? null
      : h(
          "div",
          { role: "list" },
          rows.rows.map((r) => rowItem(r, from, columns)),
        );
  }
  return rows.groups.map((g) => {
    const part = rows.rows.slice(g.offset, g.offset + g.count);
    return part.length === 0
      ? null
      : [
          h("h2", { class: "group" }, groupLabel(g), h("b", null, g.count)),
          h(
            "div",
            { role: "list" },
            part.map((r) => rowItem(r, from, columns)),
          ),
        ];
  });
}

// ---------- The elements with a status marked invalid ----------

/** The lists whose fold is open, by `placeOf`, so that a list drawn again and the way back find it open. */
const unfolded = new Set<string>();

/** "obsolete", or "obsolete or superseded": the names of `statuses` in a sentence. */
const statusWords = (statuses: readonly string[]): string =>
  statuses.map((key) => statusName(store.mm, key).toLowerCase()).join(" or ");

/**
 * The fold at the end of a list: its number, and its rows once it is open, read by `load` the first time. `from` is the
 * way back of its rows, and `onRows` gets those that show, none while it is folded.
 */
function invalidFold(
  route: Route,
  read: Read,
  columns: Columns,
  from: string,
  onRows: (rows: readonly Row[]) => void,
): Child {
  const { invalid, facets } = read;
  if (invalid.count === 0) {
    return null;
  }
  const open = invalid.rows !== undefined;
  const body = h("div", { id: "fold-rows", hidden: !open });
  const own: Columns = { ...columns, folded: facets.invalid.statuses.length === 1 ? "one" : "several" };
  let filled: readonly Row[] = [];
  const fill = (rows: Rows): void => {
    filled = rows.rows;
    if (!body.hasAttribute("hidden")) {
      onRows(filled);
    }
    body.replaceChildren(
      h("div", null, rowsBlock(rows, from, own)),
      rows.cut === true
        ? h(
            "p",
            { class: "note" },
            `The best ${String(rows.rows.length)} are shown. More words narrow the search.`,
          )
        : "",
    );
  };
  if (invalid.rows !== undefined) {
    fill(invalid.rows);
  }
  const button = h(
    "button",
    {
      type: "button",
      "data-ctl": "fold",
      "aria-expanded": String(open),
      "aria-controls": body.id,
    },
    `${String(invalid.count)} ${statusWords(facets.invalid.statuses)}`,
  );
  let progress: "no" | "reading" | "yes" = open ? "yes" : "no";
  button.addEventListener("click", () => {
    const show = body.hasAttribute("hidden");
    body.hidden = !show;
    button.setAttribute("aria-expanded", String(show));
    unfolded[show ? "add" : "delete"](placeOf(route));
    onRows(show ? filled : []);
    if (show && progress === "no") {
      progress = "reading";
      body.setAttribute("aria-busy", "true");
      invalid
        .load()
        .then(
          (rows) => {
            progress = "yes";
            fill(rows);
          },
          (problem: unknown) => {
            // Opened again, the fold reads again.
            progress = "no";
            body.replaceChildren(h("div", { class: "lerr" }, errorBox(problem)));
          },
        )
        .finally(() => {
          body.removeAttribute("aria-busy");
        });
    }
  });
  return h("div", { class: "invalid" }, h("h2", null, button), body);
}

const words = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** What a list can be sorted by: the keys of `element.list` and the properties that hold single values. */
function sortChoices(base: Base): Choice[] {
  const stored = base.storedSort ?? base.filterSort;
  const own = defaultSort(base);
  // What the list stands in without a choice here, where none of the choices below says it.
  const head =
    stored !== undefined
      ? `As saved (${stored[0] === undefined ? "workspace order" : sortName(stored[0].by)})`
      : own === undefined
        ? "Workspace order"
        : // Saved without a sort, it lists as any list does, and can still get a sort of its own.
          isSaved(base)
          ? `None saved (${sortName(own)})`
          : undefined;
  const keys = [
    ...(propKey(store.mm, "identifier") === undefined ? [] : ["identifier"]),
    "title",
    "type",
    "status",
    "verification",
    "hierarchy",
    ...store.mm.properties
      .filter(
        (p) =>
          p.meaning === undefined &&
          p.many !== true &&
          (p.kind === "number" ||
            p.kind === "date" ||
            p.kind === "choice" ||
            (p.kind === "text" && p.markdown !== true)),
      )
      .map((p) => p.key),
  ];
  return [
    ...(head === undefined ? [] : [{ value: "", label: head }]),
    ...keys.map((key) => ({ value: key, label: sortName(key) })),
  ];
}

const SORT_NAMES: Readonly<Record<string, string>> = {
  id: "Short ID",
  identifier: "ID",
  title: "Title",
  type: "Type",
  status: "Status",
  verification: "Verification",
  hierarchy: "Derivation tree",
};

const sortName = (by: string): string => SORT_NAMES[by] ?? sentence(propDef(store.mm, by)?.name ?? by);

/** What a list can be grouped by: type, status, package, and the properties whose values the facets offer. */
function groupChoices(base: Base, facets: Facets): Choice[] {
  const packages = propKey(store.mm, "packages");
  const head: Choice = {
    value: "",
    label: base.storedGroup === undefined ? "No groups" : `As saved (${groupName(base.storedGroup)})`,
  };
  return [
    head,
    { value: "type", label: "Type" },
    { value: "status", label: "Status" },
    ...(packages === undefined ? [] : [{ value: "package", label: packageWord(store.mm) }]),
    ...facets.properties
      .filter((p) => p.values !== undefined && p.key !== packages && p.key !== propKey(store.mm, "title"))
      .map((p) => ({ value: p.key, label: sentence(p.name) })),
  ];
}

const groupName = (key: string): string =>
  key === "type"
    ? "Type"
    : key === "status"
      ? "Status"
      : key === "package"
        ? packageWord(store.mm)
        : sentence(propDef(store.mm, key)?.name ?? key);

/** A name inside a sentence: "Package" becomes "package", an abbreviation stays. */
const inSentence = (name: string): string => name.replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase());

/** The sort a list stands in: chosen here, saved with it, or its usual one. None is the workspace order. */
function sortOf(base: Base, state: ListState): SortKey | undefined {
  const [stored] = base.storedSort ?? base.filterSort ?? [];
  const usual = defaultSort(base);
  return (
    state.sort ??
    (stored !== undefined
      ? { by: stored.by, order: stored.order ?? "asc" }
      : usual === undefined
        ? undefined
        : { by: usual, order: "asc" })
  );
}

/** Lists by `by` in `order`; an empty `by` takes the choice back. The order a list has anyway stays out of its address. */
function sortedBy(base: Base, state: ListState, by: string, order: SortKey["order"] = "asc"): ListState {
  const usual = isSaved(base) ? undefined : defaultSort(base);
  return { ...state, sort: by === "" || (by === usual && order === "asc") ? undefined : { by, order } };
}

const ORDERS = { asc: "Ascending", desc: "Descending" } as const;

/** Every sort a list can have, also those no column stands for, and its order. */
function sortPopover(
  route: Route,
  base: Base,
  state: ListState,
  columns: readonly Column[] | undefined,
): HTMLElement {
  const now = sortOf(base, state);
  // A sort saved with several keys has no one order to turn, and the address holds a single key.
  const several = state.sort === undefined && (base.storedSort ?? base.filterSort ?? []).length > 1;
  const chosen = state.sort?.by ?? (isSaved(base) ? "" : (defaultSort(base) ?? ""));
  // The columns show their own sort; without them, the usual one needs no words.
  const named =
    now !== undefined &&
    (columns === undefined
      ? now.by !== defaultSort(base) || now.order === "desc"
      : !columns.some((c) => c.by === now.by));
  return popover({
    key: "sort",
    place: placeOf(route),
    label: h("span", null, named ? `Sorted by ${inSentence(sortName(now.by))}` : "Sort"),
    name: "Sort",
    set: named,
    end: true,
    content: () => [
      choiceList("Sort by", sortChoices(base), chosen, (by) => {
        go(route, sortedBy(base, state, by, state.sort?.order), '[data-ctl="sort"]');
      }),
      now === undefined || now.by === "hierarchy" || several
        ? null
        : choiceList(
            "Order",
            Object.entries(ORDERS).map(([value, label]) => ({ value, label })),
            now.order,
            (order) => {
              go(
                route,
                sortedBy(base, state, now.by, order === "desc" ? "desc" : "asc"),
                '[data-ctl="sort"]',
              );
            },
          ),
    ],
  });
}

function groupPopover(route: Route, base: Base, state: ListState, facets: Facets): HTMLElement {
  const group = state.group ?? base.storedGroup;
  return popover({
    key: "group",
    place: placeOf(route),
    label: h("span", null, group === undefined ? "Group" : `Grouped by ${inSentence(groupName(group))}`),
    name: "Group",
    set: group !== undefined,
    end: true,
    content: () =>
      choiceList("Group by", groupChoices(base, facets), state.group ?? "", (value) => {
        go(route, { ...state, group: value === "" ? undefined : value }, '[data-ctl="group"]');
      }),
  });
}

interface Column {
  /** What `element.list` sorts by for this column. */
  readonly by: SortKey["by"];
  readonly cls: string;
  readonly name: string;
}

function columnsOf(shown: Columns, identified: boolean): Column[] {
  return [
    ...(identified ? [{ by: "identifier", cls: "id", name: "ID" }] : []),
    { by: "title", cls: "t", name: "Title" },
    ...(shown.type ? [{ by: "type", cls: "ty", name: "Type" }] : []),
    ...(shown.verification ? [{ by: "verification", cls: "ve", name: "Verification" }] : []),
    { by: "status", cls: "sta", name: "Status" },
  ];
}

/** The heads of the columns: a click sorts by one, a second click turns the order. Hits stand best first. */
function columnHeads(route: Route, base: Base, state: ListState, columns: readonly Column[]): HTMLElement {
  if (base.kind === "search") {
    return h(
      "div",
      { class: "cols", "aria-hidden": "true" },
      columns.map((c) => h("span", { class: c.cls }, c.name)),
    );
  }
  const now = sortOf(base, state);
  return h(
    "div",
    { class: "cols", role: "group", "aria-label": "Sort by column" },
    columns.map((c) => {
      const order = now?.by === c.by ? now.order : undefined;
      const b = h(
        "button",
        { type: "button", class: `${c.cls}${order === undefined ? "" : " on"}`, "data-ctl": `sort-${c.by}` },
        c.name,
        order === undefined
          ? null
          : [
              h("span", { "aria-hidden": "true" }, order === "asc" ? " ↑" : " ↓"),
              spoken(`sorted ${ORDERS[order].toLowerCase()}`),
            ],
      );
      b.addEventListener("click", () => {
        go(route, sortedBy(base, state, c.by, order === "asc" ? "desc" : "asc"), `[data-ctl="sort-${c.by}"]`);
      });
      return b;
    }),
  );
}

function searchForm(route: Route, state: ListState): HTMLElement {
  const input = h("input", {
    type: "search",
    name: "q",
    value: state.query ?? "",
    placeholder: "Words, an ID or a phrase in quotes",
    "aria-label": "Search for",
    autocomplete: "off",
    "data-ctl": "q",
  });
  const form = h(
    "form",
    { class: "sform", role: "search" },
    input,
    h("button", { class: "btn", type: "submit" }, "Search"),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value.trim();
    go(route, query === "" ? { ...state, query: undefined } : { ...state, query }, '[data-ctl="q"]');
  });
  return h(
    "div",
    null,
    form,
    h("p", { class: "note" }, `${finderKey()} finds a list or an element from any page.`),
  );
}

// ---------- Saving, renaming, deleting ----------

interface Field {
  readonly name: string;
  readonly label: string;
  readonly value?: string;
  readonly long?: boolean;
  readonly required?: boolean;
  /** A note under the field for what was typed, such as "replaces". */
  readonly hint?: (value: string) => string;
}

/** A dialog with a form; `submit` runs the command, and its refusal shows in the dialog. */
function formDialog(
  title: string,
  intro: Child,
  fields: readonly Field[],
  action: string,
  submit: (values: Readonly<Record<string, string>>) => Promise<void>,
): void {
  const backToOpener = rememberOpener();
  const error = h("div", { class: "derr" });
  const inputs = fields.map((f) => {
    const control =
      f.long === true
        ? h("textarea", { name: f.name, rows: 3 })
        : h("input", { name: f.name, autocomplete: "off" });
    control.value = f.value ?? "";
    control.required = f.required === true;
    const hint = h("p", { class: "dhint", "aria-live": "polite" });
    const update = (): void => {
      hint.textContent = f.hint?.(control.value) ?? "";
    };
    control.addEventListener("input", update);
    update();
    return { f, control, row: h("label", { class: "dfield" }, h("span", null, f.label), control, hint) };
  });
  const button = h("button", { class: "btn primary", type: "submit" }, action);
  const cancel = h("button", { class: "btn", type: "button" }, "Cancel");
  const form = h(
    "form",
    null,
    h("h2", null, title),
    intro,
    inputs.map((i) => i.row),
    error,
    h("div", { class: "dactions" }, cancel, button),
  );
  const dialog = h("dialog", { class: "dlg", "aria-label": title }, form);
  cancel.addEventListener("click", () => {
    dialog.close();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    backToOpener();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const values = Object.fromEntries(inputs.map((i) => [i.f.name, i.control.value]));
    button.disabled = true;
    error.replaceChildren();
    submit(values).then(
      () => {
        dialog.close();
      },
      (problem: unknown) => {
        button.disabled = false;
        error.replaceChildren(errorBox(problem));
      },
    );
  });
  document.body.append(dialog);
  dialog.showModal();
}

/** The sort a saved list keeps. Saved under a new name (`fresh`), it is the sort the page shows, chosen or not. */
const keptSort = (base: Base, state: ListState, fresh: boolean): { sort?: SortKey[] } => {
  if (state.sort !== undefined) {
    return { sort: [state.sort] };
  }
  const stored = base.storedSort ?? (fresh ? base.filterSort : undefined);
  if (stored !== undefined) {
    return { sort: stored.map((k) => ({ by: k.by, order: k.order ?? "asc" })) };
  }
  // Hits stand best first, an order no saved list can keep.
  const by = fresh && base.kind !== "search" ? defaultSort(base) : undefined;
  return by === undefined ? {} : { sort: [{ by, order: "asc" }] };
};

async function saveFilter(
  base: Base,
  state: ListState,
  name: string,
  description: string,
  fresh: boolean,
): Promise<void> {
  await call("filter.save", {
    name,
    ...(description.trim() === "" ? {} : { description: description.trim() }),
    where: allOf([...base.where, ...pickConditions(state)]),
    ...(base.view === undefined ? {} : { view: base.view }),
    ...keptSort(base, state, fresh),
  });
}

async function savePerspective(
  base: Base,
  state: ListState,
  name: string,
  description: string,
  fresh: boolean,
): Promise<void> {
  const group = state.group ?? base.storedGroup;
  await call("perspective.save", {
    name,
    description: description.trim(),
    ...(base.perspectiveFilter === undefined ? {} : { filter: base.perspectiveFilter }),
    where: allOf([...base.perspectiveWhere, ...pickConditions(state)]),
    ...(group === undefined ? {} : { group }),
    ...keptSort(base, state, fresh),
  });
}

const done = (text: string, href: string): void => {
  forgetSaved();
  tellOtherTabs();
  announce(text);
  location.hash = besideShown(href);
};

/** The saved list as it is stored, on the page the list had. */
const savedHref = (kind: BaseKind, name: string, { table }: ListState): string =>
  `${hashOf("l", kind, name)}${queryOf({ picks: new Map(), table })}`;

function saveAs(kind: "filter" | "perspective", base: Base, state: ListState, data: Saved): void {
  const word = kind === "filter" ? "saved filter" : "perspective";
  const names = kind === "filter" ? data.filters.map((f) => f.name) : data.perspectives.map((p) => p.name);
  const intro =
    kind === "filter"
      ? h(
          "p",
          null,
          "A saved filter keeps which elements the list shows, and its sort. Lists, exports and every command can use it by its name.",
        )
      : h("p", null, "A perspective keeps which elements the list shows, its sort and its grouping.");
  formDialog(
    kind === "filter" ? "Save as filter" : "Save as perspective",
    intro,
    [
      {
        name: "name",
        label: "Name",
        required: true,
        hint: (value) =>
          names.some((n) => sameName(n, value.trim()))
            ? `A ${word} with this name exists. Saving replaces it.`
            : "",
      },
      { name: "description", label: "What it is for (optional)", long: true },
    ],
    "Save",
    async ({ name = "", description = "" }) => {
      const clean = name.trim();
      await (kind === "filter"
        ? saveFilter(base, state, clean, description, true)
        : savePerspective(base, state, clean, description, true));
      done(`The ${word} ${clean} is saved.`, savedHref(kind, clean, state));
    },
  );
}

/** Saves the picks, sort and grouping into the saved filter or perspective the page shows. */
async function saveChanges(route: Route, base: Base, data: Saved): Promise<void> {
  const state = parseState(route.params);
  if (base.kind === "filter") {
    const f = filterNamed(data, base.arg);
    await saveFilter(base, state, base.title, f?.description ?? "", false);
  } else {
    const p = perspectiveNamed(data, base.arg);
    await savePerspective(base, state, base.title, p?.description ?? "", false);
  }
  done(`The changes are saved in ${base.title}.`, savedHref(base.kind, base.title, state));
}

function rename(route: Route, base: Base): void {
  const kind = base.kind === "filter" ? "filter" : "perspective";
  const word = kind === "filter" ? "saved filter" : "perspective";
  formDialog(
    `Rename the ${word}`,
    h("p", null, `${cap(word)} “${base.title}”. Its file is renamed to match.`),
    [{ name: "name", label: "New name", value: base.title, required: true }],
    "Rename",
    async ({ name = "" }) => {
      const clean = name.trim();
      let changed = 0;
      if (kind === "filter") {
        changed = (await call("filter.rename", { name: base.title, newName: clean })).perspectives.length;
      } else {
        await call("perspective.rename", { name: base.title, newName: clean });
      }
      done(
        `Renamed to ${clean}.${changed > 0 ? ` ${words(changed, "perspective", "perspectives")} now use the new name.` : ""}`,
        `${hashOf("l", kind, clean)}${queryOf(parseState(route.params))}`,
      );
    },
  );
}

async function remove(base: Base): Promise<void> {
  const kind = base.kind === "filter" ? "filter" : "perspective";
  const word = kind === "filter" ? "saved filter" : "perspective";
  // The first call deletes nothing: it names the file, so the person confirms what goes.
  const ask =
    kind === "filter"
      ? await call("filter.delete", { name: base.title })
      : await call("perspective.delete", { name: base.title });
  formDialog(
    `Delete the ${word}?`,
    h(
      "p",
      null,
      `${cap(word)} “${ask.name}” is deleted with its file `,
      h("code", null, ask.file),
      ". The elements it lists stay as they are.",
    ),
    [],
    "Delete",
    async () => {
      const input = { name: ask.name, confirm: true, file: ask.file, expectedFileSha256: ask.fileSha256 };
      await (kind === "filter" ? call("filter.delete", input) : call("perspective.delete", input));
      done(`The ${word} ${ask.name} is deleted.`, hashOf("l", "all"));
    },
  );
}

/** A button that runs `run`, whose refusal shows in a dialog. */
function actButton(cls: string, label: string, act: string, run: () => void | Promise<void>): HTMLElement {
  const b = h("button", { class: cls, type: "button", "data-act": act }, label);
  b.addEventListener("click", () => {
    // A dialog gives the focus back to the button whose popover this one stands in.
    if (b.closest(".pop") !== null) {
      closePopover(true);
    }
    void (async () => {
      try {
        await run();
      } catch (error) {
        formDialog("This did not work", errorBox(error), [], "Close", () => Promise.resolve());
      }
    })();
  });
  return b;
}

/** Saves what the list shows, once there is a choice to keep: without one it is only a list the rail has anyway. */
function savePopover(route: Route, base: Base, state: ListState, data: Saved): Child {
  if (!isSaved(base) && !changesList(state) && state.query === undefined) {
    return null;
  }
  const changed =
    base.kind === "perspective"
      ? changesList(state)
      : base.kind === "filter" && (state.picks.size > 0 || state.sort !== undefined);
  return popover({
    key: "save",
    place: placeOf(route),
    label: h("span", null, "Save…"),
    name: "Save",
    content: () => [
      changed ? actButton("fc", "Save changes", "save", () => saveChanges(route, base, data)) : null,
      actButton("fc", "Save as filter", "save-filter", () => {
        saveAs("filter", base, state, data);
      }),
      actButton("fc", "Save as perspective", "save-perspective", () => {
        saveAs("perspective", base, state, data);
      }),
    ],
  });
}

/** What a saved filter or perspective offers beside its name. */
const savedActions = (route: Route, base: Base): Child =>
  isSaved(base)
    ? h(
        "div",
        { class: "acts" },
        actButton("btn sm", "Rename", "rename", () => {
          rename(route, base);
        }),
        actButton("btn sm", "Delete", "delete", () => remove(base)),
      )
    : null;

// ---------- The page ----------

const railKey = (route: Route): string => `l:${route.parts.slice(1).join("/")}`;

function emptyText(base: Base, state: ListState): string {
  if (base.kind === "search" && state.query === undefined) {
    return "Type what you look for: words, an ID, or a phrase in quotes.";
  }
  if (state.picks.size > 0) {
    return "No element matches these choices. Take one away to see more.";
  }
  if (base.kind === "package") {
    return `No element belongs to this ${inText(packageWord(store.mm))}.`;
  }
  return base.kind === "search" ? "Nothing found. Try other or fewer words." : "This list has no elements.";
}

/** A list page that has no list: a type, package, filter or perspective that does not exist. */
const noList = (route: Route, why: string | HTMLElement): HTMLElement =>
  frame(
    railKey(route),
    h(
      "section",
      { class: "list lv-msg", "aria-labelledby": "list-h" },
      h("div", { class: "lh" }, h("h1", { id: "list-h" }, titleOfList(route) ?? "List")),
      h(
        "div",
        { class: "empty" },
        h("strong", null, why),
        h("a", { href: hashOf("l", "all") }, "Show all elements"),
      ),
    ),
    { wide: true },
  );

interface Read {
  /** The rows that stand open: without the elements whose status is marked invalid where those stand folded. */
  readonly rows: Rows;
  readonly facets: FacetsRead;
  /** The folded elements: how many, their rows when the fold is open, and how to read them. */
  readonly invalid: {
    readonly count: number;
    readonly rows?: Rows | undefined;
    readonly load: () => Promise<Rows>;
  };
  readonly problem?: unknown;
}

const NO_ROWS: Rows = { rows: [], total: 0 };
const NO_FACETS: FacetsRead = {
  facets: [],
  invalid: { statuses: [], count: 0 },
  mixed: false,
  identified: false,
};

/** Whether the list leaves the elements with a status marked invalid folded: not when it asks for such a status. */
const folds = (base: Base, state: ListState): boolean =>
  store.mm.statuses.some((s) => s.invalid === true) &&
  !namesInvalid([...base.where, ...pickConditions(state)], (status) => isInvalid(store.mm, status));

/** The rows and facets of the list; a refusal of ReqSeq shows above an empty list. */
async function readPage(route: Route, base: Base, state: ListState): Promise<Read> {
  const read = (and: readonly Condition[]): Promise<Rows> =>
    base.kind !== "search"
      ? readList(base, state, and)
      : state.query === undefined
        ? Promise.resolve(NO_ROWS)
        : readSearch(base, state, state.query, and);
  const load = (): Promise<Rows> => read([{ invalid: true }]);
  if (base.kind === "search" && state.query === undefined) {
    return { rows: NO_ROWS, facets: NO_FACETS, invalid: { count: 0, load } };
  }
  const folding = folds(base, state);
  try {
    const [rows, facets] = await Promise.all([
      read(folding ? [{ invalid: false }] : []),
      readFacets((except, and) => selectionOf(base, state, except, and), state, searchedFor(base, state)),
    ]);
    const count = folding ? facets.invalid.count : 0;
    // A list with nothing else in it opens the fold.
    const open = count > 0 && (unfolded.has(placeOf(route)) || rows.rows.length === 0);
    return { rows, facets, invalid: { count, load, rows: open ? await load() : undefined } };
  } catch (problem) {
    return { rows: NO_ROWS, facets: NO_FACETS, invalid: { count: 0, load }, problem };
  }
}

/** The words a search looks for; a list has none. */
const searchedFor = (base: Base, state: ListState): string | undefined =>
  base.kind === "search" ? state.query : undefined;

/** The number of the list and of its folded elements: short beside its name, in words where it is `said`. */
function countText(base: Base, state: ListState, { rows, invalid, facets }: Read, said = false): string {
  if (base.kind === "search" && state.query === undefined) {
    return "";
  }
  // In a workspace with variants a list holds what applies in the chosen view.
  const where = hasVariants() && store.view !== "core" ? ` in ${variantName(store.view)}` : "";
  const number =
    base.kind === "search"
      ? words(rows.total, "hit", "hits")
      : said
        ? words(rows.total, "element", "elements")
        : String(rows.total);
  const folded =
    invalid.count === 0
      ? ""
      : `${said ? ", " : " · "}${String(invalid.count)} ${statusWords(facets.invalid.statuses)}`;
  const cut =
    rows.cut === true ? `, the best ${String(rows.rows.length)} shown. More words narrow the search.` : "";
  return `${number}${where}${folded}${cut}`;
}

/** Creates an element from the list it will stand in: of the type or in the package of the list, or of a type chosen on its page. */
const newLink = (route: Route, base: Base): Child =>
  base.kind === "type"
    ? h(
        "a",
        {
          class: "btn new",
          href: `${hashOf("new")}?type=${encodeURIComponent(base.arg)}&from=${encodeURIComponent(route.hash)}`,
        },
        "New",
        h("span", { class: "nw" }, ` ${typeName(store.mm, base.arg).toLowerCase()}`),
      )
    : base.kind === "all" ||
        // A package that is retired takes nothing new.
        (base.kind === "package" && !isInvalid(store.mm, el(base.arg)?.status))
      ? h(
          "a",
          {
            class: "btn new",
            href: `${hashOf("new")}?${base.kind === "package" ? `package=${encodeURIComponent(base.arg)}&` : ""}from=${encodeURIComponent(route.hash)}`,
          },
          "New element",
        )
      : null;

/** The element that stood beside the list of this place last. */
let last: { readonly place: string; readonly id: string } | undefined;

/** The way between the list beside an element and the list as a table on a page of its own, in a wide window. */
function tableLink(route: Route, state: ListState): HTMLElement {
  if (state.table === true) {
    return h(
      "a",
      {
        class: "btn sm to-table",
        href: listHref(route, { ...state, table: undefined }),
        title: "Show the list beside an element",
      },
      "Side by side",
    );
  }
  const href = listHref(route, { ...state, table: true });
  const link = h(
    "a",
    { class: "btn sm to-table", href, title: "Show the list on the whole page, with its columns" },
    "Table",
  );
  link.addEventListener("click", () => {
    // The table opens at the element the list stood beside.
    if (last?.place === placeOf(route)) {
      keepFocusOn(parseHash(href).hash, `.it[data-id="${CSS.escape(last.id)}"]`);
    }
  });
  return link;
}

/** How a list is drawn. */
interface Look {
  /** The heading of its name: the element beside it has the heading of the page. */
  readonly heading: "h1" | "h2";
  /** Whether it stands in the narrow column beside an element, without columns and with its filters in one button. */
  readonly isBeside: boolean;
  /** Gets the rows of the fold that show. */
  readonly onFold?: (rows: readonly Row[]) => void;
}

function listSection(list: ReadList, look: Look): HTMLElement {
  const { route, base, state, data, read } = list;
  const { heading, isBeside } = look;
  const { rows, facets, invalid } = read;
  const shown: Columns = {
    type: facets.mixed,
    verification: rows.rows.some((r) => verificationOf(r.id) !== undefined),
  };
  const columns = columnsOf(shown, facets.identified);
  return h(
    "section",
    {
      class: `list${facets.identified ? "" : " noid"}${shown.type ? " mixed" : ""}`,
      "aria-labelledby": "list-h",
    },
    h(
      "div",
      { class: "lh" },
      // The count stands after the name of the list, on its line.
      h(
        "div",
        { class: "lt" },
        h(heading, { id: "list-h" }, base.title),
        h("p", { class: "count", "data-count": rows.total + invalid.count }, countText(base, state, read)),
        newLink(route, base),
        savedActions(route, base),
      ),
      base.note === undefined || base.note === "" ? null : h("p", null, base.note),
      base.kind === "search" ? searchForm(route, state) : null,
      h(
        "div",
        { class: "fbar", role: "group", "aria-label": "Narrow the list" },
        (isBeside ? filterButton : filterButtons)({
          place: placeOf(route),
          state,
          facets: facets.facets,
          select: (except, and) => selectionOf(base, state, except, and),
          query: searchedFor(base, state),
          change: (next, ...focus) => {
            go(route, next, ...focus);
          },
        }),
        savePopover(route, base, state, data),
        h(
          "div",
          { class: "fend" },
          base.kind === "search" ? null : sortPopover(route, base, state, isBeside ? undefined : columns),
          groupPopover(route, base, state, data.facets),
          tableLink(route, state),
        ),
      ),
    ),
    listRows(list, look, shown, columns),
  );
}

/** The rows of a list, or what stands in place of them. */
function listRows(
  { route, base, state, read }: ReadList,
  { isBeside, onFold = () => undefined }: Look,
  shown: Columns,
  columns: ReturnType<typeof columnsOf>,
): HTMLElement {
  const { rows, invalid, problem } = read;
  // A row of the table opens its element beside the list.
  const from =
    state.table === true ? parseHash(listHref(route, { ...state, table: undefined })).hash : route.hash;
  const lines =
    rows.rows.length === 0 && invalid.count === 0
      ? problem === undefined && h("div", { class: "empty" }, h("strong", null, emptyText(base, state)))
      : [
          isBeside ? null : columnHeads(route, base, state, columns),
          rowsBlock(rows, from, shown),
          invalidFold(route, read, shown, from, onFold),
        ];
  return h(
    "div",
    { class: "lscroll" },
    problem === undefined ? null : h("div", { class: "lerr" }, errorBox(problem)),
    lines === false ? null : lines,
  );
}

/** A list as it was read: what its page and the list beside an element are drawn from. */
interface ReadList {
  readonly route: Route;
  readonly base: Base;
  readonly state: ListState;
  readonly data: Saved;
  readonly read: Read;
}

/** Reads the list of `route`; a sentence or an error why there is none. */
async function readOf(route: Route): Promise<ReadList | { readonly none: string | HTMLElement }> {
  let data: Saved;
  try {
    data = await savedData();
  } catch (error) {
    return { none: errorBox(error) };
  }
  const state = parseState(route.params);
  const base = baseOf(route, data, state);
  return typeof base === "string"
    ? { none: base }
    : { route, base, state, data, read: await readPage(route, base, state) };
}

const railKeyOf = ({ route, base }: ReadList): string =>
  base.kind === "filter" || base.kind === "perspective" ? `l:${base.kind}/${base.title}` : railKey(route);

/** The list beside an element, as it was read last, and drawn once it was needed. */
let kept:
  | {
      readonly key: string;
      readonly list: ReturnType<typeof readOf>;
      pane?: ListPane;
    }
  | undefined;

/** The list of `route` as the store and the saved lists are now. */
const keyOf = (route: Route): string =>
  `${String(store.epoch)}|${store.view}|${String(written)}|${route.hash}`;

function paneOf(list: ReadList): ListPane {
  let folded: readonly Row[] = [];
  const box = h(
    "div",
    { class: "lv" },
    listSection(list, {
      heading: "h2",
      isBeside: true,
      onFold: (rows) => {
        folded = rows;
      },
    }),
  );
  return {
    current: railKeyOf(list),
    box,
    rowsOf: (id) => [...box.querySelectorAll<HTMLElement>(`.it[data-id="${CSS.escape(id)}"]`)],
    order: () => [...list.read.rows.rows, ...folded].map((row) => row.id),
  };
}

/** Whether `shown` stands beside `pane`: one of its rows, or the package of the list, which is no row of its own list. */
const stands = ({ base }: ReadList, pane: ListPane, shown: ElementPart): boolean =>
  pane.order().includes(shown.id) || (base.kind === "package" && el(base.arg)?.id === shown.id);

/** The list beside the element `shown`. Just narrowed, a list that no longer has it leads on to its first element. */
async function readPane(asked: Route, shown: ElementPart | undefined): Promise<ListPane | undefined> {
  if (!isKind(asked.parts[1])) {
    return undefined;
  }
  // A new element that was started from the table leads back to it; beside the element stands the same list.
  const route = parseHash(listHref(asked, { ...parseState(asked.params), table: undefined }));
  const key = keyOf(route);
  if (kept?.key !== key) {
    kept = { key, list: readOf(route) };
  }
  const mine = kept;
  const list = await mine.list;
  if ("none" in list || list.read.problem !== undefined) {
    // Asked for again, it is read again.
    if (kept === mine) {
      kept = undefined;
    }
    return undefined;
  }
  mine.pane ??= paneOf(list);
  if (changedTo === route.hash && listBeside(parseHash(location.hash))?.hash === route.hash) {
    if (shown !== undefined && !stands(list, mine.pane, shown)) {
      await leadOn(list, parseHash(location.hash));
      return undefined;
    }
    announce(countText(list.base, list.state, list.read, true));
    changedTo = undefined;
  }
  if (shown !== undefined) {
    last = { place: placeOf(route), id: shown.id };
  }
  return mine.pane;
}

/** The package of a list that has nothing in it, without a choice that could have emptied it. */
const bare = ({ base, state, read }: ReadList): ElementPart | undefined =>
  base.kind === "package" && state.picks.size === 0 && read.rows.rows.length + read.invalid.count === 0
    ? el(base.arg)
    : undefined;

/**
 * Leads on from the page `from` to an element of `list`, on the same page of an element where it has that one: the
 * element `wanted`, else the first; to the package itself when nothing belongs to it, and to any other empty list alone.
 */
async function leadOn(list: ReadList, from: Route, wanted?: string): Promise<void> {
  const { route, read } = list;
  const row = read.rows.rows.find((r) => r.id === wanted) ?? read.rows.rows[0];
  const e = row === undefined ? bare(list) : (el(row.id) ?? row);
  const [tab = "e"] = from.parts;
  const to = e === undefined ? `#${route.hash}` : tabHref(hasTab(tab, e.type) ? tab : "e", e, route.hash);
  passFocusOn(from.hash, parseHash(to).hash);
  await redirect(to);
}

/** The element the person comes back to: from the table of the list, or from a new element that was given up. */
function wantedOf(root: HTMLElement, route: Route): string | undefined {
  const before = parseHash(root.dataset["route"] ?? "");
  const isTable = placeOf(before) === placeOf(route) && before.params.has("table");
  return last?.place === placeOf(route) && (isTable || before.parts[0] === "new") ? last.id : undefined;
}

async function render(root: HTMLElement, route: Route): Promise<void> {
  if (!isKind(route.parts[1])) {
    location.replace(hashOf("l", "all"));
    return;
  }
  const key = keyOf(route);
  const reading = readOf(route);
  const [list] = await Promise.all([reading, prepareRail()]);
  // A page that finishes after the person moved on must not draw over the new one.
  if (!isCurrent(route)) {
    return;
  }
  if ("none" in list) {
    await swap(root, noList(route, list.none));
    document.title = `${titleOfList(route) ?? "List"} · ReqSeq`;
    return;
  }
  const { base, state, read } = list;
  const isBeside = !narrow.matches && state.table !== true && read.problem === undefined;
  if (isBeside && (read.rows.rows.length > 0 || bare(list) !== undefined)) {
    kept = { key, list: reading };
    await leadOn(list, route, wantedOf(root, route));
    return;
  }
  // A list that is empty keeps its column, with the filters that emptied it; a search without words is only its field.
  const isColumn = isBeside && (base.kind !== "search" || state.query !== undefined);
  const section = h("div", { class: "lv" }, listSection(list, { heading: "h1", isBeside: isColumn }));
  await swap(
    root,
    isColumn
      ? frame(railKeyOf(list), [section, h("div", { class: "epanel" })], { look: "el beside" })
      : frame(railKeyOf(list), section, { wide: true }),
  );
  document.title = `${base.title} · ReqSeq`;
  if (changedTo === route.hash) {
    announce(countText(base, state, read, true));
  }
  changedTo = undefined;
}

// The page of an element with unsaved text stayed: the choice made in the list beside it was not applied.
window.addEventListener(STAYED, () => {
  changedTo = undefined;
  for (const box of kept?.pane?.box.querySelectorAll<HTMLInputElement>("[data-facet]") ?? []) {
    box.checked = box.defaultChecked;
  }
});

// A window that becomes wide while it shows a list alone gets an element beside it.
narrow.addEventListener("change", () => {
  if (parseHash(location.hash).parts[0] === "l") {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
});

addListPane("l", readPane);
addRoute("l", render);
addPlace("l", titleOfList);

// ---------- The rail ----------

addRailSection({
  order: 20,
  key: "lists",
  title: "Lists",
  // A refused read leaves these sections empty; the list pages show the refusal.
  prepare: async () => {
    await savedData().catch(() => undefined);
  },
  links: () => {
    const facets = saved?.facets;
    return [
      { href: hashOf("l", "all"), key: "l:all", name: "All elements", count: facets?.total },
      ...(facets?.types ?? []).map((t) => ({
        href: hashOf("l", "type", t.key),
        key: `l:type/${t.key}`,
        name: typeDef(store.mm, t.key) === undefined ? t.name : typePlural(store.mm, t.key),
        count: t.count,
      })),
    ];
  },
});

addRailSection({
  order: 30,
  key: "packages",
  folded: true,
  // A getter: the rail reads it when it is drawn, in the words of the workspace's metamodel. The list of the packages
  // themselves stands under Lists; here is what belongs to each.
  get title() {
    return `By ${inText(packageWord(store.mm))}`;
  },
  links: () => {
    // Without the property that says so, nothing can belong to a package.
    if (saved === undefined || propKey(store.mm, "packages") === undefined) {
      return [];
    }
    const facet = packagesFacet(saved.facets);
    const filled = (facet?.values ?? []).map((v) => ({
      value: String(v.value),
      name: v.title ?? String(v.value),
      count: v.count,
    }));
    // A package without elements stands there too, so that nobody looks for it.
    const values = new Set(filled.map(({ value }) => value));
    const empty = [...store.byId.values()]
      .filter((e) => isPackage(e) && !isInvalid(store.mm, e.status) && !values.has(e.shortId))
      .map((e) => ({ value: e.shortId, name: titleOf(e), count: 0 }));
    const all = [...filled, ...empty];
    return all
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ value, name, count }) => ({
        href: hashOf("l", "package", value),
        key: `l:package/${value}`,
        name,
        count,
      }));
  },
});

addRailSection({
  order: 22,
  key: "lists",
  title: "Lists",
  caption: "Saved filters",
  links: () =>
    (saved?.filters ?? []).map((f) => ({
      href: hashOf("l", "filter", f.name),
      key: `l:filter/${f.name}`,
      name: f.name,
    })),
});

addRailSection({
  order: 24,
  key: "lists",
  title: "Lists",
  caption: "Perspectives",
  links: () =>
    (saved?.perspectives ?? []).map((p) => ({
      href: hashOf("l", "perspective", p.name),
      key: `l:perspective/${p.name}`,
      name: p.name,
    })),
});
