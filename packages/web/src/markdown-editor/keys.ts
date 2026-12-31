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
import type { ResolvedPos } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem } from "prosemirror-schema-list";
import type { Command, EditorState, Plugin } from "prosemirror-state";
import { TextSelection } from "prosemirror-state";
import { schema } from "./schema.js";

const { nodes, marks } = schema;

export const isMac = (): boolean => /Mac|iP(?:hone|[oa]d)/u.test(navigator.platform);

/** The marks a person sets, with their name, their key and what the bar shows for them. */
export const FORMATS = [
  { mark: "strong", name: "Bold", key: "b", sign: "B" },
  { mark: "emphasis", name: "Italic", key: "i", sign: "I" },
  { mark: "strikethrough", name: "Strikethrough", key: "Shift-x", sign: "S" },
  { mark: "code", name: "Code", key: "e", sign: "‹›" },
] as const;

export const LINK_KEY = "k";

export const toggle = (mark: (typeof FORMATS)[number]["mark"]): Command => toggleMark(marks[mark]);

const cursorOf = ({ selection }: EditorState): ResolvedPos | null =>
  selection instanceof TextSelection ? selection.$cursor : null;

/** Whether the whole text is shown as Markdown, in one source block. */
const isWhole = ({ doc }: EditorState): boolean => doc.attrs["formatted"] !== null;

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

/** A source block or heading that holds nothing becomes a paragraph. */
const emptyToParagraph: Command = (state, dispatch) => {
  const cursor = cursorOf(state);
  return !isWhole(state) && cursor?.parent.content.size === 0 && cursor.parent.type !== nodes.paragraph
    ? setBlockType(nodes.paragraph)(state, dispatch)
    : false;
};

/** Puts the items of the selection one level below the item before them, in a list of the same kind. */
const indent: Command = (state, dispatch) => {
  const { $from } = state.selection;
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type !== nodes.list) {
    depth--;
  }
  return sinkListItem(nodes.item)(
    state,
    dispatch &&
      ((tr) => {
        const inner = tr.selection.$from;
        if (inner.index(depth + 2) === 0) {
          tr.setNodeMarkup(inner.before(depth + 2), null, {
            ...inner.node(depth + 2).attrs,
            ordered: $from.node(depth).attrs["ordered"] === true,
          });
        }
        dispatch(tr);
      }),
  );
};

/** From a source block at the edge of the text, the arrow key makes a paragraph to write in beyond it. */
const beyond =
  (side: "before" | "after"): Command =>
  (state, dispatch) => {
    const cursor = cursorOf(state);
    if (cursor?.parent.type !== nodes.source || isWhole(state)) {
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

/** Undo and redo take the key also when there is nothing to do, so that the browser's own never runs. */
const always =
  (command: Command): Command =>
  (...given) => {
    command(...given);
    return true;
  };

const HISTORY = { "Mod-z": always(undo), "Shift-Mod-z": always(redo), "Mod-y": always(redo) };

/** The keys of a formatted text; `editLink` is what the key of the link does. */
export const textKeys = (editLink: Command): Plugin[] => {
  const nesting = isMac() ? "Shift-Ctrl" : "Shift-Alt";
  return [
    keymap({
      ...HISTORY,
      ...Object.fromEntries(FORMATS.map(({ mark, key }) => [`Mod-${key}`, toggle(mark)])),
      [`Mod-${LINK_KEY}`]: editLink,
      Enter: chainCommands(
        newlineInCode,
        splitListItem(nodes.item),
        createParagraphNear,
        liftEmptyBlock,
        splitBlock,
      ),
      "Shift-Enter": chainCommands(newlineInCode, hardBreak),
      "Mod-Enter": afterSource,
      Backspace: chainCommands(undoInputRule, emptyToParagraph, outOfList),
      "Mod-a": selectWhole,
      ArrowDown: beyond("after"),
      ArrowUp: beyond("before"),
      "Mod-]": indent,
      "Mod-[": liftListItem(nodes.item),
      [`${nesting}-ArrowRight`]: indent,
      [`${nesting}-ArrowLeft`]: liftListItem(nodes.item),
    }),
    keymap(baseKeymap),
  ];
};

/** The keys of a line of plain text: Enter has nothing to end. */
export const lineKeys = (): Plugin[] => [
  keymap({ ...HISTORY, Enter: () => true, "Shift-Enter": () => true, "Mod-Enter": () => true }),
  keymap(baseKeymap),
];
