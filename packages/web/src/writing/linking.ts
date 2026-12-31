// Links while the page is written: core finds the places of its texts that name elements (`element.mentions`), which
// nobody waits for (`asking.ts`); the editors underline them, and the bar names them and links all at once.
import type { InputOf, OutputOf } from "../api.js";
import { call } from "../api.js";
import { announce, h } from "../dom.js";
import type { LinkSource, MarkdownEditor } from "../markdown-editor.js";
import type { Answer } from "./asking.js";
import { Asking } from "./asking.js";
import type { Cell } from "./cell.js";
import type { Meanings } from "./mentions.js";
import { alone, linkLabel, meaningsOf, placesOf, unlinkedWords } from "./mentions.js";
import type { Owner } from "./targets.js";
import { linksOf, targetsOf } from "./targets.js";

/** How long the texts rest before the page asks, after the bar followed what is typed. */
const PAUSE = 60;

/** What the bar says before anything is written. */
const HINT = "Type @ to link an element.";

/** The button of the bar that saves, or is done when there is nothing to save. */
const MAIN = '[data-ctl="write-save"]:not([hidden]), [data-ctl="write-done"]:not([hidden])';

/** The page as it is when the bar is drawn. */
export interface Texts {
  readonly owner: Owner;
  /** The texts in the order of the page. */
  readonly cells: readonly Cell[];
  /** Markdown of the element that is not written on this page: what it links to is linked. */
  readonly others: readonly string[];
  /** Whether the texts are shown to be written in. */
  readonly isShown: boolean;
  /** A save or another write runs. */
  readonly isBusy: boolean;
  /** Whether something else stands in the bar. */
  readonly isChanged: boolean;
}

type Mentions = OutputOf<"element.mentions">["mentions"];

/** What core finds in the texts of the page, and how many elements the words it finds name on their own. */
interface Found {
  readonly mentions: Mentions;
  readonly meanings: Meanings;
}

/** The most texts `element.mentions` takes at once (SR-272 AK6). */
const MOST = 200;

/** Asks what the texts name, and what the words found there mean on their own unless `known` has it. */
async function find(input: InputOf<"element.mentions">, known: Map<string, number>): Promise<Found> {
  const { mentions } = await call("element.mentions", input);
  const words = [...new Set(mentions.map((each) => each.words))].filter((each) => !known.has(each));
  for (let at = 0; at < words.length; at += MOST) {
    const some = words.slice(at, at + MOST);
    // Without the element that is written: a word can mean that one too.
    const out = await call("element.mentions", { texts: some.map(alone) });
    meaningsOf(some, out.mentions).forEach((count, each) => known.set(each, count));
  }
  return { mentions, meanings: known };
}

export class Linking {
  /** What the bar says of the places without a link; it is not read out while a person types. */
  readonly element = h("span", { class: "wr-mentions" });
  readonly source: LinkSource;
  private readonly words = h("span");
  private readonly button = h("button", { type: "button", class: "wr-show", "data-ctl": "write-link-all" });
  private readonly asking: Asking<InputOf<"element.mentions">, Found>;
  private readonly asStep: (link: () => number) => void;
  private texts: Texts | undefined;
  /** The cells of the texts that were asked about last, and these texts. */
  private asked: { readonly cells: readonly Cell[]; readonly markdown: readonly string[] } | undefined;
  /** The answer whose places the editors show. */
  private marked: Answer<Found> | undefined;
  /** How many elements words name, until something changes in the workspace. */
  private meanings = new Map<string, number>();
  /** "Link all" was pressed while the answer for the texts of now was still to come. */
  private isWanted = false;

  constructor(
    /** Draws the bar again. */
    redraw: () => void,
    /** An answer is there. */
    onAnswer: () => void,
    /** Does what links the places, which gives their number, as one step for undo. */
    asStep: (link: () => number) => void,
  ) {
    this.asStep = asStep;
    this.asking = new Asking((input) => find(input, this.meanings), onAnswer, PAUSE);
    this.source = linksOf(() => this.texts?.owner ?? { id: "", repository: "" });
    this.element.append(this.words, this.button);
    // The focus stays in the text.
    this.button.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    this.button.addEventListener("click", () => {
      this.isWanted = true;
      redraw();
    });
  }

  /** Whether the bar names a place. */
  get hasMentions(): boolean {
    return this.element.hidden !== true && this.words.textContent !== HINT;
  }

  /** Something else in the workspace changed, which what a text names can depend on. */
  again(): void {
    this.meanings = new Map();
    this.asking.again();
  }

  /** Asks about the texts, marks what is found in them, and says it in the bar. */
  show(texts: Texts): void {
    this.texts = texts;
    const hadFocus = document.activeElement === this.button;
    const { cells, isShown, isBusy, isChanged } = texts;
    const linked = cells.filter(({ editor }) => editor.takesMentions);
    const isWriting = isShown && linked.length > 0;
    if (!isWriting) {
      this.asking.stop();
      this.isWanted = false;
    } else if (!isBusy && !linked.some(({ editor }) => editor.isComposing)) {
      this.ask(linked);
      this.mark();
    }
    const mentions = isWriting ? linked.flatMap(({ editor }) => editor.mentions) : [];
    this.element.hidden = !isWriting || (isChanged && mentions.length === 0);
    this.element.classList.toggle("is-line", mentions.length > 0);
    this.say(mentions, isBusy);
    if (hadFocus && (this.button.hasAttribute("hidden") || this.element.hasAttribute("hidden"))) {
      // The button went away: once the bar is drawn, its main one has the focus.
      queueMicrotask(() => {
        this.element.closest(".wr-bar")?.querySelector<HTMLElement>(MAIN)?.focus();
      });
    }
    if (!isBusy) {
      this.linkWanted();
    }
  }

  private say(mentions: MarkdownEditor["mentions"], isBusy: boolean): void {
    const count = mentions.filter((each) => each.count === 1).length;
    this.words.textContent = mentions.length === 0 ? HINT : unlinkedWords(mentions.map(({ words }) => words));
    this.button.hidden = count === 0;
    this.button.disabled = isBusy;
    this.button.textContent = count === 0 ? "" : linkLabel(count, mentions.length);
  }

  /** Links all if that was pressed, once the places are those of the texts of now. */
  private linkWanted(): void {
    if (this.asking.isCurrent && this.asking.last?.isFailed === true) {
      // Links must not come later out of the blue.
      this.isWanted = false;
    }
    if (this.isWanted && this.isFresh) {
      this.isWanted = false;
      // Once the bar is drawn: it is drawn again with the links.
      queueMicrotask(() => {
        this.linkAll();
      });
    }
  }

  private ask(cells: readonly Cell[]): void {
    const written = cells.filter(({ markdown }) => markdown.trim() !== "");
    const markdown = written.map((cell) => cell.markdown);
    const texts = [...markdown, ...(this.texts?.others ?? [])];
    this.asked = { cells: written, markdown };
    const { id = "", repository = "" } = this.texts?.owner ?? {};
    if (markdown.length === 0) {
      this.asking.stop();
    } else {
      // An element that is not created yet has no ID.
      this.asking.want(id === "" ? { texts } : { ref: id, repository, texts });
    }
  }

  /** Whether the editors show the places of the texts as they are now. */
  private get isFresh(): boolean {
    const { asked, asking } = this;
    return (
      asked !== undefined &&
      asking.isCurrent &&
      asking.last === this.marked &&
      asked.cells.every(({ editor, markdown }, i) => editor.hasMentions && markdown === asked.markdown[i])
    );
  }

  /** Puts the last answer into the texts it is for. */
  private mark(): void {
    const { asked, asking, texts } = this;
    const out = asking.isCurrent ? asking.last?.out : undefined;
    if (out === undefined || asked === undefined || texts === undefined || this.isFresh) {
      return;
    }
    this.marked = asking.last;
    const places = placesOf(
      // What the page does not show cannot be linked on it, and is not the first place of the others.
      out.mentions.filter((each) => each.field === "texts" && each.number <= asked.cells.length),
      out.meanings,
    );
    asked.cells.forEach(({ editor }, i) => {
      editor.showMentions(
        places
          .filter(({ text }) => text === i)
          .map((place) => ({
            ...place,
            targets: targetsOf(texts.owner, place.elements),
          })),
      );
    });
  }

  private linkAll(): void {
    let count = 0;
    this.asStep(() => {
      for (const { editor } of this.texts?.cells ?? []) {
        count += editor.linkMentions();
      }
      return count;
    });
    if (count > 0) {
      announce(`${count === 1 ? "1 link" : `${String(count)} links`} set. Undo takes them back.`);
    }
  }

  /** Saved, or back to reading. */
  close(): void {
    this.asking.stop();
  }
}
