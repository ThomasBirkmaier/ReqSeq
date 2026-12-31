// The frame of every workspace page: the rail with the workspace, the view and the sections the areas add, the
// phone bar with its menu, and the main area. An area adds a rail section with `addRailSection`.
import { explain } from "./api.js";
import type { Child } from "./dom.js";
import { announce, h, icon } from "./dom.js";
import { rememberPage } from "./focus.js";
import { preference, setPreference } from "./preferences.js";
import { hasVariants, setView, store, variantName } from "./store.js";
import { namesOf, typesWith } from "./meaning.js";
import { hashOf, parseHash } from "./router.js";
import { leadingBack } from "./way-back.js";

/** A link of the rail: where it leads, the key of the page it marks as current, its name and its count. */
export interface RailLink {
  readonly href: string;
  readonly key: string;
  readonly name: string;
  readonly count?: number | undefined;
  /** The count means something is broken. */
  readonly warn?: boolean;
}

export interface RailSection {
  /** Sections stand in this order. */
  readonly order: number;
  /** What several areas add under the same key is one section. The stored folds name it, whatever its title is. */
  readonly key: string;
  readonly title: string;
  /** Names these links within their section. */
  readonly caption?: string;
  /** Folded until the person opens it; its heading then shows how many links it has. */
  readonly folded?: boolean;
  /** The links stand at the foot of the rail, which never scrolls away. */
  readonly foot?: boolean;
  /** Reads what `links` needs; every page with the rail awaits it first (`prepareRail`). */
  readonly prepare?: () => Promise<void>;
  readonly links: () => readonly RailLink[];
}

const sections: RailSection[] = [];

export function addRailSection(section: RailSection): void {
  sections.push(section);
  sections.sort((a, b) => a.order - b.order);
}

/** The load of the store and the view the rail shows. */
const stamp = (): string => `${String(store.epoch)}|${store.view}`;
/** The one the sections were read for last. */
let prepared: string | undefined;

/** Reads what the rail sections need, before a page with the rail is drawn. */
export async function prepareRail(): Promise<void> {
  const reading = stamp();
  await Promise.all(sections.map(async (section) => section.prepare?.()));
  prepared = reading;
}

export const railLink = (link: RailLink, current: string): HTMLAnchorElement =>
  h(
    "a",
    {
      href: link.href,
      class: `q${link.warn === true && link.count !== undefined && link.count > 0 ? " warn" : ""}`,
      "aria-current": current === link.key ? "page" : null,
    },
    h("span", { class: "qn" }, link.name),
    link.count === undefined ? null : h("b", { "data-num": `q:${link.key}` }, link.count),
  );

/** Raised on the window when the page shown is to be drawn again from the store, with the focus and the typed text. */
export const REDRAW = "reqseq:redraw";

/** Raised on the window when the person chose another view. */
export const VIEW_CHANGED = "reqseq:view-changed";

const viewPicker = (): Child => {
  if (!hasVariants() || store.variants.length === 0) {
    return null;
  }
  const select = h(
    "select",
    { "data-view": true, "aria-describedby": "view-help" },
    h("option", { value: "core", selected: store.view === "core" }, "Core"),
    store.variants.map((v) =>
      h("option", { value: v.id, selected: store.view === v.id }, v.title ?? v.shortId),
    ),
  );
  select.addEventListener("change", () => {
    setView(select.value);
    window.dispatchEvent(new Event(VIEW_CHANGED));
  });
  // Without hover (touch) the help is a line under the picker, else its title, so it covers nothing.
  const help = `Core is what all ${namesOf(store.mm, typesWith(store.mm, "variant"), "variants")} share.`;
  return h(
    "div",
    { class: "viewbox", title: help },
    h("label", { class: "viewpick" }, h("span", null, "View"), select),
    h("p", { class: "viewhelp", id: "view-help" }, help),
  );
};

/** ⌘K on macOS, Ctrl+K elsewhere: what opens the finder (`palette.ts`). */
const finderKey = (): { readonly text: string; readonly keys: string } =>
  navigator.platform.includes("Mac") ? { text: "⌘K", keys: "Meta+K" } : { text: "Ctrl+K", keys: "Control+K" };

/** The search field, which opens the finder, and the new element, whose page leads back to the one shown. */
const railFind = (current: string): HTMLElement => {
  const key = finderKey();
  return h(
    "div",
    { class: "rail-find" },
    h(
      "button",
      {
        type: "button",
        "data-find": true,
        "aria-haspopup": "dialog",
        "aria-keyshortcuts": key.keys,
        // The page of a search has no link of its own.
        "aria-current": current === "l:search" ? "page" : null,
      },
      icon.search(),
      h("span", null, "Search"),
      " ",
      h("kbd", null, key.text),
    ),
    h(
      "a",
      {
        href: newHref(),
        "aria-label": "New element",
        title: "New element",
      },
      icon.plus(),
    ),
  );
};

/** The sections the person folded or unfolded, one `<key>=folded` or `<key>=open` per line; a preference. */
const FOLDS = "rail.folds";
/** What earlier versions stored: the titles of all folded sections, one per line; every other section was open. */
const FOLDED_TITLES = "rail.folded";

const readFolds = (): Map<string, string> =>
  new Map(
    preference(FOLDS, "")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const at = line.lastIndexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
      }),
  );

/** Whether the person left `section` folded; one never folded or unfolded is as it starts. */
const isFolded = ({ key, title, startsFolded }: DrawnSection): boolean => {
  const own = readFolds().get(key);
  if (own !== undefined) {
    return own === "folded";
  }
  return preference(FOLDED_TITLES, undefined)?.split("\n").includes(title) ?? startsFolded;
};

const storeFolds = (changed: readonly DrawnSection[], folded: boolean): void => {
  const folds = readFolds();
  changed.forEach(({ key }) => folds.set(key, folded ? "folded" : "open"));
  setPreference(FOLDS, [...folds].map(([key, state]) => `${key}=${state}`).join("\n"));
};

/** Links of one section that belong together, under their caption when they have one. */
interface RailPart {
  readonly caption: string | undefined;
  readonly links: readonly RailLink[];
}

interface DrawnSection {
  readonly key: string;
  readonly title: string;
  readonly startsFolded: boolean;
  readonly parts: RailPart[];
}

/** The sections that have links, each with what all areas add under its key. */
const drawnSections = (): DrawnSection[] => {
  const byKey = new Map<string, DrawnSection>();
  for (const { key, title, caption, folded = false, foot = false, links: read } of sections) {
    const links = foot ? [] : read();
    if (links.length > 0) {
      const section = byKey.get(key) ?? { key, title, startsFolded: folded, parts: [] };
      section.parts.push({ caption, links });
      byKey.set(key, section);
    }
  }
  return [...byKey.values()];
};

/**
 * One rail section: its heading folds and unfolds its links. Folded, it keeps the link of the page shown, so the
 * rail still says where the person is.
 */
const railSection = (section: DrawnSection, at: number, current: string): Child => {
  const id = `rs-${String(at)}`;
  const folded = isFolded(section);
  return h(
    "div",
    { class: "rsec" },
    h(
      "h2",
      { class: "rs", id },
      h(
        "button",
        {
          type: "button",
          "aria-expanded": String(!folded),
          "aria-controls": `${id}-g`,
          "data-fold": section.key,
        },
        section.title,
        // Shown while the section is folded.
        section.startsFolded
          ? h("b", null, " ", String(section.parts.reduce((sum, part) => sum + part.links.length, 0)))
          : null,
      ),
    ),
    h(
      "div",
      { role: "group", id: `${id}-g`, class: folded ? "folded" : null, "aria-labelledby": id },
      section.parts.map(({ caption, links }, part) => {
        const drawn = links.map((link) => railLink(link, current));
        const captionId = `${id}-c${String(part)}`;
        return caption === undefined
          ? drawn
          : h(
              "div",
              { role: "group", "aria-labelledby": captionId },
              h("p", { class: "rcap", id: captionId }, caption),
              drawn,
            );
      }),
    ),
  );
};

/** Shows each of the sections `drawn` in `rail` folded or open, and names what the toggle does next. */
const showFolds = (rail: HTMLElement, drawn: readonly DrawnSection[]): void => {
  const folded = new Set(drawn.filter(isFolded).map((section) => section.key));
  let anyFolded = false;
  for (const button of rail.querySelectorAll<HTMLButtonElement>("button[data-fold]")) {
    const fold = folded.has(button.getAttribute("data-fold") ?? "");
    anyFolded ||= fold;
    button.setAttribute("aria-expanded", String(!fold));
    rail
      .querySelector(`#${CSS.escape(button.getAttribute("aria-controls") ?? "")}`)
      ?.classList.toggle("folded", fold);
  }
  const all = rail.querySelector<HTMLButtonElement>("button[data-fold-all]");
  all?.setAttribute("aria-label", anyFolded ? "Expand all" : "Collapse all");
  all?.setAttribute("data-mode", anyFolded ? "open" : "fold");
};

/** The rail; `current` is the key of the page shown. */
export function rail(current: string): HTMLElement {
  const drawn = drawnSections();
  const nav = h(
    "nav",
    { class: "rail", "aria-label": "Workspace" },
    h("button", { class: "btn sm menu-close", type: "button", "data-menu-close": true }, "Close menu"),
    h(
      "div",
      { class: "ws" },
      icon.logo(),
      h("span", { class: "wsn" }, store.workspaceName),
      h("button", { type: "button", class: "rail-all", "data-fold-all": true }, icon.fold()),
    ),
    viewPicker(),
    railFind(current),
    h(
      "div",
      { class: "rail-scroll" },
      drawn.map((section, at) => railSection(section, at, current)),
      store.view === "core"
        ? null
        : h("p", { class: "viewnote" }, `Verification shown for ${variantName(store.view)}.`),
    ),
    h(
      "div",
      { class: "rail-foot" },
      sections
        .filter((section) => section.foot === true)
        .flatMap((section) => section.links().map((link) => railLink(link, current))),
    ),
  );
  nav.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>(
      "button[data-fold], button[data-fold-all]",
    );
    if (button === null) {
      return;
    }
    const key = button.getAttribute("data-fold");
    if (key === null) {
      storeFolds(drawn, button.getAttribute("data-mode") === "fold");
    } else {
      storeFolds(
        drawn.filter((section) => section.key === key),
        button.getAttribute("aria-expanded") === "true",
      );
    }
    showFolds(nav, drawn);
  });
  showFolds(nav, drawn);
  return nav;
}

/**
 * The rail for the page of one element, which shows without waiting for the counts of the whole workspace: until they
 * are read, it is the rail as the page before had it.
 */
export function drawRail(root: Element, current: string): HTMLElement {
  if (prepared === stamp()) {
    return rail(current);
  }
  const before = (root.querySelector(".rail")?.cloneNode(true) ??
    h("nav", { class: "rail", "aria-label": "Workspace", "aria-busy": "true" })) as HTMLElement;
  void prepareRail().then(
    () => {
      if (before.isConnected && prepared === stamp()) {
        const putBack = rememberPage(before);
        const now = rail(current);
        before.replaceWith(now);
        putBack(now);
      }
    },
    // The rail stays as it was; the overview says why ReqSeq could not read it.
    () => undefined,
  );
  return before;
}

const newHref = (): string => leadingBack(hashOf("new"), parseHash(location.hash).hash);

/** The new element of the rail leads back to the page shown, also when that one changed beside the rail. */
export function leadNewBack(root: Element): void {
  root.querySelector(".rail-find a")?.setAttribute("href", newHref());
}

/** The phone bar: which workspace is open, and the menu. */
const mobileNav = (): HTMLElement =>
  h(
    "header",
    { class: "mobile-nav" },
    h("span", { class: "mn-ws" }, store.workspaceName),
    h(
      "button",
      {
        class: "iconbtn mn-b",
        type: "button",
        "data-menu": true,
        "aria-expanded": "false",
        "aria-label": "Menu",
      },
      icon.menu(),
    ),
  );

/**
 * A workspace page: the rail, whose page shown is `current`, or the one drawn for it, phone bar and `main`. `wide` gives the main area the room of the list and the panel;
 * `look` is a class of the page's own columns.
 */
export function frame(
  current: string | HTMLElement,
  main: Child,
  { wide = false, look = "" } = {},
): HTMLElement {
  return h(
    "div",
    { class: `app${wide ? " wide" : ""}${look === "" ? "" : ` ${look}`}` },
    mobileNav(),
    typeof current === "string" ? rail(current) : current,
    h("div", { class: "menu-backdrop", "aria-hidden": "true" }),
    h("main", { id: "main", tabindex: -1, class: "mainarea" }, main),
  );
}

/** The phone menu: the rail over the page; the page behind is inert until it closes. */
export function setMenu(root: Element, open: boolean): void {
  const app = root.querySelector(".app");
  if (app === null) {
    return;
  }
  app.classList.toggle("menu-open", open);
  const main = root.querySelector<HTMLElement>("#main");
  const bar = root.querySelector<HTMLElement>(".mobile-nav");
  if (main !== null) {
    main.inert = open;
  }
  if (bar !== null) {
    bar.inert = open;
  }
  const button = root.querySelector<HTMLElement>("[data-menu]");
  button?.setAttribute("aria-expanded", String(open));
  (open ? root.querySelector<HTMLElement>("[data-menu-close]") : button)?.focus();
}

/** What went wrong, in plain words, with ReqSeq's own text under "Details from ReqSeq". */
export function errorBox(error: unknown): HTMLElement {
  const x = explain(error);
  return h(
    "div",
    { class: "notice bad", role: "alert" },
    h("strong", null, x.what),
    " ",
    x.todo,
    h("details", null, h("summary", null, "Details from ReqSeq"), h("pre", null, x.detail)),
  );
}

/** The generation of the workspace the shown notice of `showNotMarked` concerns. */
let notMarkedGeneration = 0;

/**
 * Shows, until it is closed, the reason the server gave for not marking the workspace of `generation` as opened
 * (SR-247 AK12), as the server's error output words it. Outside the page's root, so a redraw keeps it. Another
 * opening replaces it: with its reason, or without one removes it; a notice of a newer generation stays.
 */
export function showNotMarked(reason: string | undefined, generation: number): void {
  // The event of a switch may come after its answer: without a reason it removes only an older notice.
  if (generation < notMarkedGeneration || (reason === undefined && generation === notMarkedGeneration)) {
    return;
  }
  notMarkedGeneration = generation;
  document.getElementById("not-marked")?.remove();
  if (reason === undefined) {
    return;
  }
  const box = h(
    "div",
    { id: "not-marked", class: "notice bad not-marked", role: "status" },
    h("strong", null, "The workspace was not marked as opened:"),
    " ",
    reason,
    " ",
  );
  const close = h("button", { type: "button", class: "btn sm" }, "Close");
  close.addEventListener("click", () => {
    box.remove();
  });
  box.append(close);
  document.body.append(box);
  announce(`The workspace was not marked as opened: ${reason}`);
}

/** A page of its own for a message: no workspace, no token, an error. */
export function messagePage(title: string, ...body: Child[]): HTMLElement {
  return h(
    "main",
    { id: "main", class: "nows", tabindex: -1 },
    h("div", { class: "nows-card" }, h("h1", null, title), body),
  );
}
