// The frame of every workspace page: the rail with the workspace, the view and the sections the areas add, the
// phone bar with its menu, and the main area. An area adds a rail section with `addRailSection`.
import { explain } from "./api.js";
import type { Child } from "./dom.js";
import { announce, h, icon } from "./dom.js";
import { preference, setPreference } from "./preferences.js";
import { hasVariants, setView, store, variantName } from "./store.js";
import { namesOf, typesWith } from "./meaning.js";
import { hashOf, parseHash } from "./router.js";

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
  /** What several areas add under the same title is one section. */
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

/** Reads what the rail sections need, before a page with the rail is drawn. */
export async function prepareRail(): Promise<void> {
  await Promise.all(sections.map(async (section) => section.prepare?.()));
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
  // The help shows as a label under the picker while the pointer is on it or it has focus.
  return h(
    "div",
    { class: "viewbox" },
    h("label", { class: "viewpick" }, h("span", null, "View"), select),
    h(
      "p",
      { class: "viewhelp", id: "view-help" },
      `Core is what all ${namesOf(store.mm, typesWith(store.mm, "variant"), "variants")} share.`,
    ),
  );
};

/** ⌘K on macOS, Ctrl+K elsewhere: what opens the finder (`palette.ts`). */
const finderKey = (): { readonly text: string; readonly keys: string } =>
  navigator.platform.includes("Mac") ? { text: "⌘K", keys: "Meta+K" } : { text: "Ctrl+K", keys: "Control+K" };

/** The search field, which opens the finder, and the new element, whose form leads back to the page shown. */
const railFind = (): HTMLElement => {
  const key = finderKey();
  return h(
    "div",
    { class: "rail-find" },
    h(
      "button",
      { type: "button", "data-find": true, "aria-haspopup": "dialog", "aria-keyshortcuts": key.keys },
      icon.search(),
      h("span", null, "Search"),
      " ",
      h("kbd", null, key.text),
    ),
    h(
      "a",
      {
        href: `${hashOf("new")}?from=${encodeURIComponent(parseHash(location.hash).hash)}`,
        "aria-label": "New element",
        title: "New element",
      },
      icon.plus(),
    ),
  );
};

/** The titles of the folded rail sections, one per line; a preference, so a fold lasts across pages. */
const FOLDED = "rail.folded";

/** The folded sections: what the person folded, or before the first fold the sections that start folded. */
const foldedSections = (): Set<string> =>
  new Set(
    preference(
      FOLDED,
      sections
        .filter((section) => section.folded === true)
        .map((section) => section.title)
        .join("\n"),
    )
      .split("\n")
      .filter((t) => t !== ""),
  );

/** Links of one section that belong together, under their caption when they have one. */
interface RailPart {
  readonly caption: string | undefined;
  readonly links: readonly RailLink[];
}

interface DrawnSection {
  readonly title: string;
  readonly counted: boolean;
  readonly parts: RailPart[];
}

/** The sections that have links, each with what all areas add under its title. */
const drawnSections = (): DrawnSection[] => {
  const byTitle = new Map<string, DrawnSection>();
  for (const { title, caption, folded = false, foot = false, links: read } of sections) {
    const links = foot ? [] : read();
    if (links.length > 0) {
      const section = byTitle.get(title) ?? { title, counted: folded, parts: [] };
      section.parts.push({ caption, links });
      byTitle.set(title, section);
    }
  }
  return [...byTitle.values()];
};

/**
 * One rail section: its heading folds and unfolds its links. Folded, it keeps the link of the page shown, so the
 * rail still says where the person is.
 */
const railSection = (section: DrawnSection, at: number, current: string, folded: boolean): Child => {
  const id = `rs-${String(at)}`;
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
          "data-fold": section.title,
        },
        section.title,
        // Shown while the section is folded.
        section.counted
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

/** Shows each section of `rail` folded as `folded` says, and names what the toggle does next. */
const showFolds = (rail: HTMLElement, folded: ReadonlySet<string>): void => {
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
  const folded = foldedSections();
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
    railFind(),
    h(
      "div",
      { class: "rail-scroll" },
      drawn.map((section, at) => railSection(section, at, current, folded.has(section.title))),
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
    const now = foldedSections();
    const title = button.getAttribute("data-fold");
    if (title !== null) {
      if (now.has(title)) {
        now.delete(title);
      } else {
        now.add(title);
      }
    } else if (button.getAttribute("data-mode") === "fold") {
      drawn.forEach((section) => now.add(section.title));
    } else {
      now.clear();
    }
    setPreference(FOLDED, [...now].join("\n"));
    showFolds(nav, now);
  });
  showFolds(nav, folded);
  return nav;
}

/** The phone bar: which workspace is open, and the menu. */
const mobileNav = (): HTMLElement =>
  h(
    "div",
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

/** A workspace page: rail, phone bar and `main`. `wide` gives the main area the room of the list and the panel. */
export function frame(current: string, main: Child, { wide = false } = {}): HTMLElement {
  return h(
    "div",
    { class: `app${wide ? " wide" : ""}` },
    mobileNav(),
    rail(current),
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
