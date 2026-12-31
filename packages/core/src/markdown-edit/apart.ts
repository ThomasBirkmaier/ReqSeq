// Keeps two blocks of the top level apart that a change made neighbours (ADR-0022).
import type { List, Nodes, RootContent } from "mdast";
import { known } from "./known.js";
import { parse } from "./parse.js";
import { endOf, headWidth, startOf } from "./read.js";
import type { Marker } from "./serialize.js";

/** The first marker in the source of a list or item. */
const MARKER = /[-*+.)]/u;
const markerOf = (written: string): Marker => MARKER.exec(written)?.[0] as Marker;

const OTHER: Readonly<Record<Marker, Marker>> = { "-": "*", "*": "-", "+": "-", ".": ")", ")": "." };

const isIndentedCode = (node: Nodes, text: string): boolean =>
  node.type === "code" && /^(?: {4}| {0,3}\t)/u.test(text.slice(startOf(node)));

/** `text` with the marker of each item of its `list` changed to `marker`, and nothing else. */
const remarked = (text: string, list: List, marker: Marker): string => {
  let result = "";
  let at = 0;
  for (const item of list.children) {
    const place = startOf(item) + text.slice(startOf(item)).search(MARKER);
    result += text.slice(at, place) + marker;
    at = place + 1;
  }
  return result + text.slice(at);
};

/** `text` with the indented code it starts with as a fenced block. */
const fenced = (text: string, node: RootContent, eol: string): string => {
  const code = (node as { readonly value: string }).value.replace(/\r\n|\r|\n/gu, eol);
  const longest = Math.max(2, ...[...code.matchAll(/`+/gu)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${eol}${code}${eol}${fence}${text.slice(endOf(node))}`;
};

/**
 * The block `text` without its indentation: that of its first line on each line; in a list, that of each item on the
 * lines of the item, since they can differ.
 */
export const withoutIndentation = (text: string): string => {
  const node = known(parse(text).children[0]);
  const starts = node.type === "list" ? node.children.slice(1).map(startOf) : [];
  const cuts = [0, ...starts.map((start) => text.slice(0, start).search(/ *$/u)), text.length];
  return cuts
    .slice(1)
    .map((cut, i) => {
      const part = text.slice(cuts[i], cut);
      const width = part.search(/[^ ]/u);
      return part.slice(width).replace(new RegExp(`(?<=[\\r\\n]) {0,${String(width)}}`, "gu"), "");
    })
    .join("");
};

/** How far a block has to be indented to become part of `last`; undefined when it never does. */
const reachOf = (last: RootContent, text: string): number | undefined => {
  if (last.type === "footnoteDefinition") {
    return 4;
  }
  if (last.type !== "list") {
    return undefined;
  }
  const item = known(last.children.at(-1));
  const lineStart = text.slice(0, startOf(item)).search(/[^\r\n]*$/u);
  return headWidth(text.slice(lineStart));
};

/**
 * `text` so that it does not become part of `before` when a blank line stands between them: indented code gets a
 * fence after a list, a footnote or other indented code, another block loses an indentation that would put it into
 * the last item, and a list next to one with the same marker gets another.
 */
export const apartFrom = (before: string, text: string, eol: string): string => {
  const last = known(parse(before).children.at(-1));
  const first = known(parse(text).children[0]);
  const reach = reachOf(last, before);
  if (isIndentedCode(first, text)) {
    return reach !== undefined || isIndentedCode(last, before) ? fenced(text, first, eol) : text;
  }
  if (reach !== undefined && text.startsWith(" ".repeat(reach))) {
    return apartFrom(before, withoutIndentation(text), eol);
  }
  if (last.type !== "list" || first.type !== "list") {
    return text;
  }
  const marker = markerOf(before.slice(startOf(last)));
  return marker === markerOf(text.slice(startOf(first))) ? remarked(text, first, OTHER[marker]) : text;
};
