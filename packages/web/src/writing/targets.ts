// The elements the texts of a page link to: what core names and finds (`element.mentions`, `element.search`) as the
// editor shows it. The order of the hits is core's; the page only puts the terms beside the other elements.
import type { OutputOf } from "../api.js";
import { call } from "../api.js";
import { markdown } from "../markdown.js";
import type { LinkSource, LinkTarget } from "../markdown-editor.js";
import { isInvalid, propKey, propOfType, statusName, typeName, typePlural } from "../meaning.js";
import { store } from "../store.js";
import type { Mentioned } from "./mentions.js";

type Hit = OutputOf<"element.search">["hits"][number];

/** The element whose texts are written. */
export interface Owner {
  readonly id: string;
  readonly repository: string;
}

/** How many terms and other elements a list shows. */
const TERMS = 3;
const OTHERS = 5;
/** The most characters that say what an element is. */
const ABOUT = 160;

/** Whether texts name elements of `type` by their title: it has the property for synonyms. */
const isTermType = (type: string): boolean => propOfType(store.mm, type, "synonyms") !== undefined;

/**
 * A reference to an element in a text of `owner`, which gets its version when it is saved. In another repository it
 * names that, and only the short ID may stand for the element (SR-005 AK3).
 */
function targetOf(owner: Owner, element: Mentioned | Hit): LinkTarget {
  const { id, repository, shortId, identifier = "", type, title } = element;
  const isElsewhere = repository !== owner.repository;
  const status = "status" in element && isInvalid(store.mm, element.status) ? element.status : undefined;
  const isTerm = isTermType(type);
  return {
    address: `reqseq:${id}${isElsewhere ? `?repository=${repository}` : ""}`,
    name: identifier,
    title: title === "" && identifier === "" ? shortId : title,
    kind: typeName(store.mm, type),
    isTerm,
    group: isTerm ? typePlural(store.mm, type) : "Elements",
    about: status === undefined ? "" : statusName(store.mm, status),
    ...(isElsewhere ? { only: shortId } : {}),
  };
}

/** The elements as `targetOf` gives them; those that would read the same get their short ID, or their repository. */
export function targetsOf(owner: Owner, elements: readonly (Mentioned | Hit)[]): LinkTarget[] {
  const all = elements.map((element) => ({ element, target: targetOf(owner, element) }));
  return all.map(({ element, target }) => {
    const like = all.filter(
      ({ target: x }) =>
        x.title === target.title && x.kind === target.kind && (target.isTerm || x.name === target.name),
    );
    const isShortId = like.filter(({ element: x }) => x.shortId === element.shortId).length === 1;
    return like.length === 1
      ? target
      : { ...target, apart: isShortId ? element.shortId : element.repository };
  });
}

/** The search and the descriptions for the texts of `owner`. */
export function linksOf(owner: () => Owner): LinkSource {
  const known = new Map<string, Promise<string>>();
  let epoch = store.epoch;

  /** The first line or so of the text of an element. */
  const read = async (address: string): Promise<string> => {
    const [ref = "", repository] = address.replace("reqseq:", "").split("?repository=");
    const { element: e } = await call("element.get", {
      ref,
      ...(repository === undefined ? {} : { repository }),
    });
    const shown = await markdown(e.text, { id: e.id, repository: e.repository, file: "" }, "", "");
    const text = shown.textContent.replaceAll(/\s+/gu, " ").trim();
    return text.length > ABOUT ? `${text.slice(0, ABOUT).trimEnd()}…` : text;
  };
  const about = ({ address, about: given }: LinkTarget): Promise<string> => {
    if (epoch !== store.epoch) {
      known.clear();
      epoch = store.epoch;
    }
    const line = known.get(address) ?? read(address).catch(() => "");
    known.set(address, line);
    return given === "" ? line : Promise.resolve(given);
  };

  const find = async (query: string): Promise<readonly LinkTarget[]> => {
    const { mm } = store;
    const own = owner();
    const isOther = ({ id, repository }: Hit): boolean => id !== own.id || repository !== own.repository;
    const types = mm.types.filter(({ key, abstract }) => !abstract && isTermType(key)).map(({ key }) => key);
    // An element is found by what names it, not by every text the words stand in.
    const names = ["synonyms", "translation"] as const;
    const search = {
      query,
      fields: ["title", "id", ...names.flatMap((meaning) => propKey(mm, meaning) ?? [])],
    };
    const [all, terms] = await Promise.all([
      call("element.search", { ...search, limit: TERMS * 5 }),
      types.length === 0
        ? undefined
        : call("element.search", { ...search, limit: TERMS + 1, selection: { where: { type: types } } }),
    ]);
    const others = all.hits.filter((hit) => isOther(hit) && !isTermType(hit.type)).slice(0, OTHERS);
    const named = terms?.hits.filter(isOther).slice(0, TERMS) ?? [];
    // A term is what a person mostly means, unless the search found an ID.
    const isById =
      others[0] !== undefined && others[0].id === all.hits[0]?.id && others[0].fields.includes("id");
    const shown = targetsOf(own, (isById ? [others, named] : [named, others]).flat());
    return Promise.all(
      shown.map(async (target) => (target.isTerm ? { ...target, about: await about(target) } : target)),
    );
  };
  return { find, about };
}
