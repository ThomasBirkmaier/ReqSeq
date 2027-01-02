// One piece of evidence beside the page it was opened on: what was checked, with which result, when and on what, the
// file that says so, and what the same test said before. It is built as the page of an element is, with the same bar,
// head and tabs, one for each execution, so that both read as one.
import type { DataExportElement, DataExportEvidenceRecord } from "@reqseq/core";
import { narrow, putAside } from "../beside.js";
import { fullOnHover, shortCommits } from "../commits.js";
import { dateText, dateTimeText } from "../dates.js";
import type { Child } from "../dom.js";
import { announce, copyButton, h, icon } from "../dom.js";
import { parseHash } from "../router.js";
import { hasVariants, store } from "../store.js";
import type { Entry, Execution } from "./evidence-entries.js";
import { RESULT_WORDS, earlierOf, executionsOf, kindOf, viewWords, viewsOf } from "./evidence-entries.js";
import type { EvidenceView } from "./evidence-list.js";
import { MARK_CLASS } from "./evidence-list.js";

/** How many earlier results show before "Show … more". */
const EARLIER = 5;

/** What of an entry shows: one of its earlier results (`Earlier.text`), else what counts now, and which execution. */
interface Part {
  readonly earlier?: string;
  /** `Execution.key`; without one the first. */
  readonly execution?: string;
}

/** What stands open on the page of one element, kept across a redraw of the page until the person leaves it. */
let opened:
  | {
      readonly id: string;
      readonly key: string;
      readonly part: Part;
      /** How far the page was scrolled before. */
      readonly scrolled: number;
    }
  | undefined;
window.addEventListener("hashchange", () => {
  if (parseHash(location.hash).parts[0] !== "evidence") {
    opened = undefined;
  }
});

/** A name and its value; one more value of the same name has none. */
const fact = (name: string | undefined, ...value: Child[]): Child => [
  name === undefined ? null : h("dt", null, name),
  h("dd", null, value),
];

const copyLink = (label: string, text: string): HTMLButtonElement => {
  const button = copyButton(label, `${label}: ${text}`, text, "Copied.");
  button.className = "link";
  return button;
};

/** The files of `records`, each once with its lines, and where to copy its path. */
function filesOf(records: readonly DataExportEvidenceRecord[], e: DataExportElement): Child {
  const by = new Map<string, { readonly r: DataExportEvidenceRecord; readonly lines: Set<number> }>();
  for (const r of records.filter(({ file }) => file !== undefined)) {
    const key = `${r.repository ?? ""}\n${r.file ?? ""}`;
    const known = by.get(key) ?? { r, lines: new Set() };
    if (r.source === "junit" && r.line !== undefined) {
      known.lines.add(r.line);
    }
    by.set(key, known);
  }
  return [...by.values()].map(({ r, lines }, at) => {
    const numbers = [...lines].sort((a, b) => a - b).join(", ");
    return fact(
      at > 0 ? undefined : r.source === "junit" ? "Result file" : "Record",
      h(
        "span",
        null,
        r.file,
        numbers === "" ? null : `, ${lines.size === 1 ? "line" : "lines"} ${numbers}`,
        r.repository === undefined || r.repository === e.repository ? null : ` in ${r.repository}`,
      ),
      copyLink("Copy path", r.file ?? ""),
    );
  });
}

/** What the same test said before, each of which `show` opens in the same place; `current` names the one shown. */
function earlierResults(x: Entry, current: string | undefined, show: (text: string) => void): Child {
  const said = earlierOf(x.before);
  if (said.length === 0) {
    return null;
  }
  const lines = said.map(({ text }) => {
    const button = h(
      "button",
      {
        type: "button",
        class: "link",
        "data-ctl": `earlier ${text}`,
        "aria-current": text === current ? "true" : null,
      },
      text,
    );
    button.addEventListener("click", () => {
      show(text);
    });
    return h("span", null, button);
  });
  const isShort = said.length <= EARLIER + 1 || said.findIndex(({ text }) => text === current) >= EARLIER;
  const first = isShort ? said.length : EARLIER;
  const more = h("button", { type: "button", class: "link" }, `Show ${String(said.length - first)} more`);
  more.addEventListener("click", () => {
    more.replaceWith(...lines.slice(first));
    lines[first]?.querySelector("button")?.focus();
  });
  return fact("Earlier results", lines.slice(0, first), isShort ? null : more);
}

/** Closes what stands open on the page drawn last. */
let closeShown = (): void => undefined;
document.addEventListener("keydown", (event) => {
  // A dialog, the menu of a phone and a field take it themselves.
  if (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    document.querySelector("dialog[open], .app.menu-open") === null &&
    !(event.target instanceof Element && event.target.matches("input, select, textarea"))
  ) {
    closeShown();
  }
});

const isAddress = (text: string): boolean => /^[a-z][a-z0-9+.-]+:/i.test(text);

/** The notation of a version: `n2` of `n2:7c8a8481116f48fd`. */
const notation = (version: string): string => version.slice(0, version.indexOf(":"));

/**
 * Whether the record `r` of `x` is for the version the element `e` has. Two versions in different notations cannot be
 * compared here: of evidence that counts ReqSeq has done so, of other evidence the page says the version alone.
 */
function versionWords(r: DataExportEvidenceRecord, counts: boolean, e: DataExportElement): string | null {
  if (r.version === e.version) {
    return "This version";
  }
  if (notation(r.version) === notation(e.version ?? "")) {
    return "An earlier version";
  }
  return counts ? "This version" : null;
}

/** What is known of one execution of `x`, name by name; `earlier` are the lines of `earlierResults`. */
function facts(
  x: Entry,
  { first, records }: Execution,
  counts: boolean,
  earlier: Child,
  e: DataExportElement,
  noun: string,
): HTMLElement {
  const baselines = [...new Set(records.flatMap((r) => r.baselines ?? []))];
  const documents = [...new Set(records.map((r) => r.evidence ?? ""))].filter((text) => text !== "");
  return h(
    "dl",
    null,
    fact("Checked", dateTimeText(first.date)),
    first.item === undefined
      ? null
      : fact("Item under test", h("span", { ...fullOnHover(first.item) }, shortCommits(first.item))),
    hasVariants() && store.variants.length > 0
      ? fact("Holds for", viewWords(viewsOf(records)).join(", "))
      : null,
    fact(
      noun,
      h("span", null, versionWords(first, counts, e), h("span", { class: "ver" }, first.version)),
      baselines.length === 0
        ? null
        : h("span", null, `In ${baselines.length === 1 ? "baseline" : "baselines"} ${baselines.join(", ")}`),
    ),
    earlier,
    x.className === undefined ? null : fact("Class name", x.className),
    filesOf(records, e),
    documents.map((text, at) =>
      fact(
        at > 0 ? undefined : "Document",
        h("span", null, text),
        copyLink(isAddress(text) ? "Copy address" : "Copy path", text),
      ),
    ),
  );
}

/**
 * Lets the evidence of `view` open beside the page `panel` of `e` in `root`, and opens again what stood open before the
 * page was drawn anew, which the person had scrolled to `at`. Gives what opens an entry, or closes it where it is the
 * one shown.
 */
export function evidenceAside(
  root: HTMLElement,
  view: EvidenceView,
  e: DataExportElement,
  noun: string,
  at: number,
): (entry: Entry) => void {
  let shown: Entry | undefined;
  let side: HTMLElement | undefined;
  let scrolled = 0;
  const panel = root.querySelector<HTMLElement>(".epanel");

  /** Both heads are one line across the columns: this one is as high as the one of the page. */
  const align = (): void => {
    const [bar, head] = [".topbar", ".ehead"].map((x) => panel?.querySelector<HTMLElement>(x));
    const app = panel?.closest<HTMLElement>(".app");
    if (bar && head && app) {
      app.style.setProperty("--bar", `${String(bar.getBoundingClientRect().height)}px`);
      app.style.setProperty("--head", `${String(head.getBoundingClientRect().height)}px`);
    }
  };
  const sizes = new ResizeObserver(align);
  for (const each of panel?.querySelectorAll(".topbar, .ehead") ?? []) {
    sizes.observe(each);
  }

  /**
   * Puts `to` in place; the line of the evidence stays where it was on the screen. Put back on a page drawn anew
   * (`isBack`), it leaves the window where the person had scrolled it.
   */
  const put = (to: HTMLElement | undefined, line: HTMLElement | undefined, isBack = false): void => {
    const top = line?.getBoundingClientRect().top ?? 0;
    if (side === undefined && !isBack) {
      scrolled = window.scrollY;
    }
    side = to;
    putAside(root, to);
    align();
    if (isBack) {
      window.scrollTo({ top: at, behavior: "instant" });
    } else if (narrow.matches) {
      window.scrollTo({ top: to === undefined ? scrolled : 0, behavior: "instant" });
    } else if (line !== undefined) {
      window.scrollBy({ top: line.getBoundingClientRect().top - top, behavior: "instant" });
      line.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  };

  const close = (): void => {
    if (shown === undefined) {
      return;
    }
    const line = view.lineOf(shown);
    line?.setAttribute("aria-expanded", "false");
    shown = undefined;
    opened = undefined;
    put(undefined, line);
    line?.focus({ preventScroll: !narrow.matches });
  };

  const show = (x: Entry, part: Part = {}, isBack = false): void => {
    if (shown !== undefined) {
      view.lineOf(shown)?.setAttribute("aria-expanded", "false");
    }
    shown = x;
    const line = view.lineOf(x);
    line?.setAttribute("aria-expanded", "true");
    put(draw(x, part), line, isBack);
    opened = { id: e.id, key: x.key, part, scrolled };
  };

  const step = (to: Entry | undefined, name: string, drawn: SVGElement): HTMLElement => {
    const button = h(
      "button",
      { type: "button", class: "step", "aria-label": name, "data-ctl": name, disabled: to === undefined },
      drawn,
    );
    button.addEventListener("click", () => {
      if (to !== undefined) {
        show(to);
        // The focus stays on the button, so that a person can walk on; at an end the other one takes it.
        const next = [...(side?.querySelectorAll<HTMLButtonElement>(".step") ?? [])];
        (
          next.find((each) => !each.disabled && each.ariaLabel === name) ??
          next.find((each) => !each.disabled)
        )?.focus();
        announce(`${to.covers}, ${to.kind}${to.name === undefined ? "" : `: ${to.name.short}`}`);
      }
    });
    return button;
  };

  /** What the execution `execution` of `x` says; `earlier` names the earlier result it belongs to. */
  function content(x: Entry, execution: Execution | undefined, earlier: string | undefined): HTMLElement {
    const latest = h("button", { type: "button", class: "link" }, "Show the latest one");
    latest.addEventListener("click", () => {
      show(x);
      side?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    });
    const said = earlierResults(x, earlier, (text) => {
      show(x, { earlier: text });
      side?.querySelector<HTMLElement>("dd .link[aria-current]")?.focus();
    });
    const name = x.name?.full ?? execution?.first.evidence;
    const reason = execution?.first.reason;
    return h(
      "div",
      { class: "sub" },
      name === undefined ? null : h("p", { class: "prose", title: x.testCase }, name),
      earlier === undefined ? null : h("p", { class: "hint" }, "This is an earlier result. ", latest),
      reason === undefined
        ? null
        : h("p", { class: `st word why ${MARK_CLASS[execution?.first.result ?? x.result]}` }, reason),
      execution === undefined
        ? null
        : facts(x, execution, earlier === undefined && !x.isOutdated, said, e, noun),
    );
  }

  function draw(x: Entry, part: Part): HTMLElement {
    const list = view.lists.find((each) => each.includes(x)) ?? [x];
    const position = list.indexOf(x);
    const earlier = earlierOf(x.before).find(({ text }) => text === part.earlier);
    const executions = executionsOf(earlier?.records ?? x.records);
    const execution = executions.find(({ key }) => key === part.execution) ?? executions[0];
    const shut = h(
      "button",
      { type: "button", class: "shut", "aria-label": "Close", "data-ctl": "close evidence" },
      icon.close(),
    );
    shut.addEventListener("click", close);
    const result = execution?.first.result ?? x.result;
    const made = h(
      "aside",
      { class: "side", "aria-label": "Evidence" },
      h(
        "div",
        { class: "topbar" },
        h(
          "span",
          { class: "walk" },
          h(
            "span",
            { class: "steps" },
            step(list[position - 1], "Previous evidence", icon.back()),
            step(list[position + 1], "Next evidence", icon.forward()),
          ),
          h("span", { class: "pos num" }, `${String(position + 1)} of ${String(list.length)}`),
        ),
        shut,
      ),
      h(
        "div",
        { class: "epage" },
        h(
          "div",
          { class: "ehead" },
          h(
            "div",
            { class: "kick" },
            h("span", null, x.covers),
            h("span", { class: `st ${MARK_CLASS[result]}` }, RESULT_WORDS[result]),
            h("span", null, dateText(execution?.first.date ?? x.date)),
          ),
          h("h2", { tabindex: -1 }, kindOf(execution?.first)),
          h(
            "div",
            { class: "etabs", role: "group", "aria-label": "Checked on" },
            executions.map((each, n) => {
              const button = h(
                "button",
                {
                  type: "button",
                  "aria-current": each === execution ? "true" : null,
                  "data-ctl": `execution ${String(n)}`,
                },
                each.label,
              );
              button.addEventListener("click", () => {
                show(x, { ...part, execution: each.key });
                side?.querySelectorAll<HTMLElement>(".etabs button")[n]?.focus();
              });
              return button;
            }),
          ),
        ),
        content(x, execution, earlier?.text),
      ),
    );
    return made;
  }

  closeShown = () => {
    if (side?.isConnected === true) {
      close();
    }
  };
  const again = opened?.id === e.id ? opened : undefined;
  opened = undefined;
  const before = again === undefined ? undefined : view.lists.flat().find((x) => x.key === again.key);
  if (before !== undefined && again !== undefined) {
    scrolled = again.scrolled;
    show(before, again.part, true);
  }

  return (x) => {
    if (x === shown) {
      close();
      return;
    }
    show(x);
    // With the keyboard, and where it covers the page, a person reads on in what opened.
    if (narrow.matches || document.activeElement?.matches(":focus-visible") === true) {
      side?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    }
  };
}
