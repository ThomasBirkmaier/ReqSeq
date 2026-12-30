// The normal form of a block (ADR-0022), in which two blocks are compared: what the editor holds and what Markdown
// gives back when it is read again.
import type { FormattedBlock, List } from "./blocks.js";
import { normalLine, normalPieces } from "./pieces.js";

const isEmptyParagraph = (block: FormattedBlock): boolean =>
  block.type === "paragraph" && block.pieces.length === 0;

/** Whether the first line of a list holds only markers: it cannot follow a paragraph without a blank line. */
const startsEmpty = ({ items }: List): boolean => {
  const first = items[0]?.blocks[0];
  return first === undefined || (first.type === "list" && startsEmpty(first));
};

/** Whether `next` can only follow `block` after a blank line, which makes a list loose. */
export const needsBlankLine = (block: FormattedBlock, next: FormattedBlock): boolean => {
  if (next.type === "list") {
    return block.type === "paragraph" && startsEmpty(next);
  }
  if (next.type === "quote") {
    return block.type === "quote";
  }
  return next.type === "paragraph" && block.type !== "heading";
};

/** Whether Markdown can only write the list with blank lines. */
const mustBeLoose = ({ items }: List): boolean =>
  items.some(({ blocks }) =>
    blocks.some((block, i) => {
      const next = blocks[i + 1];
      return next !== undefined && needsBlankLine(block, next);
    }),
  );

/** Whether a blank line has a place in the list: between two items, or two blocks of an item. */
const canBeLoose = ({ items }: List): boolean =>
  items.length > 1 || items.some(({ blocks }) => blocks.length > 1);

const normalList = (list: List): List => {
  const normal = {
    ...list,
    items: list.items.map((item) => ({ ...item, blocks: normalBlocks(item.blocks) })),
  };
  return { ...normal, loose: canBeLoose(normal) && (list.loose || mustBeLoose(normal)) };
};

/** Two lists of one kind as one. */
export const joinedLists = (first: List, second: List): List => ({
  ...first,
  loose: first.loose || second.loose,
  items: [...first.items, ...second.items],
});

export const normalBlock = (block: FormattedBlock): FormattedBlock => {
  switch (block.type) {
    case "paragraph":
      return { ...block, pieces: normalPieces(block.pieces) };
    case "heading":
      return { ...block, pieces: normalLine(block.pieces) };
    case "quote":
      return { ...block, blocks: normalBlocks(block.blocks) };
    case "list":
      return normalList(block);
  }
};

/** Whether nothing of a block in its normal form is left: an empty paragraph or a list without items. */
export const isNothing = (block: FormattedBlock): boolean =>
  isEmptyParagraph(block) || (block.type === "list" && block.items.length === 0);

/** The blocks of a quote or item in their normal form: without empty ones, and lists of one kind joined. */
export const normalBlocks = (blocks: readonly FormattedBlock[]): FormattedBlock[] => {
  const result: FormattedBlock[] = [];
  for (const block of blocks) {
    const last = result.at(-1);
    const normal = normalBlock(block);
    if (last?.type === "list" && normal.type === "list" && last.ordered === normal.ordered) {
      result[result.length - 1] = normalList(joinedLists(last, normal));
    } else if (!isNothing(normal)) {
      result.push(normal);
    }
  }
  return result;
};

/** Whether a quote or an item without content is in the block. */
const isHollow = (block: FormattedBlock): boolean => {
  if (block.type === "quote") {
    return block.blocks.length === 0 || block.blocks.some(isHollow);
  }
  return (
    block.type === "list" && block.items.some(({ blocks }) => blocks.length === 0 || blocks.some(isHollow))
  );
};

/**
 * A text that is the same for two blocks exactly when their normal forms are, whatever they were before. An item or
 * quote without content makes the lists around it loose or tight by the blank lines after it, so there it does not
 * count.
 */
export const keyOf = (block: FormattedBlock): string => {
  const normal = normalBlock(block);
  const leftOut = isHollow(normal) ? ["from", "loose"] : ["from"];
  return JSON.stringify(normal, (name, value: unknown) => (leftOut.includes(name) ? undefined : value));
};
