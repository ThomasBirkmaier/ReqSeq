// The filter row of a list: a button per facet (the values `element.facets` offers) that opens its values with their
// counts and shows what is picked, then Clear, and at its end the sort and the grouping. The facets used most stand in
// the row, the others behind "More".
import type { InputOf, OutputOf } from "../api.js";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import { h } from "../dom.js";
import type { Condition, FacetKey, FacetValue, ListState } from "../list-state.js";
import { isPicked, toggle, VERIFICATION_STATUSES, withoutPicks } from "../list-state.js";
import { verificationWord } from "../marks.js";
import { isInvalid, isReq, propDef, propKey, sentence, statusName, typeDef, typeName } from "../meaning.js";
import { closePopover, isOpen, keepOpen, popover } from "../popover.js";
import { store } from "../store.js";

export type Selection = NonNullable<InputOf<"element.list">["selection"]>;
export type Facets = OutputOf<"element.facets">;

/** How many facets stand in the row before "More". */
const ROW = 5;

export interface Option {
  readonly value: FacetValue;
  readonly label: string;
  /** Absent where `element.facets` counts no elements per value: the verification status. */
  readonly count?: number;
}

export interface Facet {
  readonly key: FacetKey;
  readonly name: string;
  readonly options: readonly Option[];
}

/** What the facets of a list say about it. */
export interface FacetsRead {
  readonly facets: readonly Facet[];
  /** The statuses marked invalid that elements of the list have, and how many elements have one of them. */
  readonly invalid: { readonly statuses: readonly string[]; readonly count: number };
  /** Whether the elements are of more than one type. */
  readonly mixed: boolean;
  /** Whether an element of the list has an identifier. */
  readonly identified: boolean;
}

/** The selection of a list without the picks of the facet `except`, and with the conditions `and`. */
export type Select = (except?: FacetKey, and?: readonly Condition[]) => Selection;

export const valueLabel = (v: {
  value: FacetValue;
  name?: string | undefined;
  title?: string | undefined;
  identifier?: string | undefined;
}): string =>
  // A package or another target by its title: its identifier is often only a short form of it.
  v.name ?? v.title ?? v.identifier ?? String(v.value);

/**
 * The values of a property facet with their counts, and "No value" when some elements of a type that has the
 * property have none (`missing`, the elements `unfilled` selects, SR-124 AK4).
 */
function propertyOptions(source: Facets["properties"][number] | undefined): Option[] {
  if (source === undefined) {
    return [];
  }
  const values = (source.values ?? []).map((v) => ({ value: v.value, label: valueLabel(v), count: v.count }));
  const none =
    source.missing > 0 && source.count > 0 ? [{ value: null, label: "No value", count: source.missing }] : [];
  return [...values, ...none];
}

/** The options of each facet: of a facet with picks, the counts without its own picks, so others can be added. */
function facetsOf(main: Facets, own: ReadonlyMap<FacetKey, Facets>, state: ListState): Facet[] {
  const of = (key: FacetKey): Facets => own.get(key) ?? main;
  const keep = (key: FacetKey, options: Option[], name = (value: string) => value): Option[] => {
    // A picked value that no element has any more still shows, so it can be taken away.
    const missing = (state.picks.get(key) ?? []).filter((v) => !options.some((o) => o.value === v));
    return [
      ...options,
      ...missing.map((value) => ({
        value,
        label: value === null ? "No value" : name(String(value)),
        count: 0,
      })),
    ];
  };
  const out: Facet[] = [];
  const types = keep(
    "type",
    of("type").types.map((t) => ({
      value: t.key,
      label: typeDef(store.mm, t.key) === undefined ? t.name : typeName(store.mm, t.key),
      count: t.count,
    })),
    (key) => typeName(store.mm, key),
  );
  out.push({ key: "type", name: "Type", options: types });
  const statuses = keep(
    "status",
    of("status").statuses.map((s) => ({ value: s.key, label: statusName(store.mm, s.key), count: s.count })),
    (key) => statusName(store.mm, key),
  );
  out.push({ key: "status", name: "Status", options: statuses });
  if (main.types.some((t) => isReq(store.mm, t.key)) || state.picks.has("verification")) {
    out.push({
      key: "verification",
      name: "Verification",
      options: VERIFICATION_STATUSES.map((value) => ({ value, label: verificationWord(value) })),
    });
  }
  const skip = new Set([propKey(store.mm, "title"), propKey(store.mm, "identifier")]);
  // A picked property keeps its facet even when the selection or the counts without its pick list it no more (as
  // "No value" or a type without the property can leave it), so its pick shows by name and can be taken away.
  const picked = new Set(
    [...state.picks.keys()].filter((key) => key.startsWith("p.")).map((key) => key.slice(2)),
  );
  const order = (key: string): number => store.mm.properties.findIndex((p) => p.key === key);
  const keys = [...new Set([...main.properties.map((p) => p.key), ...picked])].sort(
    (a, b) => order(a) - order(b),
  );
  for (const k of keys) {
    const p = main.properties.find((x) => x.key === k);
    if (skip.has(k) || (p?.values === undefined && !picked.has(k))) {
      continue;
    }
    const key: FacetKey = `p.${k}`;
    const source = of(key).properties.find((x) => x.key === k) ?? p;
    const name = p?.name ?? source?.name ?? propDef(store.mm, k)?.name ?? k;
    out.push({ key, name: sentence(name), options: keep(key, propertyOptions(source)) });
  }
  // A facet with a single choice that no one picked narrows nothing.
  return out.filter((f) => f.options.length > 1 || state.picks.has(f.key));
}

/** Reads the facets of a list; `query` holds the words of a search. */
export async function readFacets(
  select: Select,
  state: ListState,
  query: string | undefined,
): Promise<FacetsRead> {
  const search = query === undefined ? {} : { search: { query } };
  const read = (except?: FacetKey): Promise<Facets> =>
    call("element.facets", { selection: select(except), ...search });
  const picked = [...state.picks.keys()];
  const [main, ...own] = await Promise.all([read(), ...picked.map(async (key) => read(key))]);
  const invalid = main.statuses.filter((s) => s.count > 0 && isInvalid(store.mm, s.key));
  const identifier = propKey(store.mm, "identifier");
  return {
    facets: facetsOf(main, new Map(picked.map((key, at) => [key, own[at] ?? main])), state),
    invalid: { statuses: invalid.map((s) => s.key), count: invalid.reduce((sum, s) => sum + s.count, 0) },
    mixed: main.types.filter((t) => t.count > 0).length > 1,
    identified: main.properties.some((p) => p.key === identifier && p.count > 0),
  };
}

// ---------- The counts of the verification statuses ----------

let counted: { readonly key: string; readonly counts: Promise<readonly number[]> } | undefined;

/**
 * How many elements of the list have each of `VERIFICATION_STATUSES`: `element.facets` does not count them, so each
 * is a list of its own, read once the values are opened and kept while the list and the workspace stay.
 */
function verificationCounts(select: Select, query: string | undefined): Promise<readonly number[]> {
  const key = JSON.stringify([store.epoch, query, select("verification")]);
  if (counted?.key !== key) {
    const counts = Promise.all(
      VERIFICATION_STATUSES.map(async (status) => {
        const selection = select("verification", [{ verification: [status] }]);
        const { total } =
          query === undefined
            ? await call("element.list", { selection, fields: ["title"], limit: 1 })
            : await call("element.search", { selection, query, limit: 1 });
        return total;
      }),
    );
    counted = { key, counts };
    counts.catch(() => {
      counted = undefined;
    });
  }
  return counted.counts;
}

// ---------- Drawing ----------

/** Goes to the list with `state`; the first of `focus` on its page keeps the focus. */
export type Change = (state: ListState, ...focus: readonly string[]) => void;

export interface RowInput {
  /** The page the row stands on. */
  readonly place: string;
  readonly state: ListState;
  readonly facets: readonly Facet[];
  readonly select: Select;
  readonly query: string | undefined;
  readonly change: Change;
}

/** What leads the row: status, verification, package and type, then the choices, then what else narrows. */
function rank({ key }: Facet): number {
  const first = ["status", "verification", `p.${propKey(store.mm, "packages") ?? ""}`, "type"].indexOf(key);
  return first !== -1 ? first : propDef(store.mm, key.slice(2))?.kind === "choice" ? 4 : 5;
}

const popKey = (key: FacetKey): string => `f-${key}`;

/** The facet whose values were used last where all facets stand in one popover: it stays unfolded there. */
let lastUsed: FacetKey | undefined;

/** The values of `facet` with their counts, each a checkbox; `pop` is the popover that stays open after a choice. */
function optionList(input: RowInput, facet: Facet, pop = popKey(facet.key)): HTMLElement[] {
  const { state, select, query, change, place } = input;
  const bare = facet.key === "verification";
  return facet.options.map((o) => {
    const box = h("input", {
      type: "checkbox",
      checked: isPicked(state, facet.key, o.value),
      "data-facet": facet.key,
      "data-value": JSON.stringify(o.value),
    });
    box.addEventListener("change", () => {
      // The next value is often of the same facet: its values stay open, also when it comes out of "More".
      keepOpen(place, pop);
      lastUsed = facet.key;
      change(
        toggle(state, facet.key, o.value),
        `[data-facet="${CSS.escape(facet.key)}"][data-value="${CSS.escape(JSON.stringify(o.value))}"]`,
        // A value no element of the list has is gone once it is taken away.
        `[data-ctl="${CSS.escape(pop)}"]`,
        ".fbar button",
      );
    });
    const count = h("b", { class: "num" }, o.count);
    if (bare) {
      void verificationCounts(select, query).then(
        (counts) => {
          count.textContent = String(counts[VERIFICATION_STATUSES.findIndex((s) => s === o.value)] ?? "");
        },
        // Without a count the value can still be picked.
        () => undefined,
      );
    }
    return h(
      "label",
      { class: `fo${o.value === null ? " none" : ""}` },
      box,
      h("span", { class: "fl" }, o.label),
      count,
    );
  });
}

/** What the button of `facet` says: its name, and the one value picked or how many are. */
function facetLabel(facet: Facet, state: ListState): string {
  const picked = facet.options.filter((o) => isPicked(state, facet.key, o.value));
  const [one] = picked;
  return one === undefined
    ? facet.name
    : `${facet.name}: ${picked.length === 1 ? one.label : String(picked.length)}`;
}

/** Takes every pick away. */
function clearButton({ state, change }: RowInput): Child {
  if (state.picks.size === 0) {
    return null;
  }
  const clear = h("button", { class: "btn sm", type: "button", "data-ctl": "clear" }, "Clear");
  clear.addEventListener("click", () => {
    closePopover();
    change(withoutPicks(state), ".fbar button");
  });
  return clear;
}

/** The facets in one popover, for a list as narrow as beside an element, with the one used last unfolded; and Clear. */
export function filterButton(input: RowInput): Child {
  const { place, state, facets } = input;
  const picked = facets.filter((f) => state.picks.has(f.key));
  const [one] = picked;
  const key = "filter";
  const sorted = [...facets].sort((a, b) => rank(a) - rank(b));
  /** With nothing picked or used yet, the first facet, the status, stands open. */
  const unfolded = lastUsed ?? (one === undefined ? sorted[0]?.key : undefined);
  return [
    popover({
      key,
      place,
      label: h(
        "span",
        null,
        one === undefined
          ? "Filter"
          : picked.length === 1
            ? facetLabel(one, state)
            : `${String(picked.length)} filters`,
      ),
      name: "Filter",
      set: one !== undefined,
      content: () =>
        sorted.map((facet) =>
          h(
            "details",
            { "data-open-key": facet.key, open: state.picks.has(facet.key) || facet.key === unfolded },
            h("summary", null, facetLabel(facet, state)),
            optionList(input, facet, key),
          ),
        ),
    }),
    clearButton(input),
  ];
}

/** The buttons of the facets, and Clear when something is picked. */
export function filterButtons(input: RowInput): Child {
  const { place, state, facets } = input;
  const sorted = [...facets].sort((a, b) => rank(a) - rank(b));
  // A single facet needs no "More" around it. A picked one shows in the row, and one that is open stays there.
  const head = sorted.length === ROW + 1 ? ROW + 1 : ROW;
  const inRow = (f: Facet, at: number): boolean =>
    at < head || state.picks.has(f.key) || isOpen(place, popKey(f.key));
  const more = sorted.filter((f, at) => !inRow(f, at));
  return [
    sorted.filter(inRow).map((facet) =>
      popover({
        key: popKey(facet.key),
        place,
        label: h("span", null, facetLabel(facet, state)),
        name: facet.name,
        set: state.picks.has(facet.key),
        content: () => optionList(input, facet),
      }),
    ),
    more.length === 0
      ? null
      : popover({
          key: "more",
          place,
          label: h("span", null, "More"),
          name: "More filters",
          content: () =>
            more.map((facet) =>
              h(
                "details",
                { "data-open-key": facet.key },
                h("summary", null, facet.name),
                optionList(input, facet),
              ),
            ),
        }),
    clearButton(input),
  ];
}

export interface Choice {
  readonly value: string;
  readonly label: string;
}

/** Choices of which one holds, each a button that closes the popover. */
export const choiceList = (
  name: string,
  choices: readonly Choice[],
  value: string,
  pick: (value: string) => void,
): HTMLElement =>
  h(
    "div",
    { class: "fchoices", role: "group", "aria-label": name },
    choices.map((c) => {
      const b = h(
        "button",
        { type: "button", class: "fc", "data-choice": c.value, "aria-pressed": String(c.value === value) },
        c.label,
      );
      b.addEventListener("click", () => {
        closePopover(true);
        // What holds already changes nothing.
        if (c.value !== value) {
          pick(c.value);
        }
      });
      return b;
    }),
  );
