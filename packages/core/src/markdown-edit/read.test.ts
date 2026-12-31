// What the editor shows of a Markdown text, and what stays source (ADR-0022).
import { describe, expect, it } from "vitest";
import { readForEdit } from "./read.js";
import { writeFromEdit } from "./write.js";

describe("readForEdit", () => {
  it("gives blocks with their marks, links, images and breaks, each with its number", () => {
    expect(readForEdit("# **a *b*** `c`\n\n- ~~x~~  \n  ![B](b%20c.png)\n\n  > [y](z.md)\n").blocks).toEqual([
      {
        from: 0,
        type: "heading",
        level: 1,
        pieces: [
          { kind: "text", text: "a ", marks: ["strong"], link: null },
          { kind: "text", text: "b", marks: ["strong", "emphasis"], link: null },
          { kind: "text", text: " ", marks: [], link: null },
          { kind: "text", text: "c", marks: ["code"], link: null },
        ],
      },
      {
        from: 1,
        type: "list",
        ordered: false,
        loose: true,
        items: [
          {
            from: 2,
            blocks: [
              {
                from: 3,
                type: "paragraph",
                pieces: [
                  { kind: "text", text: "x", marks: ["strikethrough"], link: null },
                  { kind: "break", hard: true, marks: [], link: null },
                  { kind: "image", address: "b%20c.png", alt: "B", marks: [], link: null },
                ],
              },
              {
                from: 4,
                type: "quote",
                blocks: [
                  {
                    from: 5,
                    type: "paragraph",
                    pieces: [{ kind: "text", text: "y", marks: [], link: "z.md" }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ]);
  });

  it.each([
    ["a link title", '[a](b "t")'],
    ["an image title", '![a](b "t")'],
    ["a link around an image", "[![B](b.svg)](https://e.com/ci)"],
    ["a link around marked text and an image", "[a *![B](b.svg)*](https://e.com/ci)"],
    ["a link without text", "[](https://e.com)"],
    ["a reference link", "[a][b]\n\n[b]: c"],
    ["a footnote", "a[^1]\n\n[^1]: b"],
    ["inline HTML", "a <b>c</b>"],
    ["an inline formula", "a $x$"],
    ["an alert", "> [!tip]\n> a"],
    ["an alert with a space after its mark", "> [!NOTE]  \n> a"],
    ["an alert without text", "> [!NOTE]"],
    ["an alert that starts with an escape", "> \\[!NOTE]\n> a"],
    ["a task", "- [x] a"],
    ["a list that does not start at 1", "0. a"],
    ["code in a quote", "> a\n>\n> ```\n> b\n> ```"],
  ])("shows a block with %s as source", (_name, source) => {
    const [first] = readForEdit(source).blocks;
    expect(first).toEqual({ from: 0, type: "source", text: source.split("\n\n[")[0] });
  });

  it.each([
    ["a quote that only looks like an alert", "> [!NOTE] a\n> b", "quote"],
    ["a mark with emphasis", "> *[!NOTE]*\n> b", "quote"],
    ["a mark that code follows", "> [!NOTE]`a`", "quote"],
    ["a quote that starts with a heading", "> # [!NOTE]", "quote"],
    ["an empty quote", ">", "quote"],
    ["brackets without a definition", "[a][b] and [c]", "paragraph"],
  ])("shows %s formatted", (_name, source, type) => {
    expect(readForEdit(source).blocks).toMatchObject([{ type }]);
  });

  it("shows a block nested too deeply as source", () => {
    for (const depth of [60, 5_000]) {
      const deep = `${"> ".repeat(depth)}b`;
      const { blocks } = readForEdit(`a\n\n${deep}`);
      expect(blocks[1]).toEqual({ from: 1, type: "source", text: deep });
      expect(writeFromEdit(`a\n\n${deep}`, blocks).edit.source).toBe(`a\n\n${deep}`);
    }
  });

  it("reads many empty lines after an item at once", () => {
    for (const eol of ["\r\n", "\r\n> "]) {
      const source = `${eol.slice(2)}- a${eol.repeat(1_000)}- b`;
      const started = performance.now();
      const { blocks } = readForEdit(source);
      expect(writeFromEdit(source, blocks).edit.source).toBe(source);
      expect(performance.now() - started).toBeLessThan(2_000);
    }
  });

  it("keeps a byte order mark, and has nothing for an empty text", () => {
    const { blocks } = readForEdit("\uFEFFa\n");
    expect(blocks).toMatchObject([{ pieces: [{ text: "a" }] }]);
    expect(writeFromEdit("\uFEFFa\n", blocks).edit.source).toBe("\uFEFFa\n");
    expect(readForEdit(" \n")).toEqual({ source: " \n", blocks: [], runs: [] });
  });
});
