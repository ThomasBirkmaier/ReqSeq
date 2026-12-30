// Holding the references of readable list items (import-references.ts); what an import does with them
// is in src/commands/reqif/import-references.test.ts.
import { describe, expect, it } from "vitest";
import { heldReferences } from "./import-references.js";
import type { XhtmlNode } from "./model.js";
import { XHTML_NAMESPACE } from "./model.js";
import { MAX_DEPTH } from "./xhtml-markdown.js";

const REFERENCE = "[Know](reqseq:52052052-0000-4000-8000-0000000052d1?version=n2:0000000000000001)";

const nested = (depth: number, text: string): XhtmlNode => {
  let node: XhtmlNode = text;
  for (let i = 0; i < depth; i++) {
    node = { name: "b", namespace: XHTML_NAMESPACE, attributes: [], children: [node] };
  }
  return node;
};

describe("heldReferences", () => {
  it("puts back each reference it held, and holds none below the nesting the conversion keeps", () => {
    const text = `See ${REFERENCE} and ${REFERENCE}`;
    const { nodes, restore } = heldReferences([text, nested(MAX_DEPTH + 1, text)]);
    const [held] = nodes;
    expect(typeof held === "string" && !held.includes("reqseq:") && restore(held)).toBe(text);
    expect(nodes[1]).toEqual(nested(MAX_DEPTH + 1, text));
  });
});
