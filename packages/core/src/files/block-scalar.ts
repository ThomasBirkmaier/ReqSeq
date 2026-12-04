// The block scalar a YAML document ends in, for the writers that append lines to a file that ends
// without a line ending (SR-236 AK5, SR-255 AK4): the line ending those lines need first may change
// the value of a block scalar (`|` or `>`, with any header, props or comment), depending on its
// header and the YAML reader. Each caller keeps its own rule for the line ending and for the line it
// names when the marker `...` follows.
import { Scalar, isScalar, visit } from "yaml";
import type { Document, Node } from "yaml";

/** A node parsed from text, with its source range. */
export type RangedNode = Node & { readonly range: readonly [number, number, number] };

const BLOCK: readonly unknown[] = [Scalar.BLOCK_LITERAL, Scalar.BLOCK_FOLDED];

/**
 * The last node of `document` (the one that starts last) when it is a block scalar; undefined when
 * that is another node or the document has none. Comment lines and the marker `...` after it are no
 * node, so they do not count.
 */
export const lastBlockScalar = (document: Document): RangedNode | undefined => {
  let last: unknown;
  // Depth first, a collection before its items, in the order of the text: the node visited last starts last.
  visit(document, {
    Node: (_key, node) => {
      last = node;
    },
  });
  return isScalar(last) && BLOCK.includes(last.type) ? (last as RangedNode) : undefined;
};
