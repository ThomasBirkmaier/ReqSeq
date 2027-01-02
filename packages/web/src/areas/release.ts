// The check before a baseline (`#/r`): what `baseline.prepare` reports, as lines a person reads first (errors,
// warnings, requirements that are not verified, what is still to decide or to cover, changes since the newest
// baseline), the requirements that are not verified with what each lacks (not-verified.ts), its messages by element
// (problems.ts), and beside them the form that creates a baseline.
import "../css/release.css";
import type { OutputOf } from "../api.js";
import { call } from "../api.js";
import { dateText } from "../dates.js";
import type { Child } from "../dom.js";
import { h } from "../dom.js";
import { sectBar } from "../element-rows.js";
import { frame, prepareRail } from "../layout.js";
import { isInvalid, packageWord, reqWords, typesWith } from "../meaning.js";
import { swap } from "../motion.js";
import type { Route } from "../router.js";
import { queueData, queueOf, rowsOf } from "../queues.js";
import { addRoute, hashOf, isCurrent } from "../router.js";
import { el, store, variantName, viewSelection } from "../store.js";
import { RELEASE, actButton, changesHref, dialog, flashBox, plural, written } from "./changes.js";
import { fillUntested, notVerified, notVerifiedSection } from "./not-verified.js";
import { countSentence, isNote, problemList } from "./problems.js";
import { isUsual } from "../problem-words.js";
import { PIN_FINDINGS } from "./workspace-parts.js";

type Prepared = OutputOf<"baseline.prepare">;

/** Nothing to do, look at it, broken, or only a fact; the words of the line say it too. */
const MARKS = { ok: "✓", warn: "!", bad: "✕", fact: "•" } as const;

const line = (mark: keyof typeof MARKS, words: Child, way: Child = null): HTMLElement =>
  h(
    "li",
    { "data-mark": mark },
    h("span", { class: "rmark", "aria-hidden": "true" }, MARKS[mark]),
    h("span", null, words),
    way,
  );

/** The part of the page with the messages about the baselines. */
const BASELINES = "baselines";

/** A button that goes to the first message of `severity` in the part of the page `within`. */
function showButton(words: string, severity: "error" | "warning", within: string): HTMLButtonElement {
  const show = h("button", { class: "link", type: "button" }, words);
  show.addEventListener("click", () => {
    const first = document
      .querySelector(`.release ${within} .msgs[data-severity="${severity}"]`)
      ?.closest<HTMLElement>(".pgroup");
    if (first !== null && first !== undefined) {
      first.tabIndex = -1;
      first.focus();
    }
  });
  return show;
}

/** The line on the errors or the warnings of the check, with a button that goes to the first one. */
function problemLine(problems: Prepared["problems"], severity: "error" | "warning"): HTMLElement {
  const own = problems.filter((p) => p.severity === severity);
  if (own.length === 0) {
    return line("ok", countSentence(own, severity));
  }
  return line(
    severity === "error" ? "bad" : "warn",
    countSentence(own, severity),
    showButton(`Show ${severity}s`, severity, '[data-part="check"]'),
  );
}

/** The heading of the requirements that are not verified. */
const NOT_VERIFIED = "not-verified-h";

/** How many requirements are not verified, neither by themselves nor through children. */
const leftOf = ({ degree: { total, counts } }: Prepared): number => total - counts.verified - counts.indirect;

/** The line on the requirements that are not verified, with the way to them on the page. */
function verifiedLine(prep: Prepared): HTMLElement {
  const { total } = prep.degree;
  const words = reqWords(store.mm);
  const forView = prep.view === "core" ? "" : ` for ${variantName(prep.view)}`;
  if (total === 0) {
    return line("fact", `No ${words} to verify${forView}`);
  }
  const left = leftOf(prep);
  const untested = prep.withoutPassedTest;
  const tests =
    untested === 0 ? "" : `; ${String(untested)} ${untested === 1 ? "has" : "have"} no passed test`;
  return left === 0
    ? line("ok", `All ${String(total)} ${words} are verified${forView}${tests}`)
    : line(
        "warn",
        `${String(left)} of ${String(total)} ${words} ${left === 1 ? "is" : "are"} not verified${forView}${tests}`,
        toNotVerified(),
      );
}

function toNotVerified(): HTMLButtonElement {
  const show = h("button", { class: "link", type: "button" }, "Show them");
  show.addEventListener("click", () => {
    const heading = document.getElementById(NOT_VERIFIED);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  });
  return show;
}

/** A line for each of these work queues with something in it: a baseline takes such elements as they are. */
const queueLines = (): readonly HTMLElement[] =>
  ["drafts", "needs-without"].flatMap((key) => {
    const queue = queueOf(key);
    const n = queue === undefined ? 0 : rowsOf(queue).length;
    return queue === undefined || n === 0
      ? []
      : [
          line(
            "fact",
            `${queue.title()}: ${String(n)}`,
            h("a", { class: "link", href: hashOf("q", key) }, "Open the list"),
          ),
        ];
  });

/** What ReqSeq says about the baselines, which no line counts: how many errors and warnings, with the way to them. */
const baselinesNote = (problems: Prepared["problems"]): readonly HTMLElement[] =>
  (["error", "warning"] as const).flatMap((severity) => {
    const n = problems.filter((p) => p.severity === severity).length;
    return n === 0
      ? []
      : [
          h(
            "small",
            { class: severity },
            `${plural(n, severity, `${severity}s`)} about the baselines. `,
            showButton(`Show the ${severity}${n === 1 ? "" : "s"}`, severity, `[data-part="${BASELINES}"]`),
          ),
        ];
  });

/** The line on what changed since the newest baseline, with the way to review it. */
function changesLine(b: Prepared["baseline"], problems: Prepared["problems"]): HTMLElement {
  const about = baselinesNote(problems);
  const broken = problems.some((p) => p.severity === "error");
  if (b === undefined) {
    return line(broken ? "bad" : "fact", ["The workspace has no baseline yet", about]);
  }
  const c = b.counts;
  const parts = (
    [
      [c.changed, "changed"],
      [c.added, "added"],
      [c.superseded, "superseded"],
      [c.removed, "no longer in the selection"],
      [c.missing, "not found"],
      [c.inaccessible, "not on this machine"],
    ] as const
  ).flatMap(([n, words]) => (n === undefined || n === 0 ? [] : [`${String(n)} ${words}`]));
  const since = `since ${b.name} of ${dateText(b.date)}`;
  const unknown = b.selectionKnown
    ? null
    : h(
        "small",
        null,
        "ReqSeq cannot tell which elements were added: the baseline does not store its selection.",
      );
  return parts.length === 0
    ? line(broken ? "bad" : b.selectionKnown ? "ok" : "fact", [`Nothing changed ${since}`, unknown, about])
    : line(
        broken ? "bad" : "fact",
        [`${parts.join(", ")} ${since}`, unknown, about],
        h("a", { class: "link", href: changesHref(b.name) }, "Review the changes"),
      );
}

const section = (part: string, title: string, ...body: Child[]): HTMLElement =>
  h("section", { class: "rmsgs", "data-part": part }, sectBar(title), body);

function createForm(): HTMLElement {
  const name = h("input", {
    id: "bl-name",
    type: "text",
    autocomplete: "off",
    required: true,
    "aria-describedby": "bl-name-hint",
  });
  const packageTypes = typesWith(store.mm, "package");
  const packages = [...store.byId.values()].filter(
    (e) => packageTypes.includes(e.type ?? "") && !isInvalid(store.mm, e.status),
  );
  const scope = h(
    "select",
    { id: "bl-scope" },
    h("option", { value: "" }, "The whole workspace"),
    packages.map((p) => h("option", { value: p.id }, p.title ?? p.shortId)),
  );
  const view = viewSelection().view;
  const variant = view === undefined || view === "core" ? undefined : view;
  const scopeWords = (): string => {
    const p = scope.value === "" ? undefined : el(scope.value);
    const what =
      p === undefined
        ? "the whole workspace"
        : `${packageWord(store.mm).toLowerCase()} ${p.title ?? p.shortId}`;
    return variant === undefined ? what : `${what}, for ${variantName(variant)}`;
  };
  const start = h("button", { class: "btn primary", type: "button" }, "Create baseline");
  const hint = h("p", { class: "note", id: "bl-name-hint", "data-name-hint": true });
  /** Says what is wrong with the name at its field, or nothing. */
  const complain = (words: string): void => {
    hint.textContent = words;
    name.setAttribute("aria-invalid", String(words !== ""));
  };
  name.addEventListener("input", () => {
    complain("");
  });
  start.addEventListener("click", () => {
    const typed = name.value.trim();
    if (typed === "") {
      complain("Give the baseline a name.");
      name.focus();
      return;
    }
    const words = `Create baseline ${typed} of ${scopeWords()}`;
    const d = dialog({
      title: "Create baseline",
      body: [
        h("p", null, `${words}.`),
        h(
          "p",
          { class: "note" },
          "A baseline records the version and commit of each element. It is never changed after it is written.",
        ),
      ],
      confirm: actButton(words, async () => {
        try {
          const out = await call("baseline.create", {
            name: typed,
            selection: {
              ...(scope.value === "" ? {} : { package: scope.value }),
              ...(variant === undefined ? {} : { view: variant }),
            },
          });
          d.close();
          written(
            `Baseline ${out.baseline.name} written to ${out.baseline.file}, with ${plural(out.baseline.elements, "element", "elements")}.`,
            out.problems ?? [],
          );
        } catch (error) {
          d.fail(error);
        }
      }),
    });
  });
  return h(
    "section",
    { class: "create", "aria-labelledby": "bl-h" },
    h("h2", { id: "bl-h" }, "Create a baseline"),
    h("label", { class: "field" }, h("span", null, "Name"), name),
    hint,
    packages.length === 0 ? null : h("label", { class: "field" }, h("span", null, "Elements"), scope),
    variant === undefined
      ? null
      : h("p", { class: "note" }, `For ${variantName(variant)}, the view chosen in the menu.`),
    start,
    h(
      "p",
      { class: "note" },
      "It records what the elements say now, so later changes can be reviewed against it. Warnings do not block it.",
    ),
  );
}

async function renderRelease(root: HTMLElement, route: Route): Promise<void> {
  const selection = viewSelection();
  const [prep, open] = await Promise.all([
    call("baseline.prepare", selection.view === undefined ? {} : { selection }),
    notVerified(),
    prepareRail(),
    queueData(),
  ]);
  if (!isCurrent(route)) {
    return;
  }
  const view = { from: ["r"], pinned: PIN_FINDINGS };
  // ReqSeq keeps what it says about the baselines apart from what the check of the workspace found (SR-242 AK3).
  const onBaselines = [...(prep.baseline?.problems ?? []), ...(prep.baselineFiles?.problems ?? [])].filter(
    (p) => !isUsual(p),
  );
  const page = h(
    "div",
    { class: "release" },
    h(
      "div",
      { class: "rlines" },
      flashBox(route),
      h(
        "ul",
        null,
        problemLine(prep.problems, "error"),
        problemLine(prep.problems, "warning"),
        verifiedLine(prep),
        queueLines(),
        changesLine(prep.baseline, onBaselines),
      ),
      prep.incomplete === true
        ? h(
            "p",
            { class: "note" },
            "This is incomplete, as a repository of the workspace is not on this machine.",
          )
        : null,
      prep.wholeWorkspace === true && prep.view !== "core"
        ? h("p", { class: "note" }, "The errors and warnings are those of the whole workspace.")
        : null,
    ),
    createForm(),
    h(
      "div",
      { class: "rbody" },
      notVerifiedSection(open, leftOf(prep), NOT_VERIFIED, ["r"]),
      prep.problems.length === 0
        ? null
        : section(
            "check",
            prep.problems.some((p) => !isNote(p)) ? "Worth a look first" : "From the check",
            problemList(prep.problems, view),
          ),
      onBaselines.length === 0
        ? null
        : section(BASELINES, "About the baselines", problemList(onBaselines, view)),
    ),
  );
  await swap(
    root,
    frame(
      RELEASE,
      h(
        "div",
        { class: "release-wrap" },
        h("header", { class: "rhead" }, h("h1", null, "Ready for a baseline?")),
        page,
      ),
      { wide: true },
    ),
  );
  document.title = "Check before a baseline · ReqSeq";
  if (prep.withoutPassedTest > 0) {
    void fillUntested(page, route);
  }
}

addRoute("r", renderRelease);
