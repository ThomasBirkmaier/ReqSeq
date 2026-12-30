// The settings (`#/w/settings/<area>`): a menu of areas, each with its state, beside the area shown. Without an area
// a wide window shows the first one and a narrow one only the menu. Every value is what a catalog command answers.
import "../css/settings.css";
import type { OutputOf } from "../api.js";
import { call } from "../api.js";
import { dateText, dateTimeText } from "../dates.js";
import type { Child } from "../dom.js";
import { announce, copyButton, h, icon, s } from "../dom.js";
import { errorBox, frame } from "../layout.js";
import type { Metamodel } from "../meaning.js";
import { propDef, relKind, sentence, statusDef, statusRole, typeName, typesWith } from "../meaning.js";
import type { Route } from "../router.js";
import { hashOf, isCurrent } from "../router.js";
import { store } from "../store.js";
import type { Theme } from "../theme.js";
import { setTheme, theme } from "../theme.js";
import { PIN_FINDINGS, button, onPress, path, problemList, result } from "./workspace-parts.js";

type Status = OutputOf<"workspace.status">;
type Info = OutputOf<"tool.info">;
type Agents = OutputOf<"workspace.agents">;
type Setup = OutputOf<"workspace.connectAgent">;
type Client = NonNullable<Setup["client"]>;

/** The state of an area, as its entry in the menu shows it. */
interface State {
  readonly text: string;
  /** Something of it needs a look. */
  readonly warn?: boolean;
}

/** What every page of the settings reads: the menu shows the state of each area. */
interface Facts {
  readonly status: Status;
  readonly info: Info;
  readonly agents: Agents | undefined;
}

type Key = "workspace" | "agents" | "metamodel" | "appearance" | "about";

interface Area {
  readonly key: Key;
  readonly name: string;
  readonly sub: string;
  readonly state: (facts: Facts) => State;
  readonly draw: (facts: Facts) => Promise<Child> | Child;
  /** Whether the body drawn holds a choice or an answer of the person, which a change of the workspace leaves. */
  readonly keeps?: (body: HTMLElement) => boolean;
  /** Writes what such a body still says of the workspace. */
  readonly update?: (body: HTMLElement, facts: Facts) => void;
}

// ---------------------------------------------------------------------------------------------------------------
// Pieces

/** A part of an area, named by its heading; `quiet` keeps the heading for assistive technology. */
const part = (id: string, title: string, body: Child, { quiet = false } = {}): HTMLElement =>
  h(
    "section",
    { class: "sp", "aria-labelledby": `sp-${id}` },
    h("h2", { id: `sp-${id}`, class: quiet ? "sr" : null }, title),
    body,
  );

const hint = (...text: Child[]): HTMLElement => h("p", { class: "shint" }, text);

/** ReqSeq's text with its `code` marked as such. */
const withCode = (text: string): Child =>
  text.split("`").map((piece, at) => (at % 2 === 1 ? h("code", null, piece) : piece));

/** A text to paste elsewhere, with its button; `name` says what the button copies. */
const copyBox = (text: string, name: string, attrs: Readonly<Record<string, string | boolean>> = {}) =>
  h(
    "div",
    { class: "scopy" },
    h("pre", { class: "wpre", ...attrs }, text),
    copyButton("Copy", name, text, "Copied."),
  );

const fold = (title: string, ...body: Child[]): HTMLElement =>
  h("details", { class: "sfold" }, h("summary", null, title), h("div", null, body));

const line = (kind: "ok" | "none" | "warn", text: string, more?: string): HTMLElement =>
  h("p", { class: `sstate ${kind}` }, h("strong", null, text), more === undefined ? null : ` ${more}`);

// ---------------------------------------------------------------------------------------------------------------
// Workspace

/**
 * The problems the rest of the area does not say. An info on the workspace file or the metamodel is on the page
 * Problems; the others, such as a repository Git refuses to read, only `workspace.status` knows.
 */
const findings = (status: Status): NonNullable<Status["problems"]> =>
  (status.problems ?? []).filter(
    (p) =>
      !PIN_FINDINGS.includes(p.code) && !(p.severity === "info" && /^(?:workspace|metamodel)\./.test(p.code)),
  );

function workspaceState({ status, info }: Facts): State {
  if (status.readOnly) {
    return { text: "Opens read only", warn: true };
  }
  const missing = status.repositories.filter((r) => !r.available).length;
  if (missing > 0) {
    return {
      text: missing === 1 ? "1 repository missing" : `${String(missing)} repositories missing`,
      warn: true,
    };
  }
  const found = findings(status).filter((p) => p.severity !== "info").length;
  if (found > 0) {
    return { text: found === 1 ? "1 problem" : `${String(found)} problems`, warn: true };
  }
  if ((status.problems ?? []).some((p) => PIN_FINDINGS.includes(p.code) && p.severity !== "info")) {
    return { text: "ReqSeq version differs", warn: true };
  }
  const notes = findings(status).length;
  if (notes > 0) {
    return { text: notes === 1 ? "1 note" : `${String(notes)} notes` };
  }
  if (status.evidence.some((e) => !e.available)) {
    return { text: "Evidence not read" };
  }
  return info.workspace.pinnedVersion === null
    ? { text: "No ReqSeq version pinned" }
    : { text: "Sources and version OK" };
}

/** Where a folder of a repository lies, as the repository's name and the path in it. */
const placeIn = (repository: string, folder: string): string =>
  folder === "." ? repository : `${repository}/${folder}`;

/** One row per repository, the metamodel and the evidence of each repository, with what became of it. */
const sources = (status: Status): HTMLElement => {
  const row = (what: string, where: Child, state: string, good: boolean): HTMLElement =>
    h(
      "li",
      null,
      h("span", null, what),
      h("span", null, where),
      h("span", { class: `sst${good ? "" : " off"}` }, state),
    );
  return h(
    "ul",
    { class: "srows" },
    status.repositories.map((r) =>
      row(
        "Elements",
        [
          path(r.name),
          r.path === "." || (r.absolutePath ?? r.path) === undefined
            ? null
            : [" ", h("small", null, r.absolutePath ?? r.path)],
        ],
        !r.available ? "Not on this computer" : r.readOnly === true ? "Read only" : "Available",
        r.available,
      ),
    ),
    row(
      "Metamodel",
      path(placeIn(status.metamodel.repository, status.metamodel.path)),
      status.metamodel.valid ? "Valid" : "Faulty",
      status.metamodel.valid,
    ),
    status.evidence.map((e) =>
      row("Evidence", path(placeIn(e.repository, e.path)), e.available ? "Read" : "Not read", e.available),
    ),
  );
};

/**
 * The pinned ReqSeq version (SR-255): what the workspace file pins next to the running ReqSeq version, the finding of
 * `workspace.status` on it, and, when its output names "Pin ReqSeq version" as the next step, the button that pins
 * the running ReqSeq version after a confirmation.
 */
function pinned({ status, info }: Facts): HTMLElement {
  const running = info.versions.cli;
  const now = (version: string | null): HTMLElement => {
    const same = version === running;
    const shown = line(
      same ? "ok" : version === null ? "none" : "warn",
      version ?? "None pinned",
      same ? "the version you use" : `you use ${running}`,
    );
    shown.setAttribute("data-pinned", "");
    return shown;
  };
  const box = h("div", { class: "spin" });
  const out = h("div", { "aria-live": "polite" });
  const found = (status.problems ?? []).filter((p) => PIN_FINDINGS.includes(p.code));
  const canPin = (status.next ?? []).some((step) => step.command === "workspace.pinVersion");

  const pinButton = button(`Pin ReqSeq ${running}`, false);
  const ok = button(`Pin ReqSeq ${running}`);
  const cancel = button("Cancel", false);
  const confirm = h(
    "div",
    { class: "notice", role: "group", "aria-label": "Pin ReqSeq version" },
    h(
      "p",
      null,
      `Everyone who works on this workspace, and its pipeline, then needs ReqSeq ${running}. Decide this with them; an AI agent only proposes it.`,
    ),
    h("div", { class: "sbtns" }, ok, cancel),
  );
  const ask = h("div", { class: "sbtns" }, pinButton);

  pinButton.addEventListener("click", () => {
    ask.replaceWith(confirm);
    ok.focus();
  });
  cancel.addEventListener("click", () => {
    confirm.replaceWith(ask);
    pinButton.focus();
  });
  onPress(ok, out, async () => {
    const answer = await call("workspace.pinVersion");
    box.replaceChildren(now(answer.pinnedVersion), out);
    return result(answer.answer, h("p", null, path(answer.file)));
  });

  box.append(
    now(info.workspace.pinnedVersion),
    ...found.map((p) =>
      h("div", { class: p.severity === "warning" ? "notice wwarn" : "notice" }, h("p", null, p.message)),
    ),
    ...(canPin ? [ask] : []),
    out,
  );
  return box;
}

const workspaceArea = (facts: Facts): Child => {
  const { status, info } = facts;
  return [
    part("name", status.name, [
      status.readOnly
        ? h(
            "p",
            { class: "notice bad" },
            "The workspace opens read only: its metamodel is missing or faulty.",
          )
        : null,
      problemList(findings(status)),
      h(
        "div",
        { class: "sfolder" },
        path(info.workspace.path),
        copyButton("Copy path", "Copy path of the workspace", info.workspace.path, "Path copied."),
      ),
    ]),
    part("sources", "What ReqSeq reads", sources(status)),
    part("version", "ReqSeq version for this workspace", [
      hint("The version everyone who works here should use, so all get the same results."),
      pinned(facts),
    ]),
  ];
};

// ---------------------------------------------------------------------------------------------------------------
// AI agents

const clientName = (client: string | null | undefined): string => client ?? "An agent";

function agentsState({ agents }: Facts): State {
  const [first, ...rest] = agents?.connected ?? [];
  if (first !== undefined) {
    return {
      text:
        rest.length === 0 ? `${clientName(first.client)} connected` : `${String(rest.length + 1)} connected`,
    };
  }
  if (agents?.recorded !== true) {
    return { text: "Connections not known" };
  }
  return { text: agents.last === null ? "None connected yet" : "None connected now" };
}

const connection = (agents: Agents): Child =>
  agents.connected.length > 0
    ? agents.connected.map((c) =>
        line("ok", `${clientName(c.client)} is connected`, `since ${dateTimeText(c.since)}`),
      )
    : !agents.recorded
      ? line("none", "Connections not known", "This installation keeps no record of them.")
      : agents.last === null
        ? line("none", "No agent has connected to this workspace yet")
        : line(
            "none",
            "No agent is connected now",
            `Last connected: ${clientName(agents.last.client)}, ${dateTimeText(agents.last.at)}`,
          );

/** The entry for `.mcp.json` (SR-227 AK7), one system at a time, this computer's first. */
function teamEntry(mcp: NonNullable<Setup["mcpJson"]>, windows: boolean): Child {
  const own = windows ? "windows" : "macos-linux";
  const shown = h("div", { class: "smcp" });
  const boxes = mcp.entries.map((entry) => {
    const box = h(
      "div",
      { "data-systems": entry.systems },
      copyBox(entry.text, `Copy the entry for ${entry.title}`),
    );
    return { entry, box };
  });
  const start = boxes.find((b) => b.entry.systems === own) ?? boxes[0];
  const show = (systems: string | undefined): void => {
    for (const { entry, box } of boxes) {
      box.hidden = entry.systems !== systems;
    }
  };
  show(start?.entry.systems);
  shown.append(...boxes.map((b) => b.box));
  return [
    hint("For a Git repository: put this into .mcp.json in ", path(mcp.folder), " and commit it."),
    boxes.length < 2
      ? null
      : h(
          "fieldset",
          { class: "sseg" },
          h("legend", { class: "sr" }, "Operating system"),
          boxes.map(({ entry }) =>
            choice("mcp-system", entry.systems, entry.title, entry === start?.entry, () => {
              show(entry.systems);
            }),
          ),
        ),
    shown,
    mcp.windowsMissing === undefined ? null : hint(mcp.windowsMissing),
    hint(mcp.note),
  ];
}

/** One choice of a group of radio buttons drawn as buttons. */
function choice(
  name: string,
  value: string,
  label: Child,
  checked: boolean,
  chosen: () => void,
): HTMLElement {
  const input = h("input", { type: "radio", name, value, checked });
  input.addEventListener("change", () => {
    if (input.checked) {
      chosen();
    }
  });
  return h("label", null, input, h("span", null, label));
}

const setupSteps = (setup: Setup, windows: boolean): Child => [
  h(
    "ol",
    { class: "ssteps" },
    h(
      "li",
      null,
      h("p", null, setup.answer),
      copyBox(setup.setup?.text ?? "", "Copy the setup", { "data-setup": true }),
      setup.note === undefined ? null : hint(withCode(setup.note)),
    ),
    (setup.steps ?? []).map((step) => h("li", null, h("p", null, withCode(step)))),
  ),
  h(
    "div",
    { class: "sfolds" },
    setup.skillFiles === undefined
      ? null
      : fold(
          "Teach the agent how to work with ReqSeq",
          hint(setup.skillFiles.note),
          copyBox(setup.skillFiles.command, "Copy the command for the skill files", { "data-skill": true }),
        ),
    setup.mcpJson === undefined
      ? null
      : fold(
          "Share the connection with your team",
          h("div", { "data-mcp-json": true }, teamEntry(setup.mcpJson, windows)),
        ),
    setup.valid === undefined ? null : fold("If the agent no longer finds ReqSeq", hint(setup.valid)),
  ),
];

const connectTitle = (agents: Agents | undefined): string =>
  (agents?.connected.length ?? 0) > 0 ? "Connect another agent" : "Connect an agent";

/** The connection and the title below it; the program chosen and its setup stay. */
function updateConnection(body: HTMLElement, { agents }: Facts): void {
  if (agents !== undefined) {
    body.querySelector("[data-connection]")?.replaceChildren(h("div", null, connection(agents)));
  }
  body.querySelector("#sp-connect")?.replaceChildren(connectTitle(agents));
}

async function agentsArea({ agents, info }: Facts): Promise<Child> {
  const clients = (await call("workspace.connectAgent")).clients ?? [];
  const out = h("div", { class: "ssetup" });
  const windows = info.build.platform === "win32";
  /** The choice made last: an earlier one that answers later is not shown. */
  let latest: Client | undefined;
  const show = async (client: Client, { say = true } = {}): Promise<void> => {
    latest = client;
    let shown: Child;
    let said = "";
    try {
      const setup = await call("workspace.connectAgent", { client });
      shown = setupSteps(setup, windows);
      said = setup.answer;
    } catch (error) {
      shown = errorBox(error);
    }
    if (latest !== client) {
      return;
    }
    out.replaceChildren(h("div", null, shown));
    if (say && said !== "") {
      announce(said);
    }
  };
  const first = clients[0];
  if (first !== undefined) {
    await show(first.value, { say: false });
  }
  return [
    agents === undefined
      ? null
      : part(
          "connection",
          "Connection",
          h("div", { "data-connection": true }, h("div", null, connection(agents))),
          { quiet: true },
        ),
    part("connect", connectTitle(agents), [
      h(
        "fieldset",
        { class: "sprogs" },
        h("legend", { class: "sr" }, "Program"),
        clients.map((c) => choice("agent-client", c.value, c.title, c === first, () => void show(c.value))),
      ),
      out,
    ]),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Metamodel, read only

type Property = Metamodel["properties"][number];
type Relation = Metamodel["relations"][number];
type Type = Metamodel["types"][number];

/** A name inside a sentence: "System requirement" becomes "system requirement", "ECU" stays. */
const inText = (name: string): string => name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());

const typeWords = (mm: Metamodel, keys: readonly string[] | undefined): string =>
  keys === undefined
    ? "any type"
    : keys.length === 0
      ? "no type"
      : keys.map((key) => inText(typeName(mm, key))).join(", ");

/** What a property holds, in words; a choice by its values. */
function holds(mm: Metamodel, p: Property): string {
  const many = p.many === true;
  switch (p.kind) {
    case "choice":
      return `${many ? "Several of: " : ""}${(p.choices ?? []).map((c) => c.name).join(", ")}`;
    case "relation":
      return `${many ? "Links" : "Link"} to ${typeWords(mm, p["target-types"])}`;
    case "text":
      return many ? "List of texts" : "Text";
    case "number":
    case "date":
      return `${p.kind.charAt(0).toUpperCase()}${p.kind.slice(1)}${many ? ", several" : ""}`;
  }
}

const propertyRows = (mm: Metamodel, properties: readonly Property[]): HTMLElement =>
  h(
    "dl",
    { class: "sprops" },
    properties.map((p) => [
      h("dt", null, sentence(p.name)),
      h("dd", null, holds(mm, p), p.description === undefined ? null : h("small", null, p.description)),
    ]),
  );

/**
 * The limits of a relation kind for elements of `type`: a limit on a type holds for its subtypes as well. Without
 * `type`, all of them, each with the type it is for.
 */
const limitWords = (mm: Metamodel, r: Relation, type: Type | undefined): string => {
  const words = (r.limits ?? [])
    .filter((l) => {
      const from = l["source-type"];
      return type === undefined || from === undefined || from === type.key || type.ancestors.includes(from);
    })
    .map((l) => {
      const count = [
        l.min === undefined ? undefined : `at least ${String(l.min)}`,
        l.max === undefined ? undefined : `at most ${String(l.max)}`,
      ].filter((x) => x !== undefined);
      const from = l["source-type"];
      const each = type === undefined && from !== undefined ? ` for each ${typeWords(mm, [from])}` : "";
      return `${count.join(", ")} ${typeWords(mm, [l["target-type"]])}${each}`;
    });
  return words.length === 0 ? "" : ` (${words.join("; ")})`;
};

const relationRows = (mm: Metamodel, relations: readonly Relation[], type?: Type): HTMLElement =>
  h(
    "ul",
    { class: "srels" },
    relations.map((r) =>
      h(
        "li",
        null,
        sentence(r.name),
        " ",
        h("span", null, `${typeWords(mm, r["target-types"])}${limitWords(mm, r, type)}`),
      ),
    ),
  );

const group = (title: string, body: Child): HTMLElement => h("div", null, h("h3", null, title), body);

function typeRow(mm: Metamodel, type: Type, kinds: readonly string[], open: boolean): HTMLElement {
  const defs = (required: boolean): Property[] =>
    type.properties
      .filter((key) => type.required.includes(key) === required)
      .map((key) => propDef(mm, key))
      .filter((p) => p !== undefined);
  const own = kinds
    .map((key) => relKind(mm, key))
    .filter((r) => r !== undefined)
    .filter((r) => r["source-types"] !== undefined);
  const statuses = type.statuses.map((key) => statusDef(mm, key)).filter((x) => x !== undefined);
  return h(
    "details",
    { class: "stype", open, "data-type": type.key, "data-open-key": `type:${type.key}` },
    h(
      "summary",
      null,
      h("code", null, type.prefix),
      h("strong", null, sentence(type.name)),
      h(
        "span",
        { class: "spills" },
        statuses.map((x) => h("span", { class: `pill st-${statusRole(mm, x.key)}` }, x.name)),
      ),
    ),
    h(
      "div",
      null,
      defs(true).length === 0 ? null : group("Must have", propertyRows(mm, defs(true))),
      defs(false).length === 0 ? null : group("Can have", propertyRows(mm, defs(false))),
      own.length === 0 ? null : group("Relations of its own", relationRows(mm, own, type)),
      statuses.length === 0
        ? null
        : group(
            "Statuses",
            h(
              "dl",
              { class: "sprops" },
              statuses.map((x) => [
                h("dt", null, x.name),
                h(
                  "dd",
                  null,
                  x.initial === true
                    ? "New elements get it"
                    : x.invalid === true
                      ? "No longer valid"
                      : "Valid",
                  x.description === undefined ? null : h("small", null, x.description),
                ),
              ]),
            ),
          ),
    ),
  );
}

const elementTypes = (mm: Metamodel): Metamodel["types"] => mm.types.filter((t) => !t.abstract);

function metamodelState({ status }: Facts): State {
  if (!status.metamodel.valid) {
    return { text: "Missing or faulty", warn: true };
  }
  const count = elementTypes(store.mm).length;
  return { text: count === 1 ? "1 type of elements" : `${String(count)} types of elements` };
}

async function metamodelArea({ status }: Facts): Promise<Child> {
  const [mermaid, mm] = await Promise.all([
    call("metamodel.mermaid").catch(() => undefined),
    call("metamodel.get"),
  ]);
  const types = elementTypes(mm);
  const { valid } = status.metamodel;
  const faulty = valid
    ? null
    : h(
        "p",
        { class: "notice bad" },
        "The metamodel is missing or faulty, so the workspace opens read only. ",
        h("a", { href: hashOf("w", "problems") }, "Show the problems"),
      );
  if (types.length === 0) {
    return part("types", "Types", faulty ?? hint("The metamodel has no types."), { quiet: true });
  }
  const first = typesWith(mm, "requirement")[0] ?? types[0]?.key;
  const shared = mm.relations.filter((r) => r["source-types"] === undefined);
  const used = new Set(mm.types.flatMap((t) => t.properties));
  const unused = mm.properties.filter((p) => !used.has(p.key));
  return [
    part(
      "types",
      "Types",
      [
        faulty,
        h(
          "div",
          null,
          types.map((t) =>
            typeRow(
              mm,
              t,
              (mm.relationKinds[t.key] ?? []).map((k) => k.kind),
              t.key === first,
            ),
          ),
        ),
      ],
      { quiet: true },
    ),
    shared.length === 0 ? null : part("shared", "Relations every type can have", relationRows(mm, shared)),
    unused.length === 0 ? null : part("unused", "Properties no type uses", propertyRows(mm, unused)),
    mermaid === undefined || !valid
      ? null
      : part(
          "diagram",
          "Diagram",
          fold(
            "The metamodel as a diagram",
            hint("In Mermaid, for a document or a wiki."),
            copyBox(mermaid.mermaid, "Copy as Mermaid"),
          ),
          { quiet: true },
        ),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Appearance

const THEMES: readonly { readonly value: Theme; readonly label: string }[] = [
  { value: "system", label: "As the system" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const themeState = (): State => ({ text: THEMES.find((t) => t.value === theme())?.label ?? "" });

/** A small drawing of a page in one look; the class picks its colours. */
const miniature = (look: "light" | "dark"): SVGElement => {
  const bar = (cls: string, x: number, y: number, width: number, height: number, rx = 2): SVGElement =>
    s("rect", { class: cls, x, y, width, height, rx });
  return s(
    "g",
    { class: `mini-${look}` },
    bar("mp", 0, 0, 164, 104, 0),
    bar("mb", 0, 0, 44, 104, 0),
    bar("mi", 8, 10, 20, 6),
    [24, 34, 44].map((y, at) => bar("ml", 8, y, [28, 22, 26][at] ?? 24, 4)),
    bar("mi", 56, 14, 46, 7),
    [34, 44, 54].map((y, at) => bar("ml", 56, y, [92, 78, 86][at] ?? 80, 4)),
    bar("ma", 56, 74, 34, 13, 3),
  );
};

const picture = (value: Theme): SVGElement =>
  s(
    "svg",
    { viewBox: "0 0 164 104", "aria-hidden": "true" },
    value === "system"
      ? [
          miniature("light"),
          s("clipPath", { id: "mini-half" }, s("rect", { x: 82, y: 0, width: 82, height: 104 })),
          s("g", { "clip-path": "url(#mini-half)" }, miniature("dark")),
        ]
      : miniature(value),
  );

const appearanceArea = (): Child =>
  part(
    "colours",
    "Colours",
    h(
      "fieldset",
      { class: "sthemes" },
      h("legend", { class: "sr" }, "Colours"),
      THEMES.map((t) =>
        choice("theme", t.value, [picture(t.value), t.label], t.value === theme(), () => {
          setTheme(t.value);
          showState("appearance", themeState());
        }),
      ),
    ),
    { quiet: true },
  );

// ---------------------------------------------------------------------------------------------------------------
// About ReqSeq

/** The details of `tool.info` for a bug report, one per line. */
function details(info: Info): string {
  const { build } = info;
  const delivered = build.development !== true && build.commit !== undefined;
  const rows: readonly (readonly [string, string])[] = [
    ["Command line", info.versions.cli],
    ["MCP server", info.versions.mcp],
    [
      "Build",
      delivered
        ? `Commit ${build.commit}${build.date === undefined ? "" : `, ${dateText(build.date)}`}`
        : "Built from a checkout",
    ],
    ["Operating system", `${build.platform} ${build.arch}`],
    ["Node", info.runtime.node],
    ["Pinned ReqSeq version", info.workspace.pinnedVersion ?? "None"],
  ];
  return rows.map(([name, value]) => `${name}: ${value}`).join("\n");
}

function aboutArea({ info }: Facts): Child {
  const pin = info.workspace.pinnedVersion;
  const address = (what: string, url: string): HTMLElement =>
    h(
      "li",
      null,
      h("span", null, what),
      h("span", null, path(url)),
      copyButton("Copy", `Copy the address: ${what}`, url, "Address copied."),
    );
  return [
    part(
      "reqseq",
      "ReqSeq",
      h(
        "div",
        { class: "sver" },
        icon.logo(),
        h(
          "p",
          null,
          h("strong", null, `ReqSeq ${info.versions.cli}`),
          pin === null
            ? "This workspace pins no version."
            : pin === info.versions.cli
              ? "The version this workspace asks for."
              : `This workspace asks for ${pin}.`,
        ),
      ),
      { quiet: true },
    ),
    part(
      "more",
      "Read more",
      h(
        "ul",
        { class: "srows" },
        address("Documentation", info.documentation.online),
        address("Releases", info.documentation.releases),
      ),
    ),
    part("details", "Details", fold("Details for a bug report", copyBox(details(info), "Copy the details")), {
      quiet: true,
    }),
    part(
      "license",
      "License",
      h(
        "div",
        { class: "licence" },
        info.license.notice.map((text) => h("p", null, text)),
      ),
      { quiet: true },
    ),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// The menu and the page

const GROUPS: readonly { readonly title: string; readonly areas: readonly Area[] }[] = [
  {
    title: "This workspace",
    areas: [
      {
        key: "workspace",
        name: "Workspace",
        sub: "Where this specification lives and what ReqSeq reads.",
        state: workspaceState,
        draw: workspaceArea,
        keeps: (body) => body.querySelector('.spin [role="group"], .spin [aria-live]:not(:empty)') !== null,
      },
      {
        key: "agents",
        name: "AI agents",
        sub: "Let an AI program such as Claude Code work on this specification.",
        state: agentsState,
        draw: agentsArea,
        keeps: () => true,
        update: updateConnection,
      },
      {
        key: "metamodel",
        name: "Metamodel",
        sub: "Which types of elements this workspace has, and what each one carries. Read only here.",
        state: metamodelState,
        draw: metamodelArea,
      },
    ],
  },
  {
    title: "ReqSeq on this computer",
    areas: [
      {
        key: "appearance",
        name: "Appearance",
        sub: "Light or dark. Kept in this browser.",
        state: themeState,
        draw: appearanceArea,
        keeps: () => true,
      },
      {
        key: "about",
        name: "About ReqSeq",
        sub: "Version, documentation and license.",
        state: ({ info }) => ({ text: `Version ${info.versions.cli}` }),
        draw: aboutArea,
      },
    ],
  },
];

const AREAS: readonly Area[] = GROUPS.flatMap((g) => g.areas);

const SIGNS: Readonly<Record<Key, string>> = {
  workspace: "M2 5a1 1 0 0 1 1-1h4l1.5 2H15a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z",
  agents: "M7 2v4M11 2v4M4.5 6h9v3a4.5 4.5 0 0 1-9 0zM9 13.5V16",
  metamodel: "M2 3h5.5v4.5H2zM10.5 10.5H16V15h-5.5zM4.75 7.5V13h5.75",
  appearance: "M9 2.5a6.5 6.5 0 1 0 0 13zM9 2.5a6.5 6.5 0 0 1 0 13",
  about: "M9 2.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM9 8.2v4M9 5.6v.1",
};

/** The address of an area of the settings. */
const areaHref = (key: Key): string => hashOf("w", "settings", key);
const MENU = hashOf("w", "settings");

const stateParts = (state: State): readonly [string, string] => [
  state.text,
  state.warn === true ? "warn" : "",
];

/** Writes the state of an area into the menu drawn already. */
function showState(key: Key, state: State): void {
  const [text, look] = stateParts(state);
  const small = document.querySelector<HTMLElement>(`.smenu [data-area="${key}"] small`);
  if (small !== null) {
    small.textContent = text;
    small.className = look;
  }
}

const areaOf = (route: Route): Area | undefined => AREAS.find((a) => a.key === route.parts[2]);

const readFacts = async (): Promise<Facts> => {
  const [status, info, agents] = await Promise.all([
    call("workspace.status"),
    call("tool.info"),
    call("workspace.agents").catch(() => undefined),
  ]);
  return { status, info, agents };
};

/**
 * After a change of the workspace: writes the states of the menu anew, and the area in its place, with its scroll
 * position and its rows as open as they were, unless it holds a choice or an answer. `page` is the page drawn.
 */
export async function refreshSettings(route: Route, page: HTMLElement): Promise<void> {
  const area = areaOf(route) ?? AREAS[0];
  const body = page.querySelector<HTMLElement>(".wbody");
  if (area === undefined || body === null) {
    return;
  }
  const facts = await readFacts();
  const keeps = (): boolean => area.keeps?.(body) === true;
  const drawnAnew = keeps() ? undefined : h("div", null, await area.draw(facts));
  if (!isCurrent(route) || !page.isConnected) {
    return;
  }
  for (const a of AREAS) {
    showState(a.key, a.state(facts));
  }
  if (drawnAnew === undefined || keeps()) {
    area.update?.(body, facts);
    return;
  }
  const rows = (root: HTMLElement): HTMLDetailsElement[] => [...root.querySelectorAll("details")];
  const nameOf = (row: HTMLElement): string =>
    row.dataset["openKey"] ?? row.querySelector("summary")?.textContent ?? "";
  const open = new Map(rows(body).map((row) => [nameOf(row), row.open]));
  for (const row of rows(drawnAnew)) {
    row.open = open.get(nameOf(row)) ?? false;
  }
  const { scrollTop } = body;
  body.replaceChildren(...drawnAnew.childNodes);
  body.scrollTop = scrollTop;
}

/** The title of the window for `route`. */
export const settingsTitle = (route: Route): string => {
  const area = areaOf(route);
  return area === undefined ? "Settings" : `${area.name} · Settings`;
};

export async function settingsPage(route: Route): Promise<HTMLElement | undefined> {
  const chosen = areaOf(route);
  if (chosen === undefined && route.parts[2] !== undefined) {
    location.replace(MENU);
    return undefined;
  }
  const area = chosen ?? AREAS[0];
  if (area === undefined) {
    return undefined;
  }
  const facts = await readFacts();
  const body = await area.draw(facts);
  if (!isCurrent(route)) {
    return undefined;
  }
  // The page has one h1: the area of the address, or without one the menu, which a narrow window shows alone.
  const menu = h(
    "nav",
    { class: "smenu", "aria-label": "Settings" },
    h(
      "div",
      { class: "lh" },
      chosen === undefined ? h("h1", null, "Settings") : h("p", { class: "smh" }, "Settings"),
    ),
    GROUPS.map((g, at) => [
      h("h2", { class: "sgroup", id: `sg-${String(at)}` }, g.title),
      h(
        "ul",
        { "aria-labelledby": `sg-${String(at)}` },
        g.areas.map((a) => {
          const [text, look] = stateParts(a.state(facts));
          return h(
            "li",
            null,
            h(
              "a",
              { href: areaHref(a.key), "data-area": a.key, "aria-current": a === area ? "page" : null },
              s("svg", { viewBox: "0 0 18 18", "aria-hidden": "true" }, s("path", { d: SIGNS[a.key] })),
              h("span", null, h("strong", null, a.name), " ", h("small", { class: look }, text)),
            ),
          );
        }),
      ),
    ]),
  );
  const content = h(
    "section",
    { class: "wpage sarea", "aria-labelledby": "area-h", "data-ws": store.workspaceName },
    h(
      "div",
      { class: "lh" },
      h("a", { class: "back", href: MENU }, icon.back(), "Settings"),
      h(chosen === undefined ? "h2" : "h1", { id: "area-h", class: "sah" }, area.name),
      h("p", null, area.sub),
    ),
    h("div", { class: "wbody" }, body),
  );
  return frame("w-settings", [menu, content], { look: chosen === undefined ? "wset" : "wset one" });
}
