// What all pages of one element share (the element page, its evidence, trace graph and impact): the top bar with the
// way back, the previous and the next element of the list it was opened from, the decisions on its status and the
// tabs, and the head with its ID, type, status, verification, packages and title. Each stands in the same place on
// all of them, in the frame of the workspace and beside the list the element was opened from (`beside.ts`).
import "./css/element-head.css";
import type { DataExportElement, ElementGetOutput } from "@reqseq/core";
import { decisions, flashBox } from "./areas/changes.js";
import type { Child } from "./dom.js";
import { announce, h, icon } from "./dom.js";
import { backOf, elementTabs, hasTab, tabHref } from "./element-tabs.js";
import { keepFocusOn } from "./focus.js";
import type { Added } from "./beside.js";
import { addedTo, listBeside, openedId } from "./beside.js";
import { statusPill, verificationMark } from "./marks.js";
import { choiceName, kindProps, propKey, typeDef, typeName } from "./meaning.js";
import { CHANGED_SINCE_STATUS } from "./queues.js";
import type { Route } from "./router.js";
import { hashOf, parseHash } from "./router.js";
import { neighboursOf } from "./sequence.js";
import { ownParams, wayBack } from "./way-back.js";
import type { ElementPart } from "./store.js";
import { TITLE } from "./writing/values.js";
import { wantWriting } from "./writing/writing.js";
import { el, hasVariants, refOf, shownId, store, variantName } from "./store.js";

/** Whether ReqSeq reports the element as changed since its status was set. */
export const hasStatusHint = (e: DataExportElement): boolean =>
  (e.problems ?? []).some((p) => p.code === CHANGED_SINCE_STATUS);

/** The kind of an element: its type, then the values of the choices its type requires. */
const kindLabel = (e: DataExportElement): HTMLElement =>
  h(
    "span",
    { class: "kind" },
    typeName(store.mm, e.type),
    kindProps(store.mm, e.type)
      .filter((key) => e.properties[key] !== undefined && e.properties[key] !== "")
      .map((key) => [" · ", h("span", { "data-value": key }, choiceName(store.mm, key, e.properties[key]))]),
  );

/** The line above the title: ID, kind, status and verification in the chosen view, then `more`. */
function kickLine(e: DataExportElement, ...more: Child[]): HTMLElement {
  const entry = e.verification?.find((v) => v.view === store.view);
  return h(
    "div",
    { class: "kick" },
    shownId(e) === "" ? null : h("b", { "data-value": propKey(store.mm, "identifier") }, shownId(e)),
    kindLabel(e),
    statusPill(e.status),
    entry === undefined ? null : verificationMark(entry.status),
    more,
  );
}

/** The packages of the element, each a link to its list. */
const packageLinks = (e: DataExportElement): HTMLElement | null => {
  const key = propKey(store.mm, "packages");
  const packages = e.relations.filter((r) => r.kind === key && r.direction === "out");
  return packages.length === 0
    ? null
    : h(
        "span",
        { class: "pks", "data-value": key },
        packages.map((p, at) => [
          at === 0 ? null : ", ",
          h(
            "a",
            { href: hashOf("l", "package", el(p.id)?.shortId ?? p.id) },
            el(p.id)?.title ?? p.title ?? p.id,
          ),
        ]),
      );
};

/**
 * The head of a page of `e`, with the tabs below its title; `page` names the page for a screen reader, since the title
 * is the same on all.
 */
const head = (
  e: DataExportElement,
  page: string | undefined,
  current: string,
  from: string | null,
): HTMLElement =>
  h(
    "div",
    { class: "ehead" },
    kickLine(
      e,
      e.verification === undefined || !hasVariants() || store.view === "core"
        ? null
        : h("span", null, `in ${variantName(store.view)}`),
      packageLinks(e),
    ),
    h(
      "h1",
      { id: "el-title", "data-vt": refOf(e) },
      page === undefined ? null : h("span", { class: "sr" }, `${page}: `),
      h("span", { "data-field": TITLE }, e.title === "" ? e.shortId : e.title),
    ),
    elementTabs(e, current, from),
  );

/** Previous and next in the list the element was opened from, on the same page of the element. */
function walk(id: string, current: string, route: Route): Child {
  const from = wayBack(route);
  const near = neighboursOf(id, from);
  if (near === undefined) {
    return null;
  }
  // What a page keeps in its address, such as the depth of a graph, goes along; a place in its own list does not.
  const params = Object.fromEntries(
    Object.entries(ownParams(route)).filter(([key]) => key !== "offset" && key !== "criterion"),
  );
  const step = (e: ElementPart | undefined, name: string, cls: string): HTMLElement => {
    const drawn = cls === "prev" ? icon.back() : icon.forward();
    if (e === undefined) {
      return h("span", { class: `step ${cls}`, "aria-hidden": "true" }, drawn);
    }
    // An element without this page opens on its own.
    const href = hasTab(current, e.type) ? tabHref(current, e, from, params) : tabHref("e", e, from);
    const words = `${name}: ${`${shownId(e)} ${e.title ?? e.shortId}`.trim()}`;
    const link = h("a", { class: `step ${cls}`, href, title: words, "aria-label": words }, drawn);
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) {
        return;
      }
      // The focus stays on the button, so that a person can walk on; at an end the other one takes it.
      keepFocusOn(parseHash(href).hash, `a.step.${cls}`, "a.step");
      announce(words);
    });
    return link;
  };
  return h(
    "span",
    { class: "walk" },
    h("span", { class: "steps" }, step(near.previous, "Previous", "prev"), step(near.next, "Next", "next")),
    h("span", { class: "pos num" }, `${String(near.position)} of ${String(near.total)}`),
  );
}

/** `link` to the page of `e`, which can be written on as soon as it shows; in another tab it is only opened. */
function writes(e: { readonly id: string }, link: HTMLElement): HTMLElement {
  link.addEventListener("click", (event) => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
      wantWriting(e.id);
    }
  });
  return link;
}

/**
 * "Edit": on the element page it begins there (`writing/`), on the other pages it leads there. None for an element that
 * can only be read (`whyReadOnly`).
 */
function editControl(got: DataExportElement, route: Route, isWritable: boolean): HTMLElement | null {
  if (got.readOnly === true) {
    return null;
  }
  if (isWritable) {
    return h("button", { type: "button", class: "btn sm", "data-ctl": "edit" }, "Edit");
  }
  return writes(got, h("a", { class: "btn sm", href: tabHref("e", got, wayBack(route)) }, "Edit"));
}

/** Why an element can only be read; `element.get` says that it is so, and there is one reason besides these two. */
const whyReadOnly = (e: DataExportElement): string =>
  store.readOnly
    ? "The metamodel of the workspace is missing or faulty."
    : typeDef(store.mm, e.type) === undefined
      ? `The metamodel does not have the type “${e.type}”.`
      : "ReqSeq cannot write in the folder of its repository.";

const readOnlyNote = (e: DataExportElement): Child =>
  e.readOnly === true
    ? h("p", { class: "notice" }, h("strong", null, "Read only."), ` ${whyReadOnly(e)}`)
    : null;

/**
 * The decisions on the status of `got`, each after its confirmation as on the changes since a baseline or in the way of
 * the list it was opened from (`added`), and "Edit".
 */
function actsOf(
  got: DataExportElement,
  route: Route,
  isWritable: boolean,
  added: Added | undefined,
): HTMLElement {
  const settledBy = added?.settledBy ?? "status";
  const buttons = decisions(el(got.id), {
    again: hasStatusHint(got),
    version: got.version,
    inPlace: added?.inPlace,
  });
  if (settledBy !== "status") {
    for (const button of buttons) {
      button.classList.remove("primary");
    }
  }
  const edit = editControl(got, route, isWritable);
  if (settledBy === "edit") {
    edit?.classList.add("primary");
  }
  const acts = h("span", { class: "el-acts" }, buttons, edit);
  return added?.putActs?.(acts) ?? acts;
}

/** The top bar of a page of the element `id`; `got` is what ReqSeq gave. */
function topbar(
  got: DataExportElement | undefined,
  current: string,
  route: Route,
  isWritable = false,
  added?: Added,
  id = got?.id,
): HTMLElement {
  const from = wayBack(route);
  const back = backOf(from);
  // The list that stands beside the element needs no way back, but a narrow window has no room for it.
  const isBeside = listBeside(route)?.hash === from;
  return h(
    "header",
    { class: "topbar" },
    h(
      "a",
      { class: `back${isBeside ? " to-list" : ""}`, href: back.href },
      icon.back(),
      h("span", null, `Back to ${back.title}`),
    ),
    id === undefined ? null : walk(id, current, route),
    got === undefined ? null : actsOf(got, route, isWritable, added),
  );
}

/** A page of one element: top bar and head, then `body`. `name` is the page's own name, none on the element page. */
export function elementPage(
  got: ElementGetOutput,
  {
    current,
    route,
    name,
    isWritable,
  }: {
    readonly current: string;
    readonly route: Route;
    readonly name?: string;
    /** The page can be written on (`writing/`). */
    readonly isWritable?: boolean;
  },
  ...body: Child[]
): HTMLElement {
  const added = addedTo(route, got.element);
  return h(
    "div",
    { class: "page-bg" },
    topbar(got.element, current, route, isWritable, added),
    h(
      "div",
      { class: "epage" },
      flashBox(route),
      readOnlyNote(got.element),
      head(got.element, name, current, wayBack(route)),
      added?.note(),
      name === undefined ? body : h("div", { class: "sub" }, body),
    ),
  );
}

/** The page of an element that could not be read, with what the list it was opened from says of it. */
export function elementErrorPage(
  current: string,
  route: Route,
  title: string,
  error: HTMLElement,
): HTMLElement {
  const e = el(route.parts[1]);
  const added = addedTo(route, { id: openedId(route) });
  const shown = e?.title ?? added?.title;
  return h(
    "div",
    { class: "page-bg" },
    topbar(undefined, current, route, false, undefined, e?.id),
    h(
      "div",
      { class: "epage" },
      flashBox(route),
      h(
        "div",
        { class: "ehead" },
        shown === undefined
          ? h("h1", { class: "sr" }, title)
          : h("h1", null, h("span", { class: "sr" }, `${title}: `), shown),
        e === undefined ? null : elementTabs(e, current, wayBack(route)),
      ),
      added?.note(true),
      h("div", { class: "sub" }, error),
    ),
  );
}
