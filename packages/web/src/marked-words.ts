// The difference of two texts word by word, as core finds it (`wordDiff`): only its marks are taken over, every text
// as text.
import { wordDiff } from "@reqseq/core/markdown";
import { h } from "./dom.js";

/** A run of words both texts have, or one that is removed or added. */
export interface Part {
  readonly kind: "same" | "del" | "ins";
  readonly text: string;
}

/** The runs of words in their order. */
export function wordParts(before: string, after: string): Part[] {
  const template = document.createElement("template");
  template.innerHTML = wordDiff(before, after);
  return [...template.content.childNodes].map((node) => ({
    kind: node.nodeName === "DEL" ? "del" : node.nodeName === "INS" ? "ins" : "same",
    text: node.textContent ?? "",
  }));
}

/** The runs as the page shows them. The white space after the last word of a run is not marked, and one is there. */
export const partNodes = (parts: readonly Part[]): (HTMLElement | string)[] =>
  parts.flatMap(({ kind, text }, i) => {
    const isStuck = i > 0 && /\S$/u.test(parts[i - 1]?.text ?? "") && /^\S/u.test(text);
    const words = text.trimEnd();
    return [
      isStuck ? " " : "",
      ...(kind === "same" ? [text] : [h(kind, null, words), text.slice(words.length)]),
    ];
  });

export const markedWords = (before: string, after: string): (HTMLElement | string)[] =>
  partNodes(wordParts(before, after));
