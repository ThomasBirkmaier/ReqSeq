// Writes one block of an editor as Markdown (ADR-0022).
import type {
  BlockContent,
  Blockquote,
  Link,
  ListItem,
  Nodes,
  Parents,
  PhrasingContent,
  Root,
  RootContent,
  Text,
} from "mdast";
import { gfmToMarkdown } from "mdast-util-gfm";
import type { Handle, Options } from "mdast-util-to-markdown";
import { toMarkdown } from "mdast-util-to-markdown";
import { linkHandlers } from "../model/link-destination.js";
import { SCHEME } from "../model/reference-query.js";
import type { FormattedBlock, Mark, Piece } from "./blocks.js";
import { known } from "./known.js";
import { keyOf, normalBlock } from "./normal.js";
import { ALERT, read } from "./read.js";

/** The marker of a list: its bullet, or what follows the number. */
export type Marker = "-" | "*" | "+" | "." | ")";

/** What pieces of text can lie in, the link last. */
type Setting = Exclude<Mark, "code"> | "link";

const settingsOf = (piece: Piece): Setting[] => [
  ...piece.marks.filter((mark) => mark !== "code"),
  ...(piece.link === null ? [] : ["link" as const]),
];

const has = (piece: Piece, setting: Setting, link: string | null): boolean =>
  setting === "link" ? piece.link === link : piece.marks.includes(setting);

/** How many pieces from the first of `pieces` on are in the same `setting`. */
const reach = (pieces: readonly Piece[], setting: Setting, link: string | null): number => {
  const end = pieces.findIndex((piece) => !has(piece, setting, link));
  return end < 0 ? pieces.length : end;
};

const leaf = (piece: Piece): PhrasingContent => {
  if (piece.kind === "image") {
    return { type: "image", url: piece.address, alt: piece.alt };
  }
  if (piece.kind === "break") {
    return piece.hard ? { type: "break" } : { type: "text", value: "\n" };
  }
  return { type: piece.marks.includes("code") ? "inlineCode" : "text", value: piece.text };
};

const NODE_OF = { strong: "strong", emphasis: "emphasis", strikethrough: "delete" } as const;

/** The nodes of `pieces`, inside the settings `inside`: what reaches furthest lies outermost. */
const phrasing = (pieces: readonly Piece[], inside: readonly Setting[] = []): PhrasingContent[] => {
  const nodes: PhrasingContent[] = [];
  for (let i = 0; i < pieces.length;) {
    const rest = pieces.slice(i);
    const first = known(rest[0]);
    let outer: Setting | undefined;
    let length = 1;
    for (const setting of settingsOf(first).filter((each) => !inside.includes(each))) {
      const reached = reach(rest, setting, first.link);
      if (outer === undefined || reached > length) {
        outer = setting;
        length = reached;
      }
    }
    i += length;
    if (outer === undefined) {
      const node = leaf(first);
      const last = nodes.at(-1);
      if (node.type === "text" && last?.type === "text") {
        last.value += node.value;
      } else {
        nodes.push(node);
      }
      continue;
    }
    const children = phrasing(rest.slice(0, length), [...inside, outer]);
    nodes.push(
      outer === "link"
        ? { type: "link", url: known(first.link), children }
        : { type: NODE_OF[outer], children },
    );
  }
  return nodes;
};

/** `quote` with the mark of an alert as it is, since the serializer escapes its bracket. */
const asAlert = (quote: Blockquote): Blockquote => {
  const [first] = quote.children;
  const [text, next] = first?.type === "paragraph" ? first.children : [];
  const mark = text?.type === "text" ? ALERT.exec(text.value)?.[0] : undefined;
  if (first?.type !== "paragraph" || text?.type !== "text" || mark === undefined) {
    return quote;
  }
  const isAlone = mark.endsWith("\n") || next === undefined || next.type === "break";
  if (isAlone) {
    text.value = text.value.slice(mark.length);
    first.children = [
      { type: "html", value: mark },
      ...(text.value === "" ? [] : [text]),
      ...first.children.slice(1),
    ];
  }
  return quote;
};

const nodeOf = (block: FormattedBlock, start = 1): BlockContent => {
  switch (block.type) {
    case "paragraph":
      return { type: "paragraph", children: phrasing(block.pieces) };
    case "heading":
      return { type: "heading", depth: block.level, children: phrasing(block.pieces) };
    case "quote":
      return asAlert({ type: "blockquote", children: block.blocks.map((child) => nodeOf(child)) });
    case "list":
      return {
        type: "list",
        ordered: block.ordered,
        start,
        spread: block.loose,
        children: block.items.map(({ blocks }): ListItem => ({
          type: "listItem",
          spread: block.loose,
          children: blocks.map((child) => nodeOf(child)),
        })),
      };
  }
};

/** Whether `text` means `url` where it is written as an address: also a mail address, and `www.` without a scheme. */
const isAddressOf = (text: string, url: string): boolean =>
  text === url || `mailto:${text}` === url || (/^www\./iu.test(text) && `http://${text}` === url);

/**
 * The address a link consists of, for the short forms: its text means its destination. Never one of a `reqseq:`
 * link, since core finds a reference only in the long form.
 */
const addressOf = (node: Nodes): string | undefined => {
  if (node.type !== "link" || node.url.startsWith(SCHEME)) {
    return undefined;
  }
  const [first] = node.children;
  const text = node.children.length === 1 && first?.type === "text" ? first.value : undefined;
  return text !== undefined && isAddressOf(text, node.url) ? text : undefined;
};

/** Whether `address` alone is read as a link to `url`. */
const linksItself = (address: string, url: string): boolean => {
  const [first] = read(address).edit.blocks;
  const pieces = first?.type === "paragraph" ? first.pieces : [];
  return pieces.length === 1 && pieces[0]?.link === url;
};

/** What `<…>` makes a link (CommonMark): an address with a scheme, or a mail address. */
const AUTOLINK =
  /^(?:[a-z][a-z\d+.-]{1,31}:[^\p{Cc} <>]*|[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)*)$/iu;

/** Whether white space or the end of the block follows `node`, at most after the end of a sentence. */
const standsApart = (node: Link, parent: Parents | undefined): boolean => {
  const siblings: readonly Nodes[] = known(parent).children;
  const at = siblings.indexOf(node);
  const next = siblings[at + 1];
  const isLast = parent?.type === "paragraph" || parent?.type === "heading";
  if (next?.type === "text") {
    return (
      /^[.,:;!?]*\s/u.test(next.value) ||
      (isLast && siblings.length === at + 2 && /^[.,:;!?]*$/u.test(next.value))
    );
  }
  // A hard break is a backslash, which would become part of the address.
  return next === undefined && isLast;
};

/** An address in its short forms: bare where white space or the end of a sentence follows, else in `<…>`. */
const link: Handle = (node: Link, parent, state, info) => {
  const address = addressOf(node);
  if (address === undefined) {
    return linkHandlers.link(node, parent, state, info);
  }
  // Core's scanner takes a backtick in an address for the start of code, and would miss a reference after it.
  if (address.includes("`")) {
    return linkHandlers.link(node, parent, state, info);
  }
  // `&copy` at the end reads as a character when a semicolon follows.
  const mayGoOn = /&[#\da-z]*;?$/iu.test(address);
  if (
    !mayGoOn &&
    standsApart(node, parent) &&
    /(?:^|[\s(])$/u.test(info.before) &&
    linksItself(address, node.url)
  ) {
    return address;
  }
  return AUTOLINK.test(address) && !/^www\./iu.test(address)
    ? `<${address}>`
    : linkHandlers.link(node, parent, state, info);
};

const HANDLERS: Options["handlers"] = {
  ...linkHandlers,
  link: Object.assign(link, { peek: () => "[" }),
};

const GFM = known(gfmToMarkdown().extensions);
/** What only keeps addresses from being links, which no escape can do: the parser looks after it has read them. */
const isAboutAddresses = (extension: Options): boolean =>
  extension.unsafe?.some(({ character }) => character === "@") === true;

/** What starts a block when it stands first on a line, after its white space and a number. */
const LINE_MARK = /(^|\n)([ \t]*)(\d*)([-+*=#>.)])/gu;

/** A text with every mark at the start of a line escaped; the serializer misses one after a line that is a mark. */
const text: Handle = (node: Text, _parent, state, info) => {
  const isLineStart = info.before.endsWith("\n");
  return state
    .safe(node.value, info)
    .replace(LINE_MARK, (found, end: string, space: string, number: string, mark: string) =>
      end === "" && !isLineStart ? found : `${end}${space}${number}\\${mark}`,
    );
};

const DOLLAR: Options["unsafe"] = [{ character: "$", inConstruct: "phrasing" }];

/** Ways to write a text, the plainest first; a later one is for what an earlier one gives another meaning. */
const WAYS: readonly Options[] = [
  { extensions: GFM.filter((extension) => !isAboutAddresses(extension)) },
  { extensions: GFM.filter((extension) => !isAboutAddresses(extension)), emphasis: "_" },
  { extensions: GFM, unsafe: DOLLAR },
  { extensions: GFM, unsafe: DOLLAR, emphasis: "_" },
  { extensions: GFM, unsafe: DOLLAR, handlers: { text } },
  { extensions: GFM, unsafe: DOLLAR, handlers: { text }, emphasis: "_" },
];

const markdownOf = (node: RootContent, marker: Marker, way: Options): string => {
  const root: Root = { type: "root", children: [node] };
  const text = toMarkdown(root, {
    ...way,
    ...(marker === "." || marker === ")"
      ? { bullet: "-", bulletOrdered: marker }
      : { bullet: marker, bulletOther: marker === "-" ? "*" : "-" }),
    handlers: { ...HANDLERS, ...way.handlers },
    listItemIndent: "one",
    fences: true,
    // `link` writes the short forms.
    resourceLink: true,
  });
  return text.replace(/\n$/u, "");
};

/**
 * Whether `text` is read as `block` alone; a list is taken as if it started at 1, since an item is written alone. A
 * quote that has become an alert, which reads as source, is taken as a quote.
 */
export const readsAs = (text: string, block: FormattedBlock): boolean => {
  const fromOne =
    block.type === "list" ? text.replace(/^\d+/u, (number) => "1".padStart(number.length, "0")) : text;
  const { blocks } = read(fromOne, false).edit;
  const [first] = blocks;
  return (
    blocks.length === 1 && first !== undefined && first.type !== "source" && keyOf(first) === keyOf(block)
  );
};

/** `block` as Markdown, with `marker` for its lists; `start` is the number of the first item. */
export const blockAsMarkdown = (block: FormattedBlock, marker: Marker = "-", start = 1): string => {
  const node = nodeOf(normalBlock(block), start);
  let text = "";
  for (const way of WAYS) {
    text = markdownOf(node, marker, way);
    if (readsAs(text, block)) {
      return text;
    }
  }
  return text;
};
