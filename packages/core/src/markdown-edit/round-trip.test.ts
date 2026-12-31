// The rules of ADR-0022 on a fixed set of blocks: each one changed between two neighbours, and every two of them
// brought together, moved and copied. What is not kept needs one of the reasons the ADR names.
import { describe, expect, it } from "vitest";
import type { TextContext } from "../html-export/markdown.js";
import { renderMarkdown } from "../html-export/markdown.js";
import type { EditBlock } from "./blocks.js";
import {
  listAt,
  paragraph,
  rebuilt,
  says,
  saysLoosely,
  text,
  typed,
  unnumbered,
} from "./edits.test-helper.js";
import { known } from "./known.js";
import { read, readForEdit } from "./read.js";
import { writeFromEdit } from "./write.js";

const REFERENCE = "reqseq:11111111-1111-4111-8111-111111111111?version=n2:01cc119fda42fa03&repository=lib";

interface Sample {
  readonly markdown: string;
  /** What the editor shows: the type of a formatted block, else source. */
  readonly as: EditBlock["type"];
  /** How far a block after it is indented when it belongs to it. */
  readonly reach?: number;
  /** Its own indentation, when that can put it into a list. */
  readonly indent?: number;
  /** The marker of a list. */
  readonly marker?: string;
  readonly isIndentedCode?: true;
  /** Two lists of one kind next to each other, which are one when nothing says that they were two. */
  readonly hasTwoLists?: true;
}

const SAMPLES: Readonly<Record<string, Sample>> = {
  paragraph: { markdown: "Ein _Satz_ mit [Link](https://e.com/a_b)  \nund `x_y`.", as: "paragraph" },
  reference: { markdown: `Siehe [SR-1](${REFERENCE}), a [x] b`, as: "paragraph" },
  "indented paragraph": { markdown: "   Text\n  weiter", as: "paragraph", indent: 3 },
  heading: { markdown: "## Titel ##", as: "heading" },
  "underlined heading": { markdown: "Titel\n=====", as: "heading" },
  quote: { markdown: "> _a_ und [x]\n>\n> > b", as: "quote" },
  "lazy quote": { markdown: ">a\nb", as: "quote" },
  "quoted list": { markdown: "> - a\n>   - _b_\n> - c", as: "quote" },
  "quoted lists": { markdown: "> * a\n> * _b_\n>\n> +  c\n>\n> > 1. d", as: "quote", hasTwoLists: true },
  "tight list": { markdown: "- _a_\n- b  ", as: "list", reach: 2, marker: "-" },
  "starred list": { markdown: "* a\n* _b_", as: "list", reach: 2, marker: "*" },
  "loose list": { markdown: "- a\n\n- b\n\n  c", as: "list", reach: 2, marker: "-" },
  "mixed list": { markdown: "- a\n- b\n\n- _c_", as: "list", reach: 2, marker: "-" },
  "nested list": { markdown: "- a\n  - _b_\n    1. c\n    2. d\n- e", as: "list", reach: 2, marker: "-" },
  "lists in an item": {
    markdown: "- a\n  - b\n  * _c_\n- d",
    as: "list",
    reach: 2,
    marker: "-",
    hasTwoLists: true,
  },
  "list with one item indented": { markdown: "- _a_\n - _b_\n- c", as: "list", reach: 2, marker: "-" },
  "list with numbers to the right": {
    markdown: " 1. _a_\n 2. b\n03. _c_",
    as: "list",
    reach: 4,
    indent: 1,
    marker: ".",
  },
  "indented list": { markdown: "  + a\n  + b", as: "list", reach: 4, indent: 2, marker: "+" },
  "wide list": { markdown: "-   a\n\n    b\n\n-   > c\n    > d", as: "list", reach: 4, marker: "-" },
  "ordered list": { markdown: "1. a\n1. _b_\n1. c", as: "list", reach: 3, marker: "." },
  "list with parentheses": { markdown: "1) a\n2) b", as: "list", reach: 3, marker: ")" },
  "list from five": { markdown: "5. a\n6. b", as: "source", reach: 3, marker: "." },
  "task list": { markdown: "- [ ] a\n- [x] b", as: "source", reach: 2, marker: "-" },
  "list with code": { markdown: "- a\n\n  ```\n  x\n  ```", as: "source", reach: 2, marker: "-" },
  table: { markdown: "| a | b |\n| --- | --- |\n| 1 | 2 |", as: "source" },
  fence: { markdown: "```js\nx\n\ny\n```", as: "source" },
  "indented fence": { markdown: "  ```\n  x\n  ```", as: "source", indent: 2 },
  "indented code": { markdown: "    x = 1\n\n    y ``` z", as: "source", isIndentedCode: true },
  formula: { markdown: "$$\nx\n$$", as: "source" },
  "inline formula": { markdown: "a $x$ b", as: "source" },
  html: { markdown: "<div>\nx\n</div>", as: "source" },
  line: { markdown: "---", as: "source" },
  alert: { markdown: "> [!NOTE]\n> a", as: "source" },
  footnote: { markdown: "[^1]: a", as: "source", reach: 4 },
  definition: { markdown: "[y]: https://e.com", as: "source" },
};
const NAMES = Object.keys(SAMPLES);
const sample = (name: string): Sample => known(SAMPLES[name]);

const document = (...blocks: readonly string[]): string => `\n${blocks.join("\n\n")}\n`;

const lineEndings = (source: string): string => source.replaceAll("\n", "\r\n");

const context: TextContext = {
  elementFile: "requirements/SR-1.md",
  ignored: () => false,
  image: () => Promise.resolve({ code: "html.image-not-copied", reason: "no image" }),
  reference: ({ id }) => ({ href: `#/element/${id}` }),
};

/** The text a block is written as after `before`, by the third rule of the ADR; undefined when both become one list. */
const besides = (before: Sample, { markdown, ...block }: Sample): string | undefined => {
  if (block.isIndentedCode) {
    const isFenced = before.reach !== undefined || before.isIndentedCode;
    return isFenced ? `\`\`\`\`\n${markdown.replace(/^ {4}/gmu, "")}\n\`\`\`\`` : markdown;
  }
  const isOrdered = (marker = ""): boolean => ".)".includes(marker);
  if (before.as === "list" && block.as === "list" && isOrdered(before.marker) === isOrdered(block.marker)) {
    return undefined;
  }
  const isInside = (block.indent ?? 0) >= (before.reach ?? Infinity);
  const moved = isInside ? markdown.replace(/^ +/gmu, "") : markdown;
  if (block.marker === undefined || before.marker !== block.marker) {
    return moved;
  }
  const other = block.marker === "-" ? "*" : ")";
  return moved.replace(/^( ?\d*)[-.]/gmu, `$1${other}`);
};

describe("each kind of block between two others", () => {
  it.each(NAMES)("%s: shown as the ADR says, and kept with both line endings", (name) => {
    const { markdown, as } = sample(name);
    const source = document("vorher", markdown, "nachher");
    for (const original of [source, lineEndings(source)]) {
      const { blocks } = readForEdit(original);
      expect(blocks.map(({ type }) => type)).toEqual(["paragraph", as, "paragraph"]);
      const unchanged = { edit: readForEdit(original), origins: [0, 1, 2] };
      expect(writeFromEdit(original, blocks)).toEqual(unchanged);
      expect(writeFromEdit(original, rebuilt(blocks))).toEqual(unchanged);
    }
  });

  it.each(NAMES)("%s: a change next to it and in it leaves every other line", (name) => {
    const { markdown, as } = sample(name);
    const source = document("vorher _x_", markdown, "nachher _x_");
    const { blocks } = readForEdit(source);
    const { units } = read(source);
    for (const [index, end] of [
      [0, "last"],
      [1, "first"],
      [1, "last"],
      [2, "last"],
    ] as const) {
      const numbers: (number | null)[] = [];
      const changed = blocks.map((block, i) =>
        i === index ? typed(block, end, (from) => numbers.push(from)) : block,
      );
      const written = writeFromEdit(source, changed).edit;
      expect(writeFromEdit(lineEndings(source), changed).edit.source).toBe(lineEndings(written.source));
      if (as !== "source" || index !== 1) {
        expect(written.blocks.map(says)).toEqual(changed.map(says));
      }
      const unit = known(units[known(numbers[0])]);
      expect(written.source.startsWith(source.slice(0, unit.start))).toBe(true);
      expect(written.source.endsWith(source.slice(unit.end))).toBe(true);
    }
  });

  it.each(NAMES.filter((name) => sample(name).as !== "source" && !sample(name).hasTwoLists))(
    "%s: written anew, it says and shows the same",
    async (name) => {
      const { markdown } = sample(name);
      const { blocks } = readForEdit(markdown);
      const { edit } = writeFromEdit("", blocks.map(unnumbered));
      expect(edit.blocks.map(says)).toEqual(blocks.map(says));
      const [shown, before] = await Promise.all([
        renderMarkdown(edit.source, context),
        renderMarkdown(markdown, context),
      ]);
      const words = (html: string): string => html.replaceAll(/\s+/gu, " ").replaceAll("> <", "><");
      expect(words(shown.html)).toBe(words(before.html));
    },
  );

  it("splits a paragraph and joins two, and keeps the block after them", () => {
    const source = document("eins _zwei_", "drei", "- _a_");
    const { blocks } = readForEdit(source);
    const [first, second, list] = blocks as [EditBlock, EditBlock, EditBlock];
    const from = first.from;
    const split = [{ ...paragraph("eins"), from }, { ...paragraph("zwei"), from }, second, list];
    expect(writeFromEdit(source, split)).toMatchObject({
      edit: { source: document("eins", "zwei", "drei", "- _a_") },
      origins: [0, 1, 2, 3],
    });
    const joined = { ...paragraph("eins ", text("zwei"), " drei"), from };
    expect(writeFromEdit(source, [joined, list]).edit.source).toBe(document("eins zwei drei", "- _a_"));
  });
});

describe("every two kinds of blocks next to each other", () => {
  it.each(NAMES)("%s: before each other one when what stood between them goes", (name) => {
    const before = sample(name);
    for (const after of Object.values(SAMPLES)) {
      const source = document(before.markdown, "weg", after.markdown);
      const { blocks } = readForEdit(source);
      const [first, , second] = blocks as [EditBlock, EditBlock, EditBlock];
      const { edit, origins } = writeFromEdit(source, [first, second]);
      const written = besides(before, after);
      if (written === undefined) {
        // One list: the items of the first stay, those of the second follow.
        expect(edit.blocks).toHaveLength(1);
        expect(edit.source.startsWith(`\n${before.markdown}`)).toBe(true);
        const [one, other, both] = [first, second, edit.blocks[0]].map((block) => listAt([known(block)], 0));
        const items = [...(one?.items ?? []), ...(other?.items ?? [])];
        expect(both && saysLoosely(both)).toBe(one && saysLoosely({ ...one, items }));
        continue;
      }
      expect(edit.source).toBe(document(before.markdown, written));
      expect(origins).toEqual([0, 1]);
      expect(edit.blocks[0] && says(edit.blocks[0])).toBe(says(first));
      if (second.type !== "source") {
        expect(edit.blocks[1]?.type).toBe(second.type);
      }
    }
  });

  it.each(NAMES)("%s: moved behind each other one", (name) => {
    const moved = sample(name);
    for (const other of Object.values(SAMPLES)) {
      const source = document(moved.markdown, other.markdown);
      const { blocks } = readForEdit(source);
      const [first, second] = blocks as [EditBlock, EditBlock];
      const written = besides(other, moved);
      const isOne = besides(moved, other) !== other.markdown;
      if (isOne || written === undefined) {
        // In the original already part of each other, or joined after the move: the test above has both.
        continue;
      }
      expect(writeFromEdit(source, [second, first]).edit.source).toBe(document(other.markdown, written));
    }
  });
});
