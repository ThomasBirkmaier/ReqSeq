// The links and images of a text written from a Markdown tree (link-destination.ts, ADR-0022 "Writing").
import type { Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown, gfmToMarkdown } from "mdast-util-gfm";
import { toMarkdown } from "mdast-util-to-markdown";
import { gfm } from "micromark-extension-gfm";
import { describe, expect, it } from "vitest";
import { linkHandlers, referencesOnOneLine } from "./link-destination.js";
import { inlineReferences, markdownLinks } from "./index.js";

const read = (text: string): Root =>
  fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
const write = (tree: Nodes): string =>
  toMarkdown(tree, { extensions: [gfmToMarkdown()], handlers: linkHandlers }).replace(/\n$/, "");
const paragraph = (...children: Extract<Nodes, { type: "paragraph" }>["children"]): Nodes => ({
  type: "paragraph",
  children,
});
const text = (value: string) => ({ type: "text", value }) as const;

/** The URL of each link and image of `tree`, in order. */
const urls = (tree: Nodes): string[] => [
  ...("url" in tree ? [tree.url] : []),
  ...("children" in tree ? tree.children.flatMap(urls) : []),
];

const ID = "0b7f0b0e-0000-4000-8000-000000000001";

describe("linkHandlers", () => {
  it.each([
    ["https://a.b/c?d=1&e=2&f", "https://a.b/c?d=1&e=2&f"],
    ["a?b&copy=1&nosuchname;&#;", "a?b&copy=1&nosuchname;&#;"],
    ["a?b&amp;c&#38;d&#x26;e&f", "a?b\\&amp;c\\&#38;d\\&#x26;e&f"],
    ["a_b_*c*~~d~~[e]`f`!g", "a_b_*c*~~d~~[e]`f`!g"],
    ["a(b(c))d", "a(b(c))d"],
    ["a)b(c)d(e", "a\\)b(c)d\\(e"],
    ["(".repeat(32) + ")".repeat(32), "(".repeat(32) + ")".repeat(32)],
    ["(".repeat(33) + ")".repeat(33), "\\(".repeat(33) + "\\)".repeat(33)],
    ["a\\b\\&c\\(d)", "a\\b\\\\&c\\\\(d)"],
    ["<a>", "\\<a>"],
    ["a b&c(d<[e]>", "<a b&c(d\\<[e]\\>>"],
    ["", ""],
  ])("writes the destination %s with only the escapes it needs", (url, written) => {
    const tree = paragraph({ type: "link", url, children: [text("x")] }, text(" "), {
      type: "image",
      url,
      alt: "y",
      title: "t&u",
    });
    const markdown = write(tree);
    expect(markdown).toBe(`[x](${written}) ![y](${written === "" ? "<>" : written} "t\\&u")`);
    expect(urls(read(markdown))).toEqual([url, url]);
    expect(markdownLinks(markdown)).toHaveLength(2);
  });

  it("keeps the escape of a pipe in a table", () => {
    expect(write(read("| a |\n| - |\n| [x](b\\|c&d(e)) |"))).toContain("| [x](b\\|c&d(e)) |");
  });

  it("writes a reference as a link on one line that the scanner finds, never as an autolink, and another address as before", () => {
    const url = `reqseq:${ID}?version=n2:0123456789abcdef&repository=lib`;
    const lines = paragraph(
      text("see!"),
      {
        type: "link",
        url,
        title: "a\nb",
        children: [
          text("one\n two"),
          { type: "break" },
          { type: "strong", children: [text("three"), { type: "image", url: "i&j.png", alt: "x\r\ny" }] },
          { type: "inlineCode", value: "f\ng" },
        ],
      },
      { type: "link", url, children: [text(url)] },
      { type: "link", url: "https://a.b", children: [text("https://a.b")] },
    );
    referencesOnOneLine(lines);
    const markdown = write(lines);
    expect(markdown).toBe(
      `see\\![one two **three![x y](i&j.png)**\`f g\`](${url} "a b")[${url.replaceAll("&", "\\&")}](${url})<https://a.b>`,
    );
    expect(inlineReferences(markdown).map((r) => [r.version, r.repository])).toEqual([
      ["n2:0123456789abcdef", "lib"],
      ["n2:0123456789abcdef", "lib"],
    ]);
  });
});
