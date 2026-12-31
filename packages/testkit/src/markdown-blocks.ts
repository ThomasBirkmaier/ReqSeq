// A fixed set of Markdown blocks (ADR-0022, Tests): the cases of the round trip of the editor's Markdown, in core and
// through the component of the web UI.

const REFERENCE = "reqseq:11111111-1111-4111-8111-111111111111?version=n2:01cc119fda42fa03&repository=lib";

/** A block of Markdown, how the editor shows it, and what it does to the blocks around it. */
export interface MarkdownBlock {
  readonly markdown: string;
  /** What the editor shows: the type of a formatted block, else source. */
  readonly as: "paragraph" | "heading" | "quote" | "list" | "source";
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

export const MARKDOWN_BLOCKS: Readonly<Record<string, MarkdownBlock>> = {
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
