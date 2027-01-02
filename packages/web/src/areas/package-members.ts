// What belongs to a package: the first elements on its page (element.ts), with the way to the list of all of them,
// which leads back to the page of the package (lists.ts).
import { call } from "../api.js";
import { h } from "../dom.js";
import { elementRows, sectBar, sectHeading } from "../element-rows.js";
import { hasMeaning, listOrder, propKey, propLabel, statusName } from "../meaning.js";
import { PAGE } from "../pages.js";
import { hashOf } from "../router.js";
import type { ElementPart } from "../store.js";
import { store, viewSelection } from "../store.js";

/** The most elements the page of a package names. */
const HEAD = 20;

/** Whether `e` is a package, so that elements can belong to it. */
export const isPackage = (e: Pick<ElementPart, "type">): boolean => hasMeaning(store.mm, e.type, "package");

/** The elements that belong to the package `e`, whose links lead back to `from`; nothing for another element. */
export async function packageMembers(
  e: Pick<ElementPart, "id" | "shortId" | "type">,
  from: string,
): Promise<HTMLElement | null> {
  if (!isPackage(e)) {
    return null;
  }
  // As its list has them (lists.ts): in the same order, and those with a status marked invalid only counted.
  const by = listOrder(store.mm);
  const read = (invalid: boolean, limit: number) =>
    call("element.list", {
      selection: { package: e.id, where: { invalid }, ...viewSelection() },
      ...(by === undefined ? {} : { sort: [{ by, order: "asc" }] }),
      fields: ["title", "identifier", "type", "status"],
      limit,
      offset: 0,
    });
  const [{ partial = [], total }, invalid] = await Promise.all([read(false, HEAD), read(true, PAGE)]);
  const names = new Set((invalid.partial ?? []).map((m) => statusName(store.mm, m.status).toLowerCase()));
  const list = hashOf("l", "package", e.shortId);
  return h(
    "div",
    { class: "members" },
    partial.length === 0
      ? sectBar("Elements in it", total)
      : elementRows(partial, from, sectHeading("Elements in it", total)),
    total + invalid.total === 0
      ? h(
          "p",
          { class: "none" },
          `None. An element joins through its field “${propLabel(store.mm, propKey(store.mm, "packages") ?? "")}”.`,
        )
      : null,
    total > partial.length ? h("a", { class: "all", href: list }, `Show all ${String(total)}`) : null,
    invalid.total > 0
      ? h("a", { class: "all", href: list }, `${String(invalid.total)} ${[...names].join(" or ")}`)
      : null,
  );
}
