// The keys of the editor. Tab is none of them: it leaves the field, so nobody is trapped in it.
import {
  baseKeymap,
  chainCommands,
  createParagraphNear,
  exitCode,
  liftEmptyBlock,
  newlineInCode,
  setBlockType,
  splitBlock,
  toggleMark,
} from "prosemirror-commands";
import { redo, undo } from "prosemirror-history";
import { undoInputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import type { Node, ResolvedPos } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem } from "prosemirror-schema-list";
import type { Command, EditorState } from "prosemirror-state";
import { NodeSelection, Plugin, Selection, TextSelection } from "prosemirror-state";
import { isMac } from "../dom.js";
import { schema } from "./schema.js";
import { finished } from "./typing.js";

const { nodes, marks } = schema;

/** The marks of the bar, with their name, their key and what the bar shows for them. */
export const FORMATS = [
  { mark: "strong", name: "Bold", key: "b", sign: "B" },
  { mark: "emphasis", name: "Italic", key: "i", sign: "I" },
  { mark: "code", name: "Code", key: "e", sign: "‹›" },
] as const;

export const LINK_KEY = "k";

export const toggle = (mark: (typeof FORMATS)[number]["mark"] | "strikethrough"): Command =>
  toggleMark(marks[mark]);

const cursorOf = ({ selection }: EditorState): ResolvedPos | null =>
  selection instanceof TextSelection ? selection.$cursor : null;

/** Whether the whole text is shown as Markdown, in one source block. */
const isWhole = ({ doc }: EditorState): boolean => doc.attrs["formatted"] !== null;

/** The whole Markdown stays in its one block: in any other, signs would become formats. */
const oneBlock = (): Plugin =>
  new Plugin({
    filterTransaction: ({ doc, selection }) =>
      doc.attrs["formatted"] === null ||
      (doc.childCount === 1 &&
        doc.firstChild?.type === nodes.source &&
        !(selection instanceof NodeSelection)),
  });

const hardBreak: Command = (state, dispatch) => {
  if (state.selection.$from.parent.type.spec.code === true) {
    return false;
  }
  dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
  return true;
};

/** At the start of an item the first Backspace takes its marker away. */
const outOfList: Command = (state, dispatch) => {
  const cursor = cursorOf(state);
  return cursor?.parentOffset === 0 &&
    cursor.depth > 1 &&
    cursor.node(-1).type === nodes.item &&
    cursor.index(-1) === 0
    ? liftListItem(nodes.item)(state, dispatch)
    : false;
};

/** A heading becomes a paragraph at its start, a source block when it holds nothing. */
const toParagraph: Command = (state, dispatch) => {
  const cursor = cursorOf(state);
  return cursor?.parentOffset === 0 &&
    !isWhole(state) &&
    (cursor.parent.type === nodes.heading ||
      (cursor.parent.type === nodes.source && cursor.parent.content.size === 0))
    ? setBlockType(nodes.paragraph)(state, dispatch)
    : false;
};

const isOtherList = (list: Node | null, next: Node | null): boolean =>
  list?.type === nodes.list && next?.type === nodes.list && list.attrs["ordered"] !== next.attrs["ordered"];

/** Where the key would join: before the block that begins at `cursor`, or behind what ends there. */
const cutAt = (cursor: ResolvedPos, key: "Backspace" | "Delete"): number | undefined => {
  if (key === "Backspace") {
    return cursor.parentOffset === 0 ? cursor.before() : undefined;
  }
  let { depth } = cursor;
  while (depth > 0 && cursor.indexAfter(depth - 1) === cursor.node(depth - 1).childCount) {
    depth--;
  }
  return cursor.parentOffset < cursor.parent.content.size || depth === 0 ? undefined : cursor.after(depth);
};

/**
 * Backspace and Delete where two lists of different kinds meet, or have one paragraph between them. ProseMirror would
 * join the lists, and the numbers of the second would become bullets, or the reverse.
 */
const keepKinds =
  (key: "Backspace" | "Delete"): Command =>
  (state, dispatch) => {
    const cursor = cursorOf(state);
    const cut = cursor === null ? undefined : cutAt(cursor, key);
    if (cursor === null || cut === undefined) {
      return false;
    }
    const { nodeBefore: list, nodeAfter: next } = state.doc.resolve(cut);
    if (key === "Delete" && isOtherList(list, next)) {
      // The first item leaves its list, as Backspace does it from there.
      const inNext = state.tr.setSelection(Selection.near(state.doc.resolve(cut + 1)));
      return liftListItem(nodes.item)(
        state.apply(inNext),
        dispatch &&
          ((tr) => {
            dispatch(tr.setSelection(TextSelection.create(tr.doc, cursor.pos)));
          }),
      );
    }
    if (next?.type !== nodes.paragraph) {
      return false;
    }
    const end = cut + next.nodeSize;
    if (!isOtherList(list, state.doc.resolve(end).nodeAfter)) {
      return false;
    }
    // The paragraph becomes the last item of the first list.
    const tr = state.tr.delete(cut, end).insert(cut - 1, nodes.item.create(null, next));
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, key === "Delete" ? cursor.pos : cut + 1)));
    return true;
  };

/** Puts the items of the selection one level below the item before them, in a list of the same kind. */
const indent: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to, ({ type }) => type === nodes.list);
  if (range === null) {
    return false;
  }
  const { depth, parent } = range;
  return sinkListItem(nodes.item)(
    state,
    dispatch &&
      ((tr) => {
        const inner = tr.selection.$from;
        if (inner.index(depth + 2) === 0) {
          tr.setNodeMarkup(inner.before(depth + 2), null, {
            ...inner.node(depth + 2).attrs,
            ordered: parent.attrs["ordered"] === true,
          });
        }
        dispatch(tr);
      }),
  );
};

/** From a source block at the edge of the text, the arrow key makes a paragraph to write in beyond it. */
const beyond =
  (side: "before" | "after"): Command =>
  (state, dispatch, view) => {
    const cursor = cursorOf(state);
    if (
      cursor?.parent.type !== nodes.source ||
      isWhole(state) ||
      // A long line has several on the screen.
      view?.endOfTextblock(side === "after" ? "down" : "up", state) === false
    ) {
      return false;
    }
    const text = cursor.parent.textContent;
    const isAtEdge =
      side === "after"
        ? cursor.index(0) === state.doc.childCount - 1 && !text.slice(cursor.parentOffset).includes("\n")
        : cursor.index(0) === 0 && !text.slice(0, cursor.parentOffset).includes("\n");
    if (!isAtEdge) {
      return false;
    }
    const at = side === "after" ? cursor.after() : cursor.before();
    const tr = state.tr.insert(at, nodes.paragraph.create());
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
    return true;
  };

/** A new paragraph after a source block; not while the whole Markdown is shown, which is one block. */
const afterSource: Command = (state, dispatch) => !isWhole(state) && exitCode(state, dispatch);

/** Selects the whole Markdown inside of its block, so that the block stays when it is deleted. */
const selectWhole: Command = (state, dispatch) => {
  if (!isWhole(state)) {
    return false;
  }
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, 1, state.doc.content.size - 1)));
  return true;
};

/** Takes the key also when there is nothing to do, so that what the browser has for it never runs. */
const always =
  (command: Command): Command =>
  (...given) => {
    command(...given);
    return true;
  };

const HISTORY = { "Mod-z": always(undo), "Shift-Mod-z": always(redo), "Mod-y": always(redo) };

const end = chainCommands(
  newlineInCode,
  splitListItem(nodes.item),
  createParagraphNear,
  liftEmptyBlock,
  splitBlock,
);
const enter: Command = (state, dispatch, view) => {
  const formatted = finished(state);
  if (formatted === undefined || view === undefined) {
    return end(state, dispatch, view);
  }
  dispatch?.(formatted);
  return end(view.state, dispatch, view);
};

/** The keys of a formatted text; `editLink` is what the key of the link does. */
export const textKeys = (editLink: Command): Plugin[] => {
  const nesting = isMac() ? "Shift-Ctrl" : "Shift-Alt";
  return [
    keymap({
      ...HISTORY,
      ...Object.fromEntries(FORMATS.map(({ mark, key }) => [`Mod-${key}`, toggle(mark)])),
      "Mod-Shift-x": toggle("strikethrough"),
      [`Mod-${LINK_KEY}`]: editLink,
      Enter: enter,
      "Shift-Enter": chainCommands(newlineInCode, hardBreak),
      "Mod-Enter": always(afterSource),
      Backspace: chainCommands(undoInputRule, toParagraph, outOfList, keepKinds("Backspace")),
      Delete: keepKinds("Delete"),
      "Mod-Delete": keepKinds("Delete"),
      "Mod-a": selectWhole,
      ArrowDown: beyond("after"),
      ArrowUp: beyond("before"),
      "Mod-]": always(indent),
      "Mod-[": always(liftListItem(nodes.item)),
      [`${nesting}-ArrowRight`]: indent,
      [`${nesting}-ArrowLeft`]: liftListItem(nodes.item),
    }),
    keymap(baseKeymap),
    oneBlock(),
  ];
};

/** The keys of a line of plain text: Enter has nothing to end. */
export const lineKeys = (): Plugin[] => [
  keymap({ ...HISTORY, Enter: () => true, "Shift-Enter": () => true, "Mod-Enter": () => true }),
  keymap(baseKeymap),
];

/** The keys of a plain text: Enter is a line break in it. */
export const plainKeys = (): Plugin[] => [
  keymap({ ...HISTORY, Enter: newlineInCode, "Shift-Enter": newlineInCode, "Mod-Enter": () => true }),
  keymap(baseKeymap),
];
