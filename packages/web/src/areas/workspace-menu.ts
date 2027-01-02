// The foot of the rail: the name of the open workspace, and above it the menu that a click on it opens, with the
// recent workspaces to switch to and the pages about the workspace and ReqSeq. The finder lists the same pages
// (`MENU_PAGES`).
import "../css/workspace-menu.css";
import type { OutputOf } from "../api.js";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import { h, icon, s } from "../dom.js";
import { rememberPage } from "../focus.js";
import { errorBox, setRailFoot } from "../layout.js";
import { mayLeave } from "../leaving.js";
import { closePopover, popover } from "../popover.js";
import { hashOf } from "../router.js";
import { opensOutside } from "../shell.js";
import { store } from "../store.js";
import { onPress } from "./workspace-parts.js";
import { WORKSPACE_OPENED, folderOf, openAt, recentList } from "./workspace.js";

type Info = OutputOf<"tool.info">;
type Recent = OutputOf<"workspace.recent">["workspaces"][number];

/** The line of each entry, in a box of 16 by 16. */
const SIGNS = {
  "w-open":
    "M1.8 12.2V4.3a1 1 0 0 1 1-1h3l1.5 1.8h5.9a1 1 0 0 1 1 1v6.1a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1zM8 7.3v3.8M6.1 9.2h3.8",
  "w-settings":
    "M2 5h6.2M11.8 5H14M2 11h2.2M7.8 11H14M11.8 5a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0zM7.8 11a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z",
  "w-export": "M8 9.8V2.2M5 5l3-2.9L11 5M2.5 9.5v3a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3",
  "w-import": "M8 2.2v7.6M5 7l3 2.9L11 7M2.5 9.5v3a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3",
  docs: "M8 4.2C6.8 3.2 5 2.8 2.2 2.9v9.4c2.8-.1 4.6.3 5.8 1.3 1.2-1 3-1.4 5.8-1.3V2.9C11 2.8 9.2 3.2 8 4.2zM8 4.2v9.4",
  about: "M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0zM8 7.4v3.4M8 5.2v.1",
  outside: "M6 3.5H3.5v9h9V10M9 2.5h4.5V7M13.3 2.7 7.5 8.5",
  up: "M4.8 9.8 8 6.6l3.2 3.2",
} as const;

const sign = (key: keyof typeof SIGNS, look: string | null = null): SVGElement =>
  s("svg", { class: look, viewBox: "0 0 16 16", "aria-hidden": "true" }, s("path", { d: SIGNS[key] }));

interface MenuPage {
  /** The key of the page, as the rail marks it. */
  readonly key: "w-open" | "w-settings" | "w-export" | "w-import";
  /** Its name in the finder, and in the menu unless `entry` says more. */
  readonly name: string;
  readonly entry?: string;
  readonly href: string;
}

const WORKSPACES: MenuPage = {
  key: "w-open",
  name: "Workspaces: open or create",
  entry: "Open or create workspace…",
  href: hashOf("w", "open"),
};
const PAGES: readonly MenuPage[] = [
  { key: "w-settings", name: "Settings", href: hashOf("w", "settings") },
  { key: "w-export", name: "Export", href: hashOf("w", "export") },
  { key: "w-import", name: "Import", href: hashOf("w", "import") },
];
/** The pages the menu leads to. */
export const MENU_PAGES: readonly MenuPage[] = [...PAGES, WORKSPACES];

/** How many other workspaces the menu offers at most; the page of all workspaces has the rest. */
const MOST = 5;

/** What the menu was read as last, so that it opens complete and only then reads again. */
let known: { readonly info: Info; readonly others: readonly Recent[] } | undefined;
/** The load of the store it was read ahead for last. */
let readFor = -1;
/** While another workspace is being opened. */
let isSwitching = false;
/** Why the last switch failed, while the menu that says so is open. */
let trouble: unknown;

/** What is known of the workspace shown; another tab may have opened another one meanwhile. */
const knownNow = (): typeof known => (known?.info.workspace.name === store.workspaceName ? known : undefined);

const KEY = "workspace-menu";
const PLACE = "rail";

// The page shows another workspace: the menu closes, and what it showed is no longer so.
window.addEventListener(WORKSPACE_OPENED, () => {
  closePopover();
  known = undefined;
});

/**
 * Reads what the menu shows. Once it is open, a list that holds the open workspace under another path is put right,
 * as the page of all workspaces does; reading ahead writes nothing.
 */
async function readMenu(isOpened: boolean): Promise<NonNullable<typeof known>> {
  const info = await call("tool.info");
  // The list is a file of its own, which may not be readable; the menu then offers no workspace to switch to.
  const recent = await (isOpened
    ? recentList(info.workspace)
    : call("workspace.recent").catch(() => undefined));
  const others = (recent?.workspaces ?? []).filter((w) => w.exists && w.root !== info.workspace.path);
  return { info, others: others.slice(0, MOST) };
}

const nameOf = (w: Recent): string => w.name ?? folderOf(w.root);

/**
 * Opens the workspace at `root` instead of the one shown. Where that fails, the page stays as it is, with what was
 * typed on it, and the menu says why: in `out`, in the menu that was drawn instead of it meanwhile, or opened again
 * when the person closed it.
 */
async function switchTo(root: string, out: HTMLElement): Promise<void> {
  if (isSwitching) {
    return;
  }
  isSwitching = true;
  trouble = undefined;
  try {
    const leave = await mayLeave();
    if (leave !== undefined) {
      await openAt(root, leave);
    }
  } catch (error) {
    trouble = error;
    const shown = out.isConnected ? out : document.querySelector(".rail-foot .wm-out");
    if (shown === null) {
      document.querySelector<HTMLElement>(`[data-ctl="${KEY}"][aria-expanded="false"]`)?.click();
    } else {
      shown.replaceChildren(errorBox(error));
    }
  } finally {
    isSwitching = false;
  }
}

/** The other workspaces, each opened by a click, whose failure goes to `out`; two of one name show their folder. */
function othersOf(others: readonly Recent[], openName: string, out: HTMLElement): Child {
  if (others.length === 0) {
    return null;
  }
  const names = [openName, ...others.map(nameOf)];
  return [
    h("p", { class: "wm-cap", id: "wm-switch" }, "Switch to"),
    h(
      "div",
      { class: "wm-others", role: "group", "aria-labelledby": "wm-switch" },
      others.map((w) => {
        const name = nameOf(w);
        const entry = h(
          "button",
          { type: "button", class: "wm-i", title: w.root, "data-value": w.root },
          h("span", null, name),
          names.filter((x) => x === name).length > 1 ? h("small", null, w.root) : null,
        );
        onPress(entry, out, async () => {
          await switchTo(w.root, out);
          return null;
        });
        return entry;
      }),
    ),
  ];
}

const pageLink = ({ key, name, entry, href }: MenuPage, current: string): HTMLElement =>
  h(
    "a",
    { class: "wm-i", href, "aria-current": current === key ? "page" : null },
    sign(key),
    h("span", null, entry ?? name),
  );

function menuOf(current: string): Child {
  const shown = knownNow();
  const info = shown?.info;
  const online = h(
    "a",
    { class: "wm-i", href: info?.documentation.online, target: "_blank", rel: "noopener noreferrer" },
    sign("docs"),
    h("span", null, "Documentation"),
    sign("outside", "wm-end"),
  );
  opensOutside(online);
  // Also without another workspace: the one that failed to open may be gone from the list.
  const out = h(
    "div",
    { class: "wm-out", "aria-live": "polite" },
    trouble === undefined ? null : errorBox(trouble),
  );
  return [
    info === undefined ? null : h("p", { class: "wm-path", title: info.workspace.path }, info.workspace.path),
    othersOf(shown?.others ?? [], store.workspaceName, out),
    out,
    pageLink(WORKSPACES, current),
    h("hr"),
    PAGES.map((page) => pageLink(page, current)),
    h("hr"),
    info === undefined ? null : online,
    h(
      "a",
      { class: "wm-i", href: hashOf("w", "settings", "about") },
      sign("about"),
      h("span", null, "About ReqSeq"),
      info === undefined ? null : h("small", null, info.versions.cli),
    ),
  ];
}

/** Reads the menu again; a failed read leaves what is known, and so does one that another load overtook. */
async function renew(isOpened: boolean): Promise<void> {
  const epoch = store.epoch;
  const read = await readMenu(isOpened).catch(() => undefined);
  if (read !== undefined && epoch === store.epoch) {
    known = read;
  }
}

/** The menu, which is drawn again once it was read, where that shows something else. */
function drawMenu(current: string): HTMLElement {
  const body = h("div", { class: "wm" }, menuOf(current));
  const drawn = JSON.stringify(knownNow());
  void renew(true).then(() => {
    if (body.isConnected && !isSwitching && JSON.stringify(knownNow()) !== drawn) {
      const putBack = rememberPage(body);
      body.replaceChildren(...h("div", null, menuOf(current)).childNodes);
      putBack();
    }
  });
  return body;
}

setRailFoot((current) => {
  // Read ahead once per load, so that the first click already shows everything.
  if (readFor !== store.epoch) {
    readFor = store.epoch;
    void renew(false);
  }
  const host = popover({
    key: KEY,
    place: PLACE,
    name: "Workspace and ReqSeq",
    rises: true,
    label: [
      icon.logo(),
      h("span", { class: "wsn", title: store.workspaceName }, store.workspaceName),
      sign("up", "wm-up"),
    ],
    content: () => drawMenu(current),
    onClose: () => {
      trouble = undefined;
    },
  });
  // The page shown stands in the menu, which is closed.
  if (MENU_PAGES.some((page) => page.key === current)) {
    host.querySelector("button")?.setAttribute("aria-current", "page");
  }
  // A page of ReqSeq takes the place of the menu, also the one shown, whose link changes no address. The link stays
  // in the document until the browser has followed it. While the page asks whether to leave it, the menu waits.
  host.addEventListener("click", (event) => {
    if (
      !event.defaultPrevented &&
      event.target instanceof Element &&
      event.target.closest('a[href^="#"]') !== null
    ) {
      setTimeout(() => {
        closePopover(host.contains(document.activeElement));
      });
    }
  });
  return host;
});
