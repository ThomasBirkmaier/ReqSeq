// What belongs to a package: the first elements on its page (element.ts), with the way to the list of all of them,
// which leads back to the page of the package (lists.ts).
import { call } from "../api.js";
import { h } from "../dom.js";
import { verificationMark } from "../marks.js";
import { hasMeaning, listOrder, propKey, propLabel, statusName, typeName } from "../meaning.js";
import { PAGE } from "../pages.js";
import { hashOf } from "../router.js";
import type { ElementPart } from "../store.js";
import { refOf, shownId, store, verificationOf, viewSelection } from "../store.js";
import { leadingBack } from "../way-back.js";

/** The most elements the page of a package names. */
const HEAD = 8;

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
  const heading = h("h2", { class: "col-h" }, "Elements in it ", h("b", null, total));
  return h(
    "div",
    { class: "members" },
    heading,
    total + invalid.total === 0
      ? h(
          "p",
          { class: "none" },
          `None. An element joins through its field “${propLabel(store.mm, propKey(store.mm, "packages") ?? "")}”.`,
        )
      : h(
          "div",
          { class: "nodes" },
          partial.map((m) =>
            h(
              "a",
              {
                class: "node",
                href: leadingBack(hashOf("e", refOf(m)), from),
                "data-id": m.id,
                "data-link": m.id,
                "data-right": true,
              },
              h(
                "span",
                { class: "nk" },
                `${shownId(m)} ${typeName(store.mm, m.type)}`.trim(),
                verificationMark(verificationOf(m.id)?.status),
              ),
              m.title,
            ),
          ),
        ),
    total > partial.length ? h("a", { class: "all", href: list }, `Show all ${String(total)}`) : null,
    invalid.total > 0
      ? h("a", { class: "all", href: list }, `${String(invalid.total)} ${[...names].join(" or ")}`)
      : null,
  );
}
