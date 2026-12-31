// Writing into the Markdown editors of a page (ADR-0022) as a person does, who is slower than the editor.
import type { Locator } from "@playwright/test";

/**
 * Focuses the editor `field` and marks `words` in it, by default all of it. Resolves once the editor has the
 * selection too: it hears of one only by the event `selectionchange`, and until then it may put its own back (a
 * timer of 20 ms after the focus, `handlers.focus` of prosemirror-view), so keys sent earlier act on that one.
 */
export const mark = (field: Locator, words?: string): Promise<void> =>
  field.evaluate(
    (root, wanted) =>
      new Promise<void>((resolve, reject) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes: Node[] = [];
        while (walker.nextNode() !== null) {
          nodes.push(walker.currentNode);
        }
        const text = nodes.map((node) => node.textContent).join("");
        const from = wanted === null ? 0 : text.indexOf(wanted);
        if (from < 0) {
          reject(new Error(`The field has no "${wanted ?? ""}"`));
          return;
        }
        const placeOf = (offset: number): [Node, number] => {
          let left = offset;
          for (const node of nodes) {
            const { length } = node.textContent ?? "";
            if (left <= length) {
              return [node, left];
            }
            left -= length;
          }
          return [root, 0];
        };
        const select = (): void => {
          const selection = getSelection();
          // The event comes only for a change.
          selection?.removeAllRanges();
          if (wanted === null) {
            selection?.setBaseAndExtent(root, 0, root, root.childNodes.length);
          } else {
            selection?.setBaseAndExtent(...placeOf(from), ...placeOf(from + wanted.length));
          }
        };
        const marked = (): string => {
          const selection = getSelection();
          return selection?.rangeCount === 1 ? selection.getRangeAt(0).toString() : "";
        };
        // The editor listens since the focus, so it has handled the event when this hears of it.
        const heard = (): void => {
          if (marked() === (wanted ?? text)) {
            document.removeEventListener("selectionchange", heard);
            resolve();
          } else {
            select();
          }
        };
        (root as HTMLElement).focus();
        document.addEventListener("selectionchange", heard);
        select();
      }),
    words ?? null,
  );

/** Replaces all of the editor `field` by `text`; `fill` of Playwright does not wait for the editor (`mark`). */
export async function write(field: Locator, text: string): Promise<void> {
  await mark(field);
  const { keyboard } = field.page();
  await (text === "" ? keyboard.press("Delete") : keyboard.insertText(text));
}
