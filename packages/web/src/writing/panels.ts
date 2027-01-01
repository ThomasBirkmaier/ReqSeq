// What the buttons of the page open while it is written: a list to choose from, a search for elements, fields for
// texts, numbers and dates, and where a criterion applies. Each says at once what was chosen, and `Undo` takes it back.
import type { Child } from "../dom.js";
import { h, s } from "../dom.js";
import { validityMark } from "../marks.js";
import type { Metamodel } from "../meaning.js";
import type { Target } from "../pick.js";
import { picker } from "../pick.js";
import { closePopover, fit } from "../popover.js";
import { variantLabel } from "../store.js";
import type { Validity } from "./values.js";

/** A value a panel changes: its texts, as `properties.ts` has them. */
export interface Held {
  readonly get: () => readonly string[];
  readonly set: (value: readonly string[]) => void;
}

const tick = (): SVGElement =>
  s(
    "svg",
    { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" },
    s("path", { d: "M2.5 7.5 5.5 10.5 11.5 4", fill: "none", stroke: "currentColor", "stroke-width": 1.6 }),
  );

/** One line to choose; `isOn` says whether it is chosen, for those that can be. */
export function option(label: Child, act: () => void, isOn?: boolean): HTMLButtonElement {
  const button = h(
    "button",
    { type: "button", class: "opt", "aria-pressed": isOn === undefined ? null : String(isOn) },
    isOn === undefined ? null : h("span", { class: "chk" }, isOn ? tick() : null),
    h("span", null, label),
  );
  button.addEventListener("click", act);
  return button;
}

/** `line` with a second line under its name that says what it is; `about` is its description, not its name. */
export function described(line: HTMLButtonElement, about: string): HTMLButtonElement {
  if (about !== "") {
    const name = line.lastElementChild;
    line.setAttribute("aria-label", name?.textContent ?? "");
    line.setAttribute("aria-description", about);
    name?.append(h("span", { class: "opt-about" }, about));
  }
  return line;
}

/** Lines drawn again after each choice; the focus stays on the line it was on. */
class Lines {
  readonly element = h("div");
  private readonly paint: () => Child;
  constructor(paint: () => Child) {
    this.paint = paint;
    this.draw();
  }
  draw(): void {
    const at = [...this.element.querySelectorAll("button")].indexOf(
      document.activeElement as HTMLButtonElement,
    );
    this.element.replaceChildren(...h("div", null, this.paint()).childNodes);
    this.element.querySelectorAll("button")[at]?.focus();
  }
}

const toggled = (all: readonly string[], one: string): string[] =>
  all.includes(one) ? all.filter((x) => x !== one) : [...all, one];

/** The fixed values of a property. One closes the panel; of several, each is taken or left. */
export function choicePanel(
  choices: NonNullable<Metamodel["properties"][number]["choices"]>,
  { get, set }: Held,
  { many, canClear }: { readonly many: boolean; readonly canClear: boolean },
): HTMLElement {
  // What the file has and the metamodel does not can be taken away.
  const others = get().filter((x) => !choices.some(({ key }) => key === x));
  const all = [...choices, ...others.map((key) => ({ key, name: key }))];
  if (many) {
    const lines = new Lines(() =>
      all.map(({ key, name }) =>
        option(
          name,
          () => {
            set(toggled(get(), key));
            lines.draw();
          },
          get().includes(key),
        ),
      ),
    );
    return lines.element;
  }
  const choose = (value: readonly string[]) => (): void => {
    set(value);
    closePopover(true);
  };
  return h(
    "div",
    null,
    all.map(({ key, name }) => option(name, choose([key]), get().includes(key))),
    canClear && get().length > 0
      ? [h("hr"), h("div", { class: "opt-clear" }, option("Clear", choose([])))]
      : null,
  );
}

/** `panel` with a line above it that says what the property is for, where the metamodel says it. */
export function aboutPanel(about: string, panel: HTMLElement): HTMLElement {
  if (about === "") {
    return panel;
  }
  const id = "wr-about";
  panel.querySelector("input, textarea, button")?.setAttribute("aria-describedby", id);
  return h("div", null, h("p", { class: "wr-foot wr-about", id }, about), panel);
}

export interface FindOptions {
  /** What the search looks for, for a screen reader. */
  readonly label: string;
  readonly types: readonly string[];
  /** Elements that cannot be chosen. */
  readonly taken: () => readonly string[];
  readonly onPick: (target: Target) => void;
}

/** A search for an element of `types`; the possible ones are listed before anything is typed. */
export function findPanel({ label, types, taken, onPick }: FindOptions): HTMLElement {
  const find = picker({
    label,
    types,
    taken,
    onPick: (target) => {
      onPick(target);
      // It stays for the next one, unless the choice closed it.
      if (find.input.isConnected) {
        find.input.value = "";
        find.search("");
      }
    },
  });
  // Escape closes the panel at once, not its list first.
  const escape = (event: Event): void => {
    if (event instanceof KeyboardEvent && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePopover(true);
    }
  };
  find.root.addEventListener("keydown", escape, { capture: true });
  return h("div", { class: "wr-find" }, find.root);
}

/** The targets of a relation property: those chosen, each to be taken out, and a search for more. */
export function targetsPanel(
  { get, set }: Held,
  nameOf: (text: string) => string,
  find: Omit<FindOptions, "onPick"> & {
    /** The target as the value holds it. */
    readonly textOf: (target: Target) => string;
    readonly many: boolean;
  },
): HTMLElement {
  const search = findPanel({
    ...find,
    onPick: (target) => {
      const text = find.textOf(target);
      set(find.many ? [...get(), text] : [text]);
      if (find.many) {
        chosen.draw();
      } else {
        closePopover(true);
      }
    },
  });
  const chosen = new Lines(() =>
    get().map((text) =>
      option(
        nameOf(text),
        () => {
          set(get().filter((x) => x !== text));
          search.querySelector("input")?.focus();
          chosen.draw();
        },
        true,
      ),
    ),
  );
  return h("div", null, chosen.element, search);
}

export interface TextOptions {
  readonly name: string;
  readonly kind: "text" | "number" | "date";
  readonly many: boolean;
  /** A text that never has a line break, such as an identifier. */
  readonly isLine: boolean;
}

/** What a field says while its text is no value yet. */
const UNFIT = { number: "This is no number yet.", date: "This is no whole date yet.", text: "" } as const;

/**
 * Fields for a text, a number or a date; of a list one for each entry and an empty one for the next. An entry of the
 * file that does not fit is a text. While a person types what is no number or date, the value stays the last one.
 */
export function textPanel({ get, set }: Held, { name, kind, many, isLine }: TextOptions): HTMLElement {
  const panel = h("div", { class: "wr-fields" });
  const says = h("p", { class: "wr-foot", role: "status" });
  const held = new Map<HTMLElement, string>();
  const fields = (): (HTMLInputElement | HTMLTextAreaElement)[] =>
    [...panel.querySelectorAll("input, textarea")] as never;
  const add = (value: string): void => {
    const label = many ? `${name} ${String(fields().length + 1)}` : name;
    const field =
      kind === "text" && !(isLine && !value.includes("\n"))
        ? h("textarea", { rows: 1, "aria-label": label })
        : h("input", { type: kind, step: kind === "number" ? "any" : null, "aria-label": label });
    const fit = (): void => {
      if (field instanceof HTMLTextAreaElement) {
        field.rows = Math.min(12, field.value.split("\n").length);
      }
    };
    field.value = value;
    if (field.value !== value && field instanceof HTMLInputElement) {
      field.type = "text";
      field.value = value;
    }
    held.set(field, value);
    fit();
    field.addEventListener("input", () => {
      fit();
      const isUnfit = field.validity.badInput;
      field.setAttribute("aria-invalid", String(isUnfit));
      says.textContent = isUnfit ? UNFIT[kind] : "";
      if (isUnfit) {
        return;
      }
      held.set(field, field.value);
      set([...held.values()].filter((each) => each.trim() !== ""));
      if (many && field.value !== "" && fields().at(-1) === field) {
        add("");
      }
    });
    // Enter goes on to the next entry and ends in an empty one; Shift+Enter breaks the line.
    field.addEventListener("keydown", (event) => {
      if (!(event instanceof KeyboardEvent) || event.key !== "Enter" || event.shiftKey || event.isComposing) {
        return;
      }
      event.preventDefault();
      if (field.validity.badInput) {
        return;
      }
      const next = fields()[fields().indexOf(field) + 1];
      if (next === undefined) {
        closePopover(true);
      } else {
        next.focus();
      }
    });
    says.before(field);
  };
  panel.append(says);
  get().forEach(add);
  if (many || get().length === 0) {
    add("");
  }
  return panel;
}

/** A variant a criterion can name. */
export interface Offered {
  readonly id: string;
  /** What tells it from another of the same title. */
  readonly shown: string;
  /** Its repository, when it is another one than that of the element. */
  readonly repository?: string | undefined;
}

const MODES = [
  ["all", "Everywhere"],
  ["only-in", "Only in"],
  ["not-in", "Not in"],
] as const;

/** The variants of a validity as a command takes them. */
const entriesOf = (validity: Validity | undefined, mode: string): readonly unknown[] =>
  (validity?.[mode] as readonly unknown[] | undefined) ?? [];
/** Whether two validities say the same, in whatever order. */
export function isSameValidity(a: Validity | undefined, b: Validity | undefined): boolean {
  const said = (validity: Validity | undefined): string =>
    JSON.stringify(MODES.map(([mode]) => entriesOf(validity, mode).map(idIn).sort()));
  return said(a) === said(b);
}

const idIn = (entry: unknown): string =>
  typeof entry === "string" ? entry : ((entry as { readonly id?: string }).id ?? "");

/** The UUIDs of the variants in a list of a validity. */
export const variantsIn = (entries: unknown): string[] =>
  Array.isArray(entries) ? (entries as readonly unknown[]).map(idIn) : [];

/** A validity in words: the variants a criterion applies in, or does not. */
export const validityMarks = (validity: Validity): HTMLElement[] =>
  Object.entries(validity).map(([kind, entries]) =>
    validityMark(
      kind,
      variantsIn(entries).map((id) => variantLabel(id)),
    ),
  );

/**
 * Where an acceptance criterion applies (SR-261): everywhere, only in some variants, or not in some. While no variant is
 * chosen it applies everywhere, since ReqSeq takes no empty list.
 */
export function appliesPanel(
  name: string,
  variants: readonly Offered[],
  get: () => Validity | undefined,
  set: (validity: Validity | undefined) => void,
): HTMLElement {
  let mode: string = MODES.find(([key]) => get()?.[key] !== undefined)?.[0] ?? "all";
  let chosen = entriesOf(get(), mode);
  // One the criterion names stays in reach, also when it is not offered any more.
  const more = chosen.map(idIn).filter((id) => !variants.some((v) => v.id === id));
  const all: Offered[] = [...variants, ...more.map((id) => ({ id, shown: "" }))];
  const say = (): void => {
    set(mode === "all" || chosen.length === 0 ? undefined : { [mode]: chosen });
    lines.draw();
  };
  const lines = new Lines(() => [
    h(
      "div",
      { class: "seg", role: "group", "aria-label": `Where ${name} applies` },
      MODES.map(([key, label]) => {
        const button = h("button", { type: "button", "aria-pressed": String(mode === key) }, label);
        button.addEventListener("click", () => {
          mode = key;
          say();
        });
        return button;
      }),
    ),
    mode === "all"
      ? null
      : all.map(({ id, shown, repository }) =>
          option(
            [variantLabel(id), shown === "" ? null : h("span", { class: "k" }, shown)],
            () => {
              chosen = chosen.some((x) => idIn(x) === id)
                ? chosen.filter((x) => idIn(x) !== id)
                : [...chosen, repository === undefined ? id : { id, repository }];
              say();
            },
            chosen.some((x) => idIn(x) === id),
          ),
        ),
    mode !== "all" && chosen.length === 0
      ? h("p", { class: "wr-foot", role: "status" }, "Choose at least one variant.")
      : null,
  ]);
  return lines.element;
}

/** Room under a button that a panel needs before it opens above it. */
const ROOM = 340;

/** Puts an opened panel above its button where there is no room under it, and the focus into it. */
export function placePanel(pop: HTMLElement, button: HTMLElement): void {
  const { top, bottom } = button.getBoundingClientRect();
  const end = document.querySelector(".wr-bar")?.getBoundingClientRect().top ?? innerHeight;
  // A search and a list of variants grow.
  const needed = pop.querySelector(".wr-find") === null ? pop.offsetHeight : ROOM;
  const above = top - (document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0);
  pop.classList.toggle("up", end - bottom < needed && above > end - bottom);
  if (pop.closest(".fb.end") === null) {
    fit(pop);
  }
  const first =
    pop.querySelector<HTMLElement>("input, textarea") ??
    pop.querySelector<HTMLElement>('[aria-pressed="true"]') ??
    pop.querySelector<HTMLElement>("button:enabled");
  first?.focus({ preventScroll: true });
  if (first instanceof HTMLInputElement && first.type === "text") {
    first.select();
  }
}
