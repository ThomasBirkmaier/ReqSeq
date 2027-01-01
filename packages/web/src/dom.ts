// Building the page: every string goes into the DOM as text (ADR-0020, Element content), never as markup.
// `h` makes an element with attributes and children; a string child becomes a text node.

/** A child of an element: a node, a text, or nothing; arrays are flattened. */
export type Child = Node | string | number | false | null | undefined | readonly Child[];

/** Attributes by name: a string or number is set, `true` sets an empty attribute, false and nothing leave it out. */
export type Attrs = Readonly<Record<string, string | number | boolean | null | undefined>>;

const append = (parent: Node, child: Child): void => {
  if (child === null || child === undefined || child === false) {
    return;
  }
  if (Array.isArray(child)) {
    for (const each of child as readonly Child[]) {
      append(parent, each);
    }
    return;
  }
  parent.appendChild(
    typeof child === "string" || typeof child === "number"
      ? document.createTextNode(String(child))
      : (child as Node),
  );
};

const setAttrs = (element: Element, attrs: Attrs | null | undefined): void => {
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === true) {
      element.setAttribute(name, "");
    } else if (typeof value === "string" || typeof value === "number") {
      element.setAttribute(name, String(value));
    }
  }
};

/** An HTML element `tag` with `attrs` and `children`. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  setAttrs(element, attrs);
  append(element, children);
  return element;
}

const SVG = "http://www.w3.org/2000/svg";

/** An SVG element `tag` with `attrs` and `children`. */
export function s(tag: string, attrs?: Attrs | null, ...children: Child[]): SVGElement {
  const element = document.createElementNS(SVG, tag);
  setAttrs(element, attrs);
  append(element, children);
  return element;
}

/** Tells assistive technology what just happened, once. */
export function announce(text: string): void {
  const live = document.getElementById("live");
  if (live === null) {
    return;
  }
  live.textContent = "";
  setTimeout(() => {
    live.textContent = text;
  }, 30);
}

/**
 * A button that puts `text` on the clipboard and says so: on the button for a moment, and to assistive technology
 * through the live region of the page. `then` runs once the text is there.
 */
export const copyButton = (
  label: string,
  name: string,
  text: string,
  done: string,
  then?: () => void,
): HTMLButtonElement => {
  const button = h("button", { type: "button", class: "btn sm copy", "aria-label": name }, label);
  let reset: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener("click", () => {
    // A page without the Clipboard API (no secure context) fails in the same way as a refusal.
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => {
          button.textContent = "Copied";
          clearTimeout(reset);
          reset = setTimeout(() => {
            button.textContent = label;
          }, 1500);
          announce(done);
          then?.();
        },
        () => {
          announce("The browser did not allow copying. Select the text and copy it.");
        },
      );
  });
  return button;
};

/** A folder in lines, from the paths `d`. */
const folder = (...d: readonly string[]): SVGElement =>
  s(
    "svg",
    {
      width: 26,
      height: 26,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    d.map((each) => s("path", { d: each })),
  );

/** The icons the pages use, drawn with `s`. */
export const icon = {
  forward: (): SVGElement =>
    s(
      "svg",
      { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("path", {
        d: "M6 3l5 5-5 5",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ),
  back: (): SVGElement =>
    s(
      "svg",
      { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("path", {
        d: "M10 3 5 8l5 5",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ),
  close: (): SVGElement =>
    s(
      "svg",
      { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("path", {
        d: "M3.5 3.5l9 9M12.5 3.5l-9 9",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
      }),
    ),
  menu: (): SVGElement =>
    s(
      "svg",
      { width: 18, height: 18, viewBox: "0 0 18 18", "aria-hidden": "true" },
      s("path", {
        d: "M3 5h12M3 9h12M3 13h12",
        stroke: "currentColor",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
      }),
    ),
  search: (): SVGElement =>
    s(
      "svg",
      { width: 13, height: 13, viewBox: "0 0 13 13", "aria-hidden": "true" },
      s("path", {
        d: "M9.5 5.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM8.5 8.5 12 12",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 1.4,
        "stroke-linecap": "round",
      }),
    ),
  plus: (): SVGElement =>
    s(
      "svg",
      { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" },
      s("path", {
        d: "M7 2.5v9M2.5 7h9",
        stroke: "currentColor",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
      }),
    ),
  /** Two chevrons: apart to unfold all, toward each other to fold all (base.css turns them by `data-mode`). */
  fold: (): SVGElement =>
    s(
      "svg",
      { width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("path", { class: "c1", d: "M4.5 6.5 8 3l3.5 3.5" }),
      s("path", { class: "c2", d: "M4.5 9.5 8 13l3.5-3.5" }),
    ),
  folderOpen: (): SVGElement =>
    folder(
      "M3 18.5V6a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.5h7.8A1.5 1.5 0 0 1 20 8.5V10",
      "M3 18.5 5.6 11A1.5 1.5 0 0 1 7 10h13.4a1 1 0 0 1 1 1.3l-2.2 7.2a1.4 1.4 0 0 1-1.3 1H4a1 1 0 0 1-1-1Z",
    ),
  folderNew: (): SVGElement =>
    folder(
      "M20.5 11V8.5A1.5 1.5 0 0 0 19 7h-8L9 4.5H4.5A1.5 1.5 0 0 0 3 6v12a1.5 1.5 0 0 0 1.5 1.5H12",
      "M17.5 14.5v6M14.5 17.5h6",
    ),
  logo: (): SVGElement =>
    s(
      "svg",
      { width: 22, height: 22, viewBox: "0 0 32 32", "aria-hidden": "true" },
      s("rect", { class: "logo-bg", width: 32, height: 32, rx: 8 }),
      s("path", {
        class: "logo-fg",
        d: "M10 9h7a5 5 0 0 1 0 10h-7zM10 19v4M17 19l5 4",
        "stroke-width": 2.4,
        fill: "none",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ),
};

/** Whether this computer names its keys as a Mac does. */
export const isMac = (): boolean => /Mac|iP(?:hone|[oa]d)/u.test(navigator.platform);
