// How a Markdown text ReqSeq writes from a tree holds its links and images (ADR-0022 "Writing"): the
// handlers `linkHandlers` for `toMarkdown` of mdast-util-to-markdown, and `referencesOnOneLine` for the
// tree before it. The library escapes each `&` before
// a letter, each parenthesis and each `[` in a destination; the scanner of references (`markdown-links.ts`)
// reads a destination as written, so with `\&repository=` the version before it would be none.
//
// - A destination has an escape only where it would read back otherwise without: `&` that starts a
//   character reference (`&amp;`), a parenthesis without its other one (all of them where they nest
//   deeper than a parser reads), a leading `<`, `\` before punctuation, `|` in a table, and `<` and
//   `>` in `<…>`.
// - A link to a `reqseq:` destination is `[text](destination)` on one line, never an autolink
//   `<reqseq:…>`, since the scanner finds no other form: a line break in its text is a space
//   (`referencesOnOneLine`).
//
// Not exported by the index of the model, which would load the Markdown libraries with it.
import type { Link, Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Handle, State } from "mdast-util-to-markdown";
import { defaultHandlers } from "mdast-util-to-markdown";
import { SCHEME } from "./reference-query.js";

/** How deeply parentheses may nest in a destination without `<…>` (`markdown-links.ts`, micromark). */
const MAX_PARENTHESES = 32;
/** What an escaped character of a text is, a backslash and the character after it. */
const ESCAPE = /\\([^])/g;
/** What looks like a character reference; whether its name exists says the parser. */
const REFERENCE = /^&(?:#[\dA-Fa-fXx]{1,7}|[A-Za-z][\dA-Za-z]{0,30});/;

/** Whether `text` starts with a character reference, which reads back as another character. */
const startsReference = (text: string): boolean => {
  const found = REFERENCE.exec(text)?.[0];
  return found !== undefined && !JSON.stringify(fromMarkdown(found).children).includes(`"${found}"`);
};

/** The offsets of the escaped parentheses of `text` that need their escape. */
const loneParentheses = (text: string): ReadonlySet<number> => {
  const all: number[] = [];
  const open: number[] = [];
  const lone = new Set<number>();
  let deepest = 0;
  for (const { 1: char, index } of text.matchAll(ESCAPE)) {
    if (char === "(") {
      all.push(index);
      deepest = Math.max(deepest, open.push(index));
    } else if (char === ")") {
      all.push(index);
      if (open.pop() === undefined) {
        lone.add(index);
      }
    }
  }
  return new Set(deepest > MAX_PARENTHESES ? all : [...lone, ...open]);
};

/** The destination `escaped`, as the library writes it, without the escapes it does not need. */
const destinationOf = (escaped: string): string => {
  const lone = loneParentheses(escaped);
  const text = escaped.replace(ESCAPE, (escape: string, char: string, at: number) => {
    const needed =
      char === "&"
        ? startsReference(escaped.slice(at + 1, at + 40))
        : lone.has(at) || !/[!-/:;=?@[\]^-`{}~]/.test(char);
    return needed ? escape : char;
  });
  return text.startsWith("<") ? `\\${text}` : text;
};

/** `handle` of a link or image with its destination as `destinationOf` gives it. */
const written =
  (handle: Handle): Handle =>
  (node, parent, state, info) => {
    const { safe } = state;
    state.safe = (value, config) => {
      const text = safe.call(state, value, config);
      return state.stack.at(-1)?.startsWith("destination") === true ? destinationOf(text) : text;
    };
    const text = handle(node, parent, state, info);
    state.safe = safe;
    return text;
  };

const isReqseq = (node: Link): boolean => node.url.startsWith(SCHEME);

/** `children` with neighbouring texts as one, so white space at an edge stands in one node. */
export const joinTexts = <T extends Nodes>(children: readonly T[]): T[] => {
  const joined: T[] = [];
  for (const child of children) {
    const last = joined.at(-1);
    if (child.type === "text" && last?.type === "text") {
      joined[joined.length - 1] = { ...last, value: last.value + child.value };
    } else {
      joined.push(child);
    }
  }
  return joined;
};

/** `text` with each line break in it, and the blanks around one, as one space. */
const spaced = (text: string): string => text.replace(/[ \t]*[\r\n][ \t\r\n]*/g, " ");

/** Puts `node`, a part of a link, on one line. */
const joinLines = (node: Nodes): void => {
  if ("children" in node) {
    const lines = (node.children as Nodes[]).map((child): Nodes =>
      child.type === "break" ? { type: "text", value: "\n" } : child,
    );
    node.children = joinTexts(lines) as typeof node.children;
    node.children.forEach(joinLines);
  }
  for (const key of ["value", "alt", "title"] as const) {
    const text = (node as Partial<Record<typeof key, unknown>>)[key];
    if (typeof text === "string") {
      Object.assign(node, { [key]: spaced(text) });
    }
  }
};

/**
 * Makes each line break in a link of `tree` to a `reqseq:` destination a space. Part of the normal form
 * before writing (ADR-0022), so call it before white space at the edges of marks moves out of them.
 */
export const referencesOnOneLine = (tree: Nodes): void => {
  const pending: Nodes[] = [tree];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.type === "link" && isReqseq(next)) {
      joinLines(next);
    } else if ("children" in next) {
      for (const child of next.children) {
        pending.push(child);
      }
    }
  }
};

const plainLink = written(defaultHandlers.link);

const link = (
  node: Link,
  parent: Parameters<Handle>[1],
  state: State,
  info: Parameters<Handle>[3],
): string => {
  if (!isReqseq(node)) {
    return plainLink(node, parent, state, info);
  }
  const { options } = state;
  state.options = { ...options, resourceLink: true };
  const text = plainLink(node, parent, state, info);
  state.options = options;
  return text;
};

/** The first character of a link and of an image, by which the library escapes the text before it. */
const peekLink = (node: Link, parent: Parameters<Handle>[1], state: State): string =>
  isReqseq(node) ? "[" : defaultHandlers.link.peek(node, parent, state);

/** The handlers `link` and `image` for `toMarkdown` (see the file comment). */
export const linkHandlers = {
  link: Object.assign(link, { peek: peekLink }),
  image: Object.assign(written(defaultHandlers.image), { peek: defaultHandlers.image.peek }),
};
