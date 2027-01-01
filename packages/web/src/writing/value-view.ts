// The values of the properties on the page while it is written: each stands where it is read, as a button that opens what
// it can be, and the empty ones are one line under the text that adds them.
import type { DataExportElement } from "@reqseq/core";
import { h } from "../dom.js";
import {
  allowedTypes,
  choiceName,
  firstSentence,
  isRare,
  kindProps,
  propAbout,
  propDef,
  propLabel,
  propOfType,
  typeDef,
} from "../meaning.js";
import type { Target } from "../pick.js";
import { popover } from "../popover.js";
import { el, store, variantLabel } from "../store.js";
import type { Held } from "./panels.js";
import { aboutPanel, choicePanel, placePanel, targetsPanel, textPanel } from "./panels.js";
import { comparedEntries, isSame, isSet, oddTexts, targetIn, targetText, valueProps } from "./properties.js";

export interface ValueViewOptions {
  readonly element: DataExportElement;
  readonly get: (key: string) => readonly string[];
  /** What the file has. */
  readonly inFile: (key: string) => readonly string[];
  /** Whether the page shows this property in another place. */
  readonly isElsewhere: (key: string) => boolean;
  /** `part` is one visit to the value: all of it is one step of undo. */
  readonly set: (key: string, value: readonly string[], part: object) => void;
  /** The text fields and lists the page does not show, by property, and how one is added. */
  readonly emptyTexts: () => readonly string[];
  readonly addText: (key: string) => void;
}

/** A value on the page. */
interface Place {
  readonly host: HTMLElement;
  readonly label: HTMLElement;
  /** What it says while nobody changed it. */
  readonly read: string;
  /** What stood there. */
  readonly was?: Element;
  /** What was made for it. */
  readonly made?: HTMLElement;
}

export const isRequired = (type: string, key: string): boolean =>
  typeDef(store.mm, type)?.required.includes(key) === true;

export class ValueView {
  private readonly options: ValueViewOptions;
  private readonly keys: readonly string[];
  private readonly places = new Map<string, Place>();
  private readonly add = h("div", { class: "wr-props", role: "group", "aria-label": "Add a property" });
  private readonly list: HTMLElement;
  private readonly hasList: boolean;
  /** Names of targets the store does not have. */
  private readonly titles = new Map<string, string>();
  /** The value that is being added; it gets its place once its panel is closed. */
  private adding: string | undefined;
  /** The pointer is down: what is under it stays there until the click is through. */
  private isPressed = false;
  /** While the changes are shown: what stands in the place of each value, and what that was made of. */
  private readonly compared = new Map<HTMLElement, Element>();
  private isComparing = false;
  /** Whether the properties few need show. */
  private isMore = false;
  private drawn = "";

  /** Takes the place of what `page` shows of the values. */
  constructor(page: HTMLElement, options: ValueViewOptions) {
    this.options = options;
    const { element: e } = options;
    this.keys = [...valueProps(store.mm, e.type), ...oddTexts(store.mm, e)].filter(
      (key) => !options.isElsewhere(key),
    );
    const card = page.querySelector(".card");
    const list = card?.querySelector<HTMLElement>(".pdl");
    this.hasList = list !== null && list !== undefined;
    this.list = list ?? h("dl", { class: "pdl" });
    for (const key of this.keys) {
      const was = page.querySelector(`[data-value="${CSS.escape(key)}"]`);
      if (was !== null) {
        const place = this.place(key, was.textContent, was);
        was.replaceWith(place.host);
        this.places.set(key, place);
      }
    }
    const kind = page.querySelector(".kick .kind");
    for (const key of kindProps(store.mm, e.type)) {
      if (kind !== null && !this.places.has(key) && this.keys.includes(key)) {
        const place = this.place(key, "");
        const made = h("span", null, " · ", place.host);
        kind.append(made);
        this.places.set(key, { ...place, made });
      }
    }
    card?.append(this.add);
    page.addEventListener("pointerdown", () => {
      this.isPressed = true;
      const release = (): void => {
        this.isPressed = false;
      };
      document.addEventListener("pointerup", release, { once: true });
      document.addEventListener("pointercancel", release, { once: true });
    });
  }

  close(): void {
    this.restore();
    for (const { host, was, made } of this.places.values()) {
      if (was !== undefined) {
        host.replaceWith(was);
      }
      made?.remove();
    }
    this.add.remove();
    if (!this.hasList) {
      this.list.remove();
    }
  }

  focus(key: string): void {
    const host = this.places.get(key)?.host ?? this.add;
    if (host === this.add && isRare(store.mm, key) && !this.isMore) {
      host.querySelector<HTMLElement>('[data-ctl="more-properties"]')?.click();
    }
    (host === this.add
      ? host.querySelector<HTMLElement>(`[data-ctl="${CSS.escape(`add-${key}`)}"]`)
      : host.querySelector("button")
    )?.focus();
  }

  /** Shows the changes in place of the buttons, or the buttons again. */
  compare(isOn: boolean): void {
    if (isOn !== this.isComparing || (isOn && this.drawn !== this.state)) {
      this.isComparing = isOn;
      this.show();
    }
  }

  private get state(): string {
    const { get, inFile } = this.options;
    return JSON.stringify(this.keys.map((key) => [get(key), inFile(key)]));
  }

  private restore(): void {
    for (const [host, node] of this.compared) {
      node.replaceWith(host);
    }
    this.compared.clear();
  }

  /** Puts the value the page read in the place of each button, with the difference to the file where it changed. */
  private showChanges(): void {
    const { get, inFile } = this.options;
    this.drawn = this.state;
    for (const [key, { host, label, was }] of this.places) {
      const [before, now] = [inFile(key), get(key)];
      const between = propDef(store.mm, key)?.many === true ? ", " : " ";
      const node = isSame(before, now)
        ? (was ?? h("span", null, label.textContent))
        : h(
            "span",
            { class: "wr-diff" },
            comparedEntries(before, now, isSet(store.mm, key)).map(({ text, kind }, i) => [
              i === 0 ? "" : between,
              h(kind === "same" ? "span" : kind, null, this.textOf(key, text)),
            ]),
          );
      host.replaceWith(node);
      this.compared.set(host, node);
    }
    this.add.hidden = true;
  }

  /** Shows what the page has now. */
  show(): void {
    this.restore();
    this.showPlaces();
    for (const [key, place] of this.places) {
      this.label(key, place);
    }
    // The line with an open panel stays as it is.
    if (this.adding === undefined) {
      this.showEmpty();
    }
    if (this.isComparing) {
      this.showChanges();
    }
  }

  /** Gives each value there is a place, and takes back that of one that went. */
  private showPlaces(): void {
    const { element: e, get, inFile } = this.options;
    const isThere = (key: string): boolean =>
      key !== this.adding && (get(key).length > 0 || inFile(key).length > 0 || isRequired(e.type, key));
    for (const key of this.keys) {
      const place = this.places.get(key);
      if (place === undefined && isThere(key)) {
        this.places.set(key, this.entry(key));
      } else if (place?.made?.parentElement === this.list && !isThere(key)) {
        place.made.remove();
        this.places.delete(key);
      }
    }
    // It stays where it is while something in it has the focus.
    if (!this.hasList && this.list.childElementCount === 0) {
      this.list.remove();
    } else if (!this.list.isConnected) {
      this.add.parentElement?.querySelector(":scope > :is(.col-right, .meta)")?.before(this.list);
    }
  }

  /** The line of what the element has nothing of. */
  private showEmpty(): void {
    const texts = new Set(this.options.emptyTexts());
    const values = new Set(this.keys.filter((key) => !this.places.has(key)));
    const buttons = (keys: readonly string[]): HTMLElement[] =>
      keys.flatMap((key) =>
        texts.has(key) ? [this.textButton(key)] : values.has(key) ? [this.addButton(key)] : [],
      );
    const all = typeDef(store.mm, this.options.element.type)?.properties ?? [];
    const usual = buttons(all.filter((key) => !isRare(store.mm, key)));
    const rare = all.flatMap((key) =>
      isRare(store.mm, key)
        ? buttons([key]).map((button) =>
            h(
              "div",
              null,
              button,
              h("span", null, firstSentence(propAbout(store.mm, key)).replaceAll("`", "")),
            ),
          )
        : [],
    );
    this.add.hidden = usual.length + rare.length === 0;
    this.add.replaceChildren(...usual, ...(rare.length === 0 ? [] : this.more(rare)));
  }

  /** The button that shows the properties few need, and those, each with what it is for. */
  private more(rare: readonly HTMLElement[]): HTMLElement[] {
    const list = h("div", { class: "rare", hidden: !this.isMore }, rare);
    const toggle = h(
      "button",
      { type: "button", "data-ctl": "more-properties", "aria-expanded": String(this.isMore) },
      "More",
    );
    toggle.addEventListener("click", () => {
      this.isMore = !this.isMore;
      list.hidden = !this.isMore;
      toggle.setAttribute("aria-expanded", String(this.isMore));
    });
    return [h("div", { class: "add others" }, toggle), list];
  }

  // ---------- The buttons ----------

  /** A property the page read nothing of gets a line in the list of values. */
  private entry(key: string): Place {
    const place = this.place(key, "");
    const made = h("div", null, h("dt", null, propLabel(store.mm, key)), h("dd", null, place.host));
    this.list.append(made);
    return { ...place, made };
  }

  private place(key: string, read: string, was?: Element): Place {
    const label = h(was instanceof HTMLElement && was.tagName === "B" ? "b" : "span");
    const host = this.button(key, label, "val");
    host.classList.toggle("id", key === propOfType(store.mm, this.options.element.type, "identifier"));
    return { host, label, read, ...(was === undefined ? {} : { was }) };
  }

  private label(key: string, { host, label, read }: Place): void {
    const value = this.options.get(key);
    const name = propLabel(store.mm, key);
    const isKind = host.closest(".kind") !== null;
    const isUnchanged = isSame(value, this.options.inFile(key)) && read !== "";
    const text = isUnchanged ? read : value.map((x) => this.textOf(key, x)).join(", ");
    const none = isKind
      ? `Choose ${name.toLowerCase()} (required)`
      : isRequired(this.options.element.type, key)
        ? "Not set, required"
        : "Not set";
    label.textContent = text === "" ? none : text;
    host.classList.toggle("need", text === "");
    host.querySelector("button")?.setAttribute("aria-label", `${name}: ${text === "" ? none : text}`);
  }

  private button(key: string, label: HTMLElement, cls: string, onClose?: () => void): HTMLElement {
    let part = {};
    const held: Held = {
      get: () => this.options.get(key),
      set: (value) => {
        this.options.set(key, value, part);
      },
    };
    const host = popover({
      key: `${cls}-${key}`,
      place: location.hash,
      label,
      name: propLabel(store.mm, key),
      content: () => {
        part = {};
        return aboutPanel(propAbout(store.mm, key), this.panel(key, held));
      },
      onOpen: (pop, button) => {
        if (cls === "add") {
          this.adding = key;
        }
        placePanel(pop, button);
      },
      ...(onClose === undefined ? {} : { onClose }),
    });
    host.classList.add(cls);
    return host;
  }

  private addButton(key: string): HTMLElement {
    const settle = (): void => {
      if (this.adding === key) {
        this.adding = undefined;
      }
      // Written no more, or on a page drawn again.
      if (!this.add.isConnected) {
        return;
      }
      const { activeElement: active } = document;
      const next = this.add.contains(active) ? (active as HTMLElement).dataset["ctl"] : undefined;
      this.show();
      // The buttons of the line are new ones, and this one can be a value now.
      if (next !== undefined && active?.isConnected === false) {
        const same = this.add.querySelector<HTMLElement>(`[data-ctl="${CSS.escape(next)}"]`);
        if (same === null) {
          this.focus(next.replace(/^add-/, ""));
        } else {
          same.focus();
        }
      }
    };
    const host = this.button(key, h("span", null, propLabel(store.mm, key)), "add", () => {
      if (this.isPressed) {
        document.addEventListener("pointerup", () => setTimeout(settle), { once: true });
      } else if (host.contains(document.activeElement)) {
        settle();
      } else {
        // The focus is on its way to what comes next.
        setTimeout(settle);
      }
    });
    return host;
  }

  private textButton(key: string): HTMLElement {
    const button = h(
      "button",
      { type: "button", "data-ctl": `add-${key}`, title: propAbout(store.mm, key) || null },
      propLabel(store.mm, key),
    );
    button.addEventListener("click", () => {
      this.options.addText(key);
    });
    return h("div", { class: "add" }, button);
  }

  // ---------- What a value can be ----------

  private panel(key: string, held: Held): HTMLElement {
    const { element: e } = this.options;
    const d = propDef(store.mm, key);
    const name = propLabel(store.mm, key);
    // A value that has several although it should have one keeps them.
    const many = d?.many === true || held.get().length > 1;
    if (d?.kind === "choice") {
      return choicePanel(d.choices ?? [], held, { many, canClear: !isRequired(e.type, key) });
    }
    if (d?.kind === "relation") {
      return targetsPanel(held, (text) => this.textOf(key, text), {
        label: `Find ${name.toLowerCase()}`,
        types: allowedTypes(store.mm, d["target-types"]),
        taken: () => [e.id, ...held.get().map((text) => targetIn(text).id)],
        textOf: (target) => this.targetOf(target),
        many,
      });
    }
    const isIdentifier = key === propOfType(store.mm, e.type, "identifier");
    return textPanel(held, { name, kind: d?.kind ?? "text", many, isLine: isIdentifier });
  }

  private targetOf({ id, repository, title }: Target): string {
    this.titles.set(id, title);
    return targetText(id, repository === this.options.element.repository ? undefined : repository);
  }

  private textOf(key: string, text: string): string {
    const d = propDef(store.mm, key);
    if (d?.kind === "choice") {
      return choiceName(store.mm, key, text);
    }
    if (d?.kind !== "relation") {
      return text;
    }
    const { id } = targetIn(text);
    return d.meaning === "validity"
      ? variantLabel(id, this.titles.get(id))
      : (el(id)?.title ?? this.titles.get(id) ?? text);
  }
}
