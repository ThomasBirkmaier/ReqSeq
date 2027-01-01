// The relations on the page while it is written, where they are read: beside the text, by kind. A plus finds a target
// for a kind, a cross takes one away, and one line adds a kind the element has none of. Which kinds and types there are
// is what `relation.options` gives.
import type { DataExportElement, RelationOptionsOutput } from "@reqseq/core";
import type { Child } from "../dom.js";
import { h, icon, s } from "../dom.js";
import { firstSentence, relKind, typeName } from "../meaning.js";
import type { Target } from "../pick.js";
import { targetOf } from "../pick.js";
import { closePopover, popover } from "../popover.js";
import { comparedEntries } from "./properties.js";
import { store } from "../store.js";
import { aboutPanel, described, findPanel, option, placePanel } from "./panels.js";

/** A kind of relations the page writes; one without target types only lets go of what the element has. */
export type Kind = RelationOptionsOutput["kinds"][number];

/** The code of a relation the metamodel asks for and the element has too few of. */
export const TOO_FEW = "relation.too-few";

/** The kinds the page writes: superseding is a decision on the status of both elements (`element.supersede`). */
export const writtenKinds = (kinds: readonly Kind[]): Kind[] =>
  kinds.filter(({ kind }) => relKind(store.mm, kind)?.meaning !== "succession");

/** The kinds `e` has relations of although its type allows none of them (`kinds` are those it allows). */
export const strayKinds = (e: DataExportElement, kinds: readonly Kind[]): Kind[] =>
  [...new Set(e.relations.flatMap((r) => (r.direction === "out" && r.property !== true ? [r.kind] : [])))]
    .filter((key) => !kinds.some(({ kind }) => kind === key))
    .map((kind) => ({ kind, name: relKind(store.mm, kind)?.name ?? kind, targetTypes: [] }));

export interface RelationViewOptions {
  readonly element: DataExportElement;
  readonly kinds: readonly Kind[];
  readonly get: (kind: string) => readonly string[];
  /** What the file has. */
  readonly inFile: (kind: string) => readonly string[];
  readonly set: (kind: string, ids: readonly string[]) => void;
  /** Whether the metamodel asks for a relation of `kind` that is not there. */
  readonly isNeeded: (kind: string) => boolean;
}

/** The derivation made for this type goes first: it is the relation a new element most often needs. */
const usualFirst = (kinds: readonly Kind[]): Kind[] => {
  const rank = ({ kind }: Kind): number => {
    const found = relKind(store.mm, kind);
    return found?.meaning === "derivation" && found["source-types"] !== undefined ? 0 : 1;
  };
  return [...kinds].sort((a, b) => rank(a) - rank(b));
};

/** What the metamodel says a kind is for, in one sentence. */
const aboutKind = (kind: string): string => firstSentence(relKind(store.mm, kind)?.description);

/** A part of the page as it was read, unfolded: the button that unfolds it is not part of the group. */
const copyOf = (part: Node): Node => {
  const copy = part.cloneNode(true);
  if (copy instanceof Element) {
    copy.classList.remove("folded");
  }
  return copy;
};

const cross = (): SVGElement =>
  s(
    "svg",
    { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" },
    s("path", { d: "M3.5 3.5l7 7M10.5 3.5l-7 7", stroke: "currentColor", "stroke-width": 1.4 }),
  );

export class RelationView {
  private readonly options: RelationViewOptions;
  private readonly column: Element | null;
  private readonly was: readonly Node[];
  /** What the page showed: the heading of each group, by kind for those the page writes, and its nodes. */
  private readonly groups: readonly { readonly kind: string | undefined; readonly parts: readonly Node[] }[];
  private readonly nodes = new Map<string, Element>();
  private readonly targets = new Map<string, Target>();
  private drawn = "";
  private isComparing = false;

  /** Takes the place of the outgoing relations of `page`. */
  constructor(page: HTMLElement, options: RelationViewOptions) {
    const { kinds } = options;
    this.options = options;
    this.column = page.querySelector(".col-left");
    this.was = [...(this.column?.childNodes ?? [])];
    this.groups = [...(this.column?.querySelectorAll<HTMLElement>("[data-kind]") ?? [])].map((nodes) => {
      const kind = kinds.find((k) => k.kind === nodes.dataset["kind"])?.kind;
      nodes.querySelectorAll<HTMLElement>("[data-link]").forEach((node) => {
        this.nodes.set(`${kind ?? ""} ${node.dataset["link"] ?? ""}`, node);
      });
      return { kind, parts: [nodes.previousElementSibling, nodes].flatMap((x) => (x === null ? [] : [x])) };
    });
  }

  close(): void {
    this.column?.replaceChildren(...this.was);
  }

  /** Shows the changes in place of what is written in, or that again. */
  compare(isOn: boolean): void {
    this.isComparing = isOn;
    this.show();
  }

  show(): void {
    const { kinds, get, inFile, isNeeded } = this.options;
    const now = JSON.stringify([this.isComparing, kinds.map(({ kind }) => [get(kind), isNeeded(kind)])]);
    if (this.column === null || kinds.length === 0 || now === this.drawn) {
      return;
    }
    this.drawn = now;
    const isThere = ({ kind, targetTypes }: Kind): boolean =>
      get(kind).length > 0 ||
      (this.isComparing ? inFile(kind).length > 0 : isNeeded(kind) && targetTypes.length > 0);
    const read = this.groups.flatMap((g) => g.kind ?? []);
    const rest = kinds.filter((k) => !isThere(k) && k.targetTypes.length > 0);
    const more = kinds.filter((k) => isThere(k) && !read.includes(k.kind));
    const draw = (kind: string): Child => {
      const found = kinds.find((k) => k.kind === kind);
      return found === undefined || !isThere(found)
        ? null
        : this.isComparing
          ? this.changes(found)
          : this.group(found);
    };
    const column = h(
      "div",
      null,
      this.groups.map(({ kind, parts }) => (kind === undefined ? parts.map(copyOf) : draw(kind))),
      more.map(({ kind }) => draw(kind)),
      rest.length === 0 || this.isComparing ? null : this.another(rest, rest.length === kinds.length),
    );
    this.column.replaceChildren(...column.childNodes);
  }

  // ---------- One kind ----------

  /** The relations of a kind with those that go away and the new ones marked. */
  private changes({ kind, name }: Kind): Child {
    const { get, inFile } = this.options;
    return [
      h("h2", { class: "col-h" }, name),
      h(
        "div",
        { class: "nodes" },
        comparedEntries(inFile(kind), get(kind), true).map(({ text: id, kind: what }) => {
          const { className, content } = this.contentOf(kind, id);
          return what === "same"
            ? h("div", { class: className, "data-link": id }, content)
            : h(
                "div",
                { class: `${className} wr-diff${what === "ins" ? " new" : ""}`, "data-link": id },
                h(what, null, content),
              );
        }),
      ),
    ];
  }

  /** What a relation shows of its target: what the page read, else its identifier, type and title. */
  private contentOf(kind: string, id: string): { readonly className: string; readonly content: Child[] } {
    const read = this.nodes.get(`${kind} ${id}`);
    const target = this.targets.get(id) ?? targetOf(id);
    return {
      className: read?.className ?? "node",
      content:
        read === undefined
          ? [
              h("span", { class: "nk" }, `${target.shown} ${typeName(store.mm, target.type)}`.trim()),
              target.title,
            ]
          : [...read.cloneNode(true).childNodes],
    };
  }

  private group(kind: Kind): Child {
    const ids = this.options.get(kind.kind);
    return [
      h(
        "h2",
        { class: "col-h" },
        kind.name,
        ids.length === 0 || kind.targetTypes.length === 0
          ? null
          : this.find(kind, [h("span", { class: "sr" }, `Add to ${kind.name}`), icon.plus()], "plus"),
      ),
      ids.length === 0
        ? this.find(
            kind,
            `Required, choose ${kind.targetTypes.length === 1 ? typeName(store.mm, kind.targetTypes[0]).toLowerCase() : "one"}`,
            "ghost",
          )
        : h(
            "div",
            { class: "nodes" },
            ids.map((id) => this.node(kind, id)),
          ),
    ];
  }

  private node({ kind }: Kind, id: string): HTMLElement {
    const target = this.targets.get(id) ?? targetOf(id);
    const { className, content } = this.contentOf(kind, id);
    const isNew = !this.options.inFile(kind).includes(id);
    const name = target.shown === "" ? target.title : target.shown;
    const remove = h(
      "button",
      { type: "button", class: "x", "aria-label": `Remove ${name}`, "data-ctl": `drop-${kind}-${id}` },
      cross(),
    );
    remove.addEventListener("click", () => {
      this.remove(kind, id);
    });
    return h(
      "div",
      {
        class: `${className}${isNew ? " new" : ""}`,
        "data-link": id,
        "data-warn": this.nodes.get(`${kind} ${id}`)?.hasAttribute("data-warn"),
      },
      content,
      remove,
    );
  }

  private remove(kind: string, id: string): void {
    const { get, set } = this.options;
    const at = get(kind).indexOf(id);
    set(
      kind,
      get(kind).filter((x) => x !== id),
    );
    const next = get(kind)[at] ?? get(kind).at(-1);
    this.focus(next === undefined ? `find-${kind}` : `drop-${kind}-${next}`);
  }

  private focus(control: string): void {
    const find = (name: string): HTMLElement | null =>
      this.column?.querySelector<HTMLElement>(`[data-ctl="${CSS.escape(name)}"]`) ?? null;
    (find(control) ?? find("add-relation"))?.focus();
  }

  // ---------- Finding a target ----------

  private search({ kind, name, targetTypes }: Kind): HTMLElement {
    const { element: e, get, set } = this.options;
    const find = findPanel({
      label: `Find an element for ${name}`,
      types: targetTypes,
      taken: () => [e.id, ...get(kind)],
      onPick: (target) => {
        closePopover();
        this.targets.set(target.id, target);
        set(kind, [...get(kind), target.id]);
        this.focus(`find-${kind}`);
      },
    });
    return aboutPanel(aboutKind(kind), find);
  }

  private find(kind: Kind, label: Child, cls: string): HTMLElement {
    const host = popover({
      key: `find-${kind.kind}`,
      place: location.hash,
      label,
      name: `Add to ${kind.name}`,
      content: () => this.search(kind),
      onOpen: placePanel,
    });
    host.classList.add(cls);
    return host;
  }

  /** The line for a kind the element has no relation of: the kind first, then its target. */
  private another(rest: readonly Kind[], isFirst: boolean): HTMLElement {
    const label = isFirst ? "Add a relation" : "Add another relation";
    const host = popover({
      key: "add-relation",
      place: location.hash,
      label,
      name: label,
      content: () => {
        const panel = h("div");
        panel.append(
          ...usualFirst(rest).map((kind) => {
            const line = option(kind.name, () => {
              panel.replaceChildren(this.search(kind));
              const pop = panel.closest<HTMLElement>(".pop");
              const button = host.querySelector("button");
              if (pop !== null && button !== null) {
                placePanel(pop, button);
              }
            });
            return described(line, aboutKind(kind.kind));
          }),
        );
        return panel;
      },
      onOpen: placePanel,
    });
    host.classList.add("another");
    return host;
  }
}
