// The parser of the editor's blocks (ADR-0022): the one of the renderer, without the pass that links addresses in text
// after parsing, because its nodes have no place in the source. `linked` (`pieces.ts`) runs that pass on a text.
import type { Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { mathFromMarkdown, mathSyntax } from "../model/math-syntax.js";

const GFM = gfmFromMarkdown();

/** The passes of GitHub Flavored Markdown after parsing: links for addresses in text. */
export const AFTER_PARSING = GFM.flatMap((extension) => extension.transforms ?? []);

const FROM_MARKDOWN = [...GFM.map((extension) => ({ ...extension, transforms: [] })), mathFromMarkdown()];

/**
 * The syntax tree of `text`. Without that pass the parser does not recurse, so no nesting is too deep for it. A byte
 * order mark counts as a space, since the parser would leave it out of its offsets.
 */
export const parse = (text: string): Root =>
  fromMarkdown(text.replace(/^\uFEFF/u, " "), {
    extensions: [gfm(), mathSyntax()],
    mdastExtensions: FROM_MARKDOWN,
  });
