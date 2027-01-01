// The page of a new element (`#/new[?type=<type>&from=<route>]`): the page of an element, empty, to be written on
// (`writing/new-sheet.ts`), with `relation` and `target` one that points to the element `target` already, and with
// `package`, which can stand several times, one that belongs to these packages. `#/edit/<identifier or short ID>` is an
// address people may have kept: it leads to the page of the element, to be written on.
import type { Child } from "../dom.js";
import { h, icon, s } from "../dom.js";
import { readBeside, showBeside } from "../beside.js";
import { backOf } from "../element-tabs.js";
import { loadMarkdownEditor } from "../markdown-editor.js";
import { creatable, isNeed, isReq, typesWith } from "../meaning.js";
import type { Route } from "../router.js";
import { addRoute, hashOf, isCurrent, parseHash } from "../router.js";
import { el, load, refOf, store } from "../store.js";
import { NewSheet } from "../writing/new-sheet.js";
import { TEXT, TITLE } from "../writing/values.js";
import { begin, end, wantWriting, writtenOn } from "../writing/writing.js";
import { connect } from "./element.js";
import { leadingBack, wayBack } from "../way-back.js";

/**
 * The type a new element gets first: the one the route names, else a need while the workspace has neither needs nor
 * requirements, else the first requirement type, else the first.
 */
function firstType(route: Route): string | undefined {
  const asked = route.params.get("type");
  const types = creatable(store.mm);
  if (asked !== null && types.includes(asked)) {
    return asked;
  }
  const isBegun = [...store.byId.values()].some((e) => isNeed(store.mm, e.type) || isReq(store.mm, e.type));
  const wanted = [...(isBegun ? [] : typesWith(store.mm, "need")), ...typesWith(store.mm, "requirement")];
  return wanted.find((type) => types.includes(type)) ?? types[0];
}

const pageOf = (topbar: Child, ...body: Child[]): HTMLElement =>
  h(
    "div",
    { class: "page-bg" },
    h("header", { class: "topbar" }, topbar),
    h("div", { class: "epage" }, body),
  );

/** The page of an element without anything on it, as the element page draws one (`element.ts`). */
function emptyPage(kick: HTMLElement, hasRelations: boolean): HTMLElement {
  const svg = s("svg", { class: "links", "aria-hidden": "true" });
  const left = h("div", { class: "col-left" });
  const trace = h(
    "div",
    { class: `trace still noright is-new${hasRelations ? "" : " noleft"}` },
    svg,
    left,
    h(
      "div",
      { class: "sheet" },
      h(
        "article",
        { class: "card", id: "card", "aria-labelledby": "el-title" },
        h("div", { class: "prose", "data-field": TEXT }),
        h("div", { class: "meta" }),
      ),
    ),
  );
  connect(trace, svg, left);
  return pageOf(
    null,
    h(
      "div",
      { class: "ehead" },
      kick,
      h(
        "h1",
        { id: "el-title" },
        h("span", { class: "sr" }, "New element: "),
        h("span", { "data-field": TITLE }),
      ),
    ),
    trace,
  );
}

/** A page that says why nothing can be created. */
function refusedPage(route: Route, why: string): HTMLElement {
  const back = backOf(wayBack(route));
  return pageOf(
    [
      h("a", { class: "back", href: back.href }, icon.back(), h("span", null, `Back to ${back.title}`)),
      h("span", { class: "crumb" }, "New element"),
    ],
    h("h1", { class: "sr" }, "New element"),
    h("p", { class: "notice" }, h("strong", null, "Read only."), ` ${why}`),
  );
}

async function renderNew(root: HTMLElement, route: Route): Promise<void> {
  const written = writtenOn(route);
  if (written instanceof NewSheet) {
    written.renewed();
    return;
  }
  document.title = "New element · ReqSeq";
  const type = firstType(route);
  if (store.readOnly || type === undefined) {
    const refused = refusedPage(route, "The metamodel of the workspace is missing or faulty.");
    await showBeside(root, route, undefined, refused, undefined);
    return;
  }
  const named = [...route.params.getAll("target"), ...route.params.getAll("package")];
  const [make, pane] = await Promise.all([
    loadMarkdownEditor(),
    readBeside(route),
    // The page of the element reads it by itself, so a link can be used before the list of all elements has it.
    named.every((ref) => el(ref) !== undefined) ? undefined : load(),
  ]);
  if (!isCurrent(route) || writtenOn(route) !== undefined) {
    return;
  }
  const sheet = new NewSheet(type, route, make, emptyPage, () => {
    end();
    location.hash = backOf(wayBack(route)).href;
  });
  begin(sheet);
  await showBeside(root, route, pane, sheet.begin(), undefined);
  // Once the page has arrived, which gives the focus to its heading.
  setTimeout(() => {
    if (writtenOn(route) === sheet) {
      sheet.focus({ field: TITLE });
    }
  });
}

/** Leads to the page of the element, with the way back the address had. */
function renderEdit(_root: HTMLElement, route: Route): Promise<void> {
  const ref = route.parts[1] ?? "";
  const e = el(ref);
  const from = wayBack(route);
  const back = from === null ? undefined : parseHash(from);
  const page = hashOf("e", e === undefined ? ref : refOf(e));
  if (e !== undefined) {
    wantWriting(e.id);
  }
  // The way back often was the page of the element itself: it is that page then, with its own way back.
  const isItself = back?.parts[0] === "e" && e !== undefined && el(back.parts[1])?.id === e.id;
  location.replace(isItself ? `#${back.hash}` : leadingBack(page, from));
  return Promise.resolve();
}

addRoute("new", renderNew);
addRoute("edit", renderEdit);
