// Typing aids: what looks like Markdown while it is typed gets its format. They wait for the end of an IME
// composition, as `prosemirror-inputrules` does; the next Backspace gives back what was typed.
import type { EditorState, Plugin, Transaction } from "prosemirror-state";
import { TextSelection } from "prosemirror-state";
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from "prosemirror-inputrules";
import type { MarkType } from "prosemirror-model";
import { schema } from "./schema.js";

const { nodes, marks } = schema;

/** Text between two `sign`s, the first not in a word (`2*3*4`, `a_b_c`) and no space inside of them, and then `next`. */
const written = (sign: string, next: string): RegExp => {
  const one = sign.startsWith("*") ? String.raw`\*` : sign.charAt(0);
  const signs = one.repeat(sign.length);
  const inside = String.raw`[^\s${one}](?:[^${one}]*[^\s${one}])?`;
  return new RegExp(String.raw`(?:^|[^\p{L}\p{N}${one}])${signs}(${inside})${signs}(${next})$`, "u");
};

/** Gives what `written` found from `start` to `end` its mark; not in an address (`[a](https://e.com/_b_`). */
const format = (
  tr: Transaction,
  [sign, mark]: readonly [string, MarkType],
  match: RegExpMatchArray,
  start: number,
  end: number,
): Transaction | null => {
  const [all, text = "", next = ""] = match;
  const before = all.length - text.length - next.length - 2 * sign.length;
  if (/\]\([^\s()]*$/u.test(match.input?.slice(0, (match.index ?? 0) + before) ?? "")) {
    return null;
  }
  const open = start + before;
  const from = open + sign.length;
  const to = from + text.length;
  tr.insertText(next, to, end).addMark(from, to, mark.create()).delete(open, from);
  return tr.removeStoredMark(mark);
};

const between = (sign: string, mark: MarkType, next = ""): InputRule =>
  new InputRule(
    written(sign, next),
    ({ tr }, match, start, end) => format(tr, [sign, mark], match, start, end),
    { inCodeMark: false },
  );

/** After a `_` the next character decides: a name such as `_my_var` keeps its signs. */
const UNDERSCORED = [
  ["__", marks.strong],
  ["_", marks.emphasis],
] as const;
const NO_WORD = String.raw`[^\p{L}\p{N}_]`;

/** What Enter does before it ends the paragraph: the text in `_` before the cursor gets its format. */
export const finished = ({ doc, selection, tr }: EditorState): Transaction | undefined => {
  const cursor = selection instanceof TextSelection ? selection.$cursor : null;
  if (cursor === null || cursor.parent.type === nodes.source) {
    return undefined;
  }
  const text = cursor.parent.textBetween(0, cursor.parentOffset, null, "\uFFFC");
  for (const rule of UNDERSCORED) {
    const match = written(rule[0], "").exec(text);
    const start = cursor.start() + (match?.index ?? 0);
    if (match !== null && !doc.rangeHasMark(start, cursor.pos, marks.code)) {
      return format(tr, rule, match, start, cursor.pos) ?? undefined;
    }
  }
  return undefined;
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
      between("*", marks.emphasis),
      ...UNDERSCORED.map(([sign, mark]) => between(sign, mark, NO_WORD)),
      between("~~", marks.strikethrough),
      between("`", marks.code),
      link,
      list(/^[-+*]\s$/u, false),
      list(/^1[.)]\s$/u, true),
      wrappingInputRule(/^>\s$/u, nodes.quote),
      textblockTypeInputRule(/^(#{1,6})\s$/u, nodes.heading, (match) => ({ level: match[1]?.length ?? 1 })),
    ],
  });
