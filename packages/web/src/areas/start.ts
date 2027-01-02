// Where a person starts in a workspace without requirements: the first steps, on the overview, and what creating the
// workspace wrote. The steps name the types of the workspace, whatever its metamodel calls them.
import "../css/start.css";
import type { OutputOf } from "../api.js";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import { announce, h } from "../dom.js";
import {
  creatable,
  deriving,
  firstSentence,
  inText,
  isInvalid,
  isNeed,
  isReq,
  typeDef,
  typeName,
  typesWith,
} from "../meaning.js";
import { HOME, hashOf } from "../router.js";
import { REDRAW } from "../layout.js";
import type { ElementPart } from "../store.js";
import { store } from "../store.js";
import { leadingBack } from "../way-back.js";
import { where } from "./problems.js";
import type { Problem } from "./workspace-parts.js";
import { button, path, result } from "./workspace-parts.js";

type Created = OutputOf<"workspace.init">;

// ---------------------------------------------------------------------------------------------------------------
// What creating the workspace wrote

/**
 * The output of the `workspace.init` this page ran last, until another page is opened or the workspace gets an element;
 * `elements` is how many it had when it was shown first.
 */
let created:
  { readonly output: Created; readonly name: string; readonly folder: string; elements?: number } | undefined;
export function setCreated(output: Created | undefined, name = "", folder = ""): void {
  created = output === undefined ? undefined : { output, name, folder };
}
/** Of the workspace shown: another one can be open by now. */
function createdNow(): Created | undefined {
  if (created?.name !== store.workspaceName) {
    return undefined;
  }
  created.elements ??= store.byId.size;
  return created.elements === store.byId.size ? created.output : undefined;
}
window.addEventListener("hashchange", () => {
  if (location.hash !== `#${HOME}`) {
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

/** The pages of the next steps after `workspace.init` (SR-226 AK2), by command, with the command's title. */
const NEXT_STEPS: Readonly<
  Record<string, { readonly title: string; readonly about?: string; readonly href: string }>
> = {
  "metamodel.get": {
    title: "Show metamodel",
    about: "the types, properties, relations and statuses elements can have",
    href: hashOf("w", "settings", "metamodel"),
  },
  "workspace.connectAgent": { title: "Connect AI agent", href: hashOf("w", "settings", "agents") },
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
function mcpJsonResult(mcp: NonNullable<Created["mcpJson"]>, refusals: readonly Problem[]): HTMLElement {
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
 * What `workspace.init` answered (SR-014 AK1, SR-227 AK8, SR-226 AK2): its sentence, the problems of a metamodel taken
 * as it is, the other problems with their place, `.mcp.json`, the files written, folded, and the next steps.
 */
export function createdResult(output: Created): HTMLElement {
  const refusals = (output.problems ?? []).filter((p) => p.code === "workspace.mcp-json-not-written");
  const others = (output.problems ?? []).filter((p) => p.code !== "workspace.mcp-json-not-written");
  const steps = output.next.flatMap((step) => NEXT_STEPS[step.command] ?? []);
  const { files } = output;
  return result(
    output.answer,
    output.existingMetamodel === undefined || output.existingMetamodel.problems.length === 0
      ? null
      : [
          h("p", null, "Problems of the metamodel it takes:"),
          placedProblems(output.existingMetamodel.problems),
        ],
    placedProblems(others),
    output.mcpJson === undefined ? placedProblems(refusals) : mcpJsonResult(output.mcpJson, refusals),
    files.length === 0
      ? null
      : h(
          "details",
          null,
          h("summary", null, "Show the files"),
          h(
            "ul",
            { class: "wfiles", "aria-label": "Files written" },
            files.map((f) => h("li", null, path(f))),
          ),
        ),
    steps.length === 0
      ? null
      : h(
          "p",
          { class: "wnext" },
          "Next: ",
          steps.map((s, at) => [
            at === 0 ? null : " · ",
            h("a", { href: s.href }, s.title),
            s.about === undefined ? null : ` (${s.about})`,
          ]),
        ),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The first steps

/**
 * The address to write an element that derives from `target` and starts in `packages`, with the way back `from`; none
 * without a type for it.
 */
export function deriveHref(
  target: { readonly id: string; readonly type?: string | undefined },
  from: string,
  packages: readonly string[] = [],
): { readonly href: string; readonly name: string; readonly kind: string } | undefined {
  const next = store.readOnly ? undefined : deriving(store.mm, target.type);
  return next === undefined
    ? undefined
    : {
        href: leadingBack(
          `#/new?${new URLSearchParams([
            ["type", next.type],
            ["relation", next.kind],
            ["target", target.id],
            ...packages.map((id) => ["package", id]),
          ]).toString()}`,
          from,
        ),
        name: inText(typeName(store.mm, next.type)),
        kind: next.kind,
      };
}

interface Step {
  readonly title: string;
  readonly text: string;
  readonly isDone?: boolean;
  readonly act?: { readonly name: string; readonly href: string } | undefined;
}

/** What a type is for, in one sentence of the metamodel. */
const about = (type: string): string => firstSentence(typeDef(store.mm, type)?.description);

/** The way to a new element of `type`; none where nothing can be written. */
const creating = (type: string): Step["act"] =>
  store.readOnly
    ? undefined
    : {
        name: `Create ${inText(typeName(store.mm, type))}`,
        href: leadingBack(`#/new?${new URLSearchParams({ type }).toString()}`, HOME),
      };

/** The way to the first requirement: from the one of `needs` it is for, where a requirement derives from it. */
function requiring(type: string, needs: readonly ElementPart[], isDerived: boolean): Step["act"] {
  const [first] = needs;
  if (!isDerived || first === undefined || store.readOnly) {
    return creating(type);
  }
  if (needs.length > 1) {
    return { name: "Choose what it is for", href: hashOf("l", "type", first.type ?? "") };
  }
  const derived = deriveHref(first, HOME);
  return derived === undefined ? undefined : { name: `Create ${derived.name}`, href: derived.href };
}

/** The steps from nothing to a requirement a test shows, for the types the workspace has. */
function stepsNow(): Step[] {
  const { mm } = store;
  const types = creatable(mm);
  const need = typesWith(mm, "need").find((type) => types.includes(type));
  const needs = [...store.byId.values()].filter((e) => isNeed(mm, e.type) && !isInvalid(mm, e.status));
  const derivation = deriving(mm, needs[0]?.type ?? need);
  const requirement = derivation?.type ?? typesWith(mm, "requirement").find((type) => types.includes(type));
  const isNeedNext = need !== undefined && needs.length === 0;
  return [
    ...(need === undefined
      ? []
      : [
          {
            title: `The first ${inText(typeName(mm, need))}`,
            text: about(need),
            isDone: !isNeedNext,
            act: isNeedNext ? creating(need) : undefined,
          },
        ]),
    ...(requirement === undefined
      ? []
      : [
          {
            title:
              derivation === undefined
                ? `The first ${inText(typeName(mm, requirement))}`
                : `A ${inText(typeName(mm, requirement))} for it`,
            text: about(requirement),
            act: isNeedNext ? undefined : requiring(requirement, needs, derivation !== undefined),
          },
          { title: "A test that shows it", text: "Its tab Evidence says how a test counts for it." },
        ]),
  ];
}

/** Whether the workspace has no requirement yet, and a step to take. */
export const isStarting = (): boolean =>
  store.epoch > 0 &&
  ![...store.byId.values()].some((e) => isReq(store.mm, e.type)) &&
  stepsNow().some(({ isDone }) => isDone !== true);

/** The first steps as a list; the one to do now has a button. */
export const firstSteps = (): HTMLElement =>
  h(
    "ol",
    { class: "first-steps" },
    stepsNow().map(({ title, text, isDone = false, act }) =>
      h(
        "li",
        { class: isDone ? "is-done" : act === undefined ? null : "is-now" },
        h("strong", null, title, isDone ? h("span", { class: "sr" }, " (done)") : null),
        text === "" || isDone ? null : h("p", { class: "note" }, text),
        act === undefined ? null : h("a", { class: "btn primary", href: act.href }, act.name),
      ),
    ),
  );

/** Leads from what creating the workspace wrote to the overview of the elements that were there before. */
function showOverview(): HTMLButtonElement {
  const show = button("Show the overview", true);
  show.addEventListener("click", () => {
    created = undefined;
    window.dispatchEvent(new Event(REDRAW));
  });
  return show;
}

/** The sentence for a workspace whose element files cannot be read. */
const unread = (): Child =>
  h(
    "p",
    { class: "notice" },
    "No element could be read. ",
    h("a", { href: hashOf("w", "problems") }, "Problems"),
    " says why.",
  );

/** The overview of a workspace without elements, or of the one created just now; undefined for any other. */
export async function startPage(): Promise<HTMLElement | undefined> {
  const output = createdNow();
  if (output === undefined && (store.byId.size > 0 || !isStarting())) {
    return undefined;
  }
  // Elements whose files are faulty are missing in what was read.
  const hasErrors =
    store.byId.size === 0 &&
    (await call("workspace.check")).problems.some(({ severity }) => severity === "error");
  return h(
    "section",
    { class: "wpage", "aria-labelledby": "list-h" },
    h(
      "div",
      { class: "lh" },
      h("h1", { id: "list-h" }, "Overview"),
      store.byId.size > 0 ? null : hasErrors ? unread() : h("p", null, "The workspace has no elements yet."),
    ),
    h(
      "div",
      { class: "wbody" },
      isStarting()
        ? h(
            "section",
            { "aria-labelledby": "start-h" },
            h("h2", { id: "start-h" }, "First steps"),
            firstSteps(),
          )
        : null,
      output === undefined
        ? h(
            "p",
            { class: "note" },
            "Requirements in another tool? ",
            h("a", { href: hashOf("w", "import") }, "Import a ReqIF file"),
            ".",
          )
        : h(
            "section",
            { "aria-labelledby": "created-h", class: "wcreated" },
            h("h2", { id: "created-h" }, "Workspace created"),
            created === undefined || created.folder === ""
              ? null
              : h("p", { class: "note" }, "In the folder ", path(created.folder), "."),
            createdResult(output),
            store.byId.size === 0 ? null : showOverview(),
          ),
    ),
  );
}
