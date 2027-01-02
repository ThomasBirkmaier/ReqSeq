// Writing on the reading page of an element: the one page that is written now, and how it begins and ends. The editor
// comes with the first "Edit".
import "../css/writing.css";
import type { ElementGetOutput } from "@reqseq/core";
import { call } from "../api.js";
import { REDRAW } from "../layout.js";
import { guardLeaving } from "../leaving.js";
import { loadMarkdownEditor } from "../markdown-editor.js";
import type { Route } from "../router.js";
import { isCurrent } from "../router.js";
import type { Start } from "./sheet.js";
import { Sheet } from "./sheet.js";
import { TEXT } from "./values.js";

let current: Sheet | undefined;

const on = (route: Route): Sheet | undefined => (current?.hash === route.hash ? current : undefined);

/** The route of the page that was written last, until it is drawn again. */
let left: string | undefined;

/** Whether the page of `route` is drawn again for the person who writes on it or just did: nothing on it moves. */
export const isStill = (route: Route): boolean => on(route) !== undefined || left === route.hash;

/** Whether the page of `route` is written and stays as it is, although `got` was read again. */
export function isWrittenAs(route: Route, got: ElementGetOutput): boolean {
  const sheet = on(route);
  if (sheet === undefined || sheet.isSaved) {
    return false;
  }
  if (sheet.isOther(got) && !sheet.isUnsaved) {
    end();
    return false;
  }
  return sheet.keeps(got);
}

/** Says on the page of `route` that the element could not be read again, while it is written; whether it is. */
export function failedOn(route: Route, error: unknown): boolean {
  const sheet = on(route);
  if (sheet === undefined || sheet.isSaved) {
    return false;
  }
  sheet.fail(error);
  return true;
}

/** Writes `sheet` from now on: the page of an element that is not created yet (`areas/new.ts`). */
export function begin(sheet: Sheet): void {
  end();
  current = sheet;
}
/** What is written on the page of `route`. */
export const writtenOn = on;

/** Ends writing: the page shows what it read. */
export function end(): void {
  current?.close();
  current = undefined;
}

guardLeaving({
  route: () => current?.hash,
  isDirty: () => current?.isUnsaved === true && !current.isSaved,
  drop: end,
  alsoSay: () => current?.alsoSay() ?? "",
  saving: () => current?.saving,
});

/** The control that begins writing on the page. */
const EDIT = '[data-ctl="edit"]';

/** The element whose page is to be written on as soon as it shows. */
let wanted: string | undefined;
export const wantWriting = (id: string): void => {
  wanted = id;
};

/** Turns `page`, which shows `got` at `route`, into one to write on, with the cursor at `start`. */
async function write(
  got: ElementGetOutput,
  route: Route,
  page: HTMLElement,
  start: Start = { field: TEXT },
): Promise<void> {
  // When the page is drawn again before the editor is there, the new one begins.
  wantWriting(got.element.id);
  const [make, options] = await Promise.all([
    loadMarkdownEditor(),
    call("relation.options", { ref: got.element.id }).catch((error: unknown) => ({ kinds: [], error })),
  ]);
  if (isCurrent(route) && !page.isConnected) {
    return;
  }
  wanted = undefined;
  if (!isCurrent(route) || current !== undefined) {
    return;
  }
  current = new Sheet(got, route, make, options.kinds, (isBehind) => {
    end();
    page.ownerDocument.querySelector<HTMLElement>(EDIT)?.focus({ preventScroll: true });
    if (isBehind) {
      left = route.hash;
      window.dispatchEvent(new Event(REDRAW));
    }
  });
  current.mount(page);
  current.focus(start);
  if ("error" in options) {
    current.fail(options.error);
  }
}

/** The place in a text that was clicked, to write there. */
function startAt({ target, clientX: x, clientY: y }: MouseEvent): Start | undefined {
  const place = target instanceof Element ? target.closest<HTMLElement>("[data-field]") : null;
  const name = place?.dataset["field"];
  if (name === undefined || !(target instanceof Element) || target.closest("button") !== null) {
    return undefined;
  }
  const row = target.closest<HTMLElement>(".crit")?.dataset["n"];
  return { field: name, point: { x, y }, ...(row === undefined ? {} : { at: Number(row) - 1 }) };
}

/**
 * Shows `page`, which has `got` of the route, by `swap`: writing goes on there, ends when it was saved, or begins with
 * "Edit", with a double click on a text, or at once when another page led here to write. False when `swap` drew nothing.
 */
export async function swapWritten(
  route: Route,
  got: ElementGetOutput,
  page: HTMLElement,
  swap: () => Promise<boolean>,
): Promise<boolean> {
  let giveFocus = on(route)?.giveFocus;
  left = undefined;
  // `swap` draws a frame later, and writing can begin or the cursor move on until then.
  const follow = (): void => {
    giveFocus = on(route)?.giveFocus;
  };
  document.addEventListener("focusin", follow);
  const isDrawn = await swap().finally(() => {
    document.removeEventListener("focusin", follow);
  });
  if (!isDrawn) {
    return false;
  }
  const sheet = on(route);
  if (sheet?.isSaved === false) {
    sheet.refresh(got, page, giveFocus);
  } else if (sheet !== undefined) {
    end();
    page.querySelector<HTMLElement>(EDIT)?.focus({ preventScroll: true });
  }
  const isWanted = wanted === got.element.id;
  wanted = undefined;
  if (got.element.readOnly === true) {
    return true;
  }
  page.querySelector(EDIT)?.addEventListener("click", () => {
    void write(got, route, page);
  });
  page.addEventListener("dblclick", (event) => {
    const start = startAt(event);
    if (start !== undefined) {
      void write(got, route, page, start);
    }
  });
  if (isWanted) {
    // Once the page has arrived, which gives the focus to its heading.
    setTimeout(() => {
      void write(got, route, page);
    });
  }
  return true;
}

/** A field with an undo of its own, such as that of a value. */
const isField = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/** Whether something else took the key: a dialog, or what the focus is in. */
function isTaken(event: KeyboardEvent, key: string): boolean {
  const { target } = event;
  if (document.querySelector("dialog[open]") !== null || (isField(target) && key !== "s")) {
    return true;
  }
  // An editor takes every Escape for done; one that did something with it does not let it through.
  const isFromText = key === "escape" && target instanceof Element && target.closest(".me") !== null;
  return event.defaultPrevented && !isFromText;
}

// Undo reaches the page from everywhere on it, not only from a field, and saving has its key.
document.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (current === undefined || isTaken(event, key)) {
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && ["s", "z", "y"].includes(key)) {
    event.preventDefault();
    if (key === "s") {
      void current.save();
    } else {
      current.step(key === "y" || event.shiftKey ? "redo" : "undo");
    }
  } else if (key === "escape") {
    current.escape();
  }
});

/** What a click is meant for, and where a near miss still is: a control, a text that is written, and the bar. */
const MEANT = "a, button, input, select, textarea, label, summary, .pop, .me-box, .crit, .wr-bar, dialog";
/** What is open over the page: a click outside closes that first. */
const OVER = "dialog[open], .app.menu-open, .pop:not([hidden]), .me-pop:not([hidden]), .me-linking";

const isFree = ({ target }: Event): boolean => target instanceof Element && target.closest(MEANT) === null;

/** The press of the pointer on a free place while a page was written. */
let pressed: { readonly sheet: Sheet; readonly x: number; readonly y: number } | undefined;

// A click on a free place ends writing. Marking text is none, whether it begins or ends there.
document.addEventListener(
  "pointerdown",
  (event) => {
    const sheet = isFree(event) && document.querySelector(OVER) === null ? current : undefined;
    pressed = sheet && { sheet, x: event.clientX, y: event.clientY };
  },
  { capture: true },
);
document.addEventListener("click", (event) => {
  const from = pressed;
  pressed = undefined;
  if (from === undefined || from.sheet !== current || event.defaultPrevented || !isFree(event)) {
    return;
  }
  if (Math.hypot(event.clientX - from.x, event.clientY - from.y) < 5) {
    current.clickAway();
  }
});

// The undo of a menu or of a touch keyboard comes without a key.
document.addEventListener(
  "beforeinput",
  (event) => {
    if (
      current !== undefined &&
      !isField(event.target) &&
      ["historyUndo", "historyRedo"].includes(event.inputType)
    ) {
      event.preventDefault();
      event.stopPropagation();
      current.step(event.inputType === "historyUndo" ? "undo" : "redo");
    }
  },
  { capture: true },
);
