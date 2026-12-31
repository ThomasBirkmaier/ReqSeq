// Start of the page: the token first (before the router reads the address), then the event stream, the store
// and the route. Each area registers its routes and rail sections when it is imported.
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/400-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import "./css/base.css";
import { applyTheme } from "./theme.js";
import { ReqSeqError, TOKEN_REFUSED, WORKSPACE_CHANGED, setGeneration, useToken } from "./api.js";
import { announce, h } from "./dom.js";
import type { ServerEvent } from "./events.js";
import { listen } from "./events.js";
import { focusKept, rememberPage } from "./focus.js";
import { REDRAW, VIEW_CHANGED, errorBox, messagePage, setMenu, showNotMarked } from "./layout.js";
import { reveal } from "./motion.js";
import { arrive, leavePage } from "./places.js";
import { HOME, parseHash, renderOf } from "./router.js";
import { markFrame } from "./shell.js";
import { load } from "./store.js";
import { forgetToken, pagePlace, takeToken } from "./token.js";
// The areas.
import "./areas/overview.js";
import "./areas/element.js";
import "./areas/new.js";
import "./areas/evidence.js";
import "./areas/trace.js";
import "./areas/matrix.js";
import "./areas/variants.js";
import "./areas/changes.js";
import "./areas/release.js";
import { WORKSPACES, WORKSPACE_OPENED, isWorkspaceOpen, setWorkspaceOpen } from "./areas/workspace.js";
import "./areas/lists.js";
import "./areas/palette.js";

applyTheme();
markFrame();

const root = document.getElementById("app") ?? document.body;
let stopped = false;
/** Whether a page of its own was shown; a function, since it changes while a render waits. */
const isStopped = (): boolean => stopped;
let rendering = 0;

/** Shows a page of its own and stops: no further call is made. */
function stop(title: string, text: string): void {
  stopped = true;
  root.replaceChildren(messagePage(title, h("p", null, text)));
  root.setAttribute("aria-busy", "false");
  document.title = `${title} · ReqSeq`;
}

const noToken = (): void => {
  stop(
    "Open the address reqseq ui printed",
    "This page has no valid key to the server. Open the address that reqseq ui printed when it started, with everything after the # sign; after a restart of reqseq ui, the new address it printed.",
  );
};

/** Draws the page of the current address. A render that a newer one overtook leaves the page alone. */
async function route({ keepFocus = false } = {}): Promise<void> {
  if (stopped) {
    return;
  }
  const mine = ++rendering;
  const current = parseHash(location.hash);
  const render = renderOf(current);
  if (!isWorkspaceOpen() && current.hash !== WORKSPACES) {
    location.replace(`#${WORKSPACES}`);
    return;
  }
  if (render === undefined) {
    location.replace(`#${HOME}`);
    return;
  }
  if (!keepFocus) {
    leavePage(root, current);
  }
  root.setAttribute("aria-busy", "true");
  try {
    await render(root, current);
  } catch (error) {
    if (mine === rendering && !isStopped()) {
      root.replaceChildren(
        messagePage(
          "Something went wrong",
          errorBox(error),
          h("p", null, h("a", { class: "btn", href: `#${HOME}` }, "Back to overview")),
        ),
      );
    }
  }
  if (mine !== rendering || isStopped()) {
    return;
  }
  root.setAttribute("aria-busy", "false");
  root.dataset["route"] = current.hash;
  // Also after a redraw that overtook a page on its way, which never arrived: the person may be at work on it by now.
  arrive(root, () => focusKept(root, current.hash) || (keepFocus && root.contains(document.activeElement)));
}

/** No workspace is open: the page to open or create one (area `workspace`) is the only one drawn. */
function noWorkspace(): void {
  setWorkspaceOpen(false);
  if (parseHash(location.hash).hash === WORKSPACES) {
    void route();
  } else {
    location.replace(`#${WORKSPACES}`);
  }
}

/** The parts of a page that scroll on their own; a redraw keeps them where they were. */
const SCROLLED = ".lscroll, .mscroll, .gscroll, .qbody";

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
/** The keys of the rows that were open before the redraw that is running, if one is. */
let reopening: ReadonlySet<string> | undefined;

/**
 * The key of each open `details` of the page, so that a redraw can open it again: its `data-open-key`, else the text
 * of its summary, with the number of earlier rows of the same key, so that two rows of one text stay apart.
 */
function detailsKeys(): Map<HTMLDetailsElement, string> {
  const seen = new Map<string, number>();
  const keys = new Map<HTMLDetailsElement, string>();
  for (const d of root.querySelectorAll("details")) {
    const base = d.dataset["openKey"] ?? d.querySelector(":scope > summary")?.textContent ?? "";
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    keys.set(d, `${base}\u0000${String(nth)}`);
  }
  return keys;
}

/** Draws the page again from the store, keeping focus, typed text, scroll and the open rows. */
async function redraw(): Promise<void> {
  const scrolls = [...root.querySelectorAll(SCROLLED)].map((x) => [x.scrollTop, x.scrollLeft]);
  // A refresh that starts while another one redraws sees that one's rows still closed, so it takes its keys too.
  const opened = new Set([
    ...(reopening ?? []),
    ...[...detailsKeys()].filter(([d]) => d.open).map(([, key]) => key),
  ]);
  reopening = opened;
  const mine = rendering + 1;
  const { hash } = location;
  const putBack = rememberPage(root);
  await route({ keepFocus: true });
  if (reopening === opened) {
    reopening = undefined;
  }
  // Overtaken by another page or a newer refresh: that one decides which rows are open.
  if (mine === rendering) {
    for (const [d, key] of detailsKeys()) {
      if (opened.has(key)) {
        d.open = true;
      }
    }
  }
  putBack();
  // The person moved on to another page meanwhile: places.ts says where that one opens.
  if (location.hash === hash) {
    root.querySelectorAll(SCROLLED).forEach((x, at) => {
      x.scrollTop = scrolls[at]?.[0] ?? 0;
      x.scrollLeft = scrolls[at]?.[1] ?? 0;
    });
  }
}

/** After a change of the workspace: reads it again and draws the page again. */
async function refresh(ids: readonly string[]): Promise<void> {
  try {
    await load();
  } catch (error) {
    if (error instanceof ReqSeqError && error.code === "workspace.not-found") {
      noWorkspace();
    }
    return;
  }
  setWorkspaceOpen(true);
  await redraw();
  reveal(root, ids);
  announce("The workspace changed. The page is up to date.");
}

const later = (ids: readonly string[]): void => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void refresh(ids), 300);
};

let generation: number | undefined;
let started = false;

async function start(): Promise<void> {
  try {
    await load();
  } catch (error) {
    if (error instanceof ReqSeqError && error.code === "workspace.not-found") {
      noWorkspace();
      return;
    }
    if (!stopped) {
      root.replaceChildren(messagePage("The workspace could not be read", errorBox(error)));
      root.setAttribute("aria-busy", "false");
    }
    return;
  }
  await route();
}

/** The page may miss changes (a lost stream, a refused command): it reads again on the next `workspace` event. */
let stale = false;

function onEvent(event: ServerEvent): void {
  switch (event.type) {
    case "workspace": {
      const changed = generation !== event.generation;
      // A newer workspace drops the notice of an older one, in every tab (SR-247 AK12).
      if (changed || event.notMarked !== undefined) {
        showNotMarked(event.notMarked, event.generation);
      }
      const first = generation === undefined;
      generation = event.generation;
      setGeneration(event.generation);
      if (first && !started) {
        started = true;
        void start();
      } else if (changed || stale || event.connected === true) {
        stale = false;
        later([]);
      }
      return;
    }
    case "change":
      later(event.elements);
      return;
    case "refused":
      refused();
      return;
    case "lost":
      stale = true;
      announce("The server of this page does not answer. The page shows what it read last.");
      return;
  }
}

const place = pagePlace();

/** The server refused the token: it is forgotten, so a reload does not send it again. */
function refused(): void {
  forgetToken(place);
  noToken();
}

function boot(): void {
  const token = takeToken(place);
  if (token === undefined) {
    noToken();
    return;
  }
  useToken(token);
  window.addEventListener(TOKEN_REFUSED, refused);
  // A command refused because another workspace was opened: the page reads again when the `workspace` event of
  // that workspace comes, not at once, which the server would refuse again.
  window.addEventListener(WORKSPACE_CHANGED, () => {
    stale = true;
  });
  window.addEventListener(REDRAW, () => void redraw());
  window.addEventListener(VIEW_CHANGED, () => {
    void (async () => {
      await load();
      await route({ keepFocus: true });
      root.querySelector<HTMLElement>("[data-view]")?.focus();
    })();
  });
  // The page opened a workspace and read it: its overview is drawn, or with `stay` the page of the address again.
  window.addEventListener(WORKSPACE_OPENED, (event) => {
    setWorkspaceOpen(true);
    const stay = event instanceof CustomEvent && (event.detail as { stay?: unknown } | null)?.stay === true;
    if (stay) {
      // Drawn anew, also when the opened workspace has the name of the one before.
      delete root.dataset["route"];
    }
    if (stay || parseHash(location.hash).hash === HOME) {
      void route();
    } else {
      location.hash = `#${HOME}`;
    }
  });
  window.addEventListener("hashchange", () => void route());
  listen(token, onEvent);
}

document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  // The skip link moves focus; it must not change the route.
  if (target?.closest(".skip") !== null && target !== null) {
    event.preventDefault();
    const main = document.getElementById("main");
    const focus =
      main !== null && getComputedStyle(main).display === "contents" ? main.querySelector("h1") : main;
    if (focus instanceof HTMLElement) {
      focus.tabIndex = -1;
      focus.focus();
    }
    return;
  }
  const menu = target?.closest("[data-menu]") ?? null;
  if (menu !== null || (target?.closest("[data-menu-close], .menu-backdrop") ?? null) !== null) {
    setMenu(root, menu !== null && root.querySelector(".app.menu-open") === null);
  }
});
document.addEventListener("keydown", (event) => {
  // A dialog over the menu takes its Escape itself.
  if (
    event.key === "Escape" &&
    document.querySelector("dialog[open]") === null &&
    root.querySelector(".app.menu-open") !== null
  ) {
    setMenu(root, false);
  }
});

boot();
