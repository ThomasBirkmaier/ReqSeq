// The element page (`#/e/<identifier or short ID>`): the element in its trace, its problems, the verification status
// of each acceptance criterion, a copy of each criterion with its reference, and the decisions on its status.
// What it points to on the left, the element in the centre, what points to it on the right. The top bar and the head
// are those of all pages of an element (`element-head.ts`).
import "../css/element.css";
import type {
  DataExportCriterionEntry,
  DataExportElement,
  DataExportRelation,
  ElementGetOutput,
  Problem,
  TraceNeighbourhoodOutput,
} from "@reqseq/core";
import type { CriteriaCopy, ProblemGroupDisplay } from "@reqseq/core/displays";
import {
  criteriaCopy,
  criterionStatuses,
  elementPageDisplay,
  elementProblemGroups,
  relationGroupLabel,
  relationText,
} from "@reqseq/core/displays";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import { copyButton, h, s } from "../dom.js";
import { tabHref } from "../element-tabs.js";
import { keepFocusOn } from "../focus.js";
import { errorBox } from "../layout.js";
import { validityMark, verificationMark } from "../marks.js";
import type { Metamodel } from "../meaning.js";
import {
  choiceName,
  isInvalid,
  isReq,
  kindProps,
  listProps,
  noteProps,
  propDef,
  propKey,
  propLabel,
  propOfType,
  sentence,
  statusName,
  typeName,
  typeDef,
} from "../meaning.js";
import { markdown } from "../markdown.js";
import type { Route } from "../router.js";
import { addRoute, fromOf, hashOf, isCurrent, parseHash } from "../router.js";
import {
  el,
  hasVariants,
  refOf,
  shownId,
  store,
  variantLabel,
  verificationOf,
  viewSelection,
} from "../store.js";
import { addedTo, isWanted, openedId, readBeside, showBeside } from "../beside.js";
import { testReference } from "../test-reference.js";
import { leadingBack, wayBack } from "../way-back.js";
import { SAID_BY_TITLE, readable } from "./problems.js";
import { deriveHref } from "./start.js";
import { elementErrorPage, elementPage, hasStatusHint } from "../element-head.js";
import { packageMembers } from "./package-members.js";
import { unreadCount } from "./unread-results.js";
import { checkWorkspace } from "../workspace-check.js";
import { CHANGED_SINCE_STATUS } from "../queues.js";
import { oddTexts } from "../writing/properties.js";
import { TEXT, entriesOf, noteId } from "../writing/values.js";
import { and } from "../writing/words.js";
import { failedOn, isStill, isWrittenAs, swapWritten } from "../writing/writing.js";

type Incoming = NonNullable<TraceNeighbourhoodOutput["incoming"]>;

/**
 * What points to the element, one step down, in the chosen view: every relation kind, every relation property but
 * the packages (a package page has its own list) and the inline references, grouped and ordered by the server
 * (SR-107 AK5, AK6).
 */
const incomingOf = async (id: string): Promise<Incoming> => {
  const packages = propKey(store.mm, "packages");
  const kinds = [
    ...store.mm.relations.map((k) => k.key),
    ...store.mm.properties.filter((p) => p.kind === "relation" && p.key !== packages).map((p) => p.key),
  ];
  const answer = await call("trace.neighbourhood", {
    ref: id,
    direction: "down",
    maxDepth: 1,
    kinds,
    meanings: ["reference"],
    // The groups are not paged; the nodes are not read.
    limit: 1,
    offset: 0,
    ...viewSelection(),
  });
  return answer.incoming ?? [];
};

/** A text as plain paragraphs: every string goes in as text. */
const paragraphs = (text: string | undefined): HTMLElement[] =>
  (text ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "")
    .map((p) => h("p", null, p));

const itemText = (item: unknown): string =>
  typeof item === "string"
    ? item
    : typeof item === "object" && item !== null && typeof (item as { text?: unknown }).text === "string"
      ? (item as { text: string }).text
      : "";

/**
 * The target `target` of the relation property `key` of `e`: its title, or what the relation knows of one that is not
 * available. The repository counts too, since two can hold the same UUID.
 */
function targetText(e: DataExportElement, key: string, target: object): string {
  const { id: stored, title, repository = e.repository } = target as Readonly<Record<string, unknown>>;
  const id = typeof stored === "string" ? stored : "";
  const named = typeof repository === "string" ? repository : undefined;
  const relation = e.relations.find(
    (r) => r.property === true && r.kind === key && r.id === id && r.repository === named,
  );
  return relation === undefined || relation.targetState === "available"
    ? (el(id)?.title ?? (typeof title === "string" ? title : id))
    : relationText(relation);
}

/** The value of a property of `e` as people read it; a target that is not available as `relationText` words it. */
function valueText(mm: Metamodel, e: DataExportElement, key: string, value: unknown): string {
  const d = propDef(mm, key);
  const values: readonly unknown[] = Array.isArray(value) ? value : [value];
  return values
    .map((v) => {
      if (d?.kind === "choice") {
        return choiceName(mm, key, v);
      }
      if (d?.kind === "relation" && typeof v === "object" && v !== null) {
        return targetText(e, key, v);
      }
      return typeof v === "object" && v !== null ? itemText(v) : String(v);
    })
    .join(", ");
}

/**
 * The properties the card does not show elsewhere, named and valued as the metamodel defines them, then those the type
 * does not have, by their key: ReqSeq keeps them as they are, so they are no value to write (`isKnown`).
 */
function propEntries(
  mm: Metamodel,
  e: DataExportElement,
): { readonly key: string; readonly name: string; readonly value: string; readonly isKnown: boolean }[] {
  const elsewhere = new Set([
    ...kindProps(mm, e.type),
    ...noteProps(mm, e.type),
    ...listProps(mm, e.type),
    propKey(mm, "verification-method"),
  ]);
  const shownMeanings = new Set(["title", "identifier", "acceptance-criteria", "packages", "statement"]);
  const odd = oddTexts(mm, e);
  const known = typeDef(mm, e.type)?.properties;
  const unknown = known === undefined ? [] : Object.keys(e.properties).filter((key) => !known.includes(key));
  return [...(known ?? []), ...unknown]
    .filter((key) => !elsewhere.has(key) || odd.includes(key))
    .flatMap((key) => {
      const d = propDef(mm, key);
      const value = e.properties[key];
      if (d?.meaning !== undefined && shownMeanings.has(d.meaning) && !odd.includes(key)) {
        return [];
      }
      if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
        return [];
      }
      return [
        {
          key,
          name: d === undefined ? key : propLabel(mm, key),
          value: valueText(mm, e, key, value),
          isKnown: known?.includes(key) === true,
        },
      ];
    });
}

/** Where a relation leads, and how its target is named. */
const targetOf = (relation: DataExportRelation): { href: string; shown: string; title: string } => {
  const target = el(relation.id);
  const ref = target === undefined ? (relation.identifier ?? relation.shortId ?? relation.id) : refOf(target);
  return {
    href: hashOf("e", ref),
    shown: target?.identifier ?? relation.identifier ?? "",
    title: target?.title ?? relation.title ?? relation.id,
  };
};

/** The way back to the page of `e`, shown at `route`, that its links to other elements carry. */
const wayOf = (e: DataExportElement, route: Route): string =>
  leadingBack(fromOf("e", refOf(e)), wayBack(route));

const nodeOut = (relation: DataExportRelation, from: string): HTMLElement => {
  if (relation.targetState !== "available") {
    // No link: there is no one element to open (SR-006 AK1, SR-088 AK2).
    return h("div", { class: "node bad", "data-link": relation.id }, relationText(relation));
  }
  const target = el(relation.id);
  const { href, shown, title } = targetOf(relation);
  const invalid = isInvalid(store.mm, target?.status);
  const outdated = relation.outdated === true;
  return h(
    "a",
    {
      class: `node${outdated ? " warn" : ""}${invalid ? " obs" : ""}`,
      href: leadingBack(href, from),
      "data-link": relation.id,
      "data-id": relation.id,
      "data-warn": outdated,
    },
    h(
      "span",
      { class: "nk" },
      `${shown} ${typeName(store.mm, target?.type)}`.trim(),
      invalid ? h("span", { class: "tt-obs" }, statusName(store.mm, target?.status)) : null,
      outdated ? h("span", { class: "why" }, "changed since linked") : null,
    ),
    title,
  );
};

/** The left column: the outgoing relations by kind, as the display model of the element page groups them. */
function leftColumn(got: ElementGetOutput, from: string): HTMLElement {
  const { element } = got;
  const groups = elementPageDisplay(
    { element, metamodel: store.mm },
    { relations: "outgoing" },
  ).relationGroups;
  return h(
    "div",
    { class: "col-left" },
    groups.length > 0
      ? groups.map((g) => [
          h("h2", { class: "col-h" }, g.label),
          h(
            "div",
            { class: "nodes", "data-kind": g.kind },
            g.relations.map((r) => nodeOut(r, from)),
          ),
        ])
      : isReq(store.mm, element.type)
        ? [h("h2", { class: "col-h" }, "Traces to"), h("p", { class: "none" }, "Nothing yet.")]
        : null,
  );
}

/**
 * The right column: what belongs to a package, then what points to the element, derivations first, one group per kind,
 * in the server's order, and for a need the way to write the next requirement for it.
 */
function rightColumn(
  element: DataExportElement,
  from: string,
  incoming: Incoming,
  members: HTMLElement | null,
): HTMLElement | null {
  const ordered = [...incoming].sort(
    (a, b) => Number(b.meaning === "derivation") - Number(a.meaning === "derivation"),
  );
  const derive = isInvalid(store.mm, element.status)
    ? undefined
    : deriveHref(element, from, packagesOf(element));
  if (ordered.length === 0 && derive === undefined && members === null) {
    return null;
  }
  return h(
    "div",
    { class: "col-right" },
    members,
    ordered.map((g) => {
      const derivation = g.meaning === "derivation";
      const label = relationGroupLabel(
        { kind: g.link === "reference" ? undefined : g.kind, property: g.property === true, direction: "in" },
        store.mm,
      );
      return [
        h("h2", { class: "col-h" }, label, " ", h("b", null, g.count)),
        h(
          "div",
          { class: "nodes" },
          g.elements.map((n) =>
            h(
              "a",
              {
                class: "node",
                href: leadingBack(hashOf("e", refOf(n)), from),
                "data-link": n.id,
                "data-id": n.id,
                "data-right": true,
              },
              h(
                "span",
                { class: "nk" },
                `${shownId(n)} ${typeName(store.mm, n.type)}`.trim(),
                derivation ? verificationMark(verificationOf(n.id)?.status) : null,
              ),
              n.title,
            ),
          ),
        ),
        g.count > g.elements.length
          ? h("p", { class: "none cut" }, `Only the first ${String(g.elements.length)} are shown.`)
          : null,
      ];
    }),
    derive === undefined || ordered.some((g) => g.meaning === "derivation")
      ? null
      : [
          h("h2", { class: "col-h" }, relationGroupLabel({ kind: derive.kind, direction: "in" }, store.mm)),
          h("p", { class: "none" }, "Nothing yet."),
        ],
    derive === undefined ? null : h("a", { class: "btn sm derive", href: derive.href }, `Add ${derive.name}`),
  );
}

/** How many relations of a group stand above the text where the page has one column. */
const LINES = 3;

/** The relation groups a person unfolded on the element shown last: a redraw leaves them open. */
let unfolded: { readonly id: string; readonly groups: Set<string> } | undefined;

/** Folds the groups of `column` with many relations, where they stand above the text (`element.css`). */
function foldLong(column: HTMLElement | null, id: string): void {
  if (unfolded?.id !== id) {
    unfolded = { id, groups: new Set() };
  }
  const { groups } = unfolded;
  // A package names its first elements only, with a link to the list of all.
  for (const nodes of column?.querySelectorAll<HTMLElement>(":scope > .nodes") ?? []) {
    const count = nodes.childElementCount;
    const group = `${column?.className ?? ""} ${nodes.previousElementSibling?.firstChild?.textContent ?? ""}`;
    // One more line takes no more room than the button.
    if (count <= LINES + 1 || groups.has(group)) {
      continue;
    }
    nodes.classList.add("folded");
    const more = h("button", { type: "button", class: "more" }, `Show all ${String(count)}`);
    more.addEventListener("click", () => {
      groups.add(group);
      nodes.classList.remove("folded");
      nodes.querySelectorAll<HTMLElement>(".node")[LINES]?.focus();
      more.remove();
    });
    nodes.after(more);
  }
}

const nameOfProp = (key: string): string => sentence(propDef(store.mm, key)?.name ?? key);

/** Names the field a text shows, for the page to be written on. */
const field = async (name: string, text: Promise<HTMLElement>): Promise<HTMLElement> => {
  const block = await text;
  block.dataset["field"] = name;
  return block;
};

/** A text of the element, whose links lead back to `from` (an encoded route): Markdown where the metamodel marks the property so, else plain paragraphs. */
const textBlock = (
  e: DataExportElement,
  text: string,
  key: string | undefined,
  cls: string,
  from: string,
): Promise<HTMLElement> =>
  key === undefined || propDef(store.mm, key)?.markdown === true
    ? markdown(text, e, from, cls)
    : Promise.resolve(h("div", { class: `${cls} plain` }, paragraphs(text)));

/**
 * One row of a numbered list: its number, its text, at its end what belongs to that entry alone (of an acceptance
 * criterion its verification status and its copy button), each part a child of `.crit-end`, and under the text what
 * `look` adds (of an acceptance criterion its validity, and why it does not apply in the chosen view).
 */
const listRow = (n: number, text: HTMLElement, end: readonly Child[], look?: CriterionLook): HTMLElement =>
  h(
    "div",
    { class: `crit${look?.applies === false ? " na" : ""}`, "data-n": n },
    h("span", { class: "n" }, n),
    text,
    end.some((part) => part !== null && part !== undefined && part !== false)
      ? h("div", { class: "crit-end" }, end)
      : null,
    look === undefined || look.marks.length === 0 ? null : h("div", { class: "crit-val" }, look.marks),
  );

/** How an acceptance criterion stands in the chosen view: whether it applies there, and what its row says of it. */
interface CriterionLook {
  readonly applies: boolean;
  readonly marks: readonly HTMLElement[];
}

const viewLabel = (view: string): string => (view === "core" ? "Core" : variantLabel(view));
const viewsText = (views: readonly string[]): string => views.map(viewLabel).join(", ");
const fieldText = (entry: Readonly<Record<string, unknown>>, name: string): string | undefined =>
  typeof entry[name] === "string" ? entry[name] : undefined;

/**
 * What the row of acceptance criterion `c` shows, as `element.get` gives it: its own validity, with the views it
 * holds in as the title, and, where the requirement stands in the chosen view (`inView`) but the criterion does not
 * hold there, why. Its verification status is then not shown: it does not count there.
 */
function criterionLook(c: DataExportCriterionEntry | undefined, inView: boolean): CriterionLook {
  const views = c?.views;
  const applies = !inView || views === undefined || views.includes(store.view);
  const validity = c?.validity;
  const chip =
    validity === undefined
      ? null
      : validityMark(
          validity.kind,
          validity.variants.map((v) => variantLabel(fieldText(v, "id") ?? "", fieldText(v, "title"))),
          views === undefined
            ? null
            : views.length === 0
              ? "Applies in no view"
              : `Applies in ${viewsText(views)}`,
        );
  const why = applies
    ? null
    : h(
        "span",
        { class: "cv-why" },
        views.length === 0
          ? "Applies in no view."
          : store.view === "core"
            ? `Not in the core: applies only in ${viewsText(views)}.`
            : `Does not apply in ${viewLabel(store.view)}.`,
      );
  return { applies, marks: [chip, why].filter((m): m is HTMLElement => m !== null) };
}

/**
 * Whether the requirement stands in the chosen view: it has a verification status there, or one of its criteria
 * holds there (a variant whose status the metamodel marks invalid gives no status, but its view stays selectable).
 */
const standsInView = (e: DataExportElement, criteria: readonly DataExportCriterionEntry[]): boolean =>
  e.verification?.some((v) => v.view === store.view) === true ||
  criteria.some((c) => c.views?.includes(store.view) === true);

/** Whether the requirement has a validity of its own (the property with the meaning `validity` names a variant). */
const hasOwnValidity = (e: DataExportElement): boolean => {
  const key = propKey(store.mm, "validity");
  const value = key === undefined ? undefined : e.properties[key];
  return Array.isArray(value) && value.length > 0;
};

/**
 * The line under the criteria of a requirement that `standsInView` finds outside the chosen view, with the reason
 * `element.get` gives: an exclusion or a replacement by the variant, else its own validity. Without either, the
 * requirement stands in the view (a variant whose status the metamodel marks invalid), and none of its criteria holds.
 */
function notInViewNote(e: DataExportElement): HTMLElement {
  const view = store.view;
  const where = view === "core" ? "the core" : viewLabel(view);
  const text =
    e.excludedBy?.includes(view) === true
      ? `Excluded in ${where}: none of the criteria applies there.`
      : e.replacedBy?.some((r) => r.variant === view) === true
        ? `Replaced in ${where}: none of the criteria applies there.`
        : hasOwnValidity(e)
          ? `${view === "core" ? "Not in the core" : `Not in the view of ${where}`}: the requirement's validity leaves it out.`
          : `None of the criteria applies in ${where}.`;
  return h("p", { class: "none crit-view" }, text);
}

/** How long the line about a copied reference stays: long enough to read it. */
const HINT_MS = 6000;

/**
 * A numbered list under its heading: the acceptance criteria, or a text list of the type. With `statusSlots`, each
 * row has a place for its verification status, which `fillCriterionStatuses` fills once the page is drawn. With
 * `copy` (the acceptance criteria, `criteriaCopy`), each row has a button that copies the criterion with its
 * reference, and the heading one that copies all of them.
 */
const numbered = async (
  e: DataExportElement,
  key: string,
  items: readonly unknown[],
  from: string,
  statusSlots = false,
  copy?: CriteriaCopy & { readonly referenced: readonly boolean[] },
  looks?: { readonly note: HTMLElement | null; readonly of: (at: number) => CriterionLook },
): Promise<Child> => {
  // What a copied reference is for, once one was copied; below the list, so that the buttons stay where they are.
  const hint = h(
    "p",
    { class: "copied-hint", role: "status", hidden: true },
    "Copied with its reference in brackets. A test with this reference in its name counts for the criterion once its results are read in.",
  );
  let fading: ReturnType<typeof setTimeout> | undefined;
  const copied = (references: readonly boolean[]) => (): void => {
    hint.hidden = !references.every(Boolean);
    hint.classList.remove("past");
    clearTimeout(fading);
    // It fades but keeps its line, so nothing below it moves.
    fading = setTimeout(() => {
      hint.classList.add("past");
    }, HINT_MS);
  };
  return [
    copy === undefined || items.length === 0
      ? h("h2", { class: "sect" }, nameOfProp(key))
      : h(
          "div",
          { class: "sect-bar" },
          h("h2", { class: "sect" }, nameOfProp(key)),
          copyButton(
            "Copy all",
            "Copy all criteria",
            copy.all,
            "All criteria copied.",
            copied(copy.referenced),
          ),
        ),
    items.length === 0 ? null : (looks?.note ?? null),
    h(
      "div",
      { class: "crits", "data-field": key },
      items.length === 0
        ? h("p", { class: "none" }, "None yet.")
        : await Promise.all(
            items.map(async (item, at) => {
              const look = looks?.of(at);
              return listRow(
                at + 1,
                await textBlock(e, itemText(item), key, "ct", from),
                [
                  statusSlots && look?.applies !== false ? h("span", { class: "crit-st" }) : null,
                  copy === undefined
                    ? null
                    : copyButton(
                        "Copy",
                        `Copy criterion ${String(at + 1)}`,
                        copy.rows[at] ?? itemText(item),
                        `Criterion ${String(at + 1)} copied.`,
                        copied([copy.referenced[at] === true]),
                      ),
                ],
                look,
              );
            }),
          ),
    ),
    copy === undefined ? null : hint,
  ];
};

/**
 * Fills the status place of each acceptance criterion with its verification status in the chosen view
 * (`criterionStatuses` of `evidence.list`). It runs after the card is drawn, so opening an element waits for no
 * further command; without an answer the criteria stay without a status. Each leads to the evidence of its criterion,
 * with the way back `from`.
 */
async function fillCriterionStatuses(
  cardEl: HTMLElement,
  e: DataExportElement,
  route: Route,
  from: string | null,
): Promise<void> {
  const slots = [...cardEl.querySelectorAll(".crit-st")];
  if (slots.length === 0) {
    const own = e.verification?.find(({ view }) => view === store.view);
    if (entriesOf(e.properties[propOfType(store.mm, e.type, "acceptance-criteria") ?? ""]).length === 0) {
      await fillUnread(cardEl, e, own?.status, route);
    }
    return;
  }
  const out = await call("evidence.list", {
    ref: e.id,
    repository: e.repository,
    file: e.file,
    ...viewSelection(),
  }).catch(() => undefined);
  if (out === undefined || !isCurrent(route) || !cardEl.isConnected) {
    return;
  }
  // A criterion that does not apply in the view has no place: its number, not its position among the places, counts.
  const numbers = slots.map((slot) => Number(slot.closest(".crit")?.getAttribute("data-n")));
  const statuses = criterionStatuses(out.display.rows, Math.max(...numbers));
  slots.forEach((slot, at) => {
    const criterion = String(numbers[at] ?? 0);
    const mark = verificationMark(statuses[Number(criterion) - 1]);
    if (mark !== null) {
      const href = tabHref("evidence", e, from, { criterion });
      const link = h("a", { class: "crit-ev", href, title: `Evidence of criterion ${criterion}` }, mark);
      link.addEventListener("click", (event) => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
          keepFocusOn(parseHash(href).hash, `.erow[data-criterion="${criterion}"] > summary`);
        }
      });
      slot.replaceWith(link);
    }
  });
  await fillUnread(
    cardEl,
    e,
    numbers.map((n) => statuses[n - 1]).find((status) => status !== "verified"),
    route,
  );
}

/**
 * Says above the criteria of a requirement that is not verified (`status`) that the workspace has test results which
 * are not read in: the check does not say which requirements they name. The page of its evidence reads them in and then
 * shows what they say of it.
 */
async function fillUnread(
  cardEl: HTMLElement,
  e: DataExportElement,
  status: string | undefined,
  route: Route,
): Promise<void> {
  if (status === undefined || status === "verified") {
    return;
  }
  await checkWorkspace().catch(() => undefined);
  const criteria = cardEl.querySelector(".crits");
  if (unreadCount() === 0 || criteria === null || !isCurrent(route) || !cardEl.isConnected) {
    return;
  }
  criteria.before(
    h(
      "p",
      { class: "notice unread-hint" },
      "The workspace has new test results that do not count yet. ",
      h("a", { class: "link", href: leadingBack(hashOf("evidence", refOf(e)), route.hash) }, "Read them in"),
      ".",
    ),
  );
}

/** The copies of the criteria `criteria`, each with the reference for a test name, and which of them have one. */
function copiesOf(
  got: ElementGetOutput,
  criteria: readonly string[],
): CriteriaCopy & { readonly referenced: readonly boolean[] } {
  const references = criteria.map((_, at) => testReference(got, at + 1));
  return {
    ...criteriaCopy(
      criteria,
      references.flatMap((reference, at) =>
        reference === undefined ? [] : [{ criterion: at + 1, reference }],
      ),
    ),
    referenced: references.map((reference) => reference !== undefined),
  };
}

/**
 * The text properties of the card: notes, the acceptance criteria, each copied with its reference for a test name
 * (`testReference`), and the numbered lists.
 */
async function texts(got: ElementGetOutput, from: string): Promise<Child> {
  const e = got.element;
  const mm = store.mm;
  const criteriaKey = propOfType(mm, e.type, "acceptance-criteria");
  const listOf = (key: string): readonly unknown[] => entriesOf(e.properties[key]);
  const criteria = got.criterionReferences?.criteria ?? [];
  const inView = standsInView(e, criteria);
  const looks =
    got.criterionReferences === undefined
      ? undefined
      : {
          note: inView || !hasVariants() ? null : notInViewNote(e),
          of: (at: number): CriterionLook =>
            criterionLook(
              criteria.find((c) => c.criterion === at + 1),
              inView,
            ),
        };
  const notes = await Promise.all(
    noteProps(mm, e.type).map(async (key) => {
      const value = e.properties[key];
      return typeof value === "string" && value.trim() !== ""
        ? h(
            "div",
            { class: "rationale" },
            h("b", null, `${nameOfProp(key)}.`),
            await field(noteId(key), textBlock(e, value, key, "rt", from)),
          )
        : null;
    }),
  );
  return [
    notes,
    criteriaKey === undefined
      ? null
      : await numbered(
          e,
          criteriaKey,
          listOf(criteriaKey),
          from,
          e.verification !== undefined && inView,
          copiesOf(got, listOf(criteriaKey).map(itemText)),
          looks,
        ),
    await Promise.all(
      listProps(mm, e.type)
        .filter((key) => listOf(key).length > 0)
        .map((key) => numbered(e, key, listOf(key), from)),
    ),
  ];
}

/** The last line of the card: verification method and, folded, the versions ReqSeq compares relations and evidence with. */
function meta(e: DataExportElement): HTMLElement {
  const mm = store.mm;
  const methodKey = propOfType(mm, e.type, "verification-method");
  const method = methodKey === undefined ? undefined : e.properties[methodKey];
  return h(
    "div",
    { class: "meta" },
    methodKey === undefined || method === undefined
      ? null
      : h(
          "span",
          null,
          `${nameOfProp(methodKey)} `,
          h("b", { "data-value": methodKey }, choiceName(mm, methodKey, method).toLowerCase()),
        ),
    e.version === undefined && e.statusVersion === undefined
      ? null
      : h(
          "details",
          { "data-open-key": "versions" },
          h("summary", null, "Versions"),
          e.version === undefined ? null : h("span", null, "Version ", h("b", { class: "num" }, e.version)),
          e.statusVersion === undefined
            ? null
            : h("span", null, "Status version ", h("b", { class: "num" }, e.statusVersion)),
        ),
  );
}

/** What ends the hint of an element changed since its status was set (SR-175 AK4): the status stays until a person sets
 * it again (D-030), and the hint also ends when the content matches the status version again (AK6). */
const statusHintEnds = (e: DataExportElement): string =>
  `The status stays ${statusName(store.mm, e.status)} until someone sets it again; the hint also ends when the content matches the status version again.`;

/** `got` with what ends the hint of an element changed since its status was set added to its message. */
const withStatusHintEnds = (got: ElementGetOutput): ElementGetOutput =>
  hasStatusHint(got.element)
    ? {
        ...got,
        element: {
          ...got.element,
          problems: (got.element.problems ?? []).map((p) =>
            p.code === CHANGED_SINCE_STATUS
              ? { ...p, message: `${p.message}. ${statusHintEnds(got.element)}` }
              : p,
          ),
        },
      }
    : got;

/** `got` without the problems that the list it was opened from already says on its page. */
function withoutTold(got: ElementGetOutput, route: Route): ElementGetOutput {
  const isTold = addedTo(route, got.element)?.isTold;
  return isTold === undefined
    ? got
    : {
        ...got,
        element: {
          ...got.element,
          problems: (got.element.problems ?? []).filter((p) => !isTold(p)),
        },
      };
}

/**
 * Puts the dates into the hint of an element changed since its status was set, as `hint.list` gives them for the
 * element alone (`element.get` dates it only with the dates of every hint). It runs after the card is drawn, so
 * opening an element waits for no Git history (ADR-0005, "Where the date is shown"); without an answer the hint stays
 * undated.
 */
async function fillStatusHintDates(cardEl: HTMLElement, e: DataExportElement, route: Route): Promise<void> {
  if (!hasStatusHint(e)) {
    return;
  }
  const dated = await call("hint.list", {
    ref: e.id,
    kind: [CHANGED_SINCE_STATUS],
    limit: 1,
    offset: 0,
  }).then(
    (out) => out.hints[0],
    () => undefined,
  );
  const shown = cardEl.querySelector(`.probs li[data-code="${CHANGED_SINCE_STATUS}"] details li`);
  if (dated === undefined || shown === null || !isCurrent(route) || !cardEl.isConnected) {
    return;
  }
  shown.textContent = `${readable(dated)}. ${statusHintEnds(e)}`;
}

const SEVERITY_WORDS: Readonly<Record<ProblemGroupDisplay["severity"], string>> = {
  error: "Error",
  warning: "Warning",
  info: "Info",
};

const severityMark = (severity: ProblemGroupDisplay["severity"]): HTMLElement =>
  h("span", { class: "sev" }, SEVERITY_WORDS[severity]);

/** The packages `e` belongs to, which an element derived from it starts with. */
function packagesOf(e: DataExportElement): string[] {
  const key = propKey(store.mm, "packages");
  return e.relations.flatMap((r) => (r.kind === key && r.direction === "out" ? [r.id] : []));
}

const MISSING = "element.missing-required";

/** The required properties without a value in one sentence, as the page names them while it is written. */
const missingOf = (e: DataExportElement, problems: readonly Problem[]): string => {
  const names = problems.map((p) => (p.key === undefined ? readable(p) : nameOfProp(p.key)));
  return `Not filled in yet: ${and(names)}.${e.readOnly === true ? "" : ` Add ${names.length === 1 ? "it" : "them"} with Edit.`}`;
};

/**
 * `problems` as lines, errors first (`elementProblemGroups`): a kind with one problem as that problem, a kind with
 * several as one row headed by the kind that opens on click or with the keyboard. On the card of `own` a hint of
 * `SAID_BY_TITLE` is such a row too, and the required properties without a value are one sentence.
 */
export const problemLines = (problems: readonly Problem[], own?: DataExportElement): HTMLElement =>
  h(
    "ul",
    null,
    elementProblemGroups(problems).map((g) => {
      const sentence =
        own !== undefined && g.code === MISSING
          ? missingOf(own, g.problems)
          : g.problems.length === 1 && !(own !== undefined && SAID_BY_TITLE.has(g.code))
            ? g.problems.map(readable)
            : undefined;
      return h(
        "li",
        { "data-severity": g.severity, "data-code": g.code },
        sentence !== undefined
          ? [severityMark(g.severity), h("span", { class: "pm" }, sentence)]
          : h(
              "details",
              // Kept open across a redraw (`refresh` in main.ts), also when the count in its summary changed.
              { "data-open-key": `problems:${g.code}` },
              h(
                "summary",
                null,
                severityMark(g.severity),
                h("span", { class: "pm" }, g.title),
                g.problems.length === 1 ? null : h("b", null, g.problems.length),
              ),
              h(
                "ul",
                null,
                g.problems.map((p) => h("li", null, readable(p))),
              ),
            ),
      );
    }),
  );

/** The problems of the element (`problemLines`) under their heading, with their number. */
function problemsOf(e: DataExportElement): HTMLElement | null {
  const { problems = [] } = e;
  const count = elementProblemGroups(problems).reduce((n, g) => n + g.problems.length, 0);
  return count === 0
    ? null
    : h(
        "section",
        { class: "probs", "aria-labelledby": "el-probs" },
        h("h2", { class: "sect", id: "el-probs" }, "Problems ", h("b", null, count)),
        problemLines(problems, e),
      );
}

/**
 * The card: the content of the element; its head stands above (`element-head.ts`). The links in its texts lead back
 * to `from` (an encoded route).
 */
async function card(got: ElementGetOutput, from: string): Promise<HTMLElement> {
  const e = got.element;
  const entries = propEntries(store.mm, e);
  const [prose, more] = await Promise.all([
    field(TEXT, markdown(e.text, e, from, "prose")),
    texts(got, from),
  ]);
  if (prose.childElementCount === 0) {
    prose.append(h("p", { class: "none" }, "No text yet."));
  }
  return h(
    "article",
    { class: "card", id: "card", "aria-labelledby": "el-title", "data-id": e.id },
    problemsOf(e),
    prose,
    more,
    entries.length === 0
      ? null
      : h(
          "dl",
          { class: "pdl" },
          entries.map((x) =>
            h(
              "div",
              null,
              h("dt", null, x.name),
              h("dd", null, h("span", { "data-value": x.isKnown ? x.key : null }, x.value)),
            ),
          ),
        ),
    meta(e),
  );
}

/** Connectors: one trunk in each gutter, short stubs to each node, joined to the card. Outdated links are dashed. */
function drawLinks(trace: Element, svg: SVGElement): void {
  const cardEl = trace.querySelector("#card");
  if (cardEl === null || getComputedStyle(svg).display === "none") {
    return;
  }
  const box = trace.getBoundingClientRect();
  const c = cardEl.getBoundingClientRect();
  const y0 = c.top - box.top + 46;
  const paths: SVGElement[] = [];
  const side = (nodes: readonly Element[], toLeft: boolean): void => {
    if (nodes.length === 0) {
      return;
    }
    const edge = toLeft ? c.left - box.left : c.right - box.left;
    const nodeEdge = (n: Element): number =>
      (toLeft ? n.getBoundingClientRect().right : n.getBoundingClientRect().left) - box.left;
    const xs = nodes.map(nodeEdge);
    const trunk0 = toLeft ? (Math.max(...xs) + edge) / 2 : (Math.min(...xs) + edge) / 2;
    for (const n of nodes) {
      const warn = n.hasAttribute("data-warn");
      const trunk = trunk0 + (warn ? (toLeft ? -10 : 10) : 0);
      const r = n.getBoundingClientRect();
      const y = r.top - box.top + Math.min(r.height / 2, 26);
      const x = nodeEdge(n);
      const dir = y > y0 ? 1 : -1;
      const rr = Math.min(6, Math.abs(y - y0) / 2);
      const d =
        Math.abs(y - y0) < 1
          ? `M${String(x)} ${String(y)} L${String(edge)} ${String(y0)}`
          : toLeft
            ? `M${String(x)} ${String(y)} L${String(trunk - rr)} ${String(y)} Q${String(trunk)} ${String(y)} ${String(trunk)} ${String(y - dir * rr)} L${String(trunk)} ${String(y0 + dir * rr)} Q${String(trunk)} ${String(y0)} ${String(trunk + rr)} ${String(y0)} L${String(edge)} ${String(y0)}`
            : `M${String(edge)} ${String(y0)} L${String(trunk - rr)} ${String(y0)} Q${String(trunk)} ${String(y0)} ${String(trunk)} ${String(y0 + dir * rr)} L${String(trunk)} ${String(y - dir * rr)} Q${String(trunk)} ${String(y)} ${String(trunk + rr)} ${String(y)} L${String(x)} ${String(y)}`;
      paths.push(s("path", { class: warn ? "warn" : null, d }));
    }
  };
  side([...trace.querySelectorAll(".col-left [data-link]")], true);
  side([...trace.querySelectorAll(".col-right [data-right]")], false);
  // Dashed paths last, so a broken link is never hidden under a grey one.
  paths.sort((a, b) => Number(a.classList.contains("warn")) - Number(b.classList.contains("warn")));
  svg.replaceChildren(...paths);
}

let observer: ResizeObserver | undefined;

/** Draws the connectors of `trace` into `svg` as long as the page shows; `left` has the outgoing relations. */
export function connect(trace: Element, svg: SVGElement, left: Element): void {
  observer?.disconnect();
  observer = new ResizeObserver(() => {
    drawLinks(trace, svg);
  });
  observer.observe(trace);
  // The relations change on it while it is written.
  observer.observe(left);
}

async function render(root: HTMLElement, route: Route): Promise<void> {
  const ref = route.parts[1] ?? "";
  const reading = readBeside(route);
  let got: ElementGetOutput;
  let incoming: Incoming;
  try {
    got = withStatusHintEnds(await call("element.get", { ref }));
    incoming = await incomingOf(got.element.id).catch((): Incoming => []);
  } catch (error) {
    const pane = await reading;
    // What a person writes on the page stays there.
    if (isWanted(route) && !failedOn(route, error)) {
      const page = elementErrorPage("e", route, "Element", errorBox(error));
      await showBeside(root, route, pane, page, openedId(route));
    }
    return;
  }
  const from = wayOf(got.element, route);
  // The list says first why the element is in it.
  const pane = await reading;
  const [cardEl, members] = await Promise.all([
    card(withoutTold(got, route), from),
    packageMembers(got.element, from).catch(() => null),
  ]);
  // A page that finishes after the person moved on must not draw over the new one, and one that is written is drawn
  // again only for a new state of its element.
  if (!isWanted(route) || isWrittenAs(route, got)) {
    return;
  }
  const e = got.element;
  const left = leftColumn(got, from);
  const right = rightColumn(got.element, from, incoming, members);
  foldLong(left, e.id);
  foldLong(right, e.id);
  const svg = s("svg", { class: "links", "aria-hidden": "true" });
  const trace = h(
    "div",
    {
      class: `trace${isStill(route) ? " still" : ""}${right === null ? " noright" : ""}${left.childElementCount === 0 ? " noleft" : ""}`,
    },
    svg,
    left,
    right,
    h("div", { class: "sheet" }, cardEl),
  );
  const page = elementPage(got, { current: "e", route, isWritable: true }, trace);
  const drawn = await swapWritten(route, got, page, () =>
    showBeside(root, route, pane, page, e.id, refOf(e)),
  );
  if (!drawn) {
    return;
  }
  document.title = `${shownId(e) === "" ? "" : `${shownId(e)} `}${e.title} · ReqSeq`;
  void fillCriterionStatuses(cardEl, e, route, wayBack(route));
  void fillStatusHintDates(cardEl, e, route);
  connect(trace, svg, left);
}

addRoute("e", render);

// The connectors are drawn again only while the element page is shown.
window.addEventListener("hashchange", () => {
  observer?.disconnect();
  observer = undefined;
});
