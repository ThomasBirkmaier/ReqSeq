// The workspace area: open, create and switch workspaces (`#/w/open`), the problems ReqSeq finds in the workspace
// (`#/w/problems` and the queue `problems`), exports into the repositories (`#/w/export`), the ReqIF import
// (`#/w/import`) and the settings (`#/w/settings`, settings.ts). Every result is what a catalog command answers; the page writes
// no file and reads none itself.
import "../css/workspace.css";
import type { InputOf, OutputOf } from "../api.js";
import { ReqSeqError, call, openWorkspace } from "../api.js";
import { dateTimeText } from "../dates.js";
import type { Child } from "../dom.js";
import { announce, h, icon } from "../dom.js";
import { addRailSection, errorBox, frame, prepareRail, railLink, showNotMarked } from "../layout.js";
import { unfold } from "../focus.js";
import { addQueue } from "../queues.js";
import type { QueueRow } from "../queues.js";
import type { Route } from "../router.js";
import { addPlace } from "../element-tabs.js";
import { addRoute, fromOf, hashOf, isCurrent } from "../router.js";
import { el, load, loadAfterWrite, refOf, store } from "../store.js";
import { absoluteFolder, choosePath, inShell, pathField, prefixOf } from "../shell.js";
import { mappingFields } from "../reqif-editor.js";
import type { Mapping } from "../reqif-mapping.js";
import { problemList as groupedProblems } from "./problems.js";
import { datatypeNote, emptyMapping, withChoices, withOmitOthers } from "../reqif-mapping.js";
import { refreshSettings, settingsPage, settingsTitle } from "./settings.js";
import { createdResult, setCreated } from "./start.js";
import { unreadCount, unreadLinks, unreadResults } from "./unread-results.js";
import { checkWorkspace, checkedNow } from "../workspace-check.js";
import type { Problem } from "./workspace-parts.js";
import { PIN_FINDINGS, button, onPress, path, problemList, result } from "./workspace-parts.js";
import { leadingBack } from "../way-back.js";

const AREA = "w";
/** The page to open or create a workspace; the only page while the server has none open. */
export const WORKSPACES = "/w/open";
/** Raised on the window when this page opened a workspace and the store has read it. */
export const WORKSPACE_OPENED = "reqseq:workspace-opened";

// ---------------------------------------------------------------------------------------------------------------
// Shared pieces

let open = true;
/** Whether the server has a workspace open; `main.ts` sets it when a read says none is open. */
export const isWorkspaceOpen = (): boolean => open;
export function setWorkspaceOpen(value: boolean): void {
  open = value;
}
/** Whether a workspace is open and the store has read it. */
const isOpen = (): boolean => open && store.epoch > 0;

const head = (title: string, sub: string): HTMLElement =>
  h("div", { class: "lh" }, h("h1", { id: "list-h" }, title), sub === "" ? null : h("p", null, sub));

/** A page of this area under its `top`: in the frame when a workspace is open, else on its own. */
const pageWith = (key: string, top: HTMLElement, ...body: Child[]): HTMLElement => {
  const content = h(
    "section",
    { class: "wpage", "aria-labelledby": "list-h", "data-ws": store.workspaceName },
    top,
    h("div", { class: "wbody" }, body),
  );
  return isOpen()
    ? frame(key, content, { wide: true })
    : h("main", { id: "main", tabindex: -1, class: "wsolo" }, content);
};

const page = (key: string, title: string, sub: string, ...body: Child[]): HTMLElement =>
  pageWith(key, head(title, sub), ...body);

let cards = 0;

/** A part of a page, named by its heading. */
const card = (title: string, ...body: Child[]): HTMLElement => {
  cards += 1;
  const id = `wc-${String(cards)}`;
  return h("section", { class: "wcard", "aria-labelledby": id }, h("h2", { id }, title), body);
};

const textField = (
  label: string,
  name: string,
  value = "",
  help?: string,
): { readonly box: HTMLElement; readonly input: HTMLInputElement } => {
  const id = `f-${name}`;
  const input = h("input", {
    id,
    name,
    type: "text",
    value,
    autocomplete: "off",
    "aria-describedby": help === undefined ? null : `${id}-help`,
  });
  return {
    input,
    box: h(
      "div",
      { class: "fld" },
      h("label", { for: id }, label),
      input,
      help === undefined ? null : h("p", { class: "fhelp", id: `${id}-help` }, help),
    ),
  };
};

/** A link to the element of `id` where the store has it, else its IDs as text. */
const elementLink = (
  id: string | undefined,
  fallback: {
    readonly identifier?: string | undefined;
    readonly shortId?: string | undefined;
    readonly title?: string | undefined;
  },
  from: string,
): Child => {
  const e = el(id);
  const label = [e?.identifier ?? fallback.identifier, e?.title ?? fallback.title]
    .filter((x) => x !== undefined)
    .join(" ");
  if (e === undefined) {
    return label === "" ? (fallback.shortId ?? null) : label;
  }
  return h(
    "a",
    { href: leadingBack(hashOf("e", refOf(e)), fromOf(AREA, from)) },
    label === "" ? e.shortId : label,
  );
};

// ---------------------------------------------------------------------------------------------------------------
// Problems: what workspace.check finds, read once per load of the store (workspace-check.ts)

const check = (): Promise<OutputOf<"workspace.check"> | undefined> =>
  isOpen() ? checkWorkspace() : Promise.resolve(undefined);
const problemsNow = (): readonly Problem[] => checkedNow()?.problems ?? [];
const brokenCount = (): number => problemsNow().filter((p) => p.severity !== "info").length;

addQueue({
  key: "problems",
  title: () => "Errors to fix",
  sub: () => "Elements ReqSeq reports an error for. The page Problems lists every problem of the workspace.",
  warn: true,
  settledBy: "edit",
  groups: () => {
    const by = new Map<string, Problem[]>();
    for (const p of problemsNow()) {
      if (p.severity === "error" && p.elementId !== undefined) {
        by.set(p.elementId, [...(by.get(p.elementId) ?? []), p]);
      }
    }
    const rows: QueueRow[] = [...by].map(([id, problems]) => {
      const first = problems[0];
      return {
        id,
        ...(first?.elementShortId === undefined
          ? {}
          : {
              fallback: {
                shortId: first.elementShortId,
                ...(first.elementIdentifier === undefined ? {} : { identifier: first.elementIdentifier }),
                ...(first.elementTitle === undefined ? {} : { title: first.elementTitle }),
              },
            }),
        meta: problems.map((p) => p.message).join("; "),
        problems,
      };
    });
    return [{ title: null, rows }];
  },
});

/** Rows a group shows at most; the rest is counted. */
const SHOWN = 500;

function problemsPage(out: OutputOf<"workspace.check">): HTMLElement {
  return page(
    "w-problems",
    "Problems",
    "What ReqSeq finds when it checks the workspace: errors, warnings and info.",
    result(out.answer),
    out.problems.length === 0
      ? h("div", { class: "empty" }, h("strong", null, "ReqSeq finds no problem."))
      : groupedProblems(out.problems, {
          from: [AREA, "problems"],
          places: true,
          pinned: PIN_FINDINGS,
          // "Pin ReqSeq version" as the next step of a finding on the pinned ReqSeq version (SR-255 AK2, AK3).
          pinStep: (out.next ?? []).some((step) => step.command === "workspace.pinVersion"),
        }),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Test results to read in

const resultsPage = (): HTMLElement =>
  page(
    "w-results",
    "New test results",
    unreadCount() === 0
      ? "No test results wait to be read in."
      : "Results of your tests that name a requirement and do not count for it yet.",
    unreadResults(),
  );

// ---------------------------------------------------------------------------------------------------------------
// Workspaces: open, switch and create

/**
 * What `workspace.not-found` says of a folder: the folders one level below that hold a workspace, or else, where
 * a workspace can be created in it, the step to do so.
 */
interface NotFound {
  readonly below?: readonly string[];
  readonly next?: readonly unknown[];
}

/**
 * Opens the workspace at `root`, reads it and lets the page draw its overview; `leave` gives up what the page holds
 * once the workspace is open.
 */
export async function openAt(root: string, leave?: () => void): Promise<void> {
  let opened;
  try {
    opened = await openWorkspace(root);
  } catch (error) {
    if (error instanceof ReqSeqError && error.code === "workspace.not-found") {
      throw new ReqSeqError(
        error.status,
        {
          code: "ui.no-workspace-here",
          message: error.message,
          details: { ...(error.details as NotFound), path: root },
        },
        "open",
      );
    }
    throw error;
  }
  leave?.();
  showNotMarked(opened.notMarked, opened.generation);
  await load();
  window.dispatchEvent(new CustomEvent(WORKSPACE_OPENED));
}

/**
 * The form of a ReqSeq version that a new workspace pins (SR-255 AK1), as core's `PINNED_VERSION_PATTERN`: three
 * numbers, each `0` or up to five digits without a leading `0`. The page imports nothing of core but its types.
 */
const PINNABLE = /^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$/;

/** The folder a path ends with, as the name of a workspace whose file names none. */
export const folderOf = (root: string): string => root.split(/[\\/]/).findLast((part) => part !== "") ?? root;

/**
 * What the page says after `workspace.forget`: in one line what it took off, by the `names` of the list, and the
 * paths it kept. `exists` says that there is a folder left to speak of.
 */
function forgotten(
  output: OutputOf<"workspace.forget">,
  names: ReadonlyMap<string, string>,
  exists: boolean,
): HTMLElement {
  const paths = (label: string, roots: readonly string[]): Child =>
    roots.length === 0
      ? null
      : h(
          "p",
          null,
          label,
          " ",
          roots.map((root) => [path(root), " "]),
        );
  const removed = output.removed.map((root) => names.get(root) ?? folderOf(root));
  return h(
    "div",
    { class: "wquiet", role: "status" },
    removed.length === 0
      ? null
      : h(
          "p",
          null,
          `Removed ${removed.join(", ")} from the list.`,
          exists ? " The folder stays as it is." : null,
        ),
    paths("Not in the list:", output.notInList),
    paths("Kept, because they could not be checked:", output.notChecked),
    removed.length + output.notInList.length + output.notChecked.length > 0
      ? null
      : h("p", null, "Nothing to remove: every workspace in the list was found."),
  );
}

/** The workspace open now, as `tool.info` names it. */
interface OpenNow {
  readonly path: string;
  readonly name: string;
}

/**
 * The list of recent workspaces, undefined when it cannot be read. It holds one entry per folder, under the path it
 * was marked by last: where that is not the path of the open workspace `now` (a symbolic link, another case on
 * Windows), ReqSeq marks it again, so that the page finds its entry.
 */
export async function recentList(
  now: OpenNow | undefined,
): Promise<OutputOf<"workspace.recent"> | undefined> {
  const read = (): Promise<OutputOf<"workspace.recent"> | undefined> =>
    call("workspace.recent").catch(() => undefined);
  const recent = await read();
  if (now === undefined || recent === undefined || recent.workspaces.some((w) => w.root === now.path)) {
    return recent;
  }
  try {
    await call("workspace.markOpened");
  } catch {
    return recent;
  }
  return (await read()) ?? recent;
}

/**
 * The card "Recently opened" (SR-131, SR-256): each workspace by its name, opened by a click on it. The one open now
 * stands first and says so; every other one has "Remove", and "Remove not found (n)" in the head while n ≥ 1 asks
 * `workspace.forget` for all whose workspace file is missing, as the command checks them, not for the paths shown.
 * No confirmation: opening a workspace again adds it back. After a removal the card reads the list again. An empty
 * list shows no card; `drawn` hears after each drawing whether there is one.
 */
function recentWorkspaces(
  first: OutputOf<"workspace.recent"> | undefined,
  now: OpenNow | undefined,
  out: HTMLElement,
  drawn: (shown: boolean) => void,
): HTMLElement {
  cards += 1;
  const id = `wc-${String(cards)}`;
  const heading = h("h2", { id, tabindex: "-1" }, "Recently opened");
  const actions = h("div", { class: "wcard-actions" });
  const body = h("div", { class: "recent-body" });
  const box = h(
    "section",
    { class: "wcard", "aria-labelledby": id },
    h("div", { class: "wcard-head" }, heading, actions),
    body,
  );
  let names: ReadonlyMap<string, string> = new Map();

  const forget = async (input: InputOf<"workspace.forget">, exists: boolean): Promise<HTMLElement> => {
    const before = names;
    const output = await call("workspace.forget", input);
    // The list as it stands now; if it cannot be read, the card keeps what it showed and says so.
    const again = await recentList(now);
    if (again !== undefined) {
      draw(again);
    }
    const shown = forgotten(output, before, exists);
    if (!box.hasAttribute("hidden")) {
      heading.focus();
    }
    if (again === undefined) {
      shown.append(h("p", null, "The list could not be read again; reload the page to see it."));
    }
    return shown;
  };

  /** What a row says: the name, then the path and when it was opened. */
  const words = (name: string, root: string, when: string | null): readonly Child[] => [
    h("span", { class: "rn" }, name),
    h("span", { class: "rd" }, path(root), when === null ? null : [" ", h("span", null, when)]),
  ];

  const row = (w: OutputOf<"workspace.recent">["workspaces"][number]): HTMLElement => {
    const name = w.name ?? folderOf(w.root);
    const remove = button("Remove", false);
    remove.classList.add("sm");
    remove.setAttribute("aria-label", `Remove ${w.root} from the list`);
    onPress(remove, out, () => forget({ roots: [w.root] }, w.exists));
    if (!w.exists) {
      return h(
        "li",
        null,
        h("span", { class: "rw gone" }, words(name, w.root, "Not found at this place")),
        remove,
      );
    }
    const open = h(
      "button",
      { type: "button", class: "rw" },
      words(name, w.root, `Opened ${dateTimeText(w.opened)}`),
    );
    onPress(open, out, async () => {
      await openAt(w.root);
      return null;
    });
    return h("li", null, open, remove);
  };

  const draw = (recent: OutputOf<"workspace.recent"> | undefined): void => {
    const others = (recent?.workspaces ?? []).filter((w) => w.root !== now?.path);
    names = new Map(others.map((w) => [w.root, w.name ?? folderOf(w.root)]));
    const missing = others.filter((w) => !w.exists).length;
    const bulk = missing === 0 ? null : button(`Remove not found (${String(missing)})`, false);
    if (bulk !== null) {
      bulk.classList.add("sm");
      onPress(bulk, out, () => forget({ missing: true }, false));
    }
    actions.replaceChildren(...(bulk === null ? [] : [bulk]));
    body.replaceChildren(
      h(
        "ul",
        { class: "recent" },
        now === undefined
          ? null
          : h(
              "li",
              { "aria-current": "true" },
              h("span", { class: "rw" }, words(now.name, now.path, null)),
              h("span", { class: "ropen" }, "Open now"),
            ),
        others.map(row),
      ),
    );
    box.hidden = now === undefined && others.length === 0;
    drawn(!box.hidden);
  };

  draw(first);
  return box;
}

/** A box to tick with its label, and what it does where the label does not say it. */
const tick = (
  id: string,
  label: string,
  checked: boolean,
  ...help: Child[]
): {
  readonly box: Child;
  readonly input: HTMLInputElement;
} => {
  const input = h("input", {
    type: "checkbox",
    id,
    checked,
    "aria-describedby": help.length === 0 ? null : `${id}-help`,
  });
  return {
    input,
    box: [
      h("div", { class: "fld check" }, input, h("label", { for: id }, label)),
      help.length === 0 ? null : h("p", { class: "fhelp", id: `${id}-help` }, help),
    ],
  };
};

/** The ReqSeq version a new workspace pins (SR-255 AK1); nothing for a version that cannot be pinned. */
const pins = (running: string | undefined): Child =>
  running === undefined
    ? h("p", { class: "fhelp" }, "The workspace pins the ReqSeq version that runs now.")
    : PINNABLE.test(running)
      ? h(
          "p",
          { class: "fhelp" },
          "The workspace pins ReqSeq ",
          h("b", null, running),
          ", the ReqSeq version that runs now.",
        )
      : null;

/**
 * The name the page proposes for a workspace in the folder `typed`: the folder's, or for a folder `spec` the one of
 * the project it is in, as words.
 */
function nameFor(typed: string): string {
  const parts = typed.split(/[\\/]/).filter((part) => !["", "~"].includes(part) && !/^[A-Za-z]:$/.test(part));
  const own = parts.at(-1)?.toLowerCase() === "spec" ? (parts.at(-2) ?? parts.at(-1)) : parts.at(-1);
  const words = (own ?? "").replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What the page says when a folder is not what the person took it for, with the buttons that lead on. */
const offer = (says: Child, ...buttons: readonly HTMLButtonElement[]): HTMLElement =>
  h(
    "div",
    { class: "notice wok", role: "status" },
    h("p", null, says),
    h("div", { class: "wacts" }, buttons),
  );

/** A button of an offer that opens the workspace at `root`; an error shows below the offer. */
function openOffer(text: string, root: string): HTMLButtonElement {
  const control = button(text);
  const failed = h("div", { "aria-live": "polite" });
  onPress(control, failed, async () => {
    control.closest(".notice")?.after(failed);
    await openAt(root);
    return null;
  });
  return control;
}

/** The way on from a `folder` without a workspace, or undefined where the error says all there is to say. */
function wayOn(error: unknown, folder: string, create: (folder: string) => void): HTMLElement | undefined {
  if (!(error instanceof ReqSeqError) || error.code !== "ui.no-workspace-here") {
    return undefined;
  }
  const { below = [], next = [] } = error.details as NotFound;
  const name = h("b", null, folderOf(folder));
  if (below.length > 0) {
    const { sep } = prefixOf(folder);
    return offer(
      below.length === 1
        ? ["The workspace of ", name, " is in its folder ", h("b", null, below[0]), "."]
        : [name, " holds more than one workspace, each in a folder of its own."],
      ...below.map((each) => openOffer(`Open ${each}`, `${folder.replace(/[\\/]+$/, "")}${sep}${each}`)),
    );
  }
  if (next.length === 0) {
    return undefined;
  }
  const there = button("Create one there");
  there.addEventListener("click", () => {
    create(folder);
  });
  return offer(["There is no workspace in ", name, " yet."], there);
}

/** Whether `workspace.init` refused because the folder is a workspace already. */
const isWorkspaceAlready = (error: unknown): boolean =>
  error instanceof ReqSeqError &&
  error.code === "file.changed-on-disk" &&
  (error.details as { readonly file?: unknown } | undefined)?.file === "reqseq-workspace.yaml";

/** A step of the page, as the person chose it: its card, and what puts the cursor where the step begins. */
interface Step {
  readonly box: HTMLElement;
  readonly start: () => void;
}

/** The step that creates a workspace: folder and name, and under "More options" what has a default. */
function createStep(
  info: OutputOf<"tool.info"> | undefined,
): Step & { readonly at: (folder: string) => void } {
  const newField = pathField({
    label: "Folder",
    name: "init-path",
    kind: "folder",
    absolute: true,
    help: "The full path of the folder that will hold the requirements. A new folder is created for you.",
  });
  const nameField = textField("Name", "init-name");
  // The name follows the folder until the person gives one.
  let proposed = "";
  newField.input.addEventListener("input", () => {
    if (nameField.input.value === proposed) {
      proposed = nameFor(newField.input.value);
      nameField.input.value = proposed;
      // As if typed, so that a redraw of the page keeps it (focus.ts).
      nameField.input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  // What a person types takes the place of the proposed name. The click that gives the focus sets the cursor after it,
  // in WebKit only after the event, so the name is selected again then; the next click sets the cursor.
  let isFirstClick = false;
  const selectProposed = (): void => {
    if (nameField.input.value === proposed) {
      nameField.input.select();
    }
  };
  nameField.input.addEventListener("focus", () => {
    isFirstClick = true;
    selectProposed();
  });
  nameField.input.addEventListener("click", () => {
    if (isFirstClick) {
      setTimeout(() => {
        if (nameField.input.selectionStart === nameField.input.selectionEnd) {
          selectProposed();
        }
      });
    }
    isFirstClick = false;
  });
  const metamodelField = textField(
    "Metamodel folder",
    "init-metamodel",
    "metamodel",
    "Relative to its repository. When it holds a metamodel already, the workspace takes it as it is; otherwise ReqSeq writes the standard model there.",
  );
  const repositoryField = textField(
    "Metamodel repository",
    "init-metamodel-repository",
    "",
    "The workspace name of the repository of the metamodel. Empty: the main repository, the folder of the workspace. ReqSeq writes nothing into another repository.",
  );
  const skill = tick("init-skill", "Write the skill files for AI agents", true);
  const practices = tick(
    "init-practices",
    "Write the practices for requirements work",
    false,
    "The folder ",
    h("code", null, "reqseq-practices"),
    " in the root of the Git repository of the folder: a second workspace with the rules for writing, tracing and changing requirements, which the skill ",
    h("code", null, "following-practices"),
    " tells agents to keep. They come with this ReqSeq version; nothing is downloaded. Without Git, or when something named reqseq-practices is there already, no folder is written.",
  );
  const mcp = tick(
    "init-mcp",
    "Write .mcp.json for Claude Code",
    false,
    "In the root of the Git repository of the folder, or in the folder without Git, for the operating system ReqSeq runs on; Claude Code starts ",
    h("code", null, "reqseq"),
    " from the PATH. An existing .mcp.json stays as it is. Here ReqSeq writes only inside the new workspace: in a subfolder of a Git repository it writes no file and shows the entry to put in yourself.",
  );
  const createButton = button("Create and open");
  const createOut = h("div", { "aria-live": "polite" });
  onPress(createButton, createOut, async () => {
    const folder = await absoluteFolder(newField.input.value);
    const metamodel = metamodelField.input.value.trim();
    const repository = repositoryField.input.value.trim();
    const request = call("workspace.init", {
      path: folder,
      name: nameField.input.value.trim(),
      ...(metamodel === "" && repository === ""
        ? {}
        : {
            metamodel: {
              ...(repository === "" ? {} : { repository }),
              ...(metamodel === "" ? {} : { path: metamodel }),
            },
          }),
      skill: skill.input.checked,
      practices: practices.input.checked,
      mcpJson: mcp.input.checked,
    });
    let output;
    try {
      output = await request;
    } catch (error) {
      if (isWorkspaceAlready(error)) {
        return offer(
          [h("b", null, folderOf(folder)), " already has a workspace."],
          openOffer("Open it", folder),
        );
      }
      throw error;
    }
    announce(output.answer);
    try {
      // The overview of the new workspace shows the result: set before the opening, which draws it.
      setCreated(output, nameField.input.value.trim(), folder);
      await openAt(folder);
    } catch (error) {
      setCreated(undefined);
      return h("div", null, createdResult(output), errorBox(error));
    }
    return null;
  });
  const box = card(
    "Create a workspace",
    newField.box,
    nameField.box,
    h(
      "details",
      { class: "wmore" },
      h("summary", null, "More options: metamodel, files for AI agents, practices"),
      h(
        "div",
        { class: "wmore-body" },
        repositoryField.box,
        metamodelField.box,
        pins(info?.versions.cli),
        skill.box,
        practices.box,
        mcp.box,
      ),
    ),
    createButton,
    createOut,
  );
  return {
    box,
    start: () => {
      newField.input.focus();
    },
    at: (folder) => {
      newField.input.value = folder;
      newField.input.dispatchEvent(new Event("input", { bubbles: true }));
      nameField.input.focus();
    },
  };
}

/** The step that opens a workspace: the dialog of the operating system in the desktop shell, else a path. */
function openStep(create: (folder: string) => void): Step {
  const out = h("div", { "aria-live": "polite" });
  const openButton = button("Open", !inShell());
  const field = pathField({
    label: "Folder of the workspace",
    name: "open-path",
    kind: "folder",
    absolute: true,
    typedOnly: true,
    action: openButton,
    help: "The full path of the folder of the workspace, or of the project folder it is in. ~ is your home folder.",
  });
  const choose = button("Choose folder…");
  const note = h(
    "p",
    { class: "note" },
    "Choose the folder of the workspace, or the project folder it is in.",
  );
  /** Whether a way on is offered: in the desktop shell, another folder is then the second choice. */
  const offered = (yes: boolean): void => {
    note.hidden = yes;
    choose.classList.toggle("primary", !yes);
    choose.textContent = yes ? "Choose another folder…" : "Choose folder…";
  };

  /** Opens the workspace in `folder`; where there is none, says so and offers the way on. */
  const attempt = async (folder: string): Promise<HTMLElement | null> => {
    offered(false);
    try {
      await openAt(folder);
      return null;
    } catch (error) {
      const shown = wayOn(error, folder, create);
      if (shown === undefined) {
        throw error;
      }
      offered(true);
      return shown;
    }
  };
  onPress(openButton, out, async () => attempt(await absoluteFolder(field.input.value)));
  onPress(choose, out, async () => {
    offered(false);
    const chosen = await choosePath("folder", field.input.value).catch((error: unknown) => {
      throw new ReqSeqError(0, { code: "ui.dialog-failed", message: String(error) }, "open");
    });
    if (chosen === null) {
      // Cancelled, or the dialog could not open, which the shell does not tell apart: the path is the other way.
      unfold(field.input);
      return null;
    }
    field.input.value = chosen;
    return attempt(chosen);
  });
  const box = inShell()
    ? card(
        "Open a workspace",
        note,
        out,
        choose,
        h("details", { class: "wmore" }, h("summary", null, "Type the path instead"), field.box),
      )
    : card("Open a workspace", field.box, out);
  return {
    box,
    start: () => {
      if (inShell()) {
        choose.focus();
        choose.click();
      } else {
        field.input.focus();
      }
    },
  };
}

/** The way chosen on the page, which a redraw shows again; leaving the page forgets it. */
let chosenWay: "open" | "create" | undefined;
window.addEventListener("hashchange", () => {
  chosenWay = undefined;
});

async function workspacesPage(route: Route): Promise<HTMLElement | undefined> {
  const info = isOpen() ? await call("tool.info") : undefined;
  const recent = await recentList(info?.workspace);
  if (!isCurrent(route)) {
    return undefined;
  }
  const out = h("div", { "aria-live": "polite" });
  const create = createStep(info);
  const open = openStep((folder) => {
    show("create");
    create.at(folder);
  });
  const steps = { open, create };
  const openTitle = h("b");
  const openNote = h("span");
  /** One of the two ways to a workspace. It stays where it is; its step shows below, in place of the other one. */
  const way = (key: keyof typeof steps, picture: SVGElement, ...text: Child[]): HTMLButtonElement => {
    const id = `w-step-${key}`;
    steps[key].box.id = id;
    steps[key].box.hidden = true;
    const control = h(
      "button",
      { type: "button", class: "way", "aria-expanded": "false", "aria-controls": id },
      picture,
      text,
    );
    control.addEventListener("click", () => {
      show(key);
      steps[key].start();
    });
    return control;
  };
  const ways = {
    open: way("open", icon.folderOpen(), openTitle, openNote),
    create: way(
      "create",
      icon.folderNew(),
      h("b", null, "Create a workspace"),
      h("span", null, "Start new in a folder of your choice."),
    ),
  };
  function show(key: keyof typeof steps): void {
    chosenWay = key;
    for (const each of ["open", "create"] as const) {
      steps[each].box.hidden = each !== key;
      ways[each].setAttribute("aria-expanded", String(each === key));
    }
  }

  if (chosenWay !== undefined) {
    show(chosenWay);
  }

  const title = h("h1", { id: "list-h" });
  const sub = h("p");
  const list = recentWorkspaces(recent, info?.workspace, out, (shown) => {
    title.textContent = shown ? "Workspaces" : "Welcome to ReqSeq";
    sub.textContent = shown
      ? "Continue with one of yours, or open or create another."
      : "Your requirements live in a workspace, a folder on this computer. How do you want to start?";
    openTitle.textContent = shown ? "Open another workspace" : "Open a workspace";
    openNote.textContent = shown ? "One that is not in the list yet." : "You or your team already have one.";
  });
  return pageWith(
    "w-open",
    h("div", { class: "lh" }, title, sub),
    list,
    out,
    h("div", { class: "ways" }, ways.open, ways.create),
    open.box,
    create.box,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Export: into a folder inside the repositories of the workspace (ADR-0020, Front end)

/** Where exports go by default: `exports/` in the main repository, the folder with the workspace file. */
const EXPORTS = "exports";

const fileName = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "workspace";

function exportPage(): HTMLElement {
  const htmlButton = button("Export HTML");
  const html = pathField({
    action: htmlButton,
    label: "Folder",
    name: "html-out",
    kind: "folder",
    value: `${EXPORTS}/html`,
    help: "A new or empty folder, or one of an earlier HTML export. Missing folders above it are created.",
  });
  const htmlOut = h("div", { "aria-live": "polite" });
  const exporting = "Exporting…";
  onPress(
    htmlButton,
    htmlOut,
    async () => {
      const out = await call("html.export", { output: html.input.value.trim() });
      return result(
        out.answer,
        h("p", null, "Written to ", path(out.folder)),
        !out.incomplete
          ? null
          : h(
              "p",
              null,
              "A repository of the workspace is not on this machine, so its elements are missing.",
            ),
        problemList(out.problems),
      );
    },
    exporting,
  );

  const reqifButton = button("Export ReqIF");
  const reqif = pathField({
    action: reqifButton,
    label: "File",
    name: "reqif-out",
    value: `${EXPORTS}/${fileName(store.workspaceName)}.reqif`,
    kind: "target",
    help: "Missing folders above the file are created.",
  });
  const reqifOut = h("div", { "aria-live": "polite" });
  onPress(
    reqifButton,
    reqifOut,
    async () => {
      const out = await call("reqif.export", { output: reqif.input.value.trim() });
      return result(out.answer, h("p", null, "Written to ", path(out.file)), problemList(out.problems));
    },
    exporting,
  );

  const jsonButton = button("Export JSON");
  const json = pathField({
    action: jsonButton,
    label: "Folder",
    name: "json-out",
    kind: "folder",
    value: `${EXPORTS}/json`,
  });
  const jsonOut = h("div", { "aria-live": "polite" });
  onPress(
    jsonButton,
    jsonOut,
    async () => {
      const out = await call("data.store", { folder: json.input.value.trim() });
      return result(
        out.answer,
        h(
          "p",
          null,
          "Written to ",
          out.files.map((f, at) => [at === 0 ? null : ", ", path(f)]),
        ),
        problemList(out.problems),
      );
    },
    exporting,
  );

  return page(
    "w-export",
    "Export",
    "Every element of the workspace, into a folder inside its repositories. A path is relative to the folder of the workspace.",
    card(
      "HTML pages",
      h("p", { class: "note" }, "Pages to read in any browser, without ReqSeq."),
      html.box,
      htmlOut,
    ),
    card("ReqIF", h("p", { class: "note" }, "A file for other requirements tools."), reqif.box, reqifOut),
    card(
      "JSON",
      h("p", { class: "note" }, "The elements with their relations and verification, for other programs."),
      json.box,
      jsonOut,
    ),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// ReqIF import: check the file first, then import it

type Analysis = OutputOf<"reqif.analyze">;
type Ref = Analysis["new"][number];

const UNMAPPED: Readonly<Record<Analysis["unmapped"][number]["kind"], string>> = {
  type: "Type",
  attribute: "Attribute",
  relation: "Relation type",
  value: "Value",
};

/** The datatype of an unmapped attribute and the values of an enumeration, which a mapping file needs (SR-168). */
const unmappedNote = (u: Analysis["unmapped"][number]): string | null => {
  const note = datatypeNote(u);
  if (note === undefined) {
    return null;
  }
  return u.values === undefined || u.values.length === 0
    ? ` · ${note}`
    : ` · ${note}: ${u.values.join(", ")}`;
};

const refList = (title: string, refs: readonly Ref[]): Child =>
  refs.length === 0
    ? null
    : h(
        "details",
        { class: "refs" },
        h("summary", null, `${title}: ${String(refs.length)}`),
        h(
          "ul",
          null,
          refs
            .slice(0, SHOWN)
            .map((r) =>
              h(
                "li",
                null,
                r.identifier,
                r.id === undefined ? null : [" · ", elementLink(r.id, {}, "import")],
              ),
            ),
        ),
      );

/** The mapping this page saved last, for the ReqIF file it was built for. */
interface Built {
  readonly file: string;
  readonly path: string;
  readonly mapping: Mapping;
  /** The parts the choices were offered for: offered again when ReqSeq refuses the saved mapping. */
  readonly unmapped: Analysis["unmapped"];
}

/** The name of a file without folder and extension: the first guess for the name of its source. */
const stem = (file: string): string => (file.split(/[\\/]/).pop() ?? file).replace(/\.[^.]*$/, "");

function importPage(): HTMLElement {
  const file = pathField({ label: "ReqIF file", name: "reqif-in", kind: "file" });
  const mapping = pathField({
    label: "Mapping file",
    name: "reqif-map",
    kind: "file",
    help: "Needed for a file of another tool: it maps its types and attributes to the metamodel. Leave it empty for a file of ReqSeq, or to choose the mapping on this page.",
  });
  const checkButton = button("Check file");
  const out = h("div", { "aria-live": "polite" });
  const plan = h("div");
  let built: Built | undefined;

  const inputOf = (): { file: string; mapping?: string } => {
    const m = mapping.input.value.trim();
    return { file: file.input.value.trim(), ...(m === "" ? {} : { mapping: m }) };
  };

  /** Checks the file and draws what the import would do, with the choices of the mapping where it lacks some. */
  const check = async (): Promise<Analysis> => {
    plan.replaceChildren();
    const input = inputOf();
    // The page holds the whole mapping only when it built it, and saving replaces the whole file.
    const own =
      input.mapping === undefined
        ? undefined
        : built?.file === input.file && built.path === input.mapping
          ? built
          : null;
    let analysis: Analysis;
    try {
      analysis = await call("reqif.analyze", input);
    } catch (error) {
      // A mapping this page saved that ReqSeq refuses: its choices again, to change the refused one.
      if (own !== undefined && own !== null) {
        plan.replaceChildren(mappingCard(input.file, own.unmapped, own));
      }
      throw error;
    }
    const form = importForm(input, analysis, own !== null);
    plan.replaceChildren(
      ...(own === null || analysis.unmapped.length === 0
        ? [form]
        : [mappingCard(input.file, analysis.unmapped, own), form]),
    );
    return analysis;
  };

  /** The choices of the mapping for the `unmapped` parts of the file, and saving them. */
  const mappingCard = (
    reqif: string,
    unmapped: Analysis["unmapped"],
    own: Built | undefined,
  ): HTMLElement => {
    const source = textField(
      "Name of the source",
      "reqif-source",
      own?.mapping.source.name ?? stem(reqif),
      "The tool or project the file comes from. Each imported element keeps it as its source.",
    );
    const { fields, choices } = mappingFields(store.mm, unmapped, own?.mapping);
    const others = h("input", {
      type: "checkbox",
      id: "reqif-omit-others",
      checked: own?.mapping["omit-others"] === true,
      "aria-describedby": "reqif-omit-others-note",
    });
    const saveButton = button("Save mapping");
    onPress(saveButton, out, async () => {
      const name = source.input.value.trim();
      const next = withOmitOthers(
        withChoices(own?.mapping ?? emptyMapping(name), name, choices()),
        others.checked,
      );
      const saved = await call("reqif.saveMapping", { mapping: next });
      const written = saved.files[0] ?? own?.path;
      if (written === undefined) {
        return result(saved.answer, problemList(saved.problems));
      }
      built = { file: reqif, path: written, mapping: next, unmapped };
      mapping.input.value = written;
      const again = await check();
      return result(saved.answer, h("p", null, again.answer), problemList(saved.problems));
    });
    return card(
      "Map the file",
      h(
        "p",
        { class: "note" },
        "Choose what each part of the file becomes in this workspace, or leave it out. Parts without a choice stay unmapped, or are left out if the box below says so. Saving writes the mapping into the mapping folder of the workspace and checks the file again with it.",
      ),
      h(
        "p",
        { class: "note" },
        "A mapping file of the same source in that folder is replaced as a whole. To keep one, give it as the mapping file instead.",
      ),
      source.box,
      h(
        "div",
        { class: "fld check" },
        others,
        h("label", { for: "reqif-omit-others" }, "Leave out everything not named"),
      ),
      h(
        "p",
        { class: "fhelp", id: "reqif-omit-others-note" },
        "Each type, relation type and attribute without a choice is left out, and the check lists what that loses. The values of an attribute that goes to a property with fixed values still need a choice each.",
      ),
      fields,
      saveButton,
    );
  };

  onPress(checkButton, out, async () => result((await check()).answer));

  return page(
    "w-import",
    "Import ReqIF",
    "Check what a ReqIF file would change, then import it. The file lies inside the repositories of the workspace; a path is relative to the folder of the workspace.",
    card("File", file.box, mapping.box, checkButton),
    out,
    plan,
  );
}

function importForm(
  input: { readonly file: string; readonly mapping?: string },
  a: Analysis,
  chosenHere: boolean,
): HTMLElement {
  const choices = a.conflicts.map((c, at) => {
    const name = `conflict-${String(at)}`;
    const take = h("input", { type: "radio", name, value: "take", id: `${name}-take` });
    const keep = h("input", { type: "radio", name, value: "keep", id: `${name}-keep`, checked: true });
    return {
      conflict: c,
      take,
      row: h(
        "li",
        null,
        h(
          "span",
          { class: "pm" },
          c.identifier,
          c.id === undefined ? null : [" · ", elementLink(c.id, {}, "import")],
        ),
        h("span", { class: "radio" }, take, h("label", { for: `${name}-take` }, "Take the delivery")),
        h("span", { class: "radio" }, keep, h("label", { for: `${name}-keep` }, "Keep mine")),
      ),
    };
  });
  const delivery = textField(
    "Name of the delivery",
    "reqif-delivery",
    "",
    "Written to each element the import creates or updates, such as the date or version of the file.",
  );
  const importButton = button("Import");
  const out = h("div", { "aria-live": "polite" });
  delivery.input.required = true;
  onPress(importButton, out, async () => {
    if (delivery.input.value.trim() === "") {
      throw new ReqSeqError(
        0,
        { code: "ui.delivery-missing", message: "No name of the delivery" },
        "reqif.import",
      );
    }
    const take = choices.filter((c) => c.take.checked).map((c) => c.conflict.identifier);
    const keep = choices.filter((c) => !c.take.checked).map((c) => c.conflict.identifier);
    const done = await call("reqif.import", {
      ...input,
      delivery: delivery.input.value.trim(),
      ...(take.length === 0 ? {} : { take }),
      ...(keep.length === 0 ? {} : { keep }),
    });
    // This page keeps its answer and is not drawn again for the imported elements; the other pages show them.
    void loadAfterWrite().catch(() => undefined);
    return result(
      done.answer,
      done.files.length === 0
        ? null
        : h(
            "details",
            { class: "refs" },
            h("summary", null, `Files written: ${String(done.files.length)}`),
            h(
              "ul",
              null,
              done.files.slice(0, SHOWN).map((f) => h("li", null, path(f))),
            ),
          ),
      done.losses.length === 0
        ? null
        : h("p", null, `${String(done.losses.length)} parts of the file were not taken over without loss.`),
      problemList(done.problems),
    );
  });
  const nothing = a.new.length + a.changed.length === 0;
  return card(
    "What the import would do",
    h(
      "dl",
      { class: "facts-list" },
      [
        ["New elements", a.new.length],
        ["Changed elements", a.changed.length],
        ["Changed on both sides", a.conflicts.length],
        ["No longer in the file", a.dropped.length],
        ["Not mapped", a.unmapped.length],
        ["Not taken over without loss", a.losses.length],
      ].map(([k, v]) => [h("dt", null, String(k)), h("dd", { class: "num" }, String(v))]),
    ),
    refList("New", a.new),
    refList("Changed", a.changed),
    refList("No longer in the file (left as they are)", a.dropped),
    a.unmapped.length === 0
      ? null
      : h(
          "details",
          { class: "refs" },
          h("summary", null, `Not mapped: ${String(a.unmapped.length)}`),
          h(
            "p",
            { class: "note" },
            chosenHere
              ? "The mapping neither maps nor leaves out these, so the import does not take them. Choose them above."
              : "The mapping file neither maps nor leaves out these, so the import does not take them. Map them in that file: this page chooses only for a mapping it builds itself.",
          ),
          h(
            "ul",
            null,
            a.unmapped
              .slice(0, SHOWN)
              .map((u) =>
                h(
                  "li",
                  null,
                  `${UNMAPPED[u.kind]}: ${u.source}`,
                  u.sourceType === undefined ? null : ` (${u.sourceType})`,
                  unmappedNote(u),
                ),
              ),
          ),
        ),
    a.losses.length === 0
      ? null
      : h(
          "details",
          { class: "refs" },
          h("summary", null, `Not taken over without loss: ${String(a.losses.length)}`),
          h(
            "ul",
            null,
            a.losses.slice(0, SHOWN).map((l) => h("li", null, l.identifier, " · ", l.reason)),
          ),
        ),
    problemList(a.problems),
    choices.length === 0
      ? null
      : [
          h("h3", null, "Changed on both sides"),
          h(
            "p",
            { class: "note" },
            "These changed in the delivery and here since the last import. Choose for each.",
          ),
          h(
            "ul",
            { class: "plist" },
            choices.map((c) => c.row),
          ),
        ],
    nothing && choices.length === 0
      ? h("p", { class: "note" }, "The import would create and change nothing.")
      : null,
    delivery.box,
    importButton,
    out,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Routes and rail

const PAGES: Readonly<
  Record<
    string,
    {
      readonly title: string | ((route: Route) => string);
      readonly draw: (route: Route) => Promise<HTMLElement | undefined>;
      /** A page with forms and their answers: a change of the workspace does not draw it again. */
      readonly form?: boolean;
      /** What such a page still brings up to date in its place. */
      readonly refresh?: (route: Route, page: HTMLElement) => Promise<void>;
    }
  >
> = {
  open: { title: "Workspaces", draw: workspacesPage, form: true },
  problems: {
    title: "Problems",
    draw: async (route) => {
      const out = await check();
      return out === undefined || !isCurrent(route) ? undefined : problemsPage(out);
    },
  },
  results: {
    title: "New test results",
    draw: async (route) => {
      await check();
      return isCurrent(route) ? resultsPage() : undefined;
    },
  },
  export: { title: "Export", draw: () => Promise.resolve(exportPage()), form: true },
  import: { title: "Import ReqIF", draw: () => Promise.resolve(importPage()), form: true },
  settings: { title: settingsTitle, draw: settingsPage, form: true, refresh: refreshSettings },
};

async function render(root: HTMLElement, route: Route): Promise<void> {
  const key = route.parts[1] ?? "";
  const shown = PAGES[key];
  if (shown === undefined) {
    location.replace(`#${WORKSPACES}`);
    return;
  }
  // Drawn again after a change of the same workspace (an import writes elements, so does anyone else): a form page
  // keeps what was typed and answered. Another workspace, or a page that was left, draws it anew.
  const kept = root.querySelector<HTMLElement>(".wpage[data-ws]");
  if (
    shown.form === true &&
    root.dataset["route"] === route.hash &&
    kept !== null &&
    kept.dataset["ws"] === store.workspaceName &&
    (kept.closest(".app") !== null) === isOpen()
  ) {
    await shown.refresh?.(route, kept);
    return;
  }
  if (isOpen()) {
    await prepareRail();
  }
  const drawn = await shown.draw(route);
  if (drawn === undefined || !isCurrent(route)) {
    return;
  }
  root.replaceChildren(drawn);
  document.title = `${typeof shown.title === "string" ? shown.title : shown.title(route)} · ReqSeq`;
}

addRoute(AREA, render);
const TITLES: Readonly<Record<string, string>> = {
  open: "Workspaces",
  problems: "Problems",
  results: "New test results",
  settings: "Settings",
  export: "Export",
  import: "Import",
};
addPlace(AREA, ({ parts: [, name = ""] }) => TITLES[name]);

/** How long the rail waits for the check, in milliseconds. */
const RAIL_WAIT = 1500;

/** Writes what the check found into the rail drawn already, when it answered after the rail was drawn. */
function showCount(): void {
  const [results] = unreadLinks();
  const inbox = document.querySelector(`.rail a[href="${hashOf("q", "overview")}"]`);
  if (results !== undefined && document.querySelector(`.rail a[href="${results.href}"]`) === null) {
    inbox?.after(railLink(results, ""));
  }
  const link = document.querySelector<HTMLAnchorElement>(`.rail a[href="${hashOf(AREA, "problems")}"]`);
  if (link === null || checkedNow() === undefined) {
    return;
  }
  const count = brokenCount();
  let b = link.querySelector("b");
  if (b === null) {
    b = h("b", { "data-num": "q:w-problems" });
    link.append(b);
  }
  b.textContent = String(count);
  link.classList.toggle("warn", count > 0 && problemsNow().some((p) => p.severity === "error"));
}

addRailSection({
  order: 54,
  key: "review",
  title: "Review",
  // The rail waits for the check a short time only, so a large workspace does not hold every page: a later answer
  // fills in the count. A failed check leaves the count out, never the page.
  prepare: async () => {
    const running = check().then(
      () => {
        showCount();
      },
      () => undefined,
    );
    await Promise.race([running, new Promise((resolve) => setTimeout(resolve, RAIL_WAIT))]);
  },
  links: () => [
    {
      href: hashOf(AREA, "problems"),
      key: "w-problems",
      name: "Problems",
      ...(checkedNow() !== undefined ? { count: brokenCount() } : {}),
      warn: problemsNow().some((p) => p.severity === "error"),
    },
  ],
});
