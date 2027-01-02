// Leaving a page on which something is written and not saved: it asks once, and never without a change. A page says
// with `guardLeaving` what it holds. The module is imported by the areas, so it hears of a new address before the router.
import "./css/ask.css";
import { h } from "./dom.js";
import { parseHash } from "./router.js";

/** A page that can hold text nobody saved. */
export interface Guarded {
  /** Its route; undefined while it is not shown. */
  readonly route: () => string | undefined;
  /** Whether it holds a change. */
  readonly isDirty: () => boolean;
  /** Gives up what it holds: the person leaves. */
  readonly drop: () => void;
  /** What the person should know besides; nothing by default. */
  readonly alsoSay?: () => string;
  /** While what it holds is being saved: whether that succeeded. */
  readonly saving?: () => Promise<boolean> | undefined;
}

/** A question of a page: its words, and those of the buttons to stay and to go on. */
export interface Question {
  readonly title: string;
  readonly text: string;
  readonly stay: string;
  readonly go: string;
}

/** Asks `question`; resolves true to go on. An `answer` that comes before the person's closes it. */
export function askFirst(question: Question, answer?: Promise<boolean>): Promise<boolean> {
  return new Promise((resolve) => {
    const stay = h("button", { class: "btn", type: "button", autofocus: true }, question.stay);
    const leave = h("button", { class: "btn danger", type: "button" }, question.go);
    const dialog = h(
      "dialog",
      { class: "ask", "aria-labelledby": "ask-h", "aria-describedby": "ask-p" },
      h("h2", { id: "ask-h" }, question.title),
      h("p", { id: "ask-p" }, question.text),
      h("div", { class: "ask-actions" }, stay, leave),
    );
    const done = (isGoing: boolean): void => {
      dialog.close();
      dialog.remove();
      resolve(isGoing);
    };
    void answer?.then(done);
    stay.addEventListener("click", () => {
      done(false);
    });
    leave.addEventListener("click", () => {
      done(true);
    });
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      done(false);
    });
    document.body.append(dialog);
    dialog.showModal();
    stay.focus();
  });
}

/** Asks whether to leave and lose the typed text; resolves true to leave. */
export const askLeave = (alsoSay = ""): Promise<boolean> =>
  askFirst({
    title: "Leave without saving?",
    text: `What you typed on this page is not saved and will be lost.${alsoSay === "" ? "" : ` ${alsoSay}`}`,
    stay: "Keep editing",
    go: "Leave without saving",
  });

/** Asks while the page is saved. Once it is, there is nothing to ask; when that fails, the page stays. */
const askWhileSaving = (saving: Promise<boolean>): Promise<boolean> =>
  askFirst(
    {
      title: "Leave now?",
      text: "What you typed is being saved. If you leave now, you do not see whether that succeeds.",
      stay: "Stay",
      go: "Leave now",
    },
    saving,
  );

const pages: Guarded[] = [];

/** The page shown, when it is one that can hold a change. */
const shown = (): Guarded | undefined => pages.find((page) => page.route() !== undefined);

/** Raised on the window when the person was asked and stays on the page. */
export const STAYED = "reqseq:stayed";

let isAsking = false;

/** Asks once whether to leave `page`; resolves true to leave. */
async function ask(page: Guarded): Promise<boolean> {
  if (isAsking) {
    return false;
  }
  isAsking = true;
  const saving = page.saving?.();
  const leave = await (saving === undefined ? askLeave(page.alsoSay?.()) : askWhileSaving(saving));
  isAsking = false;
  if (!leave) {
    window.dispatchEvent(new Event(STAYED));
  }
  return leave;
}

/** Asks once whether to leave `page`, and runs `go` on yes. */
function leaveWith(page: Guarded, go: () => void): void {
  void ask(page).then((leave) => {
    if (leave) {
      page.drop();
      go();
    }
  });
}

const leaveTo = (page: Guarded, target: string): void => {
  leaveWith(page, () => {
    location.hash = target;
  });
};

// A link out of a page with typed text asks before the address changes, so the history stays as it was. A click
// that opens another tab or window leaves the page alone.
document.addEventListener(
  "click",
  (event) => {
    const page = shown();
    const link = event.target instanceof Element ? event.target.closest("a[href^='#']") : null;
    const other = event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
    if (
      page === undefined ||
      other ||
      !(link instanceof HTMLAnchorElement) ||
      link.closest(".skip") !== null
    ) {
      return;
    }
    const href = link.getAttribute("href") ?? "";
    if (parseHash(href).hash === page.route() || !page.isDirty()) {
      return;
    }
    event.preventDefault();
    leaveTo(page, href);
  },
  { capture: true },
);

// The browser's way back and forward, where it asks the page first (the Navigation API): the move is cancelled,
// so the history stays as it was, and made after a yes.
const navigation = (window as { navigation?: Navigation }).navigation;
navigation?.addEventListener("navigate", (event) => {
  const page = shown();
  if (page === undefined || event.navigationType !== "traverse" || !event.cancelable || !page.isDirty()) {
    return;
  }
  if (parseHash(new URL(event.destination.url).hash).hash === page.route()) {
    return;
  }
  event.preventDefault();
  const key = event.destination.key;
  const nav = event.currentTarget as Navigation;
  leaveWith(page, () => {
    void nav.traverseTo(key).finished?.catch(() => undefined);
  });
});

// Any other change of the address, and back and forward where the browser does not ask first: registered when the
// module loads, before the router's own listener, a page with typed text puts its address back before the router
// reads it, so the page stays, and asks. The entry left keeps the page's address then.
window.addEventListener("hashchange", () => {
  const page = shown();
  const route = page?.route();
  if (page === undefined || route === undefined || parseHash(location.hash).hash === route) {
    return;
  }
  if (!page.isDirty()) {
    page.drop();
    return;
  }
  const target = location.hash;
  history.replaceState(history.state, "", `#${route}`);
  leaveTo(page, target);
});

window.addEventListener("beforeunload", (event) => {
  if (shown()?.isDirty() === true) {
    event.preventDefault();
  }
});

/**
 * Whether the page shown may be left, which it asks where it holds a change: undefined to stay, else what gives the
 * change up, to be called once the page is really left.
 */
export async function mayLeave(): Promise<(() => void) | undefined> {
  const page = shown();
  if (page?.isDirty() !== true) {
    return () => undefined;
  }
  return (await ask(page)) ? page.drop : undefined;
}

/** Adds a page that can hold text nobody saved. */
export const guardLeaving = (page: Guarded): void => {
  pages.push(page);
};
