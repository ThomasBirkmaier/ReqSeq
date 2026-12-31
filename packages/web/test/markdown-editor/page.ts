// The page the tests of the Markdown editor open (not shipped): it shows editors in the card of an element, where no
// page of the product has them yet, and gives the tests a handle on them.
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/400-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import "../../src/css/base.css";
import "../../src/css/element.css";
import { renderMarkdown } from "@reqseq/core/markdown";
import type { MarkdownEditor, MarkdownEditorOptions } from "../../src/markdown-editor.js";
import { loadMarkdownEditor } from "../../src/markdown-editor.js";

/** What a test can say of an editor in JSON; `readImage` and the keys are fixed below. */
export type Shown = Partial<Omit<MarkdownEditorOptions, "readImage" | "keys" | "onChange">> & {
  readonly taken?: readonly string[];
};

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** `found.png` is an image; `remote.png` gives an address of another machine, which the editor must not load. */
const readImage = (address: string): Promise<string | undefined> => {
  if (address === "found.png") {
    const bytes = Uint8Array.from(atob(PIXEL), (character) => character.charCodeAt(0));
    return Promise.resolve(URL.createObjectURL(new Blob([bytes], { type: "image/png" })));
  }
  if (address === "remote.png") {
    return Promise.resolve("http://192.0.2.10/remote.png");
  }
  return Promise.reject(new Error("no such image"));
};

const card = document.createElement("div");
card.className = "card";
card.style.setProperty("margin", "40px auto");
card.style.setProperty("max-width", "760px");
document.body.append(card);

/** The texts of an element stand below its title. */
const title = document.createElement("h1");
title.textContent = "Title";
card.append(title);

let editors: MarkdownEditor[] = [];
/** How often `onChange` was called, and which keys the page took. */
const seen = { changes: 0, keys: [] as string[] };

const frame = (): Promise<unknown> => new Promise(requestAnimationFrame);

/** The text blocks of a node in the order of the page. */
const textblocks = (root: Element): Element[] =>
  [root, ...root.querySelectorAll("*")].filter((each) => /^(?:P|H\d|PRE)$/u.test(each.tagName));

/** Marks the text of a node, or puts the cursor at its end, as a person does with the mouse. */
const select = (node: Element, isWhole: boolean): void => {
  const range = document.createRange();
  range.selectNodeContents(node.tagName === "PRE" ? (node.firstElementChild ?? node) : node);
  if (!isWhole) {
    range.collapse(false);
  }
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
};

const pages = {
  seen,
  editors: () => editors,
  /** Shows one editor for each of `all` in the place of those before. */
  async show(...all: readonly Shown[]): Promise<void> {
    const create = await loadMarkdownEditor();
    for (const editor of editors) {
      editor.destroy();
    }
    card.replaceChildren(title);
    Object.assign(seen, { changes: 0, keys: [] });
    editors = all.map(({ taken = [], ...options }) =>
      create({
        markdown: "",
        name: "Text",
        look: "prose",
        readImage,
        keys: Object.fromEntries(
          taken.map((key) => [
            key,
            () => {
              seen.keys.push(key);
              return true;
            },
          ]),
        ),
        onChange: () => {
          seen.changes++;
        },
        ...options,
      }),
    );
    card.append(...editors.map(({ element }) => element));
  },
  /** Shows `markdown` as the pages of an element do. */
  async showRead(markdown: string): Promise<void> {
    const { html } = await renderMarkdown(markdown, {
      elementFile: "requirements/SR-1.md",
      ignored: () => false,
      image: () => Promise.resolve({ code: "html.image-not-copied", reason: "is not shown" }),
      reference: ({ id }) => ({ href: `#/e/${id}` }),
    });
    const template = document.createElement("template");
    template.innerHTML = html;
    const read = document.createElement("div");
    read.className = "prose";
    read.append(template.content);
    card.replaceChildren(title, read);
  },
  /** For each text the Markdown an editor gives back: untouched, and after the Markdown was shown and hidden. */
  async roundTrips(texts: readonly string[]): Promise<string[][]> {
    const found: string[][] = [];
    await pages.show({});
    const [editor] = editors;
    for (const text of texts) {
      editor?.replace(text);
      const before = editor?.markdown ?? "";
      editor?.showMarkdown(true);
      const shown = editor?.markdown ?? "";
      editor?.showMarkdown(false);
      found.push([before, shown, editor?.markdown ?? ""]);
    }
    return found;
  },
  /**
   * Shows `markdown` in the first editor and puts the cursor at the end of the first or last text of a block, or marks
   * its first text.
   */
  async enter(markdown: string, block: number, at: "first" | "last" | "marked"): Promise<void> {
    const root = card.querySelector<HTMLElement>("[role=textbox]");
    editors[0]?.replace(markdown);
    root?.focus();
    const node = root?.children[block];
    const all = node === undefined ? [] : textblocks(node);
    const target = at === "last" ? all.at(-1) : all[0];
    if (target === undefined) {
      throw new Error(`no text in block ${String(block)} of ${markdown}`);
    }
    select(target, at === "marked");
    // The editor hears of it with the next event.
    await frame();
    await frame();
  },
};
export type Pages = typeof pages;

Object.assign(window, { pages });
