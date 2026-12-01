import { describe, expect, it } from "vitest";
import type { Visible } from "./visible-markdown.js";
import { visibleMarkdown, visibleOfEvents, visibleOfTree, visiblePlain } from "./visible-markdown.js";

/** CommonMark constructs a snippet may parse (no GFM syntax), each short enough to combine. */
const FRAGMENTS: readonly string[] = [
  "plain words",
  "  leading and trailing  ",
  "a *b* c",
  "a **b** c",
  "a _b_ and __c__",
  "*unclosed emphasis",
  "un*closed*inside",
  "***strong em***",
  "x \\* y \\\\ z \\[n\\]",
  "&amp; &lt;b&gt; &#65; &#x42; &copy; &#0; &bogus;",
  "caf&eacute;s",
  "fo&#111;bar",
  "`code`",
  "`` co`de ``",
  "` lead `",
  "`code\nover lines`",
  "[a link](https://example.com/x)",
  '[a link](<dest with space> "a title")',
  "[link *em* `code`](x)",
  "[wrapped\nlink text](x\n'title')",
  "[ref]",
  "[text][ref]",
  "[ref][]",
  "[undefined ref]",
  "![an *alt* text](i.png)",
  "![alt `code` <b>html</b> [inner](u) ![nested *n*](v)](w)",
  "![ref]",
  "![alt\nover lines](i.png)",
  "<https://example.com/auto>",
  "<mail@example.com>",
  "inline <span>html</span> here",
  "<!-- a comment -->",
  "hard  \nbreak",
  "hard\\\nbreak",
  "soft\nbreak",
  "# Heading *one*",
  "## Heading ##",
  "Setext\n===",
  "Setext two\nlines\n---",
  "> quoted *text*\n> more",
  "> lazy\ncontinuation",
  "- item one\n- item *two*",
  "1. first\n2. second",
  "- outer\n  - inner",
  "-\n- after empty",
  "- a\n\n  b",
  "```\nfenced *code*\n\n  kept\n```",
  "```js info\nwith info\n```",
  "~~~\ntilde fence",
  "    indented code\n    two",
  "<div>\nhtml *block*\n</div>",
  "***",
  "---",
  "[ref]: https://example.com",
  '[other]: <x> "title"',
  "trailing backslash \\",
  "1) paren item",
  "_ under _ score",
  "snake_case_word",
  "a\r\nb",
  "```\r\ncrlf code\r\n```",
  "> ```\n> fenced in a quote\n> ```",
  "- ```\n  fenced in an item\n  ```",
  "> - quoted item\n>   more",
  "`` ` ``",
  "![](empty.png) after",
  "![alt  \nhard break](i.png)",
  "<a href='x'>\nhtml text over lines</a>",
  "",
];

const SEPARATORS = [" ", "\n", "\n\n"];

/** Bounds as a set: `readEvents` adds none for a list item, whose blocks bound it at the same offsets. */
const normal = (visible: Visible): Visible => ({ ...visible, bounds: [...new Set(visible.bounds)] });

describe("visibleOfEvents", () => {
  it("reads every construct and pair of constructs as the mdast tree does", () => {
    const cases: string[] = [];
    for (const first of FRAGMENTS) {
      for (const separator of SEPARATORS) {
        for (const second of FRAGMENTS) {
          cases.push(`${first}${separator}${second}`);
        }
      }
    }
    for (const markdown of cases) {
      const references = "\n\n[ref]: x\n[undefined]: y";
      const source = `${markdown}${references}`;
      expect(normal(visibleOfEvents(source, markdown.length)), JSON.stringify(markdown)).toEqual(
        normal(visibleOfTree(source, markdown.length, undefined, false)),
      );
    }
  });

  it("reads all constructs in one document as the mdast tree does", () => {
    const markdown = FRAGMENTS.join("\n\n");
    expect(normal(visibleOfEvents(markdown, markdown.length))).toEqual(
      normal(visibleOfTree(markdown, markdown.length, undefined, false)),
    );
  });

  it("parses each document as by a parser of its own: definitions and lazy lines do not carry over", () => {
    expect(visibleOfEvents("[ref]: x", 0).text).toBe("");
    expect(visibleOfEvents("[ref]", 5).text).toBe("[ref] ");
    expect(visibleOfEvents("> a\nlazy", 8).text).toBe("a lazy ");
    expect(visibleOfEvents("b\nc", 3)).toEqual(visibleOfTree("b\nc", 3, undefined, false));
  });

  it("leaves out the blocks from `length` on", () => {
    expect(visibleOfEvents("seen\n\n# not seen\n\n```\nnot\n```", 4).text).toBe("seen ");
  });
});

describe("visibleMarkdown", () => {
  it("reads GFM syntax through the tree, a table row alone when one is asked for", () => {
    expect(visibleMarkdown("a ~~b~~ c", 9).text).toBe("a b c ");
    const table = "| h1 | h2 |\n| --- | --- |\n| c1 | c2 |";
    expect(visibleMarkdown(table, table.length, -1).text.trim()).toBe("c1 c2");
    expect(visibleMarkdown(table, table.length, 0).text.trim()).toBe("h1 h2");
  });

  it("reads CommonMark through the events", () => {
    expect(visibleMarkdown("a [b](x) *c*", 12)).toEqual(visibleOfTree("a [b](x) *c*", 12, undefined, false));
  });
});

describe("visiblePlain", () => {
  it("is one run with white space collapsed", () => {
    expect(visiblePlain("  a \n b ")).toEqual({ text: "a b ", runs: [0, 4], bounds: [] });
    expect(visiblePlain(" ")).toEqual({ text: "", runs: [], bounds: [] });
  });
});
