// The document of the editor (ADR-0022): what core's blocks hold, and nothing else. Its DOM is made from it, so an
// address never becomes a live link or a loaded image, wherever the content came from (ADR-0020, Element content).
import type { Attrs, DOMOutputSpec, Mark, MarkSpec, Node, NodeSpec, Slice } from "prosemirror-model";
import { Schema } from "prosemirror-model";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The number of the block in the original, a hint for core: `data-from` keeps it when a block is cut and pasted. */
const FROM = { from: { default: null } } as const;
const numbered = ({ attrs }: Node): Record<string, string> => {
  const from: unknown = attrs["from"];
  return typeof from === "number" ? { "data-from": String(from) } : {};
};
const fromOf = (dom: HTMLElement): { from: number | null } => ({
  from: /^\d{1,9}$/u.test(dom.dataset["from"] ?? "") ? Number(dom.dataset["from"]) : null,
});
const reads = (tag: string, attrs: Attrs = {}): { tag: string; getAttrs: (dom: HTMLElement) => Attrs } => ({
  tag,
  getAttrs: (dom) => ({ ...attrs, ...fromOf(dom) }),
});

const LEVELS: readonly unknown[] = [1, 2, 3, 4, 5, 6];

const nodes = {
  doc: {
    // `original` is the Markdown the numbers belong to. While the Markdown is shown, `formatted` is the document it
    // was made from, and `written` its text. In the document, both are part of undo.
    attrs: { original: { default: "" }, formatted: { default: null }, written: { default: null } },
    content: "(flow | source)+",
  },
  paragraph: {
    group: "flow",
    content: "inline*",
    attrs: FROM,
    parseDOM: [reads("p"), { tag: "pre" }],
    toDOM: (node) => ["p", numbered(node), 0],
  },
  heading: {
    group: "flow",
    content: "inline*",
    defining: true,
    attrs: { ...FROM, level: { default: 1 } },
    parseDOM: LEVELS.map((level) => reads(`h${String(level)}`, { level })),
    toDOM: (node) => [`h${String(node.attrs["level"])}`, numbered(node), 0],
  },
  quote: {
    group: "flow",
    content: "flow+",
    defining: true,
    attrs: FROM,
    parseDOM: [reads("blockquote")],
    toDOM: (node) => ["blockquote", numbered(node), 0],
  },
  list: {
    group: "flow",
    content: "item+",
    attrs: {
      ...FROM,
      ordered: { default: false, validate: "boolean" },
      loose: { default: false, validate: "boolean" },
    },
    parseDOM: [false, true].map((ordered) => ({
      tag: ordered ? "ol" : "ul",
      getAttrs: (dom: HTMLElement) => ({
        ordered,
        loose: dom.dataset["loose"] === "true",
        ...fromOf(dom),
      }),
    })),
    toDOM: (node) => [
      node.attrs["ordered"] === true ? "ol" : "ul",
      { ...numbered(node), ...(node.attrs["loose"] === true ? { "data-loose": "true" } : {}) },
      0,
    ],
  },
  item: {
    content: "flow+",
    defining: true,
    attrs: FROM,
    parseDOM: [reads("li")],
    toDOM: (node) => ["li", numbered(node), 0],
  },
  /** Markdown shown as it is written. */
  source: {
    content: "text*",
    marks: "",
    code: true,
    defining: true,
    isolating: true,
    attrs: FROM,
    parseDOM: [{ ...reads("pre[data-source]"), preserveWhitespace: "full", priority: 60 }],
    toDOM: (node) => ["pre", { "data-source": "", ...numbered(node) }, ["code", 0]],
  },
  text: { group: "inline" },
  image: {
    group: "inline",
    inline: true,
    attrs: { address: { validate: "string" }, alt: { default: "", validate: "string" } },
    parseDOM: [
      {
        tag: "img[data-address]",
        getAttrs: (dom) => ({ address: dom.dataset["address"], alt: dom.getAttribute("alt") ?? "" }),
      },
    ],
    // Without an address the browser would load; the view shows the image (image.ts).
    toDOM: ({ attrs }) => ["img", { "data-address": text(attrs["address"]), alt: text(attrs["alt"]) }],
    leafText: ({ attrs }) => text(attrs["alt"]),
  },
  hard_break: {
    group: "inline",
    inline: true,
    selectable: false,
    linebreakReplacement: true,
    parseDOM: [{ tag: "br" }],
    toDOM: () => ["br"],
    leafText: () => "\n",
  },
} satisfies Record<string, NodeSpec>;

const simple = (tag: string, also: readonly string[] = []): MarkSpec => ({
  parseDOM: [tag, ...also].map((each) => ({ tag: each })),
  toDOM: (): DOMOutputSpec => [tag, 0],
});

const linkDom = ({ attrs }: Mark): DOMOutputSpec => {
  const address = text(attrs["address"]);
  // No `href`: in the text a link is a place to write in, not one to follow.
  return [
    "a",
    { role: "link", "data-address": address, ...(address.startsWith(REFERENCE) ? {} : { title: address }) },
    0,
  ];
};

/** What the address of a reference to an element begins with; it says nothing to a reader. */
const REFERENCE = "reqseq:";

// The order is how marks lie in each other: a link around the others.
const marks = {
  link: {
    attrs: { address: { validate: "string" } },
    inclusive: false,
    parseDOM: [{ tag: "a[data-address]", getAttrs: (dom) => ({ address: dom.dataset["address"] }) }],
    toDOM: linkDom,
  },
  strong: {
    ...simple("strong"),
    parseDOM: [
      { tag: "strong" },
      // Google Docs puts everything into a `b` that is not bold.
      { tag: "b", getAttrs: (dom) => (dom.style.fontWeight === "normal" ? false : null) },
      {
        style: "font-weight",
        getAttrs: (value) => (/^(?:bold(?:er)?|[6-9]\d\d)$/u.test(value) ? null : false),
      },
    ],
  },
  emphasis: {
    ...simple("em", ["i"]),
    parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }],
  },
  strikethrough: {
    ...simple("del"),
    parseDOM: [
      { tag: "del" },
      { tag: "s" },
      { tag: "strike" },
      { style: "text-decoration=line-through" },
      { style: "text-decoration-line=line-through" },
    ],
  },
  code: { ...simple("code", ["kbd", "samp", "tt"]), code: true },
  /** A line ending in the Markdown that reads as a space: a space here too, so it is written and deleted as one. */
  soft: {
    inclusive: false,
    parseDOM: [{ tag: "span[data-soft]" }],
    toDOM: () => ["span", { "data-soft": "" }, 0],
  },
} satisfies Record<string, MarkSpec>;

/** Whether the attributes of the blocks are ones this schema makes; a page can put any others on the clipboard. */
export const isSound = (slice: Slice): boolean => {
  let found = true;
  slice.content.descendants(({ attrs }) => {
    const from = (attrs["from"] ?? null) as unknown;
    found &&= (from === null || typeof from === "number") && LEVELS.includes(attrs["level"] ?? 1);
  });
  return found;
};

/** The document of a Markdown text. */
export const schema = new Schema({ nodes, marks });

const unformatted = (line: Pick<NodeSpec, "code" | "whitespace">): Schema<"doc" | "line" | "text", never> =>
  new Schema({
    nodes: {
      doc: { content: "line" },
      line: { content: "text*", ...line, parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] },
      text: {},
    },
  });

/** The document of one line of plain text, as a title is. */
export const lineSchema = unformatted({});

/** The document of a plain text with line breaks, which are characters of it. */
export const plainSchema = unformatted({ code: true, whitespace: "pre" });
