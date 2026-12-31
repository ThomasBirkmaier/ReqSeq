// What stands at the cursor while a person writes: the offer to link a word that was just typed or clicked, which Tab
// takes, and after `@` or `[[` the search for an element. The focus stays in the text, nothing in it moves, and Escape
// closes what is open and leaves what was typed. Tab is only taken while something it does is shown.
import type { EditorState, PluginView } from "prosemirror-state";
import { Plugin, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { announce, h } from "../dom.js";
import type { LinkSource, LinkTarget } from "../markdown-editor.js";
import { Found, NOTHING, NO_ANSWER, Search } from "./found.js";
import { pagePadding } from "./padding.js";
import type { Named, Range } from "./places.js";
import { asStep, insertLink, isFresh, linkWords, namedIn, places, typedIn } from "./places.js";
import { schema } from "./schema.js";

const { nodes, marks } = schema;

/** What an open search looks for: from its `@` or `[[` to the cursor. */
interface Query extends Range {
  readonly sign: number;
  readonly text: string;
}

/** `[[` and what follows it, and `@` that no word or address goes on in, and does not stand alone. */
const SIGNS = [
  { sign: 2, match: /\[\[([^[\]\n\uFFFC]{0,60})$/u },
  { sign: 1, match: /(?<![\p{L}\p{N}_.+\-@/])@((?!\s)[^@\n\uFFFC]{0,60})$/u },
];

/** The search the cursor stands in, if any. */
const queryAt = ({ selection }: EditorState): Query | undefined => {
  const cursor = selection instanceof TextSelection ? selection.$cursor : null;
  if (
    cursor === null ||
    cursor.parent.type === nodes.source ||
    cursor.marks().some(({ type }) => type === marks.code || type === marks.link)
  ) {
    return undefined;
  }
  const before = cursor.parent.textBetween(0, cursor.parentOffset, null, "\uFFFC");
  for (const { sign, match } of SIGNS) {
    const found = match.exec(before);
    if (found !== null) {
      return { from: cursor.start() + found.index, to: cursor.pos, sign, text: found[1] ?? "" };
    }
  }
  return undefined;
};

const HINT = "Type a term, an ID or words of a title";

/** Words that go on after a search that found nothing: it is over. */
const goesOn = (text: string): boolean => /\s|[.,;:!?)]$/u.test(text);

/** The most characters of a title the offer shows. */
const LONG = 40;
const short = (title: string): string => (title.length > LONG ? `${title.slice(0, LONG).trimEnd()}…` : title);

/** The most a list needs, and the least it has below the text before it goes above it, where it covers the text. */
const ROOM = 290;
const LEAST = 150;
const GAP = 6;

/** Enter or Tab, pressed at a list whose answer for the last letters is still to come. */
interface Waiting {
  readonly event: KeyboardEvent;
  /** What the arrow keys had chosen. */
  readonly marked: LinkTarget | undefined;
}

const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock"]);

const STOPS = "a[href], button, input, select, textarea, summary, [tabindex], [contenteditable=true]";

/** Goes to what Tab goes to after `field`: a script cannot press the key. */
const leave = (field: HTMLElement): void => {
  [...document.querySelectorAll<HTMLElement>(STOPS)]
    .find(
      (stop) =>
        (field.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
        !field.contains(stop) &&
        !stop.matches(":disabled, [tabindex^='-'], [inert] *") &&
        stop.checkVisibility({ visibilityProperty: true }),
    )
    ?.focus();
};

type Open =
  | { readonly kind: "offer" | "card" | "choice"; readonly named: Named }
  | { readonly kind: "search"; readonly query: Query };

class Suggest implements PluginView {
  private readonly view: EditorView;
  private readonly box: HTMLElement;
  private readonly source: LinkSource;
  private readonly over = new AbortController();
  private readonly dom = h("div", { class: "me-pop", hidden: true });
  private readonly say = h("p", { class: "me-say" });
  private readonly found: Found;
  private readonly search: Search;
  private open: Open | undefined;
  /** Whether Escape closed the offer for what is typed now. */
  private isDismissed = false;
  private waiting: Waiting | undefined;

  constructor(view: EditorView, box: HTMLElement, source: LinkSource) {
    this.view = view;
    this.box = box;
    this.source = source;
    this.found = new Found(view.dom, (target) => {
      this.pick(target);
    });
    this.search = new Search(source, (targets) => {
      this.answer(targets);
    });
    box.append(this.dom);
    // The focus stays in the text.
    this.dom.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    const { signal } = this.over;
    view.dom.addEventListener(
      "blur",
      () => {
        // A page that is drawn again takes the text out and gives it the focus back at once; another window keeps all.
        setTimeout(() => {
          if (!signal.aborted && document.hasFocus() && document.activeElement !== view.dom) {
            this.close();
          }
        });
      },
      { signal },
    );
    window.addEventListener(
      "mousedown",
      () => {
        this.waiting = undefined;
      },
      { signal, capture: true },
    );
    window.addEventListener(
      "resize",
      () => {
        this.place();
      },
      { signal },
    );
  }

  update(view: EditorView, before: EditorState): void {
    const { state } = view;
    const isChanged = before.doc !== state.doc;
    if (isChanged) {
      this.isDismissed = false;
    }
    if (this.open !== undefined) {
      this.follow(isChanged, !before.selection.eq(state.selection));
    }
    if (this.open === undefined && view.hasFocus()) {
      this.begin(isChanged);
    }
  }

  /** Keeps what is open at its words, or closes it when they are gone or the cursor left them. */
  private follow(isChanged: boolean, isMoved: boolean): void {
    const { open, view } = this;
    const { state } = view;
    if (open?.kind === "search") {
      const query = queryAt(state);
      if (
        (isMoved && !isChanged && !view.composing) ||
        query?.from !== open.query.from ||
        query.sign !== open.query.sign
      ) {
        this.close();
      } else if (query.text !== open.query.text) {
        this.seek(query);
      }
    } else if (open !== undefined) {
      const { from, to } = open.named;
      const { empty, head } = state.selection;
      if (isChanged || !empty || head < from || head > to) {
        this.close();
      }
    }
  }

  /** Opens what was just typed asks for. */
  private begin(isChanged: boolean): void {
    const { state } = this.view;
    const typed = typedIn(state);
    if (typed === null) {
      return;
    }
    const query = isChanged ? queryAt(state) : undefined;
    const sign = (query?.from ?? 0) + (query?.sign ?? 0);
    if (query !== undefined && typed.from < sign && sign <= typed.to) {
      this.open = { kind: "search", query };
      this.seek(query);
    } else if (!this.view.composing && !this.isDismissed && isFresh(state)) {
      const named = namedIn(state).find(({ to }) => to === typed.to);
      if (named !== undefined) {
        this.offer(named, "offer");
      }
    }
  }

  /** Shows a place that was clicked: what it names, or the choice between several. */
  click(position: number): void {
    const { state } = this.view;
    const named = namedIn(state).find(
      ({ from, to, isFirst }) => isFirst && from <= position && position <= to,
    );
    if (named === undefined || !isFresh(state) || !state.selection.empty) {
      return;
    }
    if (named.targets.length > 1) {
      this.choose(named);
    } else {
      this.offer(named, "card");
    }
  }

  private offer(named: Named, kind: "offer" | "card"): void {
    this.close();
    const { targets, words } = named;
    const [target] = targets;
    if (target === undefined) {
      return;
    }
    const { title, name, isTerm } = target;
    const isOne = targets.length === 1;
    const shown = title === "" ? name : title;
    const button = h(
      "button",
      { type: "button", tabindex: -1 },
      h("span", { class: "me-go" }, "Link"),
      kind === "card"
        ? null
        : isOne
          ? ` to ${short(shown)}`
          : ` to one of ${String(targets.length)} elements`,
      h("kbd", null, "Tab"),
    );
    button.addEventListener("click", () => {
      this.take(named);
    });
    if (kind === "card") {
      const about = h("p", { class: "me-about" }, target.about);
      this.fill(
        "me-card",
        h(
          "p",
          null,
          h("b", null, shown),
          h("small", null, isTerm || name === "" ? target.kind : `${name} ${target.kind}`),
        ),
        about,
        button,
      );
      void this.source.about(target).then((line) => {
        about.textContent = line;
        this.place();
      });
    } else {
      this.fill("me-offer", button);
    }
    this.open = { kind, named };
    this.place();
    announce(
      isOne
        ? `Tab links “${words}” to ${shown}, ${target.kind}.`
        : `“${words}” names ${String(targets.length)} elements. Tab lists them.`,
    );
  }

  /** What Tab does with an offer: it links the words, or lists what they can mean. */
  private take(named: Named): void {
    const [target] = named.targets;
    if (named.targets.length > 1) {
      this.choose(named);
    } else if (target !== undefined) {
      this.link(named, target);
    }
  }

  private choose(named: Named): void {
    this.close();
    this.open = { kind: "choice", named };
    this.fill("me-list", this.say, this.found.element);
    this.say.textContent = `Link “${named.words}” to`;
    this.found.show(named.targets, true);
    this.place();
    announce(`${String(named.targets.length)} elements. Enter links to one.`);
  }

  private seek(query: Query): void {
    this.waiting = undefined;
    this.open = { kind: "search", query };
    if (query.text.trim() !== "") {
      // What is shown stays until the answer is there.
      this.search.find(query.text);
      if (!this.dom.hasAttribute("hidden")) {
        return;
      }
    } else {
      this.search.stop();
      this.found.show([]);
    }
    this.fill("me-list", this.say, this.found.element);
    this.say.textContent = HINT;
    this.place();
  }

  private answer(targets: readonly LinkTarget[] | undefined): void {
    const { open, waiting } = this;
    if (open?.kind !== "search") {
      return;
    }
    const [first] = targets ?? [];
    if (waiting !== undefined) {
      this.found.show(targets ?? []);
      const target = this.found.again(waiting.marked);
      if (target === undefined) {
        this.act(waiting.event);
      } else {
        this.pick(target);
      }
      return;
    }
    if (first === undefined && goesOn(open.query.text)) {
      this.close();
      return;
    }
    this.found.show(targets ?? []);
    // One letter names nothing yet.
    const none = open.query.text.trim().length === 1 ? HINT : NOTHING;
    this.say.textContent = targets === undefined ? NO_ANSWER : first === undefined ? none : "";
    this.place();
    announce(first === undefined ? this.say.textContent : `${String(targets?.length)} found.`);
  }

  private pick(target: LinkTarget): void {
    const { open } = this;
    if (open?.kind === "search") {
      const { query } = open;
      this.close();
      asStep(this.view, (tr) => insertLink(tr, query, target, query.text));
      this.view.focus();
    } else if (open !== undefined) {
      this.link(open.named, target);
    }
  }

  private link(named: Named, target: LinkTarget): void {
    this.close();
    asStep(this.view, (tr) => linkWords(tr, named, target));
    this.view.focus();
    announce(`Linked to ${target.title === "" ? target.name : target.title}.`);
  }

  /** Does what a key that waited for a list does in any text. */
  private act(event: KeyboardEvent): void {
    const { view } = this;
    this.close();
    if (event.key === "Tab") {
      leave(view.dom);
    } else {
      view.someProp("handleKeyDown", (handle) => handle.call(undefined as never, view, event));
    }
  }

  /** Whether Enter or Tab still waits after `event`: any other key ends it, the same one again does not. */
  private goesOnWaiting({ key, shiftKey, ctrlKey, altKey, metaKey }: KeyboardEvent): boolean {
    const { waiting } = this;
    if (waiting === undefined || MODIFIERS.has(key)) {
      return false;
    }
    if (key === waiting.event.key && !shiftKey) {
      return true;
    }
    this.waiting = undefined;
    // Who writes on after Enter has begun a line; after Tab the letter must not press a button.
    if (waiting.event.key === "Enter" && key.length === 1 && ctrlKey === altKey && !metaKey) {
      this.act(waiting.event);
    }
    return false;
  }

  /** Whether the key did something here; what it did is not for the page. */
  key(event: KeyboardEvent): boolean {
    if (this.goesOnWaiting(event)) {
      return true;
    }
    const { open } = this;
    const { key } = event;
    if (open === undefined || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
      return false;
    }
    if (key === "Escape") {
      event.stopPropagation();
      this.isDismissed = true;
      this.close();
      return true;
    }
    if (open.kind === "search" || open.kind === "choice") {
      return this.listKey(open.kind, event);
    }
    if (key !== "Tab" || event.shiftKey) {
      return false;
    }
    this.take(open.named);
    return true;
  }

  /** A key while a list is open. */
  private listKey(kind: "search" | "choice", event: KeyboardEvent): boolean {
    const { key, shiftKey } = event;
    if (key === "ArrowDown" || key === "ArrowUp") {
      return this.found.move(key === "ArrowDown" ? 1 : -1);
    }
    // A choice is made with Enter: a second Tab must not link to the first one.
    if (shiftKey || !(key === "Enter" || (key === "Tab" && kind === "search"))) {
      return false;
    }
    const { chosen, marked } = this.found;
    // Where nothing is shown, nobody waits for an answer: the key does what it does in any text.
    if (chosen === undefined) {
      this.close();
      return false;
    }
    // What is shown is for the letters before: the key waits for the answer to all of them.
    if (this.search.isPending) {
      this.waiting = { event, marked };
      return true;
    }
    this.pick(chosen);
    return true;
  }

  close(): void {
    this.open = undefined;
    this.waiting = undefined;
    this.search.stop();
    this.found.show([]);
    this.dom.hidden = true;
    this.dom.replaceChildren();
  }

  private fill(look: string, ...parts: HTMLElement[]): void {
    this.dom.className = `me-pop ${look}`;
    this.dom.replaceChildren(...parts);
    this.dom.hidden = false;
  }

  /** Below the words, or above them where the window has more room there; never beyond its sides. */
  private place(): void {
    const { open } = this;
    if (open === undefined) {
      return;
    }
    const box = this.box.getBoundingClientRect();
    const { from, to } = open.kind === "search" ? open.query : open.named;
    const start = this.view.coordsAtPos(from, 1);
    const end = this.view.coordsAtPos(to, -1);
    const padding = pagePadding();
    const below = window.innerHeight - padding.bottom - end.bottom - GAP;
    const above = start.top - padding.top - GAP;
    const isList = open.kind === "search" || open.kind === "choice";
    const isBelow = below >= Math.min(isList ? LEAST : this.dom.offsetHeight, above);
    const { style } = this.dom;
    style.setProperty("top", isBelow ? `${String(end.bottom + GAP - box.top)}px` : "auto");
    style.setProperty("bottom", isBelow ? "auto" : `${String(box.bottom - start.top + GAP)}px`);
    style.setProperty("--me-room", `${String(Math.max(120, Math.min(ROOM, isBelow ? below : above)))}px`);
    const left = Math.max(
      12,
      Math.min(start.left, document.documentElement.clientWidth - this.dom.offsetWidth - 12),
    );
    style.setProperty("left", `${String(left - box.left)}px`);
  }

  destroy(): void {
    this.over.abort();
    this.close();
    this.dom.remove();
  }
}

/** The plugins that link a text whose editor lies in `box`; they come before all others, for the keys. */
export const suggestions = (box: HTMLElement, source: LinkSource): Plugin[] => {
  let suggest: Suggest | undefined;
  return [
    places(),
    new Plugin({
      props: {
        handleKeyDown: (_view, event) => suggest?.key(event) === true,
        handleClick: (_view, position) => {
          suggest?.click(position);
          return false;
        },
        attributes: { "aria-autocomplete": "list", "aria-haspopup": "listbox" },
      },
      view: (view) => {
        suggest = new Suggest(view, box, source);
        return suggest;
      },
    }),
  ];
};
