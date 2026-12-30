// The picture of the trace graph as pure data: which block stands where, without any DOM. The rule of the picture is
// that blocks that touch are linked, and that every link touches somewhere. Each element has one full block. Every
// further direct link is a slim strip that repeats the element where the link belongs. A link from a parent to a
// child past the element in the middle belongs to neither side: `past` holds those. Which elements and links there
// are, and their order, is ReqSeq's (`trace.graph`).
import type { TraceGraphOutput } from "@reqseq/core";

/** The links from one child to one parent: several kinds can lead to the same parent. */
export interface Link {
  readonly child: string;
  readonly parent: string;
  /** The keys of the relation kinds, in the order ReqSeq gives them. */
  readonly kinds: readonly string[];
  readonly outdated: boolean;
}

/** The derivation chain of `root`: its elements in the order of ReqSeq, and the links between them. */
export interface Chain {
  readonly root: string;
  readonly ids: readonly string[];
  /** The elements that stand on the side of the parents; the others but `root` stand on that of the children. */
  readonly above: ReadonlySet<string>;
  readonly links: readonly Link[];
}

type Graph = Pick<TraceGraphOutput, "root" | "nodes" | "edges">;

const grouped = (links: readonly Link[], by: "child" | "parent"): ReadonlyMap<string, readonly Link[]> => {
  const groups = new Map<string, Link[]>();
  for (const link of links) {
    groups.set(link[by], [...(groups.get(link[by]) ?? []), link]);
  }
  return groups;
};

/** Everything reached from `start` along `links`, from `from` to `to`; `start` itself only in a cycle. */
export function reach(links: readonly Link[], start: string, from: "child" | "parent"): Set<string> {
  const next = grouped(links, from);
  const to = from === "child" ? "parent" : "child";
  const seen = new Set<string>();
  const queue = [start];
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    for (const link of next.get(at) ?? []) {
      if (!seen.has(link[to])) {
        seen.add(link[to]);
        queue.push(link[to]);
      }
    }
  }
  return seen;
}

/** The chain of `graph`, without the children in `hidden` and what hangs only on them. */
export function chainOf(graph: Graph, hidden: ReadonlySet<string> = new Set()): Chain {
  const links = new Map<string, Link>();
  for (const { source: child, target: parent, kind, outdated } of graph.edges) {
    if (child === parent) {
      continue;
    }
    const key = `${child} ${parent}`;
    const link = links.get(key);
    links.set(key, {
      child,
      parent,
      kinds: [...new Set([...(link?.kinds ?? []), ...(kind === undefined ? [] : [kind])])],
      outdated: outdated || link?.outdated === true,
    });
  }
  const all = [...links.values()];
  const above = new Set(graph.nodes.filter((n) => n.level < 0).map((n) => n.id));
  const stays = (id: string): boolean => above.has(id) || id === graph.root || !hidden.has(id);
  const shown = new Set([
    graph.root,
    ...above,
    ...reach(
      all.filter((l) => stays(l.child)),
      graph.root,
      "parent",
    ),
  ]);
  return {
    root: graph.root,
    ids: graph.nodes.map((n) => n.id).filter((id) => shown.has(id)),
    above,
    links: all.filter((l) => shown.has(l.child) && shown.has(l.parent)),
  };
}

/** A block of one side, and what touches it on its outer edge. */
export interface Block {
  readonly id: string;
  /** The link that makes it touch its neighbour toward the middle; none for the element in the middle. */
  readonly link: Link | undefined;
  /** A strip: the element has its full block elsewhere. */
  readonly slim: boolean;
  readonly next: readonly Block[];
  /** How many columns stand beyond it. */
  readonly depth: number;
  /** How many full rows it needs. */
  readonly rows: number;
}

/** The links of one parent past the element in the middle. */
export interface Past {
  readonly parent: string;
  readonly links: readonly Link[];
}

export interface Plan {
  readonly parents: Block;
  readonly children: Block;
  readonly past: readonly Past[];
}

/**
 * The links beside a longer way between the same two elements. In a cycle every link has one, so only a way through
 * an element of neither end's cycle counts.
 */
function shortCuts(links: readonly Link[]): ReadonlySet<Link> {
  const byParent = grouped(links, "parent");
  const below = new Map([...byParent.keys()].map((id) => [id, reach(links, id, "parent")]));
  const leads = (from: string, to: string): boolean => below.get(from)?.has(to) === true;
  const sameCycle = (a: string, b: string): boolean => leads(a, b) && leads(b, a);
  return new Set(
    links.filter(
      ({ child, parent }) =>
        !sameCycle(parent, child) &&
        [...(below.get(parent) ?? [])].some(
          (between) =>
            between !== child &&
            leads(between, child) &&
            !sameCycle(parent, between) &&
            !sameCycle(between, child),
        ),
    ),
  );
}

export function planOf(chain: Chain): Plan {
  const rank = new Map(chain.ids.map((id, at) => [id, at]));
  const rankOf = (id: string): number => rank.get(id) ?? 0;
  const short = shortCuts(chain.links);
  const drawn = new Set<Link>();
  const block = (id: string, link: Link | undefined, slim: boolean, next: readonly Block[]): Block => {
    const rows = next.reduce((sum, b) => sum + b.rows, 0);
    return {
      id,
      link,
      slim,
      next,
      depth: next.length === 0 ? 0 : 1 + Math.max(...next.map((b) => b.depth)),
      rows: rows === 0 && !slim ? 1 : rows,
    };
  };
  const side = (up: boolean): Block => {
    const near = grouped(chain.links, up ? "child" : "parent");
    const met = new Set([chain.root]);
    const follow = (id: string): Block[] => {
      const full: Block[] = [];
      const strips: Block[] = [];
      const links = (near.get(id) ?? [])
        .map((link) => ({ link, other: up ? link.parent : link.child }))
        .sort((a, b) => rankOf(a.other) - rankOf(b.other));
      for (const { link, other } of links) {
        drawn.add(link);
        if (met.has(other) || short.has(link)) {
          strips.push(block(other, link, true, []));
          continue;
        }
        met.add(other);
        // In a cycle an element can lie on both sides. Its full block stands on one; on the other its strip leads on.
        if (chain.above.has(other) === up) {
          full.push(block(other, link, false, follow(other)));
        } else {
          strips.push(block(other, link, true, follow(other)));
        }
      }
      return [...full, ...strips];
    };
    return block(chain.root, undefined, false, follow(chain.root));
  };
  const parents = side(true);
  const children = side(false);
  const past = grouped(
    chain.links.filter((l) => !drawn.has(l)),
    "parent",
  );
  return {
    parents,
    children,
    past: [...past]
      .map(([parent, links]) => ({
        parent,
        links: [...links].sort((a, b) => rankOf(a.child) - rankOf(b.child)),
      }))
      .sort((a, b) => rankOf(a.parent) - rankOf(b.parent)),
  };
}

/** The height of a strip, in CSS pixels. */
export const SLIM = 26;

/** A block with its place: columns counted from the left edge of the picture, `top` and `height` in CSS pixels. */
export interface Placed {
  readonly block: Block;
  readonly side: "middle" | "parents" | "children";
  readonly column: number;
  readonly columns: number;
  readonly top: number;
  readonly height: number;
}

export interface Picture {
  readonly blocks: readonly Placed[];
  readonly columns: number;
  /** The column of the element in the middle. */
  readonly middle: number;
  readonly height: number;
}

/** The least height of a block with a line of small text below its title. */
const TALL = 64;
/** The height of a full row: the more rows, the lower, so that the usual chain fits on a screen. */
const rowHeight = (rows: number): number =>
  rows === 1 ? 96 : rows <= 4 ? 88 : rows <= 7 ? 74 : rows <= 10 ? 60 : 46;

/**
 * Places the blocks of `plan`: each as high as what touches it outside, with the spare height in the full rows. The
 * elements in `tall` need room for a line more than their title.
 */
export function placed({ parents, children }: Plan, tall: ReadonlySet<string> = new Set()): Picture {
  const row = rowHeight(Math.max(parents.rows, children.rows));
  const least = (b: Block): number =>
    Math.max(
      b.slim ? SLIM : tall.has(b.id) ? Math.max(row, TALL) : row,
      b.next.reduce((sum, x) => sum + least(x), 0),
    );
  const height = Math.max(least(parents), least(children));
  const middle = parents.depth;
  const columns = parents.depth + 1 + children.depth;
  const blocks: Placed[] = [{ block: parents, side: "middle", column: middle, columns: 1, top: 0, height }];
  const place = (
    side: "parents" | "children",
    inner: Block,
    step: number,
    from: number,
    room: number,
  ): void => {
    const spare = Math.max(0, room - inner.next.reduce((sum, b) => sum + least(b), 0));
    const rows = inner.next.reduce((sum, b) => sum + b.rows, 0);
    let top = from;
    for (const b of inner.next) {
      const own = least(b) + (rows === 0 ? 0 : (spare * b.rows) / rows);
      // What ends its line reaches to the outer edge, so that the picture has no holes.
      const wide = b.slim || b.next.length > 0 ? 1 : (side === "parents" ? parents : children).depth - step;
      blocks.push({
        block: b,
        side,
        column: side === "parents" ? middle - step - wide : middle + 1 + step,
        columns: wide,
        top,
        height: own,
      });
      place(side, b, step + 1, top, own);
      top += own;
    }
  };
  place("parents", parents, 0, 0, height);
  place("children", children, 0, 0, height);
  return { blocks, columns, middle, height };
}
