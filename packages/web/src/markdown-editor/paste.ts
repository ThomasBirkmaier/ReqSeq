// What is pasted or dropped from another program (ADR-0022): only the formats of the editor come along, everything else
// as its text. The HTML is parsed into a document that is not shown, where nothing runs and nothing loads; from there
// the schema takes what it knows (`schema.ts`), and the page builds its own DOM from that. No node leaves that document:
// an image loads as soon as it belongs to the page.

/** The links a page opens, and the reference to an element. */
const KEPT = /^(?:https?|mailto|reqseq):/iu;
const SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

const all = (root: ParentNode, selector: string): HTMLElement[] => [
  ...root.querySelectorAll<HTMLElement>(selector),
];

/** An element of the document `beside` lies in, around `children`. */
const make = (beside: Node, tag: string, ...children: readonly Node[]): HTMLElement => {
  const made = (beside.ownerDocument ?? document.implementation.createHTMLDocument()).createElement(tag);
  made.append(...children);
  return made;
};

const space = ({ ownerDocument }: Element): Text => ownerDocument.createTextNode(" ");

/** Word writes a list as paragraphs with the marker as text; `level` and `ordered` say what they were. */
function listOfWord(first: HTMLElement): void {
  const levelOf = (dom: Element | null): number =>
    Number(/mso-list:[^;]*\blevel(\d)/iu.exec(dom?.getAttribute("style") ?? "")?.[1] ?? 0);
  const open: HTMLElement[] = [];
  const top = make(first, "div");
  first.before(top);
  for (let next: Element | null = first, level = levelOf(next); next !== null && level > 0;) {
    const paragraph = next as HTMLElement;
    next = paragraph.nextElementSibling;
    const marker = all(paragraph, "span").find((span) =>
      /mso-list:\s*ignore/iu.test(span.getAttribute("style") ?? ""),
    );
    const isOrdered = /^\s*\(?(?:\d+|[a-z]{1,4})[.)]/iu.test(marker?.textContent ?? "");
    marker?.remove();
    open.length = Math.min(open.length, level);
    while (open.length < level) {
      const list = make(first, isOrdered ? "ol" : "ul");
      (open.at(-1)?.lastElementChild ?? top).append(list);
      open.push(list);
      if (open.length < level) {
        list.append(make(first, "li"));
      }
    }
    open.at(-1)?.append(make(first, "li", ...paragraph.childNodes));
    paragraph.remove();
    level = levelOf(next);
  }
  top.replaceWith(...top.childNodes);
}

/** `html` from the clipboard with only what the schema can take. */
export function cleaned(html: string): string {
  const { head, body } = new DOMParser().parseFromString(html, "text/html");
  // Word says in style sheets what is bold; the view of ProseMirror reads them.
  const styles = [...all(head, "style"), ...all(body, "style")];
  for (const style of styles) {
    style.textContent = style.textContent.replaceAll(/@import[^;]*;?/giu, "");
  }
  body.prepend(...styles);
  for (
    let first = body.querySelector<HTMLElement>("p[style*='mso-list:' i]:not([style*='mso-list:none' i])");
    first !== null && /level\d/iu.test(first.getAttribute("style") ?? "");
    first = body.querySelector<HTMLElement>("p[style*='mso-list:' i]:not([style*='mso-list:none' i])")
  ) {
    listOfWord(first);
  }
  // A table row is a line, its cells apart.
  for (const block of all(body, ":is(td, th) :is(p, div)")) {
    block.replaceWith(...block.childNodes, " ");
  }
  for (const row of all(body, "tr")) {
    row.replaceWith(make(row, "p", ...[...row.children].flatMap((cell) => [...cell.childNodes, space(row)])));
  }
  for (const link of all(body, "a")) {
    const own = link.dataset["address"];
    const address = own ?? link.getAttribute("href") ?? "";
    if (KEPT.test(address) || (own !== undefined && !SCHEME.test(own))) {
      link.dataset["address"] = address;
    } else {
      link.replaceWith(...link.childNodes);
    }
  }
  for (const image of all(body, "img:not([data-address])")) {
    image.replaceWith(image.getAttribute("alt") ?? "");
  }
  return body.innerHTML;
}
