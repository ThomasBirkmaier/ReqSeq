// The picture of the trace graph: the blocks trace-blocks.ts places, as buttons. A click on one marks everything its
// element comes from and leads to; the pointer and the keyboard focus show the same for a moment.
import type { TraceGraphOutput } from "@reqseq/core";
import { degreePercent } from "@reqseq/core/displays";
import type { Child } from "../dom.js";
import { h } from "../dom.js";
import { verificationMark, verificationWord } from "../marks.js";
import { isInvalid, isReq, relKind, sentence, statusName, typeName } from "../meaning.js";
import { el, hasVariants, shownId, store } from "../store.js";
import type { Chain, Link, Past, Placed } from "../trace-blocks.js";
import { SLIM, placed, planOf, reach } from "../trace-blocks.js";

export type Node = TraceGraphOutput["nodes"][number];

/** The parents of each element of the graph, with the words for one that is not on this machine. */
export type Parents = ReadonlyMap<string, readonly { readonly id: string; readonly missing?: string }[]>;

/** What the picture draws, and where its clicks go. */
export interface PictureInput {
  readonly chain: Chain;
  readonly nodes: ReadonlyMap<string, Node>;
  /** The parents of an element, also those outside the picture. */
  readonly parents: Parents;
  /** A click on a block, or on an empty spot. */
  readonly pick: (id: string | undefined) => void;
  /** A double click on another element than the one in the middle. */
  readonly centre: (id: string) => void;
}

export interface Picture {
  readonly frame: HTMLElement;
  /** Shows `id` as marked, or nothing. */
  readonly mark: (id: string | undefined) => void;
  /** Whether an element stands in a strip somewhere. */
  readonly strips: boolean;
}

/** How the page names an element: its identifier, else its title. */
export const nameOf = (id: string): string => {
  const e = el(id);
  return e === undefined ? id : shownId(e) === "" ? (e.title ?? e.shortId) : shownId(e);
};
export const titleOf = (id: string): string => {
  const title = el(id)?.title ?? "";
  return title === "" ? nameOf(id) : title;
};

/** `text` as it goes on in a sentence; a word in capitals keeps them. */
const inSentence = (text: string): string =>
  /^\p{Lu}\p{Ll}/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/** The relation of `link` in words, as read in the block of its parent or of its child. */
const linkWords = (link: Link, inParent: boolean): string =>
  link.kinds
    .map((key) => {
      const kind = relKind(store.mm, key);
      const name = kind?.name ?? key;
      return sentence(inParent ? (kind?.["inverse-name"] ?? `← ${name}`) : name);
    })
    .map((name, at) => (at === 0 ? name : inSentence(name)))
    .join(" and ");

/** The same with the element at the other end, and whether that changed since. */
const relationOf = (link: Link, inParent: boolean): string =>
  `${linkWords(link, inParent)} ${nameOf(inParent ? link.child : link.parent)}`;
const staleWords = (stale: boolean): string => (stale ? ", changed since" : "");

/** The class of the fill of a node, from its verification; empty without one. */
export const fillOf = (node: Node): string =>
  isInvalid(store.mm, node.status)
    ? ""
    : (node.verification?.[0]?.status ?? (node.degree?.share === 1 ? "verified" : ""));

const requirementMark = (node: Node, status: string): HTMLElement | null => {
  const count =
    node.criteria === undefined ? "" : `${String(node.criteria.verified)}/${String(node.criteria.total)}`;
  const words: Readonly<Record<string, string>> = {
    indirect: "through its children",
    verified: count === "" ? "verified" : count,
    open: count === "" ? "open" : count,
  };
  const mark = verificationMark(status, words[status] ?? `${status} ${count}`.trim());
  // The count alone does not say its status to someone who does not see the fill.
  mark?.prepend(h("span", { class: "sr" }, `${verificationWord(status)}: `));
  return mark;
};

/** The verification of a node in words: a retired one shows its status, a need its degree. */
function markOf(node: Node): HTMLElement | null {
  if (isInvalid(store.mm, node.status)) {
    return h("span", { class: "tt-obs" }, statusName(store.mm, node.status));
  }
  const status = node.verification?.[0]?.status;
  if (status !== undefined) {
    return requirementMark(node, status);
  }
  if (node.degree?.share !== undefined) {
    const sr = h("span", { class: "sr" }, " verified");
    return h("span", { class: "deg" }, degreePercent(node.degree.share), sr);
  }
  return isReq(store.mm, node.type) && hasVariants()
    ? h("span", { class: "deg", title: "It does not apply in the chosen view." }, "not in this view")
    : null;
}

/** A block on the page. `links` are those a strip stands for; a full block has none. */
interface Drawn {
  readonly id: string;
  readonly links: readonly Link[] | undefined;
  readonly box: HTMLElement;
}

/** What a mark lights up: the blocks of its element, and those of what it comes from and leads to. */
interface Lit {
  readonly id: string;
  readonly near: ReadonlySet<string>;
  readonly on: (drawn: Drawn) => boolean;
}

function litBy(chain: Chain, id: string): Lit {
  const from = reach(chain.links, id, "child");
  const to = reach(chain.links, id, "parent");
  const inWay = ({ child, parent }: Link): boolean =>
    child === id ||
    parent === id ||
    (from.has(child) && from.has(parent)) ||
    (to.has(child) && to.has(parent));
  return {
    id,
    near: new Set(
      chain.links.flatMap((l) => (l.child === id ? [l.parent] : l.parent === id ? [l.child] : [])),
    ),
    on: (drawn) =>
      drawn.links === undefined
        ? drawn.id === id || from.has(drawn.id) || to.has(drawn.id)
        : drawn.links.some(inWay),
  };
}

type Place = Pick<Placed, "column" | "columns" | "top" | "height">;

/** The attributes, content and place of a block; `drawPicture` gives it its events. */
interface Box extends Omit<Drawn, "box"> {
  readonly cls: string;
  readonly title: string;
  readonly at: Place;
  readonly content: Child;
}

const joined = (parts: readonly string[]): string => parts.filter((x) => x !== "").join(" · ");
const idPart = (id: string): HTMLElement | null =>
  shownId(el(id)) === "" ? null : h("b", null, shownId(el(id)));
const obsClass = (node: Node): string => (isInvalid(store.mm, node.status) ? " obs" : "");

/** The one full block of an element. */
function fullBox({ block, side, ...at }: Placed, node: Node, outside: readonly string[], root: boolean): Box {
  const { link } = block;
  const type = typeName(store.mm, node.type);
  const missing = (node.verification?.[0]?.missingChildren ?? []).map(nameOf);
  const waits = missing.length === 0 ? "" : `waits for ${missing.join(", ")}`;
  const also = outside.length === 0 ? "" : `other parents: ${outside.join(", ")}`;
  const roomy = also !== "" && at.height >= 74;
  // As many lines of the title as the block has room for: 18 px each, 16 px for each further line of small text.
  const room = at.height - 26 - (waits === "" ? 0 : 16) - (roomy ? 16 : 0);
  const text = h("span", { class: "gt" }, titleOf(node.id));
  text.style.setProperty("-webkit-line-clamp", String(Math.max(1, Math.min(4, Math.floor(room / 18)))));
  const stale = link?.outdated === true;
  const words = link === undefined ? type : `${relationOf(link, side === "parents")}${staleWords(stale)}`;
  return {
    id: node.id,
    links: undefined,
    cls: `${fillOf(node)}${root ? " root" : ""}${obsClass(node)}`,
    title: joined([type, titleOf(node.id), waits, also]),
    at,
    content: [
      h(
        "span",
        { class: "gk" },
        idPart(node.id),
        h("span", { class: `rel${stale ? " warn" : ""}` }, words),
        markOf(node),
      ),
      text,
      waits === "" ? null : h("span", { class: "waits" }, waits),
      roomy ? h("span", { class: "also" }, also) : null,
    ],
  };
}

/** A strip: the element of `node` once more, for `links`. */
function stripBox(node: Node, links: readonly Link[], words: string, stale: boolean, at: Place): Box {
  return {
    id: node.id,
    links,
    cls: `slim ${fillOf(node)}${obsClass(node)}`,
    title: `${joined([shownId(node), titleOf(node.id)])}. The same element once more, because this link is direct as well.`,
    at,
    content: h(
      "span",
      { class: "gk" },
      idPart(node.id),
      h("span", { class: `rel${stale ? " warn" : ""}` }, `also ${words}${staleWords(stale)}`),
      h("span", { class: "gt" }, titleOf(node.id)),
    ),
  };
}

const linkBox = (node: Node, link: Link, inParent: boolean, at: Place): Box =>
  stripBox(node, [link], inSentence(relationOf(link, inParent)), link.outdated, at);

/** The rows below the picture: each parent over its column and the middle, beside it one row per child. */
function pastBoxes(
  past: readonly Past[],
  nodes: PictureInput["nodes"],
  middle: number,
  from: number,
): { readonly boxes: readonly Box[]; readonly bottom: number } {
  const boxes: Box[] = [];
  let top = from;
  const column = Math.max(0, middle - 1);
  for (const { parent, links } of past) {
    const node = nodes.get(parent);
    const kinds = [...new Set(links.map((l) => inSentence(linkWords(l, true))))];
    if (node !== undefined) {
      const words = `${kinds.join(" and ")} ${links.map((l) => nameOf(l.child)).join(", ")}`;
      const at = { column, columns: middle + 1 - column, top, height: SLIM * links.length };
      boxes.push(stripBox(node, links, words, false, at));
    }
    for (const link of links) {
      const child = nodes.get(link.child);
      if (child !== undefined) {
        boxes.push(linkBox(child, link, false, { column: middle + 1, columns: 1, top, height: SLIM }));
      }
      top += SLIM;
    }
    top += 6;
  }
  return { boxes, bottom: top };
}

/** The upper part of a high block in whose middle its words stand, in CSS pixels. */
const WORDS_WITHIN = 560;

/** The button of `box`, in its place. */
function button({ id, links, cls, title, at, content }: Box): HTMLElement {
  const made = h(
    "button",
    {
      type: "button",
      class: `gblock ${cls}`,
      title,
      "aria-pressed": "false",
      // A strip repeats the element of a full block, so it has a name of its own.
      ...(links === undefined
        ? { "data-id": id }
        : { "data-strip": id, "data-value": links.map((l) => `${l.child} ${l.parent}`).join(" ") }),
    },
    content,
  );
  const top = Math.round(at.top);
  // The words stand in the middle of the block, in a very high one near its top, where the page opens.
  made.style.setProperty(
    "padding-bottom",
    `${String(Math.max(0, Math.round(at.height) - WORDS_WITHIN) + 4)}px`,
  );
  made.style.setProperty("--column", String(at.column));
  made.style.setProperty("--span", String(at.columns));
  made.style.setProperty("top", `${String(top + 1)}px`);
  made.style.setProperty("height", `${String(Math.round(at.top + at.height) - top - 2)}px`);
  return made;
}

const heads = (middle: number, columns: number): HTMLElement => {
  const line = h(
    "div",
    { class: "gheads" },
    middle === 0 ? null : h("h2", null, "Where it comes from"),
    middle === columns - 1 ? null : h("h2", { class: "right" }, "What is derived from it"),
  );
  line.style.setProperty("--column", String(middle + 1));
  line.style.setProperty("--columns", String(columns));
  return line;
};

export function drawPicture({ chain, nodes, parents, pick, centre }: PictureInput): Picture {
  const plan = planOf(chain);
  const waiting = [...nodes.values()].filter((n) => n.verification?.[0]?.missingChildren !== undefined);
  const { blocks, columns, middle, height } = placed(plan, new Set(waiting.map((n) => n.id)));
  const shown = new Set(chain.ids);
  const boxes = blocks.flatMap((at): Box[] => {
    const { id, link, slim } = at.block;
    const node = nodes.get(id);
    if (node === undefined) {
      return [];
    }
    return [
      slim && link !== undefined
        ? linkBox(node, link, at.side === "parents", at)
        : fullBox(
            at,
            node,
            (parents.get(id) ?? []).filter((p) => !shown.has(p.id)).map((p) => p.missing ?? nameOf(p.id)),
            id === chain.root,
          ),
    ];
  });
  const past = pastBoxes(plan.past, nodes, middle, height + 26);
  const canvas = h("div", { class: "gcanvas", "data-centre": chain.root });
  canvas.style.setProperty("--columns", String(columns));
  canvas.style.setProperty("height", `${String(plan.past.length === 0 ? height : past.bottom)}px`);

  let marked: string | undefined;
  const drawn: Drawn[] = [];
  const show = (id: string | undefined): void => {
    const lit = id === undefined ? undefined : litBy(chain, id);
    canvas.classList.toggle("hot", lit !== undefined);
    for (const each of drawn) {
      const { classList } = each.box;
      const on = lit?.on(each) ?? false;
      classList.toggle("on", on);
      classList.toggle("same", on && each.id === id);
      classList.toggle("near", on && each.links === undefined && lit?.near.has(each.id) === true);
    }
  };
  const rest = (): void => {
    show(marked);
  };
  const add = (box: Box): void => {
    const made = button(box);
    made.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") {
        show(box.id);
      }
    });
    made.addEventListener("pointerleave", rest);
    made.addEventListener("focus", () => {
      if (made.matches(":focus-visible")) {
        show(box.id);
      }
    });
    made.addEventListener("blur", rest);
    made.addEventListener("click", (event) => {
      event.stopPropagation();
      pick(box.id);
    });
    made.addEventListener("dblclick", () => {
      if (box.id !== chain.root) {
        centre(box.id);
      }
    });
    drawn.push({ id: box.id, links: box.links, box: made });
    canvas.append(made);
  };
  boxes.forEach(add);
  if (plan.past.length > 0) {
    const caption = h("p", { class: "gpast" }, `Direct links past ${nameOf(chain.root)}`);
    caption.style.setProperty("--column", String(Math.max(0, middle - 1)));
    caption.style.setProperty("top", `${String(height + 6)}px`);
    canvas.append(caption);
    past.boxes.forEach(add);
  }
  const frame = h(
    "div",
    { class: "gscroll", role: "region", tabindex: 0, "aria-label": "Trace graph" },
    columns === 1 ? null : heads(middle, columns),
    canvas,
  );
  frame.addEventListener("click", () => {
    pick(undefined);
  });
  return {
    frame,
    strips: drawn.some((d) => d.links !== undefined),
    mark: (id) => {
      marked = id;
      for (const { id: each, box } of drawn) {
        box.setAttribute("aria-pressed", String(each === id));
      }
      rest();
    },
  };
}

/** The element marked in the picture drawn before for the same element in the middle. */
export const markedIn = (page: ParentNode, centre: string): string | undefined =>
  page.querySelector<HTMLElement>(
    `.gcanvas[data-centre="${CSS.escape(centre)}"] .gblock[aria-pressed="true"][data-id]`,
  )?.dataset["id"];

/** Scrolls a graph wider than its frame to the element it is about. */
export const centreGraph = (page: ParentNode): void => {
  const frame = page.querySelector<HTMLElement>(".gscroll");
  const node = page.querySelector<HTMLElement>(".gscroll .gblock.root");
  if (frame !== null && node !== null) {
    const outer = frame.getBoundingClientRect();
    const inner = node.getBoundingClientRect();
    frame.scrollLeft += inner.left + inner.width / 2 - (outer.left + outer.width / 2);
  }
};
