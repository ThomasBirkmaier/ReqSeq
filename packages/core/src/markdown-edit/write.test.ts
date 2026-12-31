// The rules of ADR-0022 for writing, each on the case it is for; `round-trip.test.ts` has them on every two blocks.
import { describe, expect, it } from "vitest";
import type { EditBlock, FormattedBlock, List, Mark, Piece, Quote } from "./blocks.js";
import { itemOf, listAt, paragraph, says, text, typed } from "./edits.test-helper.js";
import { known } from "./known.js";
import { markdownLinks } from "../model/markdown-links.js";
import { readForEdit } from "./read.js";
import { writeFromEdit } from "./write.js";

type Edit = (blocks: readonly EditBlock[]) => readonly EditBlock[];

const edited = (source: string, edit: Edit): string =>
  writeFromEdit(source, edit(readForEdit(source).blocks)).edit.source;

const without =
  (index: number): Edit =>
  (blocks) =>
    blocks.filter((_block, i) => i !== index);

/** The block at `index` replaced by a paragraph with `value`, which keeps its number. */
const retyped =
  (index: number, value: string): Edit =>
  (blocks) =>
    blocks.map((block, i) => (i === index ? { ...paragraph(value), from: block.from } : block));

/** The items of the list at `index` changed. */
const items =
  (index: number, change: (list: List) => List["items"]): Edit =>
  (blocks) =>
    blocks.map((block, i) =>
      i === index ? { ...listAt(blocks, i), items: change(listAt(blocks, i)) } : block,
    );

/** The text of item `index` replaced in place. */
const retypedItem =
  (index: number, value: string) =>
  (list: List): List["items"] =>
    list.items.map((item, i) =>
      i === index
        ? {
            ...item,
            blocks: [{ ...paragraph(value), from: item.blocks[0]?.from ?? null }, ...item.blocks.slice(1)],
          }
        : item,
    );

const inQuote =
  (change: (blocks: Quote["blocks"]) => Quote["blocks"]): Edit =>
  ([quote]) => {
    if (quote?.type !== "quote") {
      throw new Error("no quote");
    }
    return [{ ...quote, blocks: change(quote.blocks) }];
  };

const written = (...blocks: readonly EditBlock[]): string => writeFromEdit("", blocks).edit.source;

const set = (value: string, ...marks: readonly Mark[]): Piece => ({ ...text(value), marks });
const hard: Piece = { kind: "break", hard: true, marks: [], link: null };

describe("what keeps its source next to a change", () => {
  it.each<readonly [string, string, Edit, string]>([
    [
      "an indented list after a changed paragraph",
      "para\n\n  - b\n  - c",
      retyped(0, "neu"),
      "neu\n\n  - b\n  - c",
    ],
    ["an indented fence", "para\n\n  ```\n  x\n  ```", retyped(0, "neu"), "neu\n\n  ```\n  x\n  ```"],
    [
      "not an indentation that belongs to a list before it",
      "- a\n\n---\n\n  text",
      without(1),
      "- a\n\ntext",
    ],
    ["two lists of one kind as one", "- a\n\npara\n\n  - b", without(1), "- a\n- b"],
    ["as loose when one of them was", "- a\n- b\n\npara\n\n- c\n\n- d", without(1), "- a\n- b\n\n- c\n\n- d"],
    [
      "more than one blank line between what did not change",
      "a\n\n\n\n_b_\n\n\nc\n\n\n",
      retyped(2, "neu"),
      "a\n\n\n\n_b_\n\nneu\n\n\n",
    ],
    [
      "the blocks of a quote beside a changed one",
      "> _a_ and [x]\n>\n> b",
      inQuote(([a]) => [known(a), paragraph("neu")]),
      "> _a_ and [x]\n>\n> neu",
    ],
    [
      "a list as tight as the items left",
      "- a\n- b\n\n- c",
      items(0, ({ items: [a, b] }) => [a, b] as List["items"]),
      "- a\n- b",
    ],
    [
      "the items of a loose list",
      "- _a_\n\n- b\n\n- _c_",
      items(0, retypedItem(1, "neu")),
      "- _a_\n\n- neu\n\n- _c_",
    ],
    [
      "the marker, indentation and width of a list",
      "  *  _a_\n  *  b\n\n     _c_",
      items(0, retypedItem(1, "neu")),
      "  *  _a_\n  *  neu\n\n     _c_",
    ],
    [
      "the items before a new one, which gets their marker",
      "+ _a_",
      items(0, ({ items: [a] }) => [known(a), itemOf("neu")]),
      "+ _a_\n+ neu",
    ],
  ])("%s", (_name, source, edit, result) => {
    expect(edited(source, edit)).toBe(result);
  });

  it("keeps what stands between two items beside one whose text changes", () => {
    const mixed = "- a\n- b\n\n- c";
    expect(edited(mixed, items(0, retypedItem(2, "neu")))).toBe("- a\n- b\n\n- neu");
    expect(edited(mixed, items(0, retypedItem(1, "neu")))).toBe("- a\n- neu\n\n- c");
    const wide = "- a\n\n  _b_\n- c";
    expect(edited(wide, items(0, retypedItem(1, "neu")))).toBe("- a\n\n  _b_\n- neu");
    expect(edited(wide, items(0, retypedItem(0, "neu")))).toBe("- neu\n\n  _b_\n- c");
    // Two items that were no neighbours in this order get what the list asks for.
    expect(
      edited(
        mixed,
        items(0, ({ items: [a, b, c] }) => [b, a, c] as List["items"]),
      ),
    ).toBe("- b\n\n- a\n\n- c");
  });

  it.each([
    ["[a\\\nb](reqseq:N-1?version=n2:1)", "[a b](reqseq:N-1?version=n2:1) neu"],
    ["see [https://e.com](https://e.com)", "see https://e.com neu"],
    ["[![B](b.svg)](https://e.com/ci)", "[![B](b.svg)](https://e.com/ci) neu"],
  ])("writes %j with a word more on one line", (source, result) => {
    expect(readForEdit(source).blocks).toHaveLength(1);
    expect(edited(source, (blocks) => blocks.map((block) => typed(block, "last")))).toBe(result);
  });

  it("numbers what follows a deleted item anew, and copies its blocks while the marker keeps its width", () => {
    const source = "1. a\n2. b\n3. _c_\n\n   - _d_";
    const remove = items(0, ({ items: all }) => all.filter((_item, i) => i !== 1));
    expect(edited(source, remove)).toBe("1. a\n\n2. _c_\n\n   - _d_");
    const ten = Array.from({ length: 10 }, (_, i) => `${String(i + 1)}. _${String(i)}_`);
    expect(
      edited(
        ten.join("\n"),
        items(0, ({ items: all }) => all.slice(1)),
      ),
    ).toBe([...ten.slice(1, 9).map((line, i) => `${String(i + 1)}. ${line.slice(3)}`), "9. *9*"].join("\n"));
  });

  it("writes a block anew in another container, and copies it once more in its own", () => {
    const source = "> _a_\n\n_b_\n";
    expect(
      edited(source, ([quote, b]) => [
        { ...(quote as Quote), blocks: [...(quote as Quote).blocks, b as FormattedBlock] },
      ]),
    ).toBe("> _a_\n>\n> *b*\n");
    expect(edited(source, ([quote, b]) => [quote as Quote, known(b), known(b)])).toBe(
      "> _a_\n\n_b_\n\n_b_\n",
    );
  });

  it("copies nothing where the number is missing or belongs to another block", () => {
    const [block] = readForEdit("_a_").blocks as [EditBlock];
    for (const from of [null, 7, 1]) {
      expect(writeFromEdit("_a_\n\n_b_", [{ ...block, from }]).edit.source).toBe("*a*");
    }
  });

  it("writes an item with a tab after its marker as a whole", () => {
    expect(
      edited(
        "-\t_a_\n\n\tb",
        items(0, ({ items: [a] }) => [
          { from: a?.from ?? null, blocks: [...(a?.blocks ?? []), paragraph("neu")] },
        ]),
      ),
    ).toBe("- *a*\n\n  b\n\n  neu");
  });

  it("fills an empty quote and an empty item", () => {
    expect(
      edited(
        ">",
        inQuote(() => [paragraph("neu")]),
      ),
    ).toBe("> neu");
    expect(
      edited(
        "-\n- _b_",
        items(0, ({ items: [a, b] }) => [{ from: a?.from ?? null, blocks: [paragraph("neu")] }, known(b)]),
      ),
    ).toBe("- neu\n- _b_");
  });

  it("takes the indentation off a block that would become part of a list in the same quote or item", () => {
    const drop = (blocks: Quote["blocks"]): Quote["blocks"] => blocks.filter((_block, i) => i !== 1);
    expect(edited("> - a\n>\n> b\n>\n>   _c_\n>  d", inQuote(drop))).toBe("> - a\n>\n> _c_\n> d");
    expect(edited("> - a\n>\n> b\n>\n>   1. _c_\n>\n>      d", inQuote(drop))).toBe(
      "> - a\n>\n> 1. _c_\n>\n>    d",
    );
    // A line without the mark of the quote has no indentation to take off, so the block is written anew.
    expect(edited("> - a\n>\n> b\n>\n>   _c_\nd", inQuote(drop))).toBe("> - a\n>\n> *c*\n> d");
    const inItem = items(0, ({ items: [item] }) => [{ from: 1, blocks: drop(known(item).blocks) }]);
    expect(edited("- 1. a\n\n  b\n\n     _c_\n     d", inItem)).toBe("- 1. a\n\n  _c_\n  d");
  });

  it("changes a list inside an item in place", () => {
    const source = "- a\n  1. _b_\n  2. c\n- _d_";
    const change = items(0, ({ items: [a, d] }) => {
      const [first, inner] = a?.blocks ?? [];
      const list = listAt([inner as EditBlock], 0);
      return [
        {
          from: a?.from ?? null,
          blocks: [known(first), { ...list, items: retypedItem(1, "neu")(list) }],
        },
        known(d),
      ];
    });
    expect(edited(source, change)).toBe("- a\n  1. _b_\n  2. neu\n- _d_");
  });

  it("gives an empty text when nothing is left, and says where each block came from", () => {
    expect(writeFromEdit("\na\n", [])).toEqual({ edit: { source: "", blocks: [], runs: [] }, origins: [] });
    expect(writeFromEdit("\na\n", [paragraph()]).edit.source).toBe("");
    const source: EditBlock = { from: null, type: "source", text: "---\n\n***" };
    const nothing: EditBlock = { from: null, type: "source", text: " \n" };
    expect(writeFromEdit("", [paragraph(), paragraph("a"), nothing, source, paragraph("b")])).toMatchObject({
      edit: { source: "a\n\n---\n\n***\n\nb" },
      origins: [1, 3, 3, 4],
    });
  });

  it("shows the new reading of a block whose definition goes", () => {
    const { edit } = writeFromEdit("[a]\n\n[a]: b", without(1)(readForEdit("[a]\n\n[a]: b").blocks));
    expect(edit).toMatchObject({ source: "[a]", blocks: [{ type: "paragraph" }] });
  });

  it("keeps two lists apart that were neighbours, whatever changes in them or beside them", () => {
    expect(edited("- a\n\n* _b_", items(0, retypedItem(0, "neu")))).toBe("- neu\n\n* _b_");
    const last = (source: string): string =>
      edited(source, (blocks) => blocks.map((block) => typed(block, "last")));
    const first = (source: string): string =>
      edited(source, (blocks) => blocks.map((block) => typed(block, "first")));
    expect(last("> 1. _a_\n> 2. b\n>\n> 1) c\n> 2) d\n>\n> x")).toBe(
      "> 1. _a_\n> 2. b\n>\n> 1) c\n> 2) d\n>\n> x neu",
    );
    expect(first("> * a\n> * x\n>\n> +  _b_")).toBe("> * a neu\n> * x\n>\n> +  _b_");
    expect(first("- x\n  - a\n  * _b_")).toBe("- x neu\n  - a\n  * _b_");
  });

  it("keeps what stands between two blocks of an item or quote beside one that changes", () => {
    const first = (source: string): string =>
      edited(source, (blocks) => blocks.map((block) => typed(block, "first")));
    expect(first("- a\n\n  - _b_\n- c")).toBe("- a neu\n\n  - _b_\n- c");
    expect(first("- a\n  - _b_\n\n- c")).toBe("- a neu\n  - _b_\n\n- c");
    expect(first("> a\n>\n>\n> _b_")).toBe("> a neu\n>\n>\n> _b_");
    expect(first("> # a\n> _b_")).toBe("> # a neu\n> _b_");
    // An empty item cannot follow a paragraph without the blank line that the text did not have.
    const emptied = inQuote(([a, list]) => [
      known(a),
      {
        ...listAt([known(list)], 0),
        items: listAt([known(list)], 0).items.map((item, i) => (i === 0 ? { ...item, blocks: [] } : item)),
      },
    ]);
    expect(edited("> a\n> - b\n> - _c_", emptied)).toBe("> a\n>\n> -\n> - _c_");
    const emptiedInItem = items(0, ({ items: [item] }) => {
      const [quote] = emptied([{ from: null, type: "quote", blocks: known(item).blocks }]);
      return [{ ...known(item), blocks: (quote as Quote).blocks }];
    });
    expect(edited("- a\n  - b\n  - _c_", emptiedInItem)).toBe("- a\n\n  -\n  - _c_");
  });

  it("leaves items of a list with another indentation than its first as they are", () => {
    expect(edited("- _a_\n - _b_\n- c", items(0, retypedItem(2, "neu")))).toBe("- _a_\n - _b_\n- neu");
    const numbers = Array.from({ length: 10 }, (_, i) => `${String(i + 1).padStart(2)}. _${String(i)}_`);
    const source = numbers.join("\n");
    expect(edited(source, items(0, retypedItem(0, "neu")))).toBe(source.replace("_0_", "neu"));
    expect(edited(source, items(0, retypedItem(9, "neu")))).toBe(source.replace("_9_", "neu"));
  });

  it("takes the indentation off each item of a list on its own", () => {
    expect(edited("- z\n\npara\n\n  1. a\n2. b\n\n   c", without(1))).toBe("- z\n\n1. a\n2. b\n\n   c");
    expect(edited("- z\n\npara\n\n  1. a\n2. b\n   - c", without(1))).toBe("- z\n\n1. a\n2. b\n   - c");
    // The tab counts from the start of the line, so without the indentation the item would hold code.
    expect(edited("1. z\n\npara\n\n   -\ta\n\n           b", without(1))).toBe("1. z\n\n- a\n\n  b");
  });
});

describe("new text", () => {
  const soft: Piece = { ...hard, hard: false };
  const image: Piece = {
    kind: "image",
    address: "a b.png",
    alt: "x\ny",
    marks: ["strong", "code"],
    link: "z",
  };

  it.each<readonly [string, readonly EditBlock[], string]>([
    [
      "marks",
      [
        paragraph(
          set("a", "strong"),
          " ",
          set("b", "emphasis"),
          " ",
          set("c", "strikethrough"),
          " ",
          set("d", "code"),
        ),
      ],
      "**a** *b* ~~c~~ `d`",
    ],
    [
      "marks in each other, in any order",
      [paragraph(set("a", "emphasis", "strong"), set("b", "strong"))],
      "***a*b**",
    ],
    [
      "marks that `*` alone cannot tell apart",
      [paragraph("a", set("b", "strong", "emphasis"))],
      "&#x61;**_b_**",
    ],
    ["white space moved out of a mark", [paragraph("x", set(" a ", "strong"), "y")], "x **a** y"],
    ["white space with a mark alone", [paragraph("x", set(" ", "strong"), "y")], "x y"],
    ["neighbours joined", [paragraph(set("a", "strong"), set(""), set("b", "strong"))], "**ab**"],
    [
      "breaks",
      [paragraph("a ", hard, " b", soft, soft, "c", hard, soft, "d", soft, hard, "e")],
      "a\\\nb\nc\\\nd\\\ne",
    ],
    ["two hard breaks", [paragraph("a", hard, hard, "b")], "a\\\n\\\nb"],
    ["no break and no white space at the edges", [paragraph(hard, " ", "a", soft, " ")], "a"],
    ["a line ending in text and code", [paragraph("a \r\n b ", set("c\nd", "code"))], "a\nb `c d`"],
    ["an image, which is in no link and no code", [paragraph(image)], "**![x y](<a b.png>)**"],
    [
      "characters that would mean something",
      [paragraph("*a* # [b] <c> $d$ &amp;")],
      "\\*a\\* # \\[b] \\<c> \\$d\\$ \\&amp;",
    ],
    ["a dollar that starts no formula", [paragraph("5 $")], "5 $"],
    [
      "a line that would start a block",
      [paragraph("- a", soft, "1. b", soft, "# c")],
      "\\- a\n1\\. b\n\\# c",
    ],
    ["a line that is a mark, before another", [paragraph("-\n- b")], "\\-\n\\- b"],
    ["two lines that are marks", [paragraph("-\n-")], "\\-\n\\-"],
    ["a line that is a number", [paragraph("1.\n1. b")], "1\\.\n1\\. b"],
    [
      "a line that is a mark, before a mark that says something",
      [paragraph("-\n- a ", set("b", "strong", "emphasis"), "- c")],
      "\\-\n\\- a **_b_**- c",
    ],
    ["a null character", [paragraph("a\0")], "a\uFFFD"],
    [
      "a heading on one line",
      [{ from: null, type: "heading", level: 2, pieces: [text("a"), hard, text("b")] }],
      "## a b",
    ],
    [
      "a quote",
      [{ from: null, type: "quote", blocks: [paragraph("a"), paragraph(), paragraph("b")] }],
      "> a\n>\n> b",
    ],
    [
      "an alert, which becomes source",
      [{ from: null, type: "quote", blocks: [paragraph("[!NOTE]\na")] }],
      "> [!NOTE]\n> a",
    ],
    [
      "an alert with a hard break",
      [{ from: null, type: "quote", blocks: [paragraph("[!NOTE]", hard, "a")] }],
      "> [!NOTE]\\\n> a",
    ],
    ["an alert without text", [{ from: null, type: "quote", blocks: [paragraph("[!NOTE]")] }], "> [!NOTE]"],
    ["no alert", [{ from: null, type: "quote", blocks: [paragraph("[!NOTE] a")] }], "> \\[!NOTE] a"],
    [
      "an empty item first in a quote in an item, which only a blank line sets apart",
      [
        {
          from: null,
          type: "list",
          ordered: false,
          loose: false,
          items: [
            {
              from: null,
              blocks: [
                paragraph("x"),
                {
                  from: null,
                  type: "quote",
                  blocks: [
                    {
                      from: null,
                      type: "list",
                      ordered: true,
                      loose: false,
                      items: [{ from: null, blocks: [] }, itemOf("b")],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      "- x\n\n  > 1.\n  > 2. b",
    ],
    ["no list without items", [{ from: null, type: "list", ordered: true, loose: false, items: [] }], ""],
    [
      "two lists as one, also in a quote",
      [
        {
          from: null,
          type: "quote",
          blocks: ["a", "b"].map((value) => ({
            from: null,
            type: "list",
            ordered: true,
            loose: false,
            items: [itemOf(value)],
          })),
        },
      ],
      "> 1. a\n> 2. b",
    ],
  ])("%s", (_name, blocks, result) => {
    const { edit } = writeFromEdit("", blocks);
    expect(edit.source).toBe(result);
    // What is read again is the normal form: writing it once more changes nothing.
    expect(writeFromEdit(edit.source, edit.blocks).edit).toEqual(edit);
  });

  it("makes a list loose that Markdown can only write so", () => {
    const list = (...blocks: readonly FormattedBlock[]): List => ({
      from: null,
      type: "list",
      ordered: false,
      loose: false,
      items: [{ from: null, blocks }],
    });
    expect(written(list(paragraph("a"), paragraph("b")))).toBe("- a\n\n  b");
    expect(written(list(paragraph("a"), list(paragraph("b"))))).toBe("- a\n  - b");
    const quote: Quote = { from: null, type: "quote", blocks: [paragraph("a")] };
    expect(written(list(quote, quote))).toBe("- > a\n\n  > a");
    const empty = list(list());
    expect(says(known(readForEdit(written(list(paragraph("a"), empty))).blocks[0]))).toBe(
      says(list(paragraph("a"), empty)),
    );
  });

  it("writes a block nested deeper than the editor shows, which becomes source", () => {
    let block: FormattedBlock = paragraph("a");
    for (let depth = 0; depth < 60; depth += 1) {
      block = { from: null, type: "quote", blocks: [block] };
    }
    const { source, blocks } = writeFromEdit("", [block]).edit;
    expect(source).toBe(`${"> ".repeat(60)}a`);
    expect(blocks).toMatchObject([{ type: "source", text: source }]);
  });

  it("uses the line ending of the original, and the marker of a list beside it", () => {
    const list: List = {
      from: null,
      type: "list",
      ordered: false,
      loose: false,
      items: [itemOf("a"), itemOf("b")],
    };
    const { blocks } = readForEdit("a\r\n\r\n- [ ] b\r\n");
    expect(writeFromEdit("a\r\n\r\n- [ ] b\r\n", [...blocks, list]).edit.source).toBe(
      "a\r\n\r\n- [ ] b\r\n\r\n* a\r\n* b\r\n",
    );
  });
});

describe("links", () => {
  const REFERENCE = "reqseq:11111111-1111-4111-8111-111111111111?version=n2:01&repository=lib";

  it.each<readonly [string, readonly (Piece | string)[], string]>([
    ["a reference as it is, on one line", [text("a\nb", REFERENCE)], `[a b](${REFERENCE})`],
    [
      "a reference whose text is its address",
      [text(REFERENCE, REFERENCE)],
      `[${REFERENCE.replaceAll("&", "\\&")}](${REFERENCE})`,
    ],
    [
      "an address as itself",
      ["see https://e.com/a_b?c=1&d=2, or www.e.com."],
      "see https://e.com/a_b?c=1&d=2, or www.e.com.",
    ],
    [
      "an address before a hard break, whose backslash it would take, and at the end",
      [text("https://e.com", "https://e.com"), hard, text("a@e.com", "mailto:a@e.com")],
      "<https://e.com>\\\na@e.com",
    ],
    ["an address that ends like a character reference", ["https://e.com/&copy;"], "<https://e.com/&copy>;"],
    ["an address beside other text", ["x", text("https://e.com", "https://e.com"), "y"], "x<https://e.com>y"],
    [
      "an address that no short form gives",
      [text("www.e.com", "http://www.e.com"), "y"],
      "[www.e.com](http://www.e.com)y",
    ],
    ["a link whose text only looks like its address", [text("#", "#")], "[#](#)"],
    ["a link with another text", [text("a", "b c")], "[a](<b c>)"],
    ["marks inside a link", [text("a", "b"), { ...text("c", "b"), marks: ["strong"] }], "[a**c**](b)"],
    ["a link inside a mark", [set("a ", "strong"), { ...text("c", "b"), marks: ["strong"] }], "**a [c](b)**"],
  ])("%s", (_name, pieces, result) => {
    const { source, blocks } = writeFromEdit("", [paragraph(...pieces)]).edit;
    expect(source).toBe(result);
    expect(blocks.map(says)).toEqual([says(paragraph(...pieces))]);
  });

  it("hides no reference from the scanner by a backtick in an address before it", () => {
    const markdown = written(paragraph("see https://e.com/a`b, ", text("SR", REFERENCE), " and ` c"));
    expect(markdown).toContain(`[SR](${REFERENCE})`);
    expect(markdownLinks(markdown).filter(({ destination }) => destination === REFERENCE)).toHaveLength(1);
  });

  it("writes an address at the end of a heading as itself", () => {
    const heading: EditBlock = { from: null, type: "heading", level: 1, pieces: [text("a https://e.com")] };
    expect(written(heading)).toBe("# a https://e.com");
  });

  it.each([
    ["a(b)&c=d_*[e]", "a(b)&c=d_*[e]"],
    ["a(b", "a\\(b"],
    ["a)b", "a\\)b"],
    [`${"(".repeat(32)}${")".repeat(32)}`, `${"(".repeat(32)}${")".repeat(32)}`],
    [`${"(".repeat(33)}${")".repeat(33)}`, `${"\\(".repeat(33)}${"\\)".repeat(33)}`],
    ["", ""],
    ["a b", "<a b>"],
    ["<a>", "\\<a>"],
    ["a\\", "a\\\\"],
    ["a\\*b", "a\\\\*b"],
    ["a\\b", "a\\b"],
    ["&amp;", "\\&amp;"],
    ["a\nb", "<a&#xA;b>"],
  ])("writes the destination %j as %j", (address, destination) => {
    const { source, blocks } = writeFromEdit("", [paragraph(text("x", address))]).edit;
    expect(source).toBe(`[x](${destination})`);
    expect(blocks).toMatchObject([{ pieces: [{ text: "x", link: address }] }]);
  });
});
