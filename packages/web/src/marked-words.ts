// The difference of two texts word by word, as core finds it (`wordDiff`): only its marks are taken over, every text
// as text.
import { wordDiff } from "@reqseq/core/markdown";
import { h } from "./dom.js";

export function markedWords(before: string, after: string): (HTMLElement | string)[] {
  const template = document.createElement("template");
  template.innerHTML = wordDiff(before, after);
  return [...template.content.childNodes].flatMap((node) => {
    const text = node.textContent ?? "";
    if (!(node instanceof HTMLElement) || (node.tagName !== "DEL" && node.tagName !== "INS")) {
      return [text];
    }
    // The white space after the last word is not marked.
    const words = text.trimEnd();
    return [h(node.tagName === "DEL" ? "del" : "ins", null, words), text.slice(words.length)];
  });
}
