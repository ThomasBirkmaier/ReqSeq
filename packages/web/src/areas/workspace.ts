// The workspace area: open, create and switch workspaces (`#/w/open`), the problems ReqSeq finds in the workspace
// (`#/w/problems` and the queue `problems`), exports into the repositories (`#/w/export`), the ReqIF import
// (`#/w/import`), the settings (`#/w/settings`) and the clients of AI agents on this computer (`#/w/clients`). Every result is what a catalog command answers; the page writes
// no file and reads none itself.
import "../css/workspace.css";
import type { InputOf, OutputOf } from "../api.js";
import { ReqSeqError, call, openWorkspace } from "../api.js";
import { fullOnHover, shortCommits } from "../commits.js";
import type { Child } from "../dom.js";
import { announce, h } from "../dom.js";
import { addRailSection, errorBox, frame, prepareRail, showNotMarked } from "../layout.js";
import { relKind, statusName, typeName } from "../meaning.js";
import { addQueue } from "../queues.js";
import type { QueueRow } from "../queues.js";
import type { Route } from "../router.js";
import { addRoute, hashOf, isCurrent, withFrom } from "../router.js";
import { el, load, refOf, store } from "../store.js";
import { absoluteFolder, pathField } from "../shell.js";
import type { ClientName, Survey } from "../clients.js";
import { CLIENT_NAMES, clientsLink, decisionWords, entryWords, runAndShow } from "../clients.js";
import { mappingFields } from "../reqif-editor.js";
import type { Mapping } from "../reqif-mapping.js";
import { datatypeNote, emptyMapping, withChoices, withOmitOthers } from "../reqif-mapping.js";
import type { Theme } from "../theme.js";
import { setTheme, theme } from "../theme.js";

const AREA = "w";
/** The page to open or create a workspace; the only page while the server has none open. */
export const WORKSPACES = "/w/open";
/** Raised on the window when this page opened a workspace and the store has read it. */
export const WORKSPACE_OPENED = "reqseq:workspace-opened";

type Problem = OutputOf<"workspace.check">["problems"][number];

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

/** A page of this area: in the frame when a workspace is open, else on its own. */
const page = (key: string, title: string, sub: string, ...body: Child[]): HTMLElement => {
  const content = h(
    "section",
    { class: "wpage", "aria-labelledby": "list-h", "data-ws": store.workspaceName },
    head(title, sub),
    h("div", { class: "wbody" }, body),
  );
  return isOpen()
    ? frame(key, content, { wide: true })
    : h("main", { id: "main", tabindex: -1, class: "wsolo" }, content);
};

let cards = 0;

/** A part of a page, named by its heading. */
const card = (title: string, ...body: Child[]): HTMLElement => {
  cards += 1;
  const id = `wc-${String(cards)}`;
  return h("section", { class: "wcard", "aria-labelledby": id }, h("h2", { id }, title), body);
};

/** The text of a path as ReqSeq wrote it, selectable. */
const path = (text: string): HTMLElement => h("code", { class: "wpath" }, text);

const problemList = (problems: readonly Problem[] | undefined): Child =>
  problems === undefined || problems.length === 0
    ? null
    : h(
        "ul",
        { class: "wproblems" },
        problems.map((p) =>
          h("li", { class: `sev-${p.severity}` }, h("span", { class: "sev" }, p.severity), p.message),
        ),
      );

/** The answer of a command: ReqSeq's sentence, then what the page adds. */
const result = (answer: string, ...more: Child[]): HTMLElement =>
  h("div", { class: "notice wok", role: "status" }, h("p", null, answer), more);

/**
 * Runs `action` when `button` is pressed: the button waits, and the answer or the error goes into `out`, which
 * is a live region.
 */
function onPress(
  button: HTMLButtonElement,
  out: HTMLElement,
  action: () => Promise<HTMLElement | null>,
): void {
  button.addEventListener("click", () => {
    void (async () => {
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      out.replaceChildren();
      try {
        const shown = await action();
        if (shown !== null) {
          out.replaceChildren(shown);
        }
      } catch (error) {
        out.replaceChildren(errorBox(error));
      } finally {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      }
    })();
  });
}

const button = (text: string, primary = true): HTMLButtonElement =>
  h("button", { type: "button", class: primary ? "btn primary" : "btn" }, text);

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
  return h("a", { href: withFrom(hashOf("e", refOf(e)), AREA, from) }, label === "" ? e.shortId : label);
};

// ---------------------------------------------------------------------------------------------------------------
// Problems: what workspace.check finds, read once per load of the store

let checked: { readonly epoch: number; readonly out: OutputOf<"workspace.check"> } | undefined;
let checking: { readonly epoch: number; readonly out: Promise<OutputOf<"workspace.check">> } | undefined;

async function check(): Promise<OutputOf<"workspace.check"> | undefined> {
  if (!isOpen()) {
    return undefined;
  }
  if (checked?.epoch === store.epoch) {
    return checked.out;
  }
  const epoch = store.epoch;
  if (checking?.epoch !== epoch) {
    const out = call("workspace.check", { severity: "info" });
    checking = { epoch, out };
    // A failed check is asked again on the next page, not reused.
    out.catch(() => {
      if (checking?.out === out) {
        checking = undefined;
      }
    });
  }
  const out = await checking.out;
  if (epoch === store.epoch) {
    checked = { epoch, out };
  }
  return out;
}

const problemsNow = (): readonly Problem[] => (checked?.epoch === store.epoch ? checked.out.problems : []);
const brokenCount = (): number => problemsNow().filter((p) => p.severity !== "info").length;

addQueue({
  key: "problems",
  title: () => "Errors to fix",
  sub: () => "Elements ReqSeq reports an error for. The page Problems lists every problem of the workspace.",
  warn: true,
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
      };
    });
    return [{ title: null, rows }];
  },
});

const SEVERITIES: readonly { readonly key: Problem["severity"]; readonly title: string }[] = [
  { key: "error", title: "Errors" },
  { key: "warning", title: "Warnings" },
  { key: "info", title: "Notes" },
];
/** Rows a group shows at most; the rest is counted. */
const SHOWN = 500;

/** The findings on the pinned ReqSeq version (SR-255 AK2, AK3), which the settings show next to it and
 * the page Problems links to the settings, where they are pinned. */
const PIN_FINDINGS: readonly string[] = [
  "workspace.pinned-version-mismatch",
  "workspace.pinned-version-missing",
];

const where = (p: Problem): string =>
  [
    p.repository,
    p.file === undefined ? undefined : p.line === undefined ? p.file : `${p.file}:${String(p.line)}`,
  ]
    .filter((x) => x !== undefined)
    .join(" · ");

function problemsPage(out: OutputOf<"workspace.check">): HTMLElement {
  // "Pin ReqSeq version" as the next step of a finding on the pinned ReqSeq version (SR-255 AK2, AK3).
  const pinStep = (out.next ?? []).some((step) => step.command === "workspace.pinVersion");
  const groups = SEVERITIES.map((s) => ({
    ...s,
    rows: out.problems.filter((p) => p.severity === s.key),
  })).filter((g) => g.rows.length > 0);
  return page(
    "w-problems",
    "Problems",
    "What ReqSeq finds when it checks the workspace: errors, warnings and notes.",
    result(out.answer),
    groups.length === 0 ? h("div", { class: "empty" }, h("strong", null, "ReqSeq finds no problem.")) : null,
    groups.map((g) => [
      h("h2", { class: "group" }, g.title, h("b", null, g.rows.length)),
      h(
        "ul",
        { class: "plist", "data-severity": g.key },
        g.rows
          .slice(0, SHOWN)
          .map((p) =>
            h(
              "li",
              null,
              h("span", { class: "pm" }, p.message),
              p.elementId === undefined
                ? null
                : h(
                    "span",
                    { class: "pe" },
                    elementLink(
                      p.elementId,
                      { identifier: p.elementIdentifier, shortId: p.elementShortId, title: p.elementTitle },
                      "problems",
                    ),
                  ),
              pinStep && PIN_FINDINGS.includes(p.code)
                ? h(
                    "span",
                    { class: "pe" },
                    "Next: ",
                    h("a", { href: hashOf(AREA, "settings") }, "Pin ReqSeq version"),
                  )
                : null,
              where(p) === "" ? null : h("span", { class: "pw" }, where(p)),
            ),
          ),
      ),
      g.rows.length > SHOWN
        ? h(
            "p",
            { class: "more" },
            `${String(g.rows.length - SHOWN)} more ${g.title.toLowerCase()} not shown.`,
          )
        : null,
    ]),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Workspaces: open, switch and create

/**
 * Opens the workspace at `root`, reads it and lets the page draw its overview; with `stay`, the page of the current
 * address is drawn again instead, in the frame of the opened workspace. Resolves with the root the server opened.
 */
async function openAt(root: string, stay = false): Promise<string> {
  let opened;
  try {
    opened = await openWorkspace(root);
  } catch (error) {
    if (error instanceof ReqSeqError && error.code === "workspace.not-found") {
      throw new ReqSeqError(
        error.status,
        { code: "ui.no-workspace-here", message: error.message, details: { path: root } },
        "open",
      );
    }
    throw error;
  }
  showNotMarked(opened.notMarked, opened.generation);
  await load();
  window.dispatchEvent(new CustomEvent(WORKSPACE_OPENED, { detail: { stay } }));
  return opened.root;
}

/** The output of `workspace.init` this page created and opened last, shown on the page drawn after the opening. */
let created: { readonly root: string; readonly output: OutputOf<"workspace.init"> } | undefined;
window.addEventListener("hashchange", () => {
  // Shown once on this page: another page forgets it.
  if (!location.hash.startsWith(`#${WORKSPACES}`)) {
    created = undefined;
  }
});

/** A problem with its place: the message, then repository, file and line where the problem names them. */
const placedProblems = (problems: readonly Problem[]): Child =>
  problems.length === 0
    ? null
    : h(
        "ul",
        { class: "wproblems" },
        problems.map((p) =>
          h(
            "li",
            { class: `sev-${p.severity}` },
            h("span", { class: "sev" }, p.severity),
            p.message,
            where(p) === "" ? null : [" ", h("span", { class: "pw" }, where(p))],
          ),
        ),
      );

/**
 * The form of a ReqSeq version that a new workspace pins (SR-255 AK1), as core's `PINNED_VERSION_PATTERN`: three
 * numbers, each `0` or up to five digits without a leading `0`. The page imports nothing of core but its types.
 */
const PINNABLE = /^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$/;

/** The pages of the next steps after `workspace.init` (SR-226 AK2), by command, with the command's title. */
const NEXT_STEPS: Readonly<Record<string, { readonly title: string; readonly href: string }>> = {
  "metamodel.get": { title: "Show metamodel", href: hashOf(AREA, "settings") },
  "workspace.connectAgent": { title: "Connect AI agent", href: hashOf(AREA, "settings") },
  "element.create": { title: "Create element", href: "#/new" },
};

/** Where the file `.mcp.json` holds, by the systems ReqSeq names (SR-227 AK8). */
const SYSTEMS: Readonly<Record<string, string>> = {
  "macos-linux": "macOS and Linux",
  windows: "Windows",
};

/**
 * What `.mcp.json` became (SR-227 AK8): the file written and the operating systems it holds for, or the warning
 * with its place and reason; then the entries for the other operating systems to copy, why one for Windows is
 * missing, and that the server of the file does not start for the PATH of this computer.
 */
function mcpJsonResult(
  mcp: NonNullable<OutputOf<"workspace.init">["mcpJson"]>,
  refusals: readonly Problem[],
): HTMLElement {
  return h(
    "div",
    { class: "wmcp", "data-mcp-json": true },
    h("h3", null, ".mcp.json for Claude Code"),
    mcp.written === undefined
      ? [h("p", null, "Not written."), placedProblems(refusals)]
      : h("p", null, `Written for ${SYSTEMS[mcp.written] ?? mcp.written}: `, path(mcp.path)),
    mcp.entries.length === 0
      ? null
      : [
          h(
            "p",
            null,
            mcp.written === undefined
              ? "The entry to put into .mcp.json yourself:"
              : "The entry for the other operating systems:",
          ),
          mcp.entries.map((entry) =>
            h(
              "div",
              { "data-systems": entry.systems },
              h("p", null, `For ${entry.title}:`),
              h("pre", { class: "wpre" }, entry.text),
              copyButton(`Copy for ${entry.title}`, entry.text),
            ),
          ),
        ],
    mcp.windowsMissing === undefined ? null : h("p", { class: "note" }, mcp.windowsMissing),
    mcp.pathNote === undefined ? null : h("p", { class: "notice wwarn" }, mcp.pathNote),
  );
}

/**
 * What `workspace.init` answered (SR-014 AK1, SR-227 AK8, SR-226 AK2): its sentence, the files written, the problems
 * of a metamodel taken as it is, the other problems with their place, `.mcp.json`, and the next steps.
 */
function createdResult(output: OutputOf<"workspace.init">): HTMLElement {
  const refusals = (output.problems ?? []).filter((p) => p.code === "workspace.mcp-json-not-written");
  const others = (output.problems ?? []).filter((p) => p.code !== "workspace.mcp-json-not-written");
  const steps = output.next.flatMap((step) => {
    const shown = NEXT_STEPS[step.command];
    return shown === undefined ? [] : [shown];
  });
  return result(
    output.answer,
    output.files.length === 0
      ? null
      : h(
          "ul",
          { class: "wfiles", "aria-label": "Files written" },
          output.files.map((f) => h("li", null, path(f))),
        ),
    output.existingMetamodel === undefined || output.existingMetamodel.problems.length === 0
      ? null
      : [
          h("p", null, "Problems of the metamodel it takes:"),
          placedProblems(output.existingMetamodel.problems),
        ],
    placedProblems(others),
    output.mcpJson === undefined ? placedProblems(refusals) : mcpJsonResult(output.mcpJson, refusals),
    steps.length === 0
      ? null
      : h(
          "p",
          { class: "wnext" },
          "Next: ",
          steps.map((s, at) => [at === 0 ? null : " · ", h("a", { href: s.href }, s.title)]),
        ),
  );
}

/** What the page says after `workspace.forget`: its answer, then the paths it took off and those it kept. */
function forgotten(output: OutputOf<"workspace.forget">): HTMLElement {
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
  return result(
    output.answer,
    paths("Removed from the list:", output.removed),
    output.removed.length === 0 ? null : h("p", null, "The folders stay as they are."),
    paths("Not in the list:", output.notInList),
    paths("Kept, because they could not be checked:", output.notChecked),
  );
}

/**
 * The card "Recently opened" (SR-131, SR-256): each workspace with "Open" and, except the one open now,
 * "Remove"; "Remove not found (n)" in its head while n ≥ 1, which asks `workspace.forget` for all whose
 * workspace file is missing, as the command checks them, not for the paths shown. No confirmation: opening a
 * workspace again adds it back. After a removal the card reads the list again.
 */
function recentWorkspaces(
  first: OutputOf<"workspace.recent"> | undefined,
  current: string | undefined,
  out: HTMLElement,
): HTMLElement {
  cards += 1;
  const id = `wc-${String(cards)}`;
  const heading = h("h2", { id, tabindex: "-1" }, "Recently opened");
  const actions = h("div", { class: "wcard-actions" });
  const body = h("div", { class: "recent-body" });
  let removedAny = false;

  const forget = async (input: InputOf<"workspace.forget">): Promise<HTMLElement> => {
    const output = await call("workspace.forget", input);
    removedAny ||= output.removed.length > 0;
    // The list as it stands now; if it cannot be read, the card keeps what it showed and says so.
    const again = await call("workspace.recent").catch(() => undefined);
    if (again !== undefined) {
      draw(again);
    }
    heading.focus();
    const shown = forgotten(output);
    if (again === undefined) {
      shown.append(h("p", null, "The list could not be read again; reload the page to see it."));
    }
    return shown;
  };

  const draw = (recent: OutputOf<"workspace.recent"> | undefined): void => {
    const missing = recent?.workspaces.filter((w) => !w.exists).length ?? 0;
    const bulk = missing === 0 ? null : button(`Remove not found (${String(missing)})`, false);
    if (bulk !== null) {
      bulk.classList.add("sm");
      onPress(bulk, out, () => forget({ missing: true }));
    }
    actions.replaceChildren(...(bulk === null ? [] : [bulk]));
    body.replaceChildren(
      recent === undefined || recent.workspaces.length === 0
        ? h(
            "p",
            { class: "note" },
            removedAny
              ? "The list is empty. Workspaces you open are added to it."
              : "No workspace was opened yet.",
          )
        : h(
            "ul",
            { class: "recent" },
            recent.workspaces.map((w) => {
              const now = current === w.root;
              const open = button(now ? "Open now" : "Open", false);
              open.disabled = !w.exists || now;
              onPress(open, out, async () => {
                await openAt(w.root);
                return null;
              });
              const remove = now ? null : button("Remove", false);
              if (remove !== null) {
                remove.classList.add("sm");
                remove.setAttribute("aria-label", `Remove ${w.root} from the list`);
                onPress(remove, out, () => forget({ roots: [w.root] }));
              }
              return h(
                "li",
                null,
                h(
                  "span",
                  { class: "rw" },
                  path(w.root),
                  h(
                    "span",
                    { class: "rd" },
                    w.exists ? `Opened ${new Date(w.opened).toLocaleString()}` : "Not found at this place",
                  ),
                ),
                h("span", { class: "racts" }, remove, open),
              );
            }),
          ),
    );
  };

  draw(first);
  return h(
    "section",
    { class: "wcard", "aria-labelledby": id },
    h("div", { class: "wcard-head" }, heading, actions),
    body,
  );
}

async function workspacesPage(route: Route): Promise<HTMLElement | undefined> {
  const [recent, info] = await Promise.all([
    call("workspace.recent").catch(() => undefined),
    isOpen() ? call("tool.info") : Promise.resolve(undefined),
  ]);
  if (!isCurrent(route)) {
    return undefined;
  }
  const out = h("div", { "aria-live": "polite" });
  const recentCard = recentWorkspaces(recent, info?.workspace.path, out);
  const openField = pathField({
    label: "Folder of the workspace",
    name: "open-path",
    kind: "folder",
    absolute: true,
    help: "The full path of the folder that holds reqseq-workspace.yaml. ~ stands for your home folder.",
  });
  const openButton = button("Open");
  onPress(openButton, out, async () => {
    await openAt(await absoluteFolder(openField.input.value));
    return null;
  });

  const newField = pathField({
    label: "Folder",
    name: "init-path",
    kind: "folder",
    absolute: true,
    help: "The full path of a new folder, or of one without a workspace yet. It is created when it is missing.",
  });
  const nameField = textField("Name", "init-name");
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
  const running = info?.versions.cli;
  const skill = h("input", { type: "checkbox", id: "init-skill", checked: true });
  const mcp = h("input", { type: "checkbox", id: "init-mcp", "aria-describedby": "init-mcp-help" });
  const createButton = button("Create and open");
  const createOut = h("div", { "aria-live": "polite" });
  // The result of the last creation, on the page drawn in the frame of the workspace it opened.
  const shown = created !== undefined && created.root === info?.workspace.path ? created.output : undefined;
  if (shown !== undefined) {
    createOut.append(createdResult(shown));
  }
  onPress(createButton, createOut, async () => {
    const folder = await absoluteFolder(newField.input.value);
    const metamodel = metamodelField.input.value.trim();
    const repository = repositoryField.input.value.trim();
    const output = await call("workspace.init", {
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
      skill: skill.checked,
      mcpJson: mcp.checked,
    });
    announce(output.answer);
    try {
      // The page is drawn again in the frame of the new workspace, with this result: set before the opening, which
      // draws it, and again with the root the server opened.
      created = { root: folder, output };
      created = { root: await openAt(folder, true), output };
    } catch (error) {
      created = undefined;
      return h("div", null, createdResult(output), errorBox(error));
    }
    return null;
  });

  return page(
    "w-open",
    "Workspaces",
    isOpen() && info !== undefined
      ? `Open now: ${info.workspace.name}`
      : "No workspace is open. Open or create one.",
    isOpen() && info !== undefined ? h("p", null, path(info.workspace.path)) : null,
    out,
    recentCard,
    card(
      "AI agents",
      h(
        "p",
        null,
        "Add ReqSeq to the clients of your AI agents on this computer, or remove it: ",
        clientsLink("Clients on this computer"),
        ".",
      ),
    ),
    card("Open a workspace", h("div", { class: "frow" }, openField.box, openButton)),
    card(
      "Create a workspace",
      newField.box,
      nameField.box,
      repositoryField.box,
      metamodelField.box,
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
          : null,
      h(
        "div",
        { class: "fld check" },
        skill,
        h("label", { for: "init-skill" }, "Write the skill files for AI agents"),
      ),
      h(
        "div",
        { class: "fld check" },
        mcp,
        h("label", { for: "init-mcp" }, "Write .mcp.json for Claude Code"),
      ),
      h(
        "p",
        { class: "fhelp", id: "init-mcp-help" },
        "In the root of the Git repository of the folder, or in the folder without Git, for the operating system ReqSeq runs on; Claude Code starts ",
        h("code", null, "reqseq"),
        " from the PATH. An existing .mcp.json stays as it is. Here ReqSeq writes only inside the new workspace: in a subfolder of a Git repository it writes no file and shows the entry to put in yourself.",
      ),
      createButton,
      createOut,
    ),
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
  const html = pathField({
    label: "Folder",
    name: "html-out",
    kind: "folder",
    value: `${EXPORTS}/html`,
    help: "A new or empty folder, or one of an earlier HTML export. Missing folders above it are created.",
  });
  const htmlButton = button("Export HTML");
  const htmlOut = h("div", { "aria-live": "polite" });
  onPress(htmlButton, htmlOut, async () => {
    const out = await call("html.export", { output: html.input.value.trim() });
    return result(
      out.answer,
      h("p", null, "Written to ", path(out.folder)),
      !out.incomplete
        ? null
        : h("p", null, "A repository of the workspace is not on this machine, so its elements are missing."),
      problemList(out.problems),
    );
  });

  const reqif = pathField({
    label: "File",
    name: "reqif-out",
    value: `${EXPORTS}/${fileName(store.workspaceName)}.reqif`,
    kind: "target",
    help: "Missing folders above the file are created.",
  });
  const reqifButton = button("Export ReqIF");
  const reqifOut = h("div", { "aria-live": "polite" });
  onPress(reqifButton, reqifOut, async () => {
    const out = await call("reqif.export", { output: reqif.input.value.trim() });
    return result(out.answer, h("p", null, "Written to ", path(out.file)), problemList(out.problems));
  });

  const json = pathField({
    label: "Folder",
    name: "json-out",
    kind: "folder",
    value: `${EXPORTS}/json`,
  });
  const jsonButton = button("Export JSON");
  const jsonOut = h("div", { "aria-live": "polite" });
  onPress(jsonButton, jsonOut, async () => {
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
  });

  return page(
    "w-export",
    "Export",
    "Every element of the workspace, into a folder inside its repositories. A path is relative to the folder of the workspace.",
    card(
      "HTML pages",
      h("p", { class: "note" }, "Pages to read in any browser, without ReqSeq."),
      h("div", { class: "frow" }, html.box, htmlButton),
      htmlOut,
    ),
    card(
      "ReqIF",
      h("p", { class: "note" }, "A file for other requirements tools."),
      h("div", { class: "frow" }, reqif.box, reqifButton),
      reqifOut,
    ),
    card(
      "JSON",
      h("p", { class: "note" }, "The elements with their relations and verification, for other programs."),
      h("div", { class: "frow" }, json.box, jsonButton),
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
        "Choose for each part of the file what it becomes in this workspace, or leave it out; a part without a choice stays unmapped; with everything not named left out, only enumeration values do. Saving writes the mapping into the mapping folder of the workspace and checks the file again with it.",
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
// Settings: the workspace, its metamodel (read only), AI agents, the theme and the version

const table = (headers: readonly string[], rows: readonly (readonly Child[])[]): HTMLElement =>
  h(
    "div",
    { class: "tscroll" },
    h(
      "table",
      { class: "wtable" },
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          headers.map((x) => h("th", { scope: "col" }, x)),
        ),
      ),
      h(
        "tbody",
        null,
        rows.map((r) =>
          h(
            "tr",
            null,
            r.map((c) => h("td", null, c)),
          ),
        ),
      ),
    ),
  );

const names = (keys: readonly string[] | undefined, name: (key: string) => string): string =>
  (keys ?? []).map(name).join(", ");

function metamodelCard(mermaid: OutputOf<"metamodel.mermaid"> | undefined): HTMLElement {
  const mm = store.mm;
  const prop = (key: string): string => mm.properties.find((p) => p.key === key)?.name ?? key;
  return card(
    "Metamodel",
    h(
      "p",
      { class: "note" },
      "The types, properties, relations and statuses of this workspace. They are read only here.",
    ),
    h("h3", null, "Types"),
    table(
      ["Type", "Prefix", "Properties", "Statuses"],
      mm.types
        .filter((t) => !t.abstract)
        .map((t) => [
          t.name,
          t.prefix,
          names(t.properties, prop),
          names(t.statuses, (s) => statusName(mm, s)),
        ]),
    ),
    h("h3", null, "Properties"),
    table(
      ["Property", "Kind", "Description"],
      mm.properties.map((p) => [p.name, p.many === true ? `${p.kind}, many` : p.kind, p.description ?? ""]),
    ),
    h("h3", null, "Relations"),
    table(
      ["Relation", "From", "To"],
      mm.relations.map((r) => [
        relKind(mm, r.key)?.name ?? r.key,
        names(r["source-types"], (t) => typeName(mm, t)) || "Any type",
        names(r["target-types"], (t) => typeName(mm, t)) || "Any type",
      ]),
    ),
    h("h3", null, "Statuses"),
    table(
      ["Status", "Role", "Description"],
      mm.statuses.map((s) => [
        s.name,
        s.initial === true ? "New elements get it" : s.invalid === true ? "No longer valid" : "",
        s.description ?? "",
      ]),
    ),
    mermaid === undefined
      ? null
      : h(
          "details",
          { class: "refs" },
          h("summary", null, "Diagram source (Mermaid)"),
          h("pre", { class: "wpre" }, mermaid.mermaid),
        ),
  );
}

/** A button that puts `text` on the clipboard and says whether it could. */
function copyButton(label: string, text: string): HTMLButtonElement {
  const copy = button(label, false);
  copy.addEventListener("click", () => {
    void navigator.clipboard.writeText(text).then(
      () => {
        announce("Copied.");
      },
      () => {
        announce("The browser did not allow copying. Select the text and copy it.");
      },
    );
  });
  return copy;
}

function agentsCard(
  agents: OutputOf<"workspace.agents"> | undefined,
  clients: OutputOf<"workspace.connectAgent"> | undefined,
): HTMLElement {
  const choices = clients?.clients ?? [];
  const select = h(
    "select",
    { id: "agent-client" },
    choices.map((c) => h("option", { value: c.value }, c.title)),
  );
  const show = button("Show setup", false);
  show.disabled = choices.length === 0;
  const out = h("div", { "aria-live": "polite" });
  onPress(show, out, async () => {
    const setup = await call("workspace.connectAgent", {
      client: select.value as NonNullable<OutputOf<"workspace.connectAgent">["client"]>,
    });
    const text = setup.setup?.text ?? "";
    const mcpJson = setup.mcpJson;
    return h(
      "div",
      { class: "notice wok", role: "status" },
      h("p", null, setup.answer),
      setup.setup?.file === undefined ? null : h("p", null, "Configuration file: ", path(setup.setup.file)),
      h("pre", { class: "wpre", "data-setup": true }, text),
      copyButton("Copy", text),
      setup.valid === undefined ? null : h("p", { class: "note" }, setup.valid),
      setup.next === undefined ? null : h("p", { class: "note" }, setup.next),
      mcpJson === undefined
        ? null
        : h(
            "div",
            { "data-mcp-json": true },
            h("h3", null, "Entry for .mcp.json"),
            h("p", null, "Folder of .mcp.json: ", path(mcpJson.folder)),
            mcpJson.entries.map((entry) =>
              h(
                "div",
                { "data-systems": entry.systems },
                h("p", null, `For ${entry.title}:`),
                h("pre", { class: "wpre" }, entry.text),
                copyButton(`Copy for ${entry.title}`, entry.text),
              ),
            ),
            mcpJson.windowsMissing === undefined ? null : h("p", { class: "note" }, mcpJson.windowsMissing),
            h("p", { class: "note" }, mcpJson.note),
          ),
    );
  });
  const connected = agents?.connected ?? [];
  return card(
    "AI agents",
    agents === undefined
      ? null
      : h(
          "p",
          null,
          connected.length > 0
            ? `Connected now: ${connected.map((c) => `${c.client ?? "an agent"} since ${new Date(c.since).toLocaleString()}`).join(", ")}.`
            : agents.last === null
              ? "No agent was connected to this workspace yet."
              : `No agent is connected now. Last connected: ${agents.last.client ?? "an agent"}, ${new Date(agents.last.at).toLocaleString()}.`,
        ),
    h(
      "p",
      { class: "note" },
      "An agent works on this workspace through ReqSeq's MCP server. Choose its program to see how to connect it.",
    ),
    h(
      "p",
      { class: "note" },
      "ReqSeq adds its entry to Claude Desktop, Claude Code and Codex CLI itself: ",
      clientsLink("Clients on this computer"),
      ".",
    ),
    h(
      "div",
      { class: "frow" },
      h("div", { class: "fld" }, h("label", { for: "agent-client" }, "Program"), select),
      show,
    ),
    out,
  );
}

function themeCard(): HTMLElement {
  const options: readonly [Theme, string][] = [
    ["system", "As the system"],
    ["light", "Light"],
    ["dark", "Dark"],
  ];
  const chosen = theme();
  return card(
    "Appearance",
    h(
      "fieldset",
      { class: "radios" },
      h("legend", null, "Colours"),
      options.map(([value, label]) => {
        const input = h("input", {
          type: "radio",
          name: "theme",
          id: `theme-${value}`,
          value,
          checked: chosen === value,
        });
        input.addEventListener("change", () => {
          if (input.checked) {
            setTheme(value);
          }
        });
        return h("span", { class: "radio" }, input, h("label", { for: `theme-${value}` }, label));
      }),
    ),
    h("p", { class: "note" }, "Kept in this browser."),
  );
}

/** The pinned ReqSeq version of the workspace file as the settings show it. */
const pinnedText = (pinned: string | null): string => pinned ?? "None";

/**
 * The pinned ReqSeq version in the settings (SR-255): what the workspace file pins next to the running ReqSeq version,
 * the finding of `workspace.status` on it, and, when its output names "Pin ReqSeq version" as the next step,
 * the button that pins the running ReqSeq version after a confirmation. `shownAlso` are the other places of the page
 * that show the pinned ReqSeq version; they are updated after the pin.
 */
function pinRows(
  status: OutputOf<"workspace.status">,
  info: OutputOf<"tool.info">,
  shownAlso: readonly HTMLElement[],
): { readonly row: Child; readonly box: HTMLElement } {
  const running = info.versions.cli;
  const value = h("span", null, pinnedText(info.workspace.pinnedVersion));
  const row = [
    h("dt", null, "Pinned ReqSeq version"),
    h(
      "dd",
      { "data-pinned": true },
      value,
      h("span", { class: "fhelp inl" }, ` · this is ReqSeq ${running}`),
    ),
  ];
  const box = h("div", { class: "wpin" });
  const out = h("div", { "aria-live": "polite" });
  const findings = (status.problems ?? []).filter((p) => PIN_FINDINGS.includes(p.code));
  const canPin = (status.next ?? []).some((step) => step.command === "workspace.pinVersion");

  const pinButton = button(`Pin ReqSeq ${running}`, false);
  const confirm = h(
    "div",
    { class: "notice", role: "group", "aria-label": "Pin ReqSeq version" },
    h(
      "p",
      null,
      `Everyone who works on this workspace, and its pipeline, then needs ReqSeq ${running}. Decide this with them; an AI agent only proposes it.`,
    ),
  );
  const ok = button(`Pin ReqSeq ${running}`);
  const cancel = button("Cancel", false);
  confirm.append(h("div", { class: "pinrow" }, ok, cancel));
  const ask = h("div", { class: "pinrow" }, pinButton);

  pinButton.addEventListener("click", () => {
    ask.replaceWith(confirm);
    ok.focus();
  });
  cancel.addEventListener("click", () => {
    confirm.replaceWith(ask);
    pinButton.focus();
  });
  onPress(ok, out, async () => {
    const pinned = await call("workspace.pinVersion");
    for (const shown of [value, ...shownAlso]) {
      shown.textContent = pinnedText(pinned.pinnedVersion);
    }
    box.replaceChildren(out);
    return result(pinned.answer, h("p", null, path(pinned.file)));
  });

  box.append(
    ...findings.map((p) =>
      h("div", { class: p.severity === "warning" ? "notice wwarn" : "notice" }, h("p", null, p.message)),
    ),
    ...(canPin ? [ask] : []),
    out,
  );
  return { row, box };
}

function versionCard(info: OutputOf<"tool.info">, pinned: HTMLElement): HTMLElement {
  const delivered = info.build.development !== true && info.build.commit !== undefined;
  const build = !delivered
    ? "Built from a checkout"
    : `Commit ${shortCommits(info.build.commit)}${info.build.date === undefined ? "" : `, ${new Date(info.build.date).toLocaleDateString()}`}`;
  return card(
    "ReqSeq version",
    h(
      "dl",
      { class: "facts-list" },
      h("dt", null, "Command line"),
      h("dd", null, info.versions.cli),
      h("dt", null, "MCP server"),
      h("dd", null, info.versions.mcp),
      h("dt", null, "Pinned ReqSeq version"),
      pinned,
      h("dt", null, "Build"),
      h("dd", delivered ? fullOnHover(info.build.commit ?? "") : null, build),
      h("dt", null, "Operating system"),
      h("dd", null, `${info.build.platform} ${info.build.arch}, Node ${info.runtime.node}`),
      h("dt", null, "Documentation"),
      h("dd", null, path(info.documentation.online)),
      h("dt", null, "Releases"),
      h("dd", null, path(info.documentation.releases)),
    ),
    h(
      "div",
      { class: "licence" },
      info.license.notice.map((line) => h("p", null, line)),
    ),
  );
}

async function settingsPage(route: Route): Promise<HTMLElement | undefined> {
  const [status, info, mermaid, agents, clients] = await Promise.all([
    call("workspace.status"),
    call("tool.info"),
    call("metamodel.mermaid").catch(() => undefined),
    call("workspace.agents").catch(() => undefined),
    call("workspace.connectAgent").catch(() => undefined),
  ]);
  if (!isCurrent(route)) {
    return undefined;
  }
  const pinnedInVersion = h("dd", { "data-pinned": true }, pinnedText(info.workspace.pinnedVersion));
  const pin = pinRows(status, info, [pinnedInVersion]);
  return page(
    "w-settings",
    "Settings",
    "The workspace, its metamodel, AI agents, the appearance and the ReqSeq version.",
    card(
      "Workspace",
      h(
        "dl",
        { class: "facts-list" },
        h("dt", null, "Name"),
        h("dd", null, status.name),
        h("dt", null, "Folder"),
        h("dd", null, path(info.workspace.path)),
        h("dt", null, "Metamodel"),
        h(
          "dd",
          null,
          `${status.metamodel.repository}: `,
          path(status.metamodel.path),
          status.metamodel.valid ? null : " (faulty)",
        ),
        h("dt", null, "Elements"),
        h("dd", { class: "num" }, String(info.workspace.elements)),
        pin.row,
      ),
      pin.box,
      status.readOnly
        ? h(
            "p",
            { class: "notice bad" },
            "The workspace opens read only: its metamodel is missing or faulty.",
          )
        : null,
      h("h3", null, "Repositories"),
      table(
        ["Repository", "Place", "State"],
        status.repositories.map((r) => [
          r.name,
          r.absolutePath === undefined ? (r.path === undefined ? "" : path(r.path)) : path(r.absolutePath),
          !r.available ? "Not on this machine" : r.readOnly === true ? "Read only" : "Available",
        ]),
      ),
      status.evidence.length === 0
        ? null
        : [
            h("h3", null, "Evidence"),
            table(
              ["Repository", "Folder", "State"],
              status.evidence.map((e) => [
                e.repository,
                path(e.folder ?? e.path),
                e.available ? "Read" : "Not read",
              ]),
            ),
          ],
      problemList((status.problems ?? []).filter((p) => !PIN_FINDINGS.includes(p.code))),
    ),
    metamodelCard(mermaid),
    agentsCard(agents, clients),
    themeCard(),
    versionCard(info, pinnedInVersion),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The clients on this computer (SR-267 AK5, AK2): with or without a workspace, each with what `tool.clients` says of
// its entry and the decision remembered for it, and buttons that add and remove the entry of each one

/** The rows of the clients; each button runs its command for its one client and shows the output in `out`. */
function clientRows(survey: Survey, out: HTMLElement, again: () => Promise<void>): HTMLElement {
  const act = (
    name: "tool.addToClients" | "tool.removeFromClients",
    client: ClientName,
    words: string,
  ): HTMLButtonElement => {
    const b = h(
      "button",
      { type: "button", class: "btn sm", "aria-label": `${words} ${CLIENT_NAMES[client]}` },
      words,
    );
    onPress(b, out, async () => {
      const { shown } = await runAndShow(name, [client]);
      // The output stays even when reading the clients again fails (AK2).
      try {
        await again();
      } catch (error) {
        return h("div", null, shown, errorBox(error));
      }
      return shown;
    });
    return b;
  };
  return h(
    "div",
    { class: "tscroll" },
    h(
      "table",
      { class: "wtable ctable" },
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          h("th", { scope: "col" }, "Client"),
          h("th", { scope: "col" }, "Entry"),
          h("th", { scope: "col" }, "Decision"),
          h("th", { scope: "col" }, h("span", { class: "sr" }, "Actions")),
        ),
      ),
      h(
        "tbody",
        null,
        survey.clients.map((client) =>
          h(
            "tr",
            { "data-client": client.client },
            h("th", { scope: "row" }, CLIENT_NAMES[client.client]),
            h("td", null, entryWords(client)),
            h("td", null, decisionWords(client)),
            h(
              "td",
              null,
              act("tool.addToClients", client.client, "Add"),
              act("tool.removeFromClients", client.client, "Remove"),
            ),
          ),
        ),
      ),
    ),
  );
}

async function clientsPage(route: Route): Promise<HTMLElement | undefined> {
  const first = await call("tool.clients");
  if (!isCurrent(route)) {
    return undefined;
  }
  const out = h("div", { "aria-live": "polite" });
  const shown = h("div", { class: "cbody" });
  const draw = (survey: Survey): void => {
    shown.replaceChildren(
      h(
        "div",
        null,
        h("p", null, survey.answer),
        survey.translocated === undefined ? null : h("p", { class: "notice bad" }, survey.translocated),
        survey.decisionsUnreadable === undefined
          ? null
          : h("p", { class: "notice bad" }, survey.decisionsUnreadable),
        clientRows(survey, out, again),
      ),
    );
  };
  const again = async (): Promise<void> => {
    draw(await call("tool.clients"));
  };
  draw(first);
  return page(
    "w-clients",
    "Clients on this computer",
    "The clients of AI agents that ReqSeq adds itself to, with ReqSeq's entry in the configuration of each.",
    isOpen() ? null : h("p", null, h("a", { class: "link", href: `#${WORKSPACES}` }, "Back to Workspaces")),
    card(
      "Clients",
      h(
        "p",
        { class: "note" },
        "Add writes the entry reqseq, which starts the MCP server of this ReqSeq; Remove takes the entry reqseq out, whatever program it names. ReqSeq remembers each choice.",
      ),
      shown,
      out,
    ),
    isOpen()
      ? card(
          "Another client",
          h(
            "p",
            null,
            "Settings shows the setup for each client to enter by hand, under AI agents: ",
            h("a", { class: "link", href: hashOf(AREA, "settings") }, "Settings"),
            ".",
          ),
        )
      : null,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Routes and rail

const PAGES: Readonly<
  Record<
    string,
    {
      readonly title: string;
      readonly draw: (route: Route) => Promise<HTMLElement | undefined>;
      /** A page with forms and their answers: a change of the workspace does not draw it again. */
      readonly form?: boolean;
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
  export: { title: "Export", draw: () => Promise.resolve(exportPage()), form: true },
  import: { title: "Import ReqIF", draw: () => Promise.resolve(importPage()), form: true },
  settings: { title: "Settings", draw: settingsPage, form: true },
  clients: { title: "Clients on this computer", draw: clientsPage, form: true },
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
  document.title = `${shown.title} · ReqSeq`;
}

addRoute(AREA, render);

/** How long the rail waits for the check, in milliseconds. */
const RAIL_WAIT = 1500;

/** Writes the count of problems into the rail drawn already, when the check answered after it was drawn. */
function showCount(): void {
  const link = document.querySelector<HTMLAnchorElement>(`.rail a[href="${hashOf(AREA, "problems")}"]`);
  if (link === null || checked?.epoch !== store.epoch) {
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
  order: 92,
  title: "Workspace",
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
      ...(checked?.epoch === store.epoch ? { count: brokenCount() } : {}),
      warn: problemsNow().some((p) => p.severity === "error"),
    },
    { href: hashOf(AREA, "export"), key: "w-export", name: "Export" },
    { href: hashOf(AREA, "import"), key: "w-import", name: "Import ReqIF" },
    { href: hashOf(AREA, "open"), key: "w-open", name: "Workspaces" },
    { href: hashOf(AREA, "settings"), key: "w-settings", name: "Settings" },
  ],
});
