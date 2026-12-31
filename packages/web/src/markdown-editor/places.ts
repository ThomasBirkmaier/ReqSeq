// The places of a text that name elements without a link, found by core (`element.mentions`), and how a link is set. The
// places stay at their words while the text changes, until the page gives new ones; one whose words change is gone.
import type { Node } from "prosemirror-model";
import { closeHistory, isHistoryTransaction } from "prosemirror-history";
import type { EditorState, Transaction } from "prosemirror-state";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { ReplaceStep } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { LinkTarget } from "../markdown-editor.js";
import { schema } from "./schema.js";

const { nodes, marks } = schema;

export interface Range {
  readonly from: number;
  readonly to: number;
}

/** A place that names elements. */
export interface Named extends Range {
  readonly words: string;
  readonly targets: readonly LinkTarget[];
  readonly isFirst: boolean;
}

interface State {
  readonly named: readonly Named[];
  /** Whether they are those of the text as it is now. */
  readonly isFresh: boolean;
  /** What was just typed, up to the cursor. */
  readonly typed: (Range & { readonly composition: unknown }) | null;
  readonly shown: DecorationSet;
}

const key = new PluginKey<State>("places");

/** The text of a range, each break as a space. */
export const textOf = (doc: Node, { from, to }: Range): string => doc.textBetween(from, to, " ", " ");

/** What a transaction typed; pasting, undo and what the page does type nothing. */
const typedBy = (tr: Transaction, before: State["typed"]): State["typed"] => {
  const [step, ...others] = tr.steps;
  const { selection } = tr;
  if (
    !(step instanceof ReplaceStep) ||
    others.length > 0 ||
    step.slice.content.childCount !== 1 ||
    step.slice.content.firstChild?.isText !== true ||
    !selection.empty ||
    selection.head !== step.from + step.slice.size ||
    tr.getMeta("uiEvent") !== undefined ||
    tr.getMeta(key) !== undefined ||
    isHistoryTransaction(tr)
  ) {
    return null;
  }
  // An input method writes one word in several steps.
  const composition = tr.getMeta("composition") as unknown;
  const isSame = composition !== undefined && before?.composition === composition;
  return { from: isSame ? Math.min(before.from, step.from) : step.from, to: selection.head, composition };
};

const decorated = (doc: Node, named: readonly Named[]): DecorationSet =>
  DecorationSet.create(
    doc,
    named
      .filter(({ isFirst }) => isFirst)
      .map(({ from, to }) => Decoration.inline(from, to, { class: "me-mention" })),
  );

const apply = (tr: Transaction, before: State): State => {
  const given = tr.getMeta(key) as readonly Named[] | undefined;
  if (!tr.docChanged) {
    const { empty, head } = tr.selection;
    const typed = empty && head === before.typed?.to ? before.typed : null;
    return given === undefined
      ? { ...before, typed }
      : { named: given, isFresh: true, typed, shown: decorated(tr.doc, given) };
  }
  const named = before.named.flatMap((each) => {
    const from = tr.mapping.map(each.from, 1);
    const to = tr.mapping.map(each.to, -1);
    const isKept =
      from < to && textOf(tr.doc, { from, to }) === each.words && !tr.doc.rangeHasMark(from, to, marks.link);
    return isKept ? [{ ...each, from, to }] : [];
  });
  return { named, isFresh: false, typed: typedBy(tr, before.typed), shown: decorated(tr.doc, named) };
};

export const places = (): Plugin =>
  new Plugin<State>({
    key,
    state: {
      init: () => ({ named: [], isFresh: false, typed: null, shown: DecorationSet.empty }),
      apply,
    },
    props: { decorations: (state) => key.getState(state)?.shown },
  });

export const namedIn = (state: EditorState): readonly Named[] => key.getState(state)?.named ?? [];
export const isFresh = (state: EditorState): boolean => key.getState(state)?.isFresh === true;
export const typedIn = (state: EditorState): Range | null => key.getState(state)?.typed ?? null;
export const showNamed = (view: EditorView, named: readonly Named[]): void => {
  view.dispatch(view.state.tr.setMeta(key, named));
};

/** The place the cursor is at, when the places are those of the text as it is now. */
export const namedAt = (state: EditorState): Named | undefined => {
  const { empty, head } = state.selection;
  return empty && isFresh(state)
    ? namedIn(state).find(({ from, to }) => from <= head && head <= to)
    : undefined;
};

/** An address as a link in a source takes it, whatever characters it has. */
const inSource = (address: string): string =>
  address
    .replaceAll(/[\s<>|\\]/gu, encodeURIComponent)
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");

/** A line break that the text keeps: the words of a link stand on one line, so it would go. */
const HARD = /(?: {2,}|\\)\n/u;

/** Whether a line break that is to be seen stands in a range. */
export const hasBreak = (doc: Node, { from, to }: Range): boolean => {
  let isFound = doc.resolve(from).parent.type === nodes.source && HARD.test(doc.textBetween(from, to));
  doc.nodesBetween(from, to, ({ type }) => {
    isFound ||= type === nodes.hard_break;
  });
  return isFound;
};

/** Links the words of a range, which stay as they are; gives the end of what stands there then. */
export const linkWords = (
  tr: Transaction,
  { from, to }: Range,
  { address, only }: Pick<LinkTarget, "address" | "only">,
): number => {
  if (tr.doc.resolve(from).parent.type === nodes.source) {
    // A reference is read on one line only.
    const raw = tr.doc.textBetween(from, to).replaceAll(/\s*\n[\s>]*/gu, " ");
    const words = raw.replaceAll(/\\.|[[\]]/gu, (sign) => (sign.length > 1 ? sign : `\\${sign}`));
    const text =
      only === undefined ? `[${words}](${inSource(address)})` : `${raw} [${only}](${inSource(address)})`;
    tr.insertText(text, from, to);
    return from + text.length;
  }
  tr.removeMark(from, to, marks.link);
  const link = marks.link.create({ address });
  if (only !== undefined) {
    const text = [schema.text(" "), schema.text(only, [link])];
    tr.insert(to, text);
    return to + 1 + only.length;
  }
  tr.doc.nodesBetween(from, to, (node, position) => {
    if (node.type === nodes.hard_break) {
      tr.replaceWith(position, position + 1, schema.text(" ", node.marks));
    }
  });
  tr.removeMark(from, to, marks.soft).addMark(from, to, link);
  return to;
};

/** What ends a sentence or a bracket behind the words that were typed. */
const END = /[\s.,;:!?)\]}"'”“»«…]*$/u;

/**
 * The words of a link to `target` where a person typed `typed` to find it, and what was typed behind them. The words
 * are an ID, or the title with the letters that were typed behind its words.
 */
export const wordsFor = (
  { name, title, isTerm, only }: LinkTarget,
  typed: string,
): { readonly words: string; readonly rest: string } => {
  const isEnd = title.toLowerCase().endsWith(typed.trim().toLowerCase());
  const at = isEnd ? typed.trimEnd().length : typed.search(END);
  const rest = typed.slice(at);
  if (only !== undefined || (!isTerm && name !== "")) {
    return { words: only ?? name, rest };
  }
  const [words, given] = [title.split(/\s+/u), typed.slice(0, at).trim().split(/\s+/u)];
  const endings = words.map((word, i) => {
    const own = given[i] ?? "";
    const ending = own.slice(word.length);
    return own.toLowerCase().startsWith(word.toLowerCase()) && /^\p{L}*$/u.test(ending) ? ending : undefined;
  });
  const isWhole = words.length === given.length && !endings.includes(undefined);
  return { words: isWhole ? words.map((word, i) => word + (endings[i] ?? "")).join(" ") : title, rest };
};

/** Puts a link in the place of a range, where `typed` found it; gives the end of what stands there then. */
export const insertLink = (
  tr: Transaction,
  { from, to }: Range,
  target: LinkTarget,
  typed: string,
): number => {
  const { words, rest } = wordsFor(target, typed);
  const around = tr.doc
    .resolve(from)
    .marks()
    .filter(({ type }) => type !== marks.link && type !== marks.soft && type !== marks.code);
  const link = schema.text(words, marks.link.create({ address: target.address }).addToSet(around));
  tr.replaceWith(from, to, rest === "" ? link : [link, schema.text(rest, around)]);
  return from + words.length + rest.length;
};

/** Does `act` as a step of its own, with the cursor where `act` says. */
export const asStep = (view: EditorView, act: (tr: Transaction) => number): void => {
  const tr = closeHistory(view.state.tr).setMeta(key, []);
  const at = act(tr);
  // The places move with the text (`apply`); what the page does types nothing (`typedBy`).
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at)).scrollIntoView());
  view.dispatch(closeHistory(view.state.tr));
};

/** Links each underlined place that names one element, as one step; how many there were. */
export const linkFirsts = (view: EditorView): number => {
  const all = namedIn(view.state).filter(({ isFirst, targets }) => isFirst && targets.length === 1);
  const tr = closeHistory(view.state.tr).setMeta(key, []);
  // From the end on, so that the places before stay where they are.
  for (const place of all.toReversed()) {
    const [target] = place.targets;
    if (target !== undefined) {
      linkWords(tr, place, target);
    }
  }
  if (tr.docChanged) {
    view.dispatch(tr);
    view.dispatch(closeHistory(view.state.tr));
  }
  return all.length;
};
