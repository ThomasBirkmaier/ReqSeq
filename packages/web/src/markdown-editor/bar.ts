// The small bar at marked text: its formats, and the field for a link (`link-field.ts`). It stands behind the text in the order of Tab;
// Alt+F10 goes there at once, Escape comes back.
import type { ResolvedPos } from "prosemirror-model";
import type { Command, EditorState, PluginView } from "prosemirror-state";
import { NodeSelection, Plugin, PluginKey } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { Decoration, DecorationSet } from "prosemirror-view";
import { h, isMac } from "../dom.js";
import type { LinkSource, LinkTarget } from "../markdown-editor.js";
import { FORMATS, LINK_KEY, toggle } from "./keys.js";
import { LinkField } from "./link-field.js";
import { pagePadding } from "./padding.js";
import type { Range } from "./places.js";
import { asStep, insertLink, linkWords, namedAt, textOf } from "./places.js";
import { schema } from "./schema.js";

const { nodes, marks } = schema;

/** The text whose link is being written; it stays marked while the field has the focus. */
const linking = new PluginKey<Range | null>("link");

const GAP = 6;
/** The height of the field for a link with its list. */
const LIST = 330;

const shortcut = (key: string): string => `${isMac() ? "⌘" : "Ctrl+"}${key.toUpperCase()}`;

/** The link at a position of the text, with everything beside it that belongs to it. */
const linkAt = (at: ResolvedPos): (Range & { readonly address: string }) | undefined => {
  const { parent, parentOffset } = at;
  const start = at.start();
  let found: { from: number; to: number; address: string } | undefined;
  parent.forEach((node, offset) => {
    const address = marks.link.isInSet(node.marks)?.attrs["address"] as string | undefined;
    const isNext = found?.address === address && found?.to === start + offset;
    if (address === undefined || (!isNext && found !== undefined && found.to >= start + parentOffset)) {
      return;
    }
    found = {
      from: isNext ? (found?.from ?? 0) : start + offset,
      to: start + offset + node.nodeSize,
      address,
    };
  });
  return found !== undefined && found.from <= start + parentOffset && start + parentOffset <= found.to
    ? found
    : undefined;
};

/** The element an address leads to, without the version it names. */
const elementOf = (address: string): string => {
  const [element = "", query] = address.split("?");
  return `${element} ${new URLSearchParams(query).get("repository") ?? ""}`;
};

/** Whether `words` are the short ID of the element `address` leads to: it ends as the ID of the element does. */
const isShortIdOf = (address: string, words: string): boolean => {
  const end = /^\S+-([\da-f]{6,})$/u.exec(words)?.[1];
  return end !== undefined && (address.split("?")[0] ?? "").replaceAll("-", "").endsWith(end);
};

/** The marked words that formats can be set on, without the spaces around them. */
const wordsOf = ({ doc, selection }: EditorState): Range | undefined => {
  let found: Range | undefined;
  if (!(selection instanceof NodeSelection)) {
    doc.nodesBetween(selection.from, selection.to, (node, position, parent) => {
      const start = Math.max(selection.from, position);
      const words = node.text?.slice(start - position, selection.to - position) ?? "";
      if (words.trim() !== "" && parent?.type !== nodes.source) {
        found = {
          from: found?.from ?? start + words.length - words.trimStart().length,
          to: start + words.trimEnd().length,
        };
      }
    });
  }
  return found;
};

/** What a link would be put on: the marked words, or at the cursor the link or the words that name an element. */
const rangeOf = (state: EditorState): Range | undefined =>
  state.selection.empty ? (linkAt(state.selection.$from) ?? namedAt(state)) : wordsOf(state);

/** Opens the field for the address of the link. */
export const editLink: Command = (state, dispatch) => {
  const range = rangeOf(state);
  if (range !== undefined) {
    dispatch?.(state.tr.setMeta(linking, range));
  }
  // The key is taken also when there is nothing to link, so that the browser does not act on it.
  return true;
};

class Bar implements PluginView {
  private readonly view: EditorView;
  private readonly box: HTMLElement;
  private readonly over = new AbortController();
  private readonly formats = FORMATS.map(({ mark, name, key, sign }) => {
    const button = this.button(name, sign, `me-${mark}`, shortcut(key), () => {
      toggle(mark)(this.view.state, this.view.dispatch);
    });
    return { mark, button };
  });
  private readonly link = this.button("Link", "Link", "", shortcut(LINK_KEY), () => {
    editLink(this.view.state, this.view.dispatch);
  });
  private readonly field: LinkField;
  private readonly buttons = h(
    "div",
    { class: "me-tools", role: "toolbar", "aria-label": "Format" },
    this.formats.map(({ button }) => button),
    this.link,
  );
  private readonly dom = h("div", { class: "me-bar", hidden: true }, this.buttons);
  /** Whether the mouse is marking text, or Escape closed the bar for this selection. */
  private isHeld = false;
  private isDismissed = false;

  constructor(view: EditorView, box: HTMLElement, source: LinkSource | undefined) {
    this.view = view;
    this.box = box;
    this.field = new LinkField(
      source,
      (address) => {
        this.apply(address);
      },
      (target) => {
        this.linkTo(target);
      },
    );
    this.dom.append(this.field.element);
    box.append(this.dom);
    this.stop(this.formats[0]?.button);
    this.listen();
  }

  private button(name: string, sign: string, cls: string, key: string, run: () => void): HTMLButtonElement {
    const button = h(
      "button",
      { type: "button", class: cls, "aria-label": name, title: `${name} (${key})` },
      sign,
    );
    button.addEventListener("click", run);
    return button;
  }

  private listen(): void {
    // The box outlives the bar: another text in the same editor gets a bar of its own.
    const { signal } = this.over;
    const { dom: text } = this.view;
    // The focus stays where it is when the mouse presses a button. Safari gives none to a button, so that the field
    // for the link would close before the click.
    this.dom.addEventListener("mousedown", (event) => {
      if (event.target !== this.field.input) {
        event.preventDefault();
      }
    });
    // Who goes on in the text is done with the link.
    text.addEventListener(
      "focus",
      () => {
        this.close();
      },
      { signal },
    );
    text.addEventListener("pointerdown", () => (this.isHeld = true), { signal });
    for (const end of ["pointerup", "pointercancel"]) {
      window.addEventListener(
        end,
        () => {
          this.isHeld = false;
          // The browser sets the selection after this event.
          setTimeout(() => {
            if (!signal.aborted) {
              this.show();
            }
          });
        },
        { signal },
      );
    }
    this.box.addEventListener(
      "focusin",
      () => {
        this.show();
      },
      { signal },
    );
    this.box.addEventListener(
      "focusout",
      (event) => {
        if (event.relatedTarget instanceof Node && this.box.contains(event.relatedTarget)) {
          return;
        }
        // A page that is drawn again takes the field out and gives it the focus back at once.
        setTimeout(() => {
          if (signal.aborted || this.box.contains(document.activeElement)) {
            return;
          }
          this.dom.hidden = true;
          // In another window the field for the link waits.
          if (document.hasFocus()) {
            this.close();
          }
        });
      },
      { signal },
    );
    text.addEventListener(
      "keydown",
      (event) => {
        if (this.dom.hasAttribute("hidden")) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          this.isDismissed = true;
          this.show();
        } else if (event.key === "F10" && event.altKey) {
          event.preventDefault();
          this.formats[0]?.button.focus();
        }
      },
      { signal },
    );
    this.buttons.addEventListener("focusin", ({ target }) => {
      this.stop(target as HTMLElement);
    });
    this.dom.addEventListener("keydown", (event) => {
      this.key(event);
    });
  }

  /** Makes `button` the one that Tab stops at; the arrow keys go to the others. */
  private stop(button: HTMLElement | undefined): void {
    for (const each of this.buttons.querySelectorAll("button")) {
      each.tabIndex = each === button ? 0 : -1;
    }
  }

  private key(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      this.view.focus();
    } else if (this.field.key(event)) {
      event.preventDefault();
    } else if (
      (event.key === "ArrowRight" || event.key === "ArrowLeft") &&
      !this.buttons.hasAttribute("hidden")
    ) {
      const all = [...this.buttons.querySelectorAll("button")];
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      event.preventDefault();
      all[(at + (event.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]?.focus();
    }
  }

  /** The text whose link is being written. */
  private get range(): Range | null {
    return linking.getState(this.view.state) ?? null;
  }

  private close(): void {
    if (this.range !== null) {
      this.view.dispatch(this.view.state.tr.setMeta(linking, null));
    }
  }

  private apply(address: string): void {
    const { range, linked: link, view } = this;
    if (range === null) {
      return;
    }
    const isElsewhere = address.startsWith("reqseq:") && address.includes("repository=");
    this.close();
    if (address !== "" && (address !== link?.address || !(this.covers(link, range) || isElsewhere))) {
      asStep(view, (tr) => {
        if (tr.doc.resolve(range.from).parent.type === nodes.source || address.startsWith("reqseq:")) {
          return linkWords(tr, range, { address });
        }
        // Other than those of a reference, these words can stand on several lines.
        tr.removeMark(range.from, range.to, marks.link);
        tr.addMark(range.from, range.to, marks.link.create({ address }));
        return range.to;
      });
    } else if (address === "" && link !== undefined) {
      asStep(view, (tr) => {
        tr.removeMark(range.from, range.to, marks.link);
        return range.to;
      });
    }
    // Else it is as it was, and there is nothing to undo.
    view.focus();
  }

  /** The link that is being written, when there is one already. */
  private get linked(): (Range & { readonly address: string }) | undefined {
    const { range } = this;
    return range === null ? undefined : linkAt(this.view.state.doc.resolve(range.from + 1));
  }

  private covers(link: Range, range: Range): boolean {
    return link.from <= range.from && range.to <= link.to;
  }

  /** Links the words to an element; a link that leads there already keeps the version it names. */
  private linkTo(target: LinkTarget): void {
    const { range, view, linked: link } = this;
    if (range === null) {
      return;
    }
    this.close();
    const isCovered = link !== undefined && this.covers(link, range);
    const isSame = link !== undefined && elementOf(link.address) === elementOf(target.address);
    if (isCovered && !isSame && isShortIdOf(link.address, textOf(view.state.doc, link))) {
      // The short ID stands for the element it is of.
      asStep(view, (tr) => insertLink(tr, link, target, ""));
    } else if (!isSame) {
      asStep(view, (tr) => linkWords(tr, range, target));
    } else if (!isCovered && target.only === undefined) {
      asStep(view, (tr) => linkWords(tr, range, { address: link.address }));
    }
    view.focus();
  }

  update(view: EditorView, before: EditorState): void {
    const { range } = this;
    if (!before.selection.eq(view.state.selection)) {
      this.isDismissed = false;
    }
    if (range !== null && linking.getState(before) === null) {
      this.show();
      this.field.open({
        address: this.linked?.address,
        words: textOf(view.state.doc, range).trim(),
        targets: namedAt(view.state)?.targets ?? [],
      });
      return;
    }
    if (range === null && linking.getState(before) !== null) {
      this.field.stop();
    }
    this.show();
  }

  /** Shows the bar where it belongs, or hides it. */
  private show(): void {
    const { state } = this.view;
    const { range } = this;
    const isWanted = range !== null || (wordsOf(state) !== undefined && !this.isHeld && !this.isDismissed);
    this.dom.hidden = !isWanted || !this.box.contains(document.activeElement);
    this.field.element.hidden = range === null;
    this.buttons.hidden = range !== null;
    if (this.dom.hasAttribute("hidden")) {
      return;
    }
    for (const { mark, button } of this.formats) {
      const { from, to } = state.selection;
      button.setAttribute("aria-pressed", String(state.doc.rangeHasMark(from, to, marks[mark])));
    }
    this.link.setAttribute("aria-pressed", String(linkAt(state.selection.$to) !== undefined));
    this.place(range ?? state.selection);
  }

  /**
   * The formats above the marked text, or below it where the window ends, never beyond the sides of the field; the link
   * below it, where its list has room to grow.
   */
  private place({ from, to }: Range): void {
    const box = this.box.getBoundingClientRect();
    const start = this.view.coordsAtPos(from, 1);
    const end = this.view.coordsAtPos(to, -1);
    const { offsetHeight, offsetWidth } = this.dom;
    const isList = this.range !== null && this.dom.querySelector("[role=combobox]") !== null;
    const height = isList ? LIST : offsetHeight;
    const isAbove = !isList && start.top - offsetHeight - GAP >= 0;
    const wanted = isAbove ? start.top - offsetHeight - GAP : end.bottom + GAP;
    const bottom = window.innerHeight - (isList ? pagePadding().bottom : GAP);
    const top = Math.max(GAP, Math.min(wanted, bottom - height));
    // The list is wider than a narrow field, but not than the window.
    const sides = isList
      ? { least: 12 - box.left, most: document.documentElement.clientWidth - 12 - box.left - offsetWidth }
      : { least: 0, most: box.width - offsetWidth };
    const left = Math.max(sides.least, Math.min(start.left - box.left, sides.most));
    this.dom.classList.toggle("me-wide", isList);
    this.dom.style.setProperty("top", `${String(top - box.top)}px`);
    this.dom.style.setProperty("left", `${String(left)}px`);
  }

  destroy(): void {
    this.over.abort();
    this.field.stop();
    this.dom.remove();
  }
}

/** The bar of an editor whose text lies in `box`; its link finds the elements of `source`. */
export const formatBar = (box: HTMLElement, source?: LinkSource): Plugin =>
  new Plugin<Range | null>({
    key: linking,
    state: {
      init: () => null,
      apply: (tr, before) => {
        const given = tr.getMeta(linking) as Range | null | undefined;
        if (given !== undefined) {
          return given;
        }
        const from = before === null ? 0 : tr.mapping.map(before.from, 1);
        const to = before === null ? 0 : tr.mapping.map(before.to, -1);
        return from < to ? { from, to } : null;
      },
    },
    props: {
      decorations: (state) => {
        const range = linking.getState(state) ?? null;
        return range === null
          ? null
          : DecorationSet.create(state.doc, [
              Decoration.inline(range.from, range.to, { class: "me-linking" }),
            ]);
      },
    },
    view: (view) => new Bar(view, box, source),
  });
