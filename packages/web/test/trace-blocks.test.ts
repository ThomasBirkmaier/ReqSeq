// The rule of the trace graph (src/trace-blocks.ts): one full block per element, and every link touches somewhere.
import { describe, expect, it } from "vitest";
import type { Block, Chain, Plan } from "../src/trace-blocks.js";
import { SLIM, chainOf, placed, planOf } from "../src/trace-blocks.js";

type Graph = Parameters<typeof chainOf>[0];

/** A graph of `trace.graph` around `root` from "child parent" pairs, its nodes nearest first, above on a tie. */
function graphOf(root: string, ...pairs: readonly string[]): Graph {
  const ends = pairs.map((pair) => pair.split(" ") as [child: string, parent: string]);
  // Both walks go on through what the other one reached first, as those of ReqSeq do.
  const walk = (from: 0 | 1): Map<string, number> => {
    const steps = new Map([[root, 0]]);
    for (const [id, step] of steps) {
      for (const end of ends.filter((e) => e[from] === id)) {
        const other = end[from === 0 ? 1 : 0];
        if (!steps.has(other)) {
          steps.set(other, step + 1);
        }
      }
    }
    return steps;
  };
  const [up, down] = [walk(0), walk(1)];
  const level = [...new Set([...up.keys(), ...down.keys()])]
    .map((id): [string, number] => {
      const [above, below] = [up.get(id) ?? Infinity, down.get(id) ?? Infinity];
      return [id, above <= below ? -above : below];
    })
    .sort(([, a], [, b]) => Math.abs(a) - Math.abs(b) || a - b);
  return {
    root,
    nodes: level.map(([id, l]) => ({ id, level: l })),
    edges: ends.map(([source, target]) => ({ source, target, kind: "derives-from", outdated: false })),
  } as unknown as Graph;
}

const all = (block: Block): Block[] => [block, ...block.next.flatMap(all)];

/** A side as text: a strip in brackets, what touches a block in parentheses. */
const text = ({ next }: Block): string =>
  next
    .map((b) => {
      const outer = b.next.length === 0 ? "" : `(${text(b)})`;
      return `${b.slim ? `[${b.id}]` : b.id}${outer}`;
    })
    .join(" ");

const drawn = ({ parents, children, past }: Plan): { full: string[]; links: Set<unknown> } => {
  const blocks = [parents, ...all(parents).slice(1), ...all(children).slice(1)];
  return {
    full: blocks.filter((b) => !b.slim).map((b) => b.id),
    links: new Set([...blocks.map((b) => b.link), ...past.flatMap((p) => p.links)]),
  };
};

/** One full block per element, and every link in the picture. */
const complete = (chain: Chain): void => {
  const { full, links } = drawn(planOf(chain));
  expect([...full].sort()).toEqual([...chain.ids].sort());
  expect(chain.links.filter((l) => !links.has(l))).toEqual([]);
};

describe("the picture of a derivation chain", () => {
  it("puts parents and children on the two sides, each touching what it is linked with", () => {
    const chain = chainOf(graphOf("m", "m p", "p n", "c m", "d c"));
    const plan = planOf(chain);
    expect(text(plan.parents)).toBe("p(n)");
    expect(text(plan.children)).toBe("c(d)");
    expect(plan.past).toEqual([]);
    complete(chain);
  });

  it("stands an element at the end of the longest way, and shows a direct link beside it as a strip", () => {
    const chain = chainOf(graphOf("m", "m n", "m p", "p n"));
    expect(text(planOf(chain).parents)).toBe("p(n) [n]");
    complete(chain);
  });

  it("shows an element with two parents once, and its second link as a strip", () => {
    const chain = chainOf(graphOf("m", "a m", "b m", "x a", "x b"));
    expect(text(planOf(chain).children)).toBe("a(x) b([x])");
    complete(chain);
  });

  it("keeps the order of the nodes, strips last", () => {
    const chain = chainOf(graphOf("m", "z m", "y m", "a m", "a z"));
    expect(text(planOf(chain).children)).toBe("z(a) y [a]");
  });

  it("gives the direct links past the element in the middle rows of their own", () => {
    const chain = chainOf(graphOf("m", "m p", "c m", "d m", "d p", "c p"));
    const { past } = planOf(chain);
    expect(past.map((p) => [p.parent, p.links.map((l) => l.child)])).toEqual([["p", ["c", "d"]]]);
    complete(chain);
  });

  it("names both kinds of two relations between the same elements in one link", () => {
    const graph = graphOf("m", "c m", "c m");
    const [, second] = graph.edges;
    const edges = [
      ...graph.edges.slice(0, 1),
      ...(second === undefined ? [] : [{ ...second, kind: "refines", outdated: true }]),
    ];
    expect(chainOf({ ...graph, edges }).links).toEqual([
      { child: "c", parent: "m", kinds: ["derives-from", "refines"], outdated: true },
    ]);
  });

  it("ends in a cycle, with one full block for each element on the side of its level", () => {
    const pairs = ["a n", "a b", "b c", "c a", "d a"];
    for (const root of ["a", "b", "c", "d", "n"]) {
      complete(chainOf(graphOf(root, ...pairs, "a a")));
    }
    expect(text(planOf(chainOf(graphOf("d", ...pairs))).parents)).toBe("a(n b(c([a])))");
  });

  it("holds for any chain, with and without cycles", () => {
    // A fixed sequence of pseudo-random numbers, so that a failure comes again.
    let seed = 7;
    const next = (to: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % to;
    };
    for (let run = 0; run < 300; run += 1) {
      const count = 2 + next(9);
      const cycles = run % 3 === 0;
      const pairs = Array.from({ length: next(count * 2) + 1 }, () => {
        const [a, b] = [next(count), next(count)];
        return cycles ? `${String(a)} ${String(b)}` : `${String(Math.max(a, b))} ${String(Math.min(a, b))}`;
      });
      complete(chainOf(graphOf(String(next(count)), ...pairs)));
    }
  });
});

describe("hiding superseded children", () => {
  it("hides them and what hangs only on them, and keeps the parents", () => {
    const graph = graphOf("m", "m p", "old m", "x old", "both old", "both m");
    const chain = chainOf(graph, new Set(["old", "p", "m"]));
    expect([...chain.ids].sort()).toEqual(["both", "m", "p"]);
    complete(chain);
  });
});

describe("the places of the blocks", () => {
  it("fills the height of the picture on both sides, a block as high as what touches it", () => {
    const { blocks, columns, middle, height } = placed(
      planOf(chainOf(graphOf("m", "m p", "m n", "p n", "a m", "b m", "c b", "d b"))),
    );
    expect({ columns, middle }).toEqual({ columns: 5, middle: 2 });
    const at = (id: string, slim = false) => blocks.find((b) => b.block.id === id && b.block.slim === slim);
    expect(at("m")).toMatchObject({ top: 0, height, column: 2 });
    expect(at("n", true)?.height).toBe(SLIM);
    expect(at("b")?.height).toBe((at("c")?.height ?? 0) + (at("d")?.height ?? 0));
    // What ends its line reaches to the edge of the picture.
    expect(at("a")).toMatchObject({ column: 3, columns: 2 });
    expect((at("a")?.height ?? 0) + (at("b")?.height ?? 0)).toBeCloseTo(height);
    expect(at("n")).toMatchObject({ column: 0, columns: 1 });
  });
});
