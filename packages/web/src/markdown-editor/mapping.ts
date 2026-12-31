// Between core's blocks and the document of the editor (ADR-0022, Decision 2): one to one, without a Markdown rule.
import type {
  EditBlock,
  FormattedBlock,
  Heading,
  Item,
  Mark as MarkName,
  Piece,
  Place,
} from "@reqseq/core/markdown-edit";
import { MARKS } from "@reqseq/core/markdown-edit";
import type { Mark, Node } from "prosemirror-model";
import { schema } from "./schema.js";

const { nodes, marks } = schema;

const marksOf = (piece: Piece): Mark[] => [
  ...(piece.link === null ? [] : [marks.link.create({ address: piece.link })]),
  ...piece.marks.map((name) => marks[name].create()),
];

const inlineOf = (piece: Piece): Node[] => {
  const set = marksOf(piece);
  switch (piece.kind) {
    case "text":
      return piece.text === "" ? [] : [schema.text(piece.text, set)];
    case "image":
      return [nodes.image.create({ address: piece.address, alt: piece.alt }, null, set)];
    case "break":
      return [
        piece.hard
          ? nodes.hard_break.create(null, null, set)
          : schema.text(" ", marks.soft.create().addToSet(set)),
      ];
  }
};

/** Blocks as the content of a node, which holds at least a paragraph to write in. */
const contentOf = (blocks: readonly EditBlock[]): Node[] =>
  blocks.length === 0 ? [nodes.paragraph.create()] : blocks.map(nodeOf);

const nodeOf = (block: EditBlock): Node => {
  const { from } = block;
  switch (block.type) {
    case "paragraph":
      return nodes.paragraph.create({ from }, block.pieces.flatMap(inlineOf));
    case "heading":
      return nodes.heading.create({ from, level: block.level }, block.pieces.flatMap(inlineOf));
    case "quote":
      return nodes.quote.create({ from }, contentOf(block.blocks));
    case "list":
      return nodes.list.create(
        { from, ordered: block.ordered, loose: block.loose },
        block.items.map((item) => nodes.item.create({ from: item.from }, contentOf(item.blocks))),
      );
    case "source":
      return sourceOf(block.text, from);
  }
};

export const sourceOf = (text: string, from: number | null = null): Node =>
  nodes.source.create({ from }, text === "" ? null : schema.text(text));

/** The document that shows `blocks`, read from `original`. */
export const docOf = (original: string, blocks: readonly EditBlock[]): Node =>
  nodes.doc.create({ original }, contentOf(blocks));

const linkOf = (node: Node): string | null =>
  (marks.link.isInSet(node.marks)?.attrs["address"] as string | undefined) ?? null;

const piecesOf = (block: Node): Piece[] =>
  block.children.flatMap((node): Piece[] => {
    const set = {
      marks: MARKS.filter((name: MarkName) => marks[name].isInSet(node.marks) !== undefined),
      link: linkOf(node),
    };
    if (node.type === nodes.image) {
      const { address, alt } = node.attrs as { readonly address: string; readonly alt: string };
      return [{ kind: "image", address, alt, ...set, link: null }];
    }
    if (node.type === nodes.hard_break) {
      return [{ kind: "break", hard: true, ...set }];
    }
    const text = node.text ?? "";
    return marks.soft.isInSet(node.marks) === undefined
      ? [{ kind: "text", text, ...set }]
      : Array.from(text, (character) =>
          character === " "
            ? { kind: "break", hard: false, ...set }
            : { kind: "text", text: character, ...set },
        );
  });

const flowOf = (node: Node): FormattedBlock[] =>
  node.children.map((child) => blockOf(child) as FormattedBlock);

const blockOf = (node: Node): EditBlock => {
  const from = node.attrs["from"] as number | null;
  switch (node.type) {
    case nodes.source:
      return { from, type: "source", text: node.textContent };
    case nodes.heading:
      return {
        from,
        type: "heading",
        level: node.attrs["level"] as Heading["level"],
        pieces: piecesOf(node),
      };
    case nodes.quote:
      return { from, type: "quote", blocks: flowOf(node) };
    case nodes.list:
      return {
        from,
        type: "list",
        ordered: node.attrs["ordered"] === true,
        loose: node.attrs["loose"] === true,
        items: node.children.map((item): Item => ({
          from: item.attrs["from"] as number | null,
          blocks: flowOf(item),
        })),
      };
    default:
      return { from, type: "paragraph", pieces: piecesOf(node) };
  }
};

/** The blocks of a document, for `writeFromEdit`. */
export const blocksOf = (doc: Node): EditBlock[] => doc.children.map(blockOf);

/** The place of a position of the document in its blocks; undefined between them. */
export const placeOf = (doc: Node, position: number): Place | undefined => {
  const at = doc.resolve(position);
  return at.parent.isTextblock
    ? {
        block: at.index(0),
        path: Array.from({ length: at.depth - 1 }, (_, i) => at.index(i + 1)),
        character: at.parentOffset,
      }
    : undefined;
};

/** The position of a place, or undefined when the document has no text there. */
export const positionOf = (doc: Node, { block, path, character }: Place): number | undefined => {
  let node = doc;
  let position = 0;
  for (const index of [block, ...path]) {
    const child = node.maybeChild(index);
    if (child === null) {
      return undefined;
    }
    for (let i = 0; i < index; i++) {
      position += node.child(i).nodeSize;
    }
    position += 1;
    node = child;
  }
  return node.isTextblock && character <= node.content.size ? position + character : undefined;
};
