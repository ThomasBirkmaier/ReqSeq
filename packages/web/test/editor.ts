// Writing into the Markdown editors of a page (ADR-0022) as a person does, who is slower than the editor.
import type { Locator } from "@playwright/test";
import { expect } from "@playwright/test";

/** How long an editor may take to have a selection. */
const MARK_MS = 5000;

/**
 * Focuses the editor `field` and marks `words` in it, by default all of it. Resolves once the editor has the
 * selection too: it hears of one only by the event `selectionchange`, and until then it may put its own back (a
 * timer of 20 ms after the focus, `handlers.focus` of prosemirror-view), so keys sent earlier act on that one.
 */
export async function mark(field: Locator, words?: string): Promise<void> {
  await expect(field).toBeEditable();
  await field.evaluate(
    (root, [wanted, limit]) =>
      new Promise<void>((resolve, reject) => {
        // Read anew each time, since the editor may draw its content again meanwhile.
        const read = (): { nodes: Node[]; text: string } => {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const nodes: Node[] = [];
          while (walker.nextNode() !== null) {
            nodes.push(walker.currentNode);
          }
          return { nodes, text: nodes.map((node) => node.textContent).join("") };
        };
        const select = (): void => {
          const { nodes, text } = read();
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
          const selection = getSelection();
          // The event comes only for a change.
          selection?.removeAllRanges();
          if (wanted === null) {
            selection?.setBaseAndExtent(root, 0, root, root.childNodes.length);
          } else if (text.includes(wanted)) {
            const from = text.indexOf(wanted);
            selection?.setBaseAndExtent(...placeOf(from), ...placeOf(from + wanted.length));
          }
        };
        const marked = (): string => {
          const selection = getSelection();
          return selection?.rangeCount === 1 ? selection.getRangeAt(0).toString() : "";
        };
        // The editor listens since the focus, so it has handled the event when this hears of it.
        const heard = (): void => {
          if (marked() === (wanted ?? read().text)) {
            clearTimeout(timer);
            document.removeEventListener("selectionchange", heard);
            resolve();
          } else {
            select();
          }
        };
        const timer = setTimeout(() => {
          document.removeEventListener("selectionchange", heard);
          reject(new Error(`"${wanted ?? "all"}" is not marked, but "${marked()}", in "${read().text}"`));
        }, limit);
        (root as HTMLElement).focus();
        document.addEventListener("selectionchange", heard);
        select();
      }),
    [words ?? null, MARK_MS] as const,
  );
}

/** Replaces all of the editor `field` by `text`; `fill` of Playwright does not wait for the editor (`mark`). */
export async function write(field: Locator, text: string): Promise<void> {
  await mark(field);
  const { keyboard } = field.page();
  await (text === "" ? keyboard.press("Delete") : keyboard.insertText(text));
}
