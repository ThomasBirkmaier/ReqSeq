// Typing aids: what looks like Markdown while it is typed gets its format. They wait for the end of an IME
// composition, as `prosemirror-inputrules` does; the next Backspace gives back what was typed.
import type { Plugin } from "prosemirror-state";
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from "prosemirror-inputrules";
import type { MarkType } from "prosemirror-model";
import { schema } from "./schema.js";

const { nodes, marks } = schema;

/**
 * Text between two `sign`s gets `mark`, unless the first stands in a word (`2*3*4`, `a_b_c`) or a space stands inside
 * of one of them.
 */
const between = (sign: string, mark: MarkType): InputRule => {
  const one = sign.startsWith("*") ? String.raw`\*` : sign.charAt(0);
  const written = one.repeat(sign.length);
  const inside = String.raw`[^\s${one}](?:[^${one}]*[^\s${one}])?`;
  return new InputRule(
    new RegExp(String.raw`(?:^|[^\p{L}\p{N}${one}])${written}(${inside})${written}$`, "u"),
    ({ tr }, match, start, end) => {
      const text = match[1] ?? "";
      const open = start + match[0].length - text.length - 2 * sign.length;
      const from = open + sign.length;
      tr.delete(from + text.length, end)
        .addMark(from, from + text.length, mark.create())
        .delete(open, from);
      return tr.removeStoredMark(mark);
    },
    { inCodeMark: false },
  );
};

const link = new InputRule(
  /(?:^|[^!\\])\[([^[\]]+)\]\(([^\s()]+)\)$/u,
  ({ tr }, match, start, end) => {
    const [all, text = "", address = ""] = match;
    const open = start + all.length - text.length - address.length - "[]()".length;
    const from = open + 1;
    tr.delete(from + text.length, end)
      .addMark(from, from + text.length, marks.link.create({ address }))
      .delete(open, from);
    return tr.removeStoredMark(marks.link);
  },
  { inCodeMark: false },
);

const list = (match: RegExp, ordered: boolean): InputRule =>
  wrappingInputRule(match, nodes.list, { ordered }, (_match, before) => before.attrs["ordered"] === ordered);

export const typingAids = (): Plugin =>
  inputRules({
    rules: [
      between("**", marks.strong),
      between("__", marks.strong),
      between("*", marks.emphasis),
      between("_", marks.emphasis),
      between("~~", marks.strikethrough),
      between("`", marks.code),
      link,
      list(/^[-+*]\s$/u, false),
      list(/^1[.)]\s$/u, true),
      wrappingInputRule(/^>\s$/u, nodes.quote),
      textblockTypeInputRule(/^(#{1,6})\s$/u, nodes.heading, (match) => ({ level: match[1]?.length ?? 1 })),
    ],
  });
