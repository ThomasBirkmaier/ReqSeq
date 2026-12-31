// Choosing an element while writing: a search field whose hits are an ARIA listbox. ReqSeq finds the hits
// (`element.search`, limited to the target types); a typed identifier or short ID that names an element of those
// types comes first. A search field of its own lists the possible targets (`element.list`) while it is empty and
// has the focus. Used for relation targets and for the links typed into a text.
import "./css/pick.css";
import { call } from "./api.js";
import { h } from "./dom.js";
import { isInvalid, statusName, typeName } from "./meaning.js";
import { moreLine, placeholderOf, possibleTargets } from "./picking.js";
import { el, refOf, store } from "./store.js";

/** An element as a form holds it: its UUID and what the page shows of it. */
export interface Target {
  readonly id: string;
  /** Identifier, else short ID: the reference written into a text. */
  readonly ref: string;
  /** Short ID and repository, for the text of a link; undefined where neither the store nor a hit gives them. */
  readonly shortId?: string | undefined;
  readonly repository?: string | undefined;
  readonly shown: string;
  readonly title: string;
  readonly type: string;
  readonly status?: string | undefined;
}

/** What names a target the store does not have: a hit, or a relation as `element.get` gives it. */
interface Known {
  readonly title?: string | undefined;
  readonly identifier?: string | undefined;
  readonly shortId?: string | undefined;
  readonly repository?: string | undefined;
}

/** The target of the element `id` as the store knows it; `fallback` names one the store does not have. */
export function targetOf(id: string, fallback: Known = {}): Target {
  const e = el(id);
  if (e === undefined) {
    const { title = id, identifier, shortId, repository } = fallback;
    return { id, ref: identifier ?? id, shortId, repository, shown: identifier ?? "", title, type: "" };
  }
  return {
    id,
    ref: refOf(e),
    shortId: e.shortId,
    repository: e.repository,
    shown: e.identifier ?? fallback.identifier ?? "",
    title: e.title ?? fallback.title ?? id,
    type: e.type ?? "",
    status: e.status,
  };
}

/** The most hits a picker shows. */
const HITS = 8;

/** What a search shows: its hits, and how many more possible targets there are than the list shows. */
interface Found {
  readonly hits: Target[];
  readonly more: number;
}

/** The first possible targets of `types` by ID, without the `taken` ones; those with an invalid status stand last. */
async function possible(types: readonly string[] | undefined, taken: readonly string[]): Promise<Found> {
  const list = (invalid: boolean) =>
    call("element.list", {
      limit: Math.min(5000, HITS + taken.length),
      offset: 0,
      sort: [{ by: "identifier", order: "asc" }],
      fields: ["identifier", "title"],
      selection: { where: { all: [...(types === undefined ? [] : [{ type: [...types] }]), { invalid }] } },
    });
  const lists = await Promise.all([list(false), list(true)]);
  const page = lists
    .flatMap(({ partial = [] }) => partial)
    .map((e) =>
      targetOf(e.id, {
        title: e.title,
        shortId: e.shortId,
        repository: e.repository,
        ...(e.identifier === undefined ? {} : { identifier: e.identifier }),
      }),
    );
  const total = lists.reduce((sum, each) => sum + each.total, 0);
  const { targets, more } = possibleTargets(page, total, taken, (id) => el(id)?.type, types, HITS);
  return { hits: targets, more };
}

/** The elements of `types` that `query` finds, best first; with no query, the possible targets. */
async function find(
  query: string,
  types: readonly string[] | undefined,
  taken: readonly string[],
): Promise<Found> {
  const words = query.trim();
  if (words === "") {
    return possible(types, taken);
  }
  const allowed = (type: string | undefined): boolean =>
    types === undefined || (type !== undefined && types.includes(type));
  const exact = el(words);
  const { hits } = await call("element.search", {
    query: words,
    limit: HITS,
    offset: 0,
    ...(types === undefined ? {} : { selection: { where: { type: [...types] } } }),
  });
  const found = [
    ...(exact !== undefined && allowed(exact.type) ? [targetOf(exact.id)] : []),
    ...hits.map((hit) =>
      targetOf(hit.id, {
        title: hit.title,
        shortId: hit.shortId,
        repository: hit.repository,
        ...(hit.identifier === undefined ? {} : { identifier: hit.identifier }),
      }),
    ),
  ];
  return {
    hits: found.filter((t, at) => found.findIndex((x) => x.id === t.id) === at).slice(0, HITS),
    more: 0,
  };
}

/** While set, focusing a search field does not open its list: the form is drawn again and takes its focus back. */
let quiet = false;

/** Focuses `field` without opening the list of possible targets; a redraw hands an open list over itself. */
export function focusQuietly(field: HTMLElement | null, options?: FocusOptions): void {
  quiet = true;
  try {
    field?.focus(options);
  } finally {
    quiet = false;
  }
}

let pickers = 0;

/** An open list of hits: what a redraw of the form carries over to the picker drawn in its place. */
export interface OpenPick {
  /** What the search field holds (a field of its own), else the query typed into the text. */
  readonly query: string;
  /** The hits shown; undefined while the first search for the query is still under way. */
  readonly hits: readonly Target[] | undefined;
  /** The active hit. */
  readonly activeId: string | undefined;
  /** The status line ("Nothing found." and the like). */
  readonly status: string;
  /** How many more possible targets there are than the hits. */
  readonly more: number;
}

/** Each picker by the field it belongs to: hand over its open list and close it. */
const opened = new WeakMap<HTMLElement, () => OpenPick | undefined>();
const reopeners = new WeakMap<HTMLElement, (open: OpenPick) => void>();

/** The open list of the picker of `field`, if any; the picker is closed, since a redraw drops it. */
export const takeOpenPick = (field: Element | null): OpenPick | undefined =>
  field instanceof HTMLElement ? opened.get(field)?.() : undefined;

/**
 * Opens the picker of `field` with the list another picker had open (after a redraw) and searches again, so the
 * hits follow the workspace while Enter still picks the active one.
 */
export function reopenPick(field: Element | null, open: OpenPick): void {
  if (field instanceof HTMLElement) {
    reopeners.get(field)?.(open);
  }
}

export interface Picker {
  readonly root: HTMLElement;
  readonly input: HTMLInputElement;
  /** Searches for `query` and shows the hits; with no query, the possible targets in a field of its own. */
  search(query: string): void;
  close(): void;
}

export interface PickerOptions {
  /** The label of the search field. */
  readonly label: string;
  /** Only elements of these types; every type when left out. */
  readonly types?: readonly string[] | undefined;
  /** Elements that are already chosen: shown, but not offered again. */
  readonly taken?: () => readonly string[];
  readonly onPick: (target: Target) => void;
  /** The search field is the text itself (a link typed into a text): no field of its own. */
  readonly field?: HTMLTextAreaElement;
}

/** A search field with its listbox of hits. */
export function picker(options: PickerOptions): Picker {
  const id = `pick-${String(++pickers)}`;
  const list = h("ul", { class: "pick-list", role: "listbox", id: `${id}-list`, hidden: true });
  const moreText = h("p", { class: "pick-more" });
  const pop = h("div", { class: "pick-pop", hidden: true }, list, moreText);
  const status = h("p", { class: "pick-status", "aria-live": "polite" });
  const input =
    options.field === undefined
      ? h("input", {
          type: "search",
          class: "pick-input",
          role: "combobox",
          "aria-autocomplete": "list",
          "aria-controls": `${id}-list`,
          "aria-label": options.label,
          placeholder: placeholderOf(store.mm, options.types),
          autocomplete: "off",
        })
      : null;
  let hits: Target[] = [];
  let more = 0;
  let active = -1;
  let asked = 0;
  let query = "";
  // Whether a search for `query` is still under way.
  let pending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // One of the two is given: the field of its own, or the text it searches in.
  const owner: HTMLElement = input ?? options.field ?? h("textarea");
  // Only a combobox says whether its list is open. The text, a plain text box, may not have the attribute; its
  // `aria-activedescendant` names the active hit.
  const expanded = (open: boolean): void => {
    input?.setAttribute("aria-expanded", String(open));
  };
  expanded(false);

  /** The ID of a hit, with its type where more than one is searched. */
  const kindIn = ({ shown, type }: Target): string =>
    options.types?.length === 1 && shown !== "" ? shown : `${shown} ${typeName(store.mm, type)}`.trim();

  /** Hides the hits. */
  const hide = (): void => {
    hits = [];
    more = 0;
    active = -1;
    list.hidden = true;
    pop.hidden = true;
    list.replaceChildren();
    moreText.textContent = "";
    expanded(false);
    owner.removeAttribute("aria-activedescendant");
  };
  const close = (): void => {
    clearTimeout(timer);
    asked += 1;
    pending = false;
    query = "";
    status.textContent = "";
    hide();
  };
  const mark = (): void => {
    list.querySelectorAll("[role=option]").forEach((x, at) => {
      x.setAttribute("aria-selected", String(at === active));
    });
    if (active >= 0) {
      owner.setAttribute("aria-activedescendant", `${id}-${String(active)}`);
    } else {
      owner.removeAttribute("aria-activedescendant");
    }
  };
  const pick = (target: Target): void => {
    close();
    options.onPick(target);
  };
  const show = (keepId?: string): void => {
    const taken = new Set(options.taken?.() ?? []);
    hits = hits.filter((t) => !taken.has(t.id));
    const kept = hits.findIndex((t) => t.id === keepId);
    active = kept >= 0 ? kept : hits.length > 0 ? 0 : -1;
    list.replaceChildren(
      ...hits.map((t, at) =>
        h(
          "li",
          { role: "option", id: `${id}-${String(at)}`, "data-id": t.id, "aria-selected": "false" },
          h("span", { class: "pick-id" }, kindIn(t)),
          h(
            "span",
            { class: "pick-what" },
            h("span", { class: "pick-title" }, t.title),
            isInvalid(store.mm, t.status)
              ? h("span", { class: "pick-obs" }, statusName(store.mm, t.status))
              : null,
          ),
        ),
      ),
    );
    for (const [at, item] of [...list.children].entries()) {
      // Mouse down, not click: the field keeps its focus.
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        const target = hits[at];
        if (target !== undefined) {
          pick(target);
        }
      });
    }
    list.hidden = hits.length === 0;
    pop.hidden = list.hidden;
    moreText.textContent = hits.length === 0 ? "" : moreLine(more);
    expanded(hits.length > 0);
    // The possible targets say nothing when there are none: a status there would be read out on every focus.
    status.textContent = hits.length === 0 && query.trim() !== "" ? "Nothing found." : "";
    mark();
  };
  /** Searches for `typed`; `quietly` keeps the hits shown and the active one until the answer replaces them. */
  const search = (typed: string, quietly = false): void => {
    clearTimeout(timer);
    const mine = ++asked;
    const empty = typed.trim() === "";
    // Hits shown for a query, or the possible targets, belong to no other query: Enter does not pick one of them once
    // something is typed into an empty field, or the field is emptied.
    if (!quietly && empty !== (query.trim() === "")) {
      hide();
    }
    query = typed;
    // A link typed into a text lists nothing before its query.
    if (empty && input === null) {
      close();
      return;
    }
    pending = true;
    timer = setTimeout(
      () => {
        void find(typed, options.types, options.taken?.() ?? [])
          .then((found) => {
            if (mine === asked) {
              pending = false;
              const keepId = quietly ? hits[active]?.id : undefined;
              hits = found.hits;
              more = found.more;
              show(keepId);
            }
          })
          .catch(() => {
            if (mine === asked && quietly) {
              pending = false;
            } else if (mine === asked) {
              pending = false;
              hits = [];
              more = 0;
              show();
              status.textContent = empty ? "" : "The search did not answer. Try again.";
            }
          });
      },
      // The possible targets come at once; a typed query waits for the next key.
      empty ? 0 : 150,
    );
  };

  /** Opens the list of possible targets of an empty field of its own, unless a list is open. */
  const offer = (): void => {
    if (input !== null && input.value === "" && list.hidden === true && !pending) {
      search("");
    }
  };

  owner.addEventListener("keydown", (event) => {
    // Enter in a search field of its own picks a hit or does nothing; it never submits the form.
    if (event.key === "Enter" && input !== null && (list.hidden === true || active < 0)) {
      event.preventDefault();
      return;
    }
    if (list.hidden === true) {
      if (event.key === "ArrowDown") {
        offer();
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      active = (active + (event.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      mark();
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      const target = hits[active];
      if (target !== undefined) {
        pick(target);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  owner.addEventListener("blur", () => {
    close();
  });
  if (input !== null) {
    input.addEventListener("input", () => {
      search(input.value);
    });
    input.addEventListener("focus", () => {
      if (!quiet) {
        offer();
      }
    });
    // A click into the focused field opens the list again after Escape.
    input.addEventListener("click", offer);
  }
  // A click on the line below the hits keeps the focus in the field.
  moreText.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });
  opened.set(owner, () => {
    const typed = input?.value ?? query;
    const shown = list.hidden !== true;
    const open: OpenPick | undefined =
      !shown && !pending && typed === ""
        ? undefined
        : {
            query: typed,
            hits: shown ? [...hits] : pending ? undefined : [],
            activeId: hits[active]?.id,
            status: status.textContent,
            more,
          };
    close();
    return open;
  });
  reopeners.set(owner, (open) => {
    if (input !== null) {
      input.value = open.query;
    }
    query = open.query;
    if (open.hits === undefined) {
      search(open.query);
    } else if (open.hits.length > 0) {
      hits = [...open.hits];
      more = open.more;
      show(open.activeId);
      search(open.query, true);
    } else {
      status.textContent = open.status;
    }
  });
  return {
    root: h("div", { class: "pick" }, input, pop, status),
    input: input ?? h("input"),
    search,
    close,
  };
}
