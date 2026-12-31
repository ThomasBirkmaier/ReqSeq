// The edits that the tests of the editor's Markdown make, and how they compare blocks (ADR-0022).
import type { EditBlock, Item, List, Paragraph, Piece } from "./blocks.js";
import { keyOf } from "./normal.js";

export const text = (value: string, link: string | null = null): Piece => ({
  kind: "text",
  text: value,
  marks: [],
  link,
});

export const paragraph = (...pieces: readonly (Piece | string)[]): Paragraph => ({
  from: null,
  type: "paragraph",
  pieces: pieces.map((piece) => (typeof piece === "string" ? text(piece) : piece)),
});

/** Where an edit happens in a block: in its first or in its last paragraph or heading. */
export type End = "first" | "last";

const at = <Each>(all: readonly Each[], end: End, change: (one: Each) => Each): Each[] =>
  all.map((one, i) => (i === (end === "first" ? 0 : all.length - 1) ? change(one) : one));

/**
 * `block` with a word more at the end of its first or last paragraph or heading, or of its source; `changed` gets the
 * number that text had in the original.
 */
export const typed = <Block extends EditBlock>(
  block: Block,
  end: End,
  changed: (from: number | null) => unknown = () => undefined,
): Block => {
  switch (block.type) {
    case "source":
      changed(block.from);
      return { ...block, text: `${block.text} neu` };
    case "quote":
      return { ...block, blocks: at(block.blocks, end, (child) => typed(child, end, changed)) };
    case "list":
      return {
        ...block,
        items: at(block.items, end, (item) => ({
          ...item,
          blocks: at(item.blocks, end, (child) => typed(child, end, changed)),
        })),
      };
    case "paragraph":
    case "heading":
      changed(block.from);
      return { ...block, pieces: [...block.pieces, text(" neu")] };
  }
};

/** `blocks` as a page gives them back that knows nothing of the original. */
export const unnumbered = <Block extends EditBlock>(block: Block): Block => {
  if (block.type === "quote") {
    return { ...block, from: null, blocks: block.blocks.map(unnumbered) };
  }
  if (block.type === "list") {
    const items = block.items.map((item) => ({ from: null, blocks: item.blocks.map(unnumbered) }));
    return { ...block, from: null, items };
  }
  return { ...block, from: null };
};

/** `value` as a caller gives it that builds each object itself: with its fields in another order. */
export const rebuilt = <Value>(value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(rebuilt) as Value;
  }
  return typeof value === "object" && value !== null
    ? (Object.fromEntries(
        Object.entries(value)
          .reverse()
          .map(([name, each]) => [name, rebuilt(each)]),
      ) as Value)
    : value;
};

/** What a block says: a source block by its characters, another by its normal form. */
export const says = (block: EditBlock): string => (block.type === "source" ? block.text : keyOf(block));

/** The same without whether lists are loose, which the text kept between their items decides. */
export const saysLoosely = (block: EditBlock): string =>
  says(block).replaceAll(/,"loose":(?:true|false)/gu, "");

export const listAt = (blocks: readonly EditBlock[], index: number): List => blocks[index] as List;

export const itemOf = (value: string): Item => ({ from: null, blocks: [paragraph(value)] });
