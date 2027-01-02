// The trace graph of an element (`#/graph/<ref>`, drawn by trace.ts): its whole derivation chain as blocks without
// lines (trace-picture.ts), and below it the other relations of the marked element in groups. Elements, links,
// statuses and their order are ReqSeq's.
import type { ElementGetOutput, TraceGraphOutput } from "@reqseq/core";
import { boundNote, relationGroupLabel, relationText } from "@reqseq/core/displays";
import type { OutputOf } from "../api.js";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import { copyButton, h } from "../dom.js";
import { tabHref } from "../element-tabs.js";
import { keepFocusOn } from "../focus.js";
import { errorBox } from "../layout.js";
import { isInvalid, propDef, relKind, sentence, statusName } from "../meaning.js";
import type { Route } from "../router.js";
import { parseHash } from "../router.js";
import { el, hasVariants, shownId, store, viewSelection } from "../store.js";
import type { Chain } from "../trace-blocks.js";
import { chainOf } from "../trace-blocks.js";
import type { Parents } from "./trace-picture.js";
import { drawPicture, fillOf, markedIn, nameOf, titleOf } from "./trace-picture.js";
import { wayBack } from "../way-back.js";

export const GRAPH = "graph";
/** The most elements a graph reads; `truncated` says when there are more. */
const GRAPH_LIMIT = 300;
/** The parameter of the address that hides the superseded children. */
const HIDE = "superseded";
/** A group longer than this is folded. */
const GROUP_ROWS = 8;

type Relation = ElementGetOutput["element"]["relations"][number];
type Neighbourhood = OutputOf<"trace.neighbourhood">;

/** What stands around an element in the chosen view. */
interface Around {
  /** What points to it but its children, by kind; ReqSeq lists at most a hundred of each. */
  readonly incoming: NonNullable<Neighbourhood["incoming"]>;
  readonly children: readonly string[];
  readonly parents: ReadonlySet<string>;
  /** The inline references of its own text. */
  readonly mentions: readonly string[];
}

/** What the page of a graph reads. */
export interface GraphData {
  readonly graph: TraceGraphOutput;
  readonly mermaid: string | undefined;
  /** The parents of each element of the graph that the chosen view holds, in the order of its relations. */
  readonly parents: Parents;
  readonly around: Around;
}

/** The relations of `all` without a second one to the same element. */
const once = <T extends { readonly id: string }>(all: readonly T[]): T[] =>
  [...new Map([...all].reverse().map((r) => [r.id, r])).values()].reverse();

/** The parents of the elements `ids`, which can lie outside the graph. */
async function parentsOf(ids: readonly string[]): Promise<Parents> {
  const { partial = [] } = await call("element.list", {
    selection: { ids: [...ids] },
    fields: ["relations"],
    limit: GRAPH_LIMIT,
  });
  const known = new Set(ids);
  const all = partial.map((e) => ({
    id: e.id,
    relations: (e.relations ?? []).filter((r) => r.direction === "out" && r.meaning === "derivation"),
  }));
  const outside = [
    ...new Set(
      all.flatMap((e) =>
        e.relations.filter((r) => r.targetState === "available" && !known.has(r.id)).map((r) => r.id),
      ),
    ),
  ];
  // `element.list` gives every relation an element stores; a second list says which targets the view holds.
  const held =
    outside.length === 0 || !hasVariants()
      ? outside
      : ((
          await call("element.list", {
            selection: { ids: outside, ...viewSelection() },
            fields: ["title"],
            limit: outside.length,
          })
        ).partial?.map((e) => e.id) ?? []);
  const shown = new Set([...ids, ...held]);
  return new Map(
    all.map((e) => [
      e.id,
      once(e.relations)
        .filter((r) => r.targetState !== "available" || shown.has(r.id))
        .map((r) => (r.targetState === "available" ? { id: r.id } : { id: r.id, missing: relationText(r) })),
    ]),
  );
}

async function readAround(ref: string): Promise<Around> {
  const near = { ref, maxDepth: 1, ...viewSelection() };
  const [down, children, up] = await Promise.all([
    call("trace.neighbourhood", {
      ...near,
      direction: "down",
      kinds: [
        ...store.mm.relations.filter((r) => r.meaning !== "derivation").map((r) => r.key),
        ...store.mm.properties.filter((p) => p.kind === "relation").map((p) => p.key),
      ],
      meanings: ["reference"],
      // The groups are not paged; the nodes are not read.
      limit: 1,
    }),
    // The children one by one, since those the picture shows are left out of the list and its number.
    call("trace.neighbourhood", { ...near, direction: "down", meanings: ["derivation"], limit: 5000 }),
    call("trace.neighbourhood", {
      ...near,
      direction: "up",
      meanings: ["reference", "derivation"],
      limit: 5000,
    }),
  ]);
  const targets = (link: "reference" | "relation"): Set<string> =>
    new Set(up.edges.filter((e) => e.link === link).map((e) => e.target));
  return {
    incoming: down.incoming ?? [],
    children: children.nodes.filter((n) => n.depth === 1).map((n) => n.id),
    parents: targets("relation"),
    mentions: [...targets("reference")],
  };
}

export async function readGraph(ref: string): Promise<GraphData> {
  // The same graph twice: drawn from `trace.graph`, and as the Mermaid text the copy button takes. Read up front, so
  // that the copy awaits no request after the click, which WebKit would no longer count as one. Without the text the
  // graph still stands, only the button is missing.
  const input = {
    ref,
    allLevels: true,
    meanings: ["derivation" as const],
    limit: GRAPH_LIMIT,
    ...viewSelection(),
  };
  const [{ graph, parents }, text, around] = await Promise.all([
    call("trace.graph", input).then(async (graph) => ({
      graph,
      parents: await parentsOf(graph.nodes.map((n) => n.id)),
    })),
    call("trace.mermaid", input).catch(() => undefined),
    readAround(ref),
  ]);
  return { graph, mermaid: text?.mermaid, parents, around };
}

/** The row of an element in a group: a link that centres the graph on it. */
function groupRow(id: string, stale: boolean, centre: (id: string) => string): HTMLElement {
  const e = el(id);
  const invalid = isInvalid(store.mm, e?.status);
  return h(
    "a",
    {
      class: `grow${invalid ? " obs" : ""}`,
      href: centre(id),
      title: "Centre the graph on this element",
      "data-id": id,
    },
    e === undefined || shownId(e) === "" ? null : h("b", null, shownId(e)),
    h("span", null, e?.title ?? e?.shortId ?? id),
    invalid ? h("i", null, statusName(store.mm, e?.status)) : null,
    stale ? h("i", { class: "warn" }, "changed since linked") : null,
  );
}

interface Group {
  readonly name: string;
  readonly rows: HTMLElement[];
  /** How many there are; ReqSeq lists at most a hundred of what points to an element. */
  count: number;
}

/** The heading of the relations of `kind` that `element.get` or `trace.neighbourhood` gives, by the metamodel. */
const outName = ({ kind, property }: Relation): string =>
  sentence((property === true ? propDef(store.mm, kind)?.name : relKind(store.mm, kind)?.name) ?? kind);
const inName = ({ link, kind, property }: Around["incoming"][number]): string =>
  link === "reference"
    ? "Mentioned by"
    : sentence(
        relKind(store.mm, kind ?? "")?.["inverse-name"] ??
          relationGroupLabel({ kind, property: property === true, direction: "in" }, store.mm),
      );

/** The relations of `element` that the picture does not show, in the order ReqSeq gives them. */
function groupsOf(
  element: ElementGetOutput["element"],
  { incoming, children, parents, mentions }: Around,
  inPicture: ReadonlySet<string>,
  centre: (id: string) => string,
): Group[] {
  const groups = new Map<string, Group>();
  const add = (name: string, rows: readonly HTMLElement[], count = rows.length): void => {
    if (rows.length > 0) {
      const group = groups.get(name) ?? { name, rows: [], count: 0 };
      group.rows.push(...rows);
      group.count += count;
      groups.set(name, group);
    }
  };
  const out = element.relations.filter((r) => r.direction === "out");
  const row = (r: Relation): HTMLElement =>
    r.targetState === "available"
      ? groupRow(r.id, r.outdated === true, centre)
      : // No link: there is no one element to centre on.
        h("p", { class: "grow bad" }, relationText(r));
  add(
    "Other parents",
    once(out.filter((r) => r.meaning === "derivation"))
      .filter((r) => r.targetState !== "available" || (parents.has(r.id) && !inPicture.has(r.id)))
      .map(row),
  );
  for (const r of out.filter((x) => x.meaning !== "derivation")) {
    add(outName(r), [row(r)]);
  }
  add(
    "Other children",
    children.filter((id) => !inPicture.has(id)).map((id) => groupRow(id, false, centre)),
  );
  add(
    "Mentions",
    mentions.map((id) => groupRow(id, false, centre)),
  );
  for (const g of incoming) {
    add(
      inName(g),
      g.elements.map((e) => groupRow(e.id, false, centre)),
      g.count,
    );
  }
  return [...groups.values()];
}

function groupSection({ name, rows, count }: Group): HTMLElement {
  const list = h("div", { class: "grows" }, rows.slice(0, GROUP_ROWS));
  const cut =
    count > rows.length
      ? h("p", { class: "none" }, `Only the first ${String(rows.length)} are shown.`)
      : null;
  if (rows.length > GROUP_ROWS) {
    const more = h(
      "button",
      { type: "button", class: "grow more" },
      `Show ${String(rows.length - GROUP_ROWS)} more`,
    );
    more.addEventListener("click", () => {
      more.replaceWith(...rows.slice(GROUP_ROWS), ...(cut === null ? [] : [cut]));
      rows[GROUP_ROWS]?.focus();
    });
    list.append(more);
  } else if (cut !== null) {
    list.append(cut);
  }
  return h("section", null, h("h3", null, name, " ", h("b", null, count)), list);
}

const FILLS: Readonly<Record<string, string>> = {
  verified: "verified",
  indirect: "verified through its children",
  open: "open",
  failed: "failed",
  outdated: "evidence outdated",
};

/** What the fills of the picture and its strips mean, only those it has. */
const legend = (fills: ReadonlySet<string>, strips: boolean): HTMLElement =>
  h(
    "p",
    { class: "glegend" },
    Object.entries(FILLS)
      .filter(([fill]) => fills.has(fill))
      .map(([fill, words]) => h("span", { class: fill }, words)),
    strips ? h("span", { class: "slim" }, "same element again, for a further direct link") : null,
  );

/** The mark that waits for Esc; a page drawn again takes the place of the one before. */
let release: (() => void) | undefined;
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.defaultPrevented && document.querySelector("dialog[open]") === null) {
    release?.();
  }
});

/** The part below the picture: the other relations of one element, that of the page until another is marked. */
function groupsPart(
  page: { readonly element: ElementGetOutput["element"]; readonly around: Around },
  inPicture: ReadonlySet<string>,
  centre: (id: string) => string,
  from: string,
): { readonly box: HTMLElement; readonly show: (id: string | undefined) => void } {
  const box = h("div", { class: "garound" });
  let wanted: string | undefined;
  const draw = (id: string, content: Child): void => {
    const e = el(id);
    const actions = [
      id === page.element.id
        ? null
        : h("a", { class: "btn sm", href: centre(id), "data-ctl": "centre" }, "Centre the graph here"),
      e === undefined
        ? null
        : h("a", { class: "btn sm", href: tabHref("e", e, from), "data-ctl": "open" }, "Open element"),
    ];
    const name = nameOf(id);
    const title = titleOf(id);
    const focused = box.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset["ctl"]
      : null;
    box.replaceChildren(
      h(
        "header",
        { class: "sect-bar" },
        h(
          "h2",
          { class: "sect" },
          h("span", null, "Other relations of ", h("b", null, name), name === title ? null : ` · ${title}`),
        ),
        ...actions.filter((x) => x !== null),
      ),
      h("div", { class: "ggroups" }, content),
    );
    if (focused !== null) {
      // The control that had the focus can be gone, such as the button of an element no longer marked.
      const links = [...box.querySelectorAll<HTMLElement>("header a")];
      (links.find((x) => x.dataset["ctl"] === focused) ?? links[0])?.focus({ preventScroll: true });
    }
    box.setAttribute("aria-busy", "false");
  };
  const sections = (element: ElementGetOutput["element"], around: Around): Child => {
    const groups = groupsOf(element, around, inPicture, centre);
    return groups.length === 0
      ? h("p", { class: "none" }, "None: the graph shows every relation of it.")
      : groups.map(groupSection);
  };
  const read = async (id: string): Promise<void> => {
    if (box.childElementCount === 0) {
      // On a page drawn again the buttons stand at once, so that one of them keeps the focus.
      draw(id, null);
    }
    box.setAttribute("aria-busy", "true");
    let content: Child;
    try {
      const [got, around] = await Promise.all([call("element.get", { ref: id }), readAround(id)]);
      content = sections(got.element, around);
    } catch (error) {
      content = errorBox(error);
    }
    // Another element was marked, or none, while this one was read.
    if (wanted === id) {
      draw(id, content);
    }
  };
  return {
    box,
    show: (id) => {
      wanted = id;
      if (id === undefined) {
        draw(page.element.id, sections(page.element, page.around));
      } else {
        void read(id);
      }
    },
  };
}

/** The line above the picture: how much it shows, the switch, the copy button and the legend. */
function controls(
  { nodes }: TraceGraphOutput,
  chain: Chain,
  strips: boolean,
  toggle: HTMLElement | null,
  mermaid: string | undefined,
): HTMLElement {
  const shown = new Set(chain.ids);
  return h(
    "div",
    { class: "gctl" },
    h(
      "span",
      null,
      shown.size === 1
        ? "No derivations; its other relations stand below."
        : `${String(shown.size)} elements`,
    ),
    toggle,
    mermaid === undefined
      ? null
      : copyButton("Copy as Mermaid", "Copy as Mermaid", mermaid, "Graph copied as Mermaid."),
    legend(new Set(nodes.filter((n) => shown.has(n.id)).map(fillOf)), strips),
  );
}

/** The switch for the superseded children, only where it changes something; `gone` counts what it hides. */
function supersededSwitch(gone: number, hides: boolean, go: (hide: boolean) => string): HTMLElement | null {
  if (gone === 0) {
    return null;
  }
  const box = h("input", { type: "checkbox", name: "superseded", checked: !hides });
  box.addEventListener("change", () => {
    location.hash = go(!box.checked);
    keepFocusOn(parseHash(location.hash).hash, ".gctl [name=superseded]");
  });
  return h("label", { class: "check" }, box, `Show superseded (${String(gone)})`);
}

const isAlone = (element: ElementGetOutput["element"], { graph, around }: GraphData): boolean =>
  graph.nodes.length <= 1 &&
  !element.relations.some((r) => r.direction === "out") &&
  around.incoming.length + around.children.length + around.mentions.length === 0;

/** What ReqSeq says about a graph that is not whole. */
const notes = (graph: TraceGraphOutput): Child => [
  graph.incomplete
    ? h(
        "p",
        { class: "note" },
        "A repository of the workspace is not on this machine; elements there may belong to the chain too.",
      )
    : null,
  graph.problems.map((p) => h("p", { class: "note" }, p.message)),
];

/** The body of the graph page of `element`; `before` holds the page drawn until now. */
export function graphPage(
  data: GraphData,
  element: ElementGetOutput["element"],
  route: Route,
  before: ParentNode,
): Child {
  if (isAlone(element, data)) {
    return [
      h("div", { class: "empty" }, h("strong", null, "Nothing is linked to it yet.")),
      notes(data.graph),
    ];
  }
  const { graph } = data;
  const hides = route.params.get(HIDE) === "hide";
  const params = (hide: boolean): Record<string, string> => (hide ? { [HIDE]: "hide" } : {});
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const whole = chainOf(graph);
  const inForce = chainOf(
    graph,
    new Set(graph.nodes.filter((n) => n.marks.includes("superseded")).map((n) => n.id)),
  );
  const chain = hides ? inForce : whole;
  const inPicture = new Set(chain.ids);
  const centre = (id: string): string =>
    tabHref(GRAPH, el(id) ?? nodes.get(id) ?? { shortId: id }, route.hash, params(hides));

  let marked: string | undefined;
  const mark = (id: string | undefined): void => {
    const next = id === marked || id === graph.root ? undefined : id;
    if (next !== marked) {
      marked = next;
      picture.mark(marked);
      groups.show(marked);
    }
  };
  const picture = drawPicture({
    chain,
    nodes,
    parents: data.parents,
    pick: mark,
    centre: (id) => {
      location.hash = centre(id);
    },
  });
  const groups = groupsPart({ element, around: data.around }, inPicture, centre, route.hash);
  release = () => {
    if (picture.frame.isConnected) {
      mark(undefined);
    }
  };
  // The page drawn again for the same element, after a change of the workspace or of the switch, keeps its mark.
  const kept = markedIn(before, graph.root);
  if (kept !== undefined && inPicture.has(kept)) {
    mark(kept);
  } else {
    groups.show(undefined);
  }
  const toggle = supersededSwitch(whole.ids.length - inForce.ids.length, hides, (hide) =>
    tabHref(GRAPH, element, wayBack(route), params(hide)),
  );
  return [
    controls(graph, chain, picture.strips, toggle, data.mermaid),
    graph.truncated ? h("p", { class: "note" }, boundNote(graph.nodes.length)) : null,
    h("div", { class: "gframe" }, picture.frame, groups.box),
    notes(graph),
  ];
}
