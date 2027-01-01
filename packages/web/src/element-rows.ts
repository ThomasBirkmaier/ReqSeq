// Elements in rows on the page of another one: what derives from it, points to it or belongs to it (`areas/element.ts`,
// `areas/package-members.ts`). Title, type and state stand in columns, so that the eye runs down them.
import type { Child } from "./dom.js";
import { h } from "./dom.js";
import { idAndType, statusPill, verificationMark } from "./marks.js";
import { statusName, statusRole, typeName } from "./meaning.js";
import { hashOf } from "./router.js";
import type { ElementPart } from "./store.js";
import { el, refOf, shownId, store, verificationOf } from "./store.js";
import { leadingBack } from "./way-back.js";

/** The heading of a group with its number. */
export const sectHeading = (name: string, count?: number): HTMLElement =>
  h(
    "h2",
    { class: "sect" },
    h("span", { class: "gname" }, name),
    count === undefined ? null : [" ", h("b", null, count)],
  );

/** The heading of a group with a line, and what can be done there at its end. */
export const sectBar = (name: string, count?: number, action?: Child): HTMLElement =>
  h("div", { class: "sect-bar" }, sectHeading(name, count), action);

/**
 * One row for each element, whose link leads back to `from`; the type shows where the rows have different ones. With
 * `heading` the rows are a table of their own: it starts a line that names their columns, and every status shows.
 */
export function elementRows(
  elements: readonly Pick<ElementPart, "id" | "shortId" | "identifier" | "type" | "title" | "status">[],
  from: string,
  heading?: HTMLElement,
): HTMLElement {
  const isMixed = new Set(elements.map((e) => e.type)).size > 1;
  const rows = elements.map((e) => {
    const type = typeName(store.mm, e.type);
    // As in the lists, a status that is as it should be says little, and one that no longer holds says it all.
    const status = e.status ?? el(e.id)?.status;
    const role = statusRole(store.mm, status);
    return h(
      "a",
      { class: "node", href: leadingBack(hashOf("e", refOf(e)), from), "data-link": e.id, "data-id": e.id },
      isMixed ? h("span", { class: "nk" }, shownId(e)) : idAndType(shownId(e), type),
      h("span", { class: "nt" }, e.title),
      isMixed ? h("span", { class: "ny" }, type) : null,
      role === "invalid" ? null : verificationMark(verificationOf(e.id)?.status),
      role === "initial" || role === "invalid"
        ? statusPill(status)
        : heading !== undefined && status !== undefined
          ? h("span", { class: "ns" }, statusName(store.mm, status))
          : null,
    );
  });
  if (heading === undefined) {
    return h("div", { class: "nodes" }, rows);
  }
  const has = (column: string): boolean => rows.some((row) => row.querySelector(column) !== null);
  return h(
    "div",
    { class: "nodes is-table" },
    h(
      "div",
      { class: "rows-head" },
      heading,
      has(".ny") ? h("span", { class: "ny" }, "Type") : null,
      has(".st") ? h("span", { class: "sv" }, "Verification") : null,
      has(".pill, .ns") ? h("span", { class: "ns" }, "Status") : null,
    ),
    rows,
  );
}
