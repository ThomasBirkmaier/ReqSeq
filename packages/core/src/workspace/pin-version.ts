// The new text of the workspace file with a pinned ReqSeq version (SR-255 AK4, `workspace.pinVersion`). Pure: it
// returns the new bytes, or the line it refuses; the command reads and writes the file.
//
// - The line `reqseq-version: x.y.z` (unquoted) replaces the line of the key, or is appended as the new last line.
//   Either way it ends with the line ending of the first line of the file (LF when the file has no line break), and
//   a last line without a line ending gets that one before an appended line. A comment at the end of the replaced
//   line goes; every other byte stays, the byte order mark included.
// - Refused with the line: the top level is a flow mapping (the content in braces), the value does not start and
//   end on the line of the key (a following line, a block scalar, an explicit key `? reqseq-version`), or the key or
//   the value is an alias or carries an anchor; a missing key when the document ends with the marker `...`, after
//   which an appended line would start a second document; and a missing key when the file ends without a line ending
//   and the last node of the document (the one that starts last) is a block scalar (`|` or `>`, with any header,
//   props or comment), with the line of its header: the line ending an appended line needs first may change its
//   value for a YAML reader, depending on its header.
// - The result is parsed again and must hold the data before with only `reqseq-version` set, else `internal`.
import { isDeepStrictEqual } from "node:util";
import { Scalar, isAlias, isMap, isScalar, visit } from "yaml";
import type { Node, Pair } from "yaml";
import { CommandError } from "../catalog.js";
import type { ParsedYaml } from "../files/index.js";
import { parseYamlFileBytes } from "../files/index.js";
import { BOM } from "../files/yaml-document.js";

/** The key of the pinned ReqSeq version in the workspace file (SR-255 AK1). */
export const PINNED_VERSION_KEY = "reqseq-version";

export type PinnedText =
  /** The file pins `version` already: nothing to write. */
  | { readonly kind: "same" }
  | { readonly kind: "write"; readonly bytes: Uint8Array }
  /** Not changed there: the line (from 1) and why. */
  | { readonly kind: "refused"; readonly line: number; readonly reason: string };

type Ranged = Node & { readonly range: readonly [number, number, number] };

/** The line ending of the first line of `text`; LF when it has none. */
const firstLineEnding = (text: string): string => /\r?\n/.exec(text)?.[0] ?? "\n";

/** The pair of `reqseq-version` among the top-level pairs, its key also given through an alias. */
const pinnedPair = (yaml: ParsedYaml, pairs: readonly Pair[]): Pair | undefined =>
  pairs.find((pair) => {
    const key = isAlias(pair.key) ? pair.key.resolve(yaml.document) : pair.key;
    return isScalar(key) && key.value === PINNED_VERSION_KEY;
  });

/** Whether `node` is an alias or carries an anchor. */
const linked = (node: unknown): boolean => isAlias(node) || (isScalar(node) && node.anchor !== undefined);

/** The offset of the start of the line that holds offset `at` of `text`. */
const lineStart = (text: string, at: number): number => text.lastIndexOf("\n", at - 1) + 1;

/** The spaces before offset `at` on its line (a top-level key), which a new top-level line takes too. */
const indentOf = (text: string, at: number): string =>
  text.slice(lineStart(text, at), at).replace(/[^ ][\s\S]*$/, "");

/** `text` with the line of `key` (whose value stands on that line) replaced by `line`. */
const replaced = (text: string, key: Ranged, line: string): string => {
  const end = text.indexOf("\n", key.range[0]);
  const next = end === -1 ? text.length : end + 1;
  return `${text.slice(0, lineStart(text, key.range[0]))}${indentOf(text, key.range[0])}${line}${text.slice(next)}`;
};

/** The line of the document-end marker `...` after offset `after` of `yaml`; undefined when there is none. */
const documentEnd = (yaml: ParsedYaml, after: number): number | undefined => {
  const marker = /^\.\.\.(?=[ \t]|\r?\n|$)/m.exec(yaml.text.slice(after));
  return marker === null ? undefined : yaml.lines.linePos(after + marker.index).line;
};

/** The block scalar that is the last node of `yaml`, the one that starts last; undefined when that is another node. */
const lastBlockScalar = (yaml: ParsedYaml): Ranged | undefined => {
  let last: unknown;
  // Depth first, a collection before its items, in the order of the text: the node visited last starts last.
  visit(yaml.document, {
    Node: (_key, node) => {
      last = node;
    },
  });
  const block: readonly unknown[] = [Scalar.BLOCK_LITERAL, Scalar.BLOCK_FOLDED];
  return isScalar(last) && block.includes(last.type) ? (last as Ranged) : undefined;
};

/** `text` with `line` appended as the new last line, at the indent of the mapping `top`. */
const appended = (text: string, top: Ranged, line: string, eol: string): string =>
  `${text}${text.endsWith("\n") ? "" : eol}${indentOf(text, top.range[0])}${line}`;

/**
 * The workspace file `yaml` with `version` as its pinned ReqSeq version (see the file comment). `yaml` is a
 * workspace file that is not faulty, so its top level is a mapping.
 */
export const pinnedText = (yaml: ParsedYaml, version: string): PinnedText => {
  const data = yaml.data as Readonly<Record<string, unknown>>;
  if (data[PINNED_VERSION_KEY] === version) {
    return { kind: "same" };
  }
  const contents = yaml.document.contents;
  if (!isMap(contents)) {
    throw new CommandError("internal", "Not written: the workspace file holds no mapping");
  }
  const at = (node: Ranged): number => yaml.lines.linePos(node.range[0]).line;
  if (contents.flow === true) {
    return {
      kind: "refused",
      line: at(contents as Ranged),
      reason: "its content is in braces, so reqseq-version is not on a line of its own",
    };
  }
  const eol = firstLineEnding(yaml.text);
  const line = `${PINNED_VERSION_KEY}: ${version}${eol}`;
  const pair = pinnedPair(yaml, contents.items);
  let text: string;
  if (pair === undefined) {
    const end = documentEnd(yaml, (contents as Ranged).range[2]);
    if (end !== undefined) {
      return {
        kind: "refused",
        line: end,
        reason: "the document ends with `...` here, so a line after it would start a second document",
      };
    }
    const block = yaml.text.endsWith("\n") ? undefined : lastBlockScalar(yaml);
    if (block !== undefined) {
      return {
        kind: "refused",
        line: at(block),
        reason:
          "the file ends without a line ending in a block scalar starting here, whose value a line ending can change",
      };
    }
    // A block mapping starts at its first key.
    text = appended(yaml.text, contents as Ranged, line, eol);
  } else {
    const key = pair.key as Ranged;
    // A file that is not faulty has a value of the form x.y.z here.
    const value = pair.value as Ranged;
    if (linked(key) || linked(value)) {
      return { kind: "refused", line: at(key), reason: "reqseq-version uses a YAML anchor or alias" };
    }
    const end = yaml.lines.linePos(value.range[1] - 1).line;
    if (at(value) !== at(key) || end !== at(key)) {
      return {
        kind: "refused",
        line: at(key),
        reason: "the value of reqseq-version is not on the line of its key",
      };
    }
    text = replaced(yaml.text, key, line);
  }
  const bytes = new TextEncoder().encode(`${yaml.bom ? BOM : ""}${text}`);
  const check = parseYamlFileBytes("(edited file)", bytes);
  const after = check.kind === "parsed" ? check.content.data : undefined;
  if (!isDeepStrictEqual(after, { ...data, [PINNED_VERSION_KEY]: version })) {
    throw new CommandError(
      "internal",
      "Not written: the pinned ReqSeq version would change other values of the workspace file too",
    );
  }
  return { kind: "write", bytes };
};
