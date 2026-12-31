// The small bar at marked text: its formats, and the address of a link. It stands behind the text in the order of Tab;
// Alt+F10 goes there at once, Escape comes back.
import type { ResolvedPos } from "prosemirror-model";
import type { Command, EditorState, PluginView } from "prosemirror-state";
import { NodeSelection, Plugin, PluginKey, Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { Decoration, DecorationSet } from "prosemirror-view";
import { h } from "../dom.js";
import { FORMATS, LINK_KEY, isMac, toggle } from "./keys.js";
import { schema } from "./schema.js";

const { nodes, marks } = schema;

interface Range {
  readonly from: number;
  readonly to: number;
}

/** The text whose link is being written; it stays marked while the field has the focus. */
const linking = new PluginKey<Range | null>("link");

const GAP = 6;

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

/** What a link would be put on: the marked words, or the link at the cursor. */
const rangeOf = (state: EditorState): Range | undefined =>
  state.selection.empty ? linkAt(state.selection.$from) : wordsOf(state);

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
  private readonly address = h("input", {
    type: "text",
    class: "me-address",
    "aria-label": "Address of the link",
    placeholder: "https://",
    autocomplete: "off",
    spellcheck: "false",
  });
  private readonly remove = h("button", { type: "button" }, "Remove link");
  private readonly buttons = h(
    "div",
    { class: "me-tools", role: "toolbar", "aria-label": "Format" },
    this.formats.map(({ button }) => button),
    this.link,
  );
  private readonly form = h(
    "div",
    { class: "me-tools", role: "group", "aria-label": "Link", hidden: true },
    this.address,
    h("button", { type: "button", "data-apply": true }, "Apply"),
    this.remove,
  );
  private readonly dom = h("div", { class: "me-bar", hidden: true }, this.buttons, this.form);
  /** Whether the mouse is marking text, or Escape closed the bar for this selection. */
  private isHeld = false;
  private isDismissed = false;

  constructor(view: EditorView, box: HTMLElement) {
    this.view = view;
    this.box = box;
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
      if (event.target !== this.address) {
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
        this.dom.hidden = true;
        // In another window the field for the link waits.
        if (document.hasFocus()) {
          this.close();
        }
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
    this.form.querySelector("[data-apply]")?.addEventListener("click", () => {
      this.apply(this.address.value.trim());
    });
    this.remove.addEventListener("click", () => {
      this.apply("");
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
    } else if (event.key === "Enter" && event.target === this.address && !event.isComposing) {
      event.preventDefault();
      this.apply(this.address.value.trim());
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
    const { range } = this;
    if (range === null) {
      return;
    }
    const { from, to } = range;
    const tr = this.view.state.tr.setMeta(linking, null).removeMark(from, to, marks.link);
    if (address !== "") {
      tr.addMark(from, to, marks.link.create({ address }));
    }
    this.view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(to), -1)));
    this.view.focus();
  }

  update(view: EditorView, before: EditorState): void {
    const { range } = this;
    if (!before.selection.eq(view.state.selection)) {
      this.isDismissed = false;
    }
    if (range !== null && linking.getState(before) === null) {
      const address = linkAt(view.state.doc.resolve(range.from + 1))?.address;
      this.address.value = address ?? "";
      this.remove.hidden = address === undefined;
      this.show();
      this.address.select();
      this.address.focus();
      return;
    }
    this.show();
  }

  /** Shows the bar where it belongs, or hides it. */
  private show(): void {
    const { state } = this.view;
    const { range } = this;
    const isWanted = range !== null || (wordsOf(state) !== undefined && !this.isHeld && !this.isDismissed);
    this.dom.hidden = !isWanted || !this.box.contains(document.activeElement);
    this.form.hidden = range === null;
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

  /** Above the marked text, or below it where the window ends; never beyond the window or the sides of the field. */
  private place({ from, to }: Range): void {
    const box = this.box.getBoundingClientRect();
    const start = this.view.coordsAtPos(from, 1);
    const end = this.view.coordsAtPos(to, -1);
    const { offsetHeight, offsetWidth } = this.dom;
    const isAbove = start.top - offsetHeight - GAP >= 0;
    const wanted = isAbove ? start.top - offsetHeight - GAP : end.bottom + GAP;
    const top = Math.max(GAP, Math.min(wanted, window.innerHeight - offsetHeight - GAP));
    const left = Math.max(0, Math.min(start.left - box.left, box.width - offsetWidth));
    this.dom.style.setProperty("top", `${String(top - box.top)}px`);
    this.dom.style.setProperty("left", `${String(left)}px`);
  }

  destroy(): void {
    this.over.abort();
    this.dom.remove();
  }
}

/** The bar of an editor whose text lies in `box`. */
export const formatBar = (box: HTMLElement): Plugin =>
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
    view: (view) => new Bar(view, box),
  });
