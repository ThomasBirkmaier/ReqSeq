// The messages of ReqSeq about the workspace, grouped by element: the check before a baseline (release.ts) and the
// page Problems (workspace.ts) show them this way, the usual ones in plain words (`problem-words.ts`). Any other
// keeps ReqSeq's message; only a short ID becomes the identifier people know and a time stamp a date. A group links
// to where a person settles it, and an info that asks for nothing is folded.
import "../css/problems.css";
import type { Problem } from "@reqseq/core";
import { elementProblemGroups } from "@reqseq/core/displays";
import { dateText, dateTimeText } from "../dates.js";
import { kindName } from "../meaning.js";
import type { Child } from "../dom.js";
import { h } from "../dom.js";
import { LINK_OUTDATED, MISSING, OPENS, isWrittenIn, plainWords } from "../problem-words.js";
import { fromOf, hashOf } from "../router.js";
import { el, refOf, shownId, store } from "../store.js";
import { leadingBack } from "../way-back.js";

type Severity = Problem["severity"];

/** The severities, the most severe first, with the word before a message: a colour alone would not tell them apart. */
const SEVERITIES = [
  ["error", "Error", "errors"],
  ["warning", "Warning", "warnings"],
  ["info", "Info", "info"],
] as const satisfies readonly (readonly [Severity, string, string])[];

/** Messages of one severity a page shows at most; the rest is counted. */
const SHOWN = 500;

/** A short ID (`shortId` of common.schema.json) that stands alone, not as a part of a file name. */
const SHORT_ID = /(?<![\w/.-])[A-Z][A-Z0-9]*-[0-9a-f]{6,32}(?![\w-]|\.\w)/g;

/** A time stamp of ReqSeq. */
const TIME = /\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/g;

/** How the element of an outdated link names its target: by a relation, by where it applies, or in its text. */
export const linkKind = ({ place, key }: Problem): string =>
  place?.in === "text" || key === undefined ? "Mentions" : kindName(store.mm, key);

/** The target of a link, as the page names it. */
export function targetName({ targetId, targetTitle, targetIdentifier, targetShortId }: Problem): string {
  const target = el(targetId);
  const names = target === undefined ? [targetIdentifier, targetTitle] : [shownId(target), target.title];
  return names.filter((x) => x !== undefined && x !== "").join(" ") || (targetShortId ?? "");
}

/**
 * Since when the target of an outdated link says something else. Without a date the change can be one that is not
 * committed or that Git cannot tell, so the sentence leaves it open.
 */
export const linkSince = ({ currentDate }: Problem): string =>
  typeof currentDate === "string"
    ? `It changed on ${dateText(currentDate)}, after it was linked.`
    : "It has changed since it was linked.";

/**
 * The message with the IDs people use, or of an outdated link what it links to and since when that differs: ReqSeq names elements by short ID, and each one that has an identifier shows
 * it here instead. An identifier that names several elements does not, since it would not say which one is meant.
 */
export function readable(p: Problem): string {
  if (p.code === LINK_OUTDATED && p.targetId !== undefined) {
    return `${linkKind(p)}: ${targetName(p)}. ${linkSince(p)}`;
  }
  const own = new Map([
    [p.elementShortId, p.elementIdentifier],
    [p.targetShortId, p.targetIdentifier],
  ]);
  const used = new Set<string>();
  const text = p.message.replace(SHORT_ID, (short) => {
    const e = el(short);
    // An identifier can have the form of a short ID: it stays, and only the element's own short ID is replaced.
    const shown = e === undefined ? own.get(short) : e.shortId === short ? refOf(e) : short;
    if (shown === undefined || shown === short) {
      return short;
    }
    used.add(shown);
    return shown;
  });
  // Where the message names the identifier after the short ID anyway, once is enough.
  return [...used]
    .reduce((out, id) => out.replaceAll(`${id} (${id})`, id), text)
    .replace(TIME, (at) => dateTimeText(at));
}

/** The place of a problem: repository, file and line, where it names them. */
export const where = (p: Problem): string =>
  [
    p.repository,
    p.file === undefined ? undefined : p.line === undefined ? p.file : `${p.file}:${String(p.line)}`,
  ]
    .filter((x) => x !== undefined)
    .join(" · ");

/** The problems of one element, or those about none (`id` undefined). */
export interface ProblemGroup {
  readonly id: string | undefined;
  readonly problems: readonly Problem[];
}

const rank = (g: ProblemGroup): number =>
  Math.min(...g.problems.map((p) => SEVERITIES.findIndex(([s]) => s === p.severity)));

/** `problems` by element, the group with the most severe one first, else in ReqSeq's order. */
export function groupsOf(problems: readonly Problem[]): readonly ProblemGroup[] {
  const by = new Map<string | undefined, Problem[]>();
  for (const p of problems) {
    const group = by.get(p.elementId);
    if (group === undefined) {
      by.set(p.elementId, [p]);
    } else {
      group.push(p);
    }
  }
  return [...by]
    .map(([id, own]) => ({ id, problems: own }))
    .map((g) => ({ g, at: rank(g) }))
    .sort((a, b) => a.at - b.at)
    .map(({ g }) => g);
}

/** What `problems` of one severity are about: "3 elements have warnings", with those about none named apart. */
export function countSentence(problems: readonly Problem[], one: string): string {
  const elements = new Set(problems.flatMap((p) => p.elementId ?? [])).size;
  const others = problems.filter((p) => p.elementId === undefined).length;
  const some = (n: number): string => `${String(n)} ${one}${n === 1 ? "" : "s"}`;
  if (problems.length === 0) {
    return `No ${one}s`;
  }
  const about =
    elements === 0
      ? ""
      : elements === 1
        ? `1 element has ${one}s`
        : `${String(elements)} elements have ${one}s`;
  return elements === 0
    ? some(others)
    : others === 0
      ? about
      : `${about}, and ${some(others)} ${others === 1 ? "is" : "are"} not about an element`;
}

/**
 * The infos that ask for nothing: a type and a requirement that can be meant so, and the number of requirements that
 * are open, which ReqSeq gives as long as there is one. Every other info names something to do, so it is not folded.
 */
const NOTES: readonly string[] = [
  "metamodel.optional-status",
  "element.criteria-hold-nowhere-in-views",
  "evidence.open-requirements",
];

/** Whether a message is folded below the others. */
export const isNote = (p: Problem): boolean => p.severity === "info" && NOTES.includes(p.code);

export interface ProblemView {
  /** The route of the page, for the way back from an element. */
  readonly from: readonly string[];
  /** Whether a message about an element names its file too; one about none always does, one in plain words never. */
  readonly places?: boolean;
  /** The codes of the findings on the pinned ReqSeq version, which a person settles in the settings. */
  readonly pinned: readonly string[];
  /** Whether ReqSeq names "Pin ReqSeq version" as the next step. */
  readonly pinStep?: boolean;
}

function message(p: Problem, word: string, { places, pinned, pinStep }: ProblemView): HTMLElement {
  const plain = plainWords(p.code, [p]);
  const place = plain === undefined && (places === true || p.elementId === undefined) ? where(p) : "";
  return h(
    "li",
    null,
    h("span", { class: "sev" }, word),
    " ",
    plain ?? readable(p),
    p.code === "evidence.not-enriched"
      ? h("span", { class: "step" }, h("a", { href: hashOf("w", "results") }, "Read the results in"))
      : null,
    pinned.includes(p.code)
      ? h(
          "span",
          { class: "step" },
          pinStep === true ? "Next: " : null,
          h(
            "a",
            { href: hashOf("w", "settings", "workspace") },
            pinStep === true ? "Pin ReqSeq version" : "Open settings",
          ),
        )
      : null,
    place === "" ? null : h("span", { class: "place" }, place),
  );
}

/**
 * The messages of one severity: the values missing in one sentence, those that say more on click (`OPENS`) as one line
 * per kind that opens.
 */
function messages(own: readonly Problem[], word: string, view: ProblemView): readonly HTMLElement[] {
  const folded = elementProblemGroups(own.filter((p) => OPENS.has(p.code)));
  const missing = own.filter((p) => p.code === MISSING);
  const sentence = plainWords(MISSING, missing);
  const isTold = (p: Problem): boolean => OPENS.has(p.code) || (sentence !== undefined && p.code === MISSING);
  return [
    missing.length === 0 || sentence === undefined
      ? []
      : h("li", null, h("span", { class: "sev" }, word), " ", sentence),
    own.filter((p) => !isTold(p)).map((p) => message(p, word, view)),
    folded.map((g) =>
      h(
        "li",
        null,
        h(
          "details",
          { "data-open-key": `messages:${g.problems[0]?.elementId ?? ""}:${g.code}` },
          h(
            "summary",
            null,
            h("span", { class: "sev" }, word),
            ` ${plainWords(g.code, g.problems, el(g.problems[0]?.elementId)?.status) ?? g.title}`,
            g.problems.length === 1 ? null : ` (${String(g.problems.length)})`,
          ),
          g.problems.map((p) =>
            h("p", null, readable(p), view.places === true ? h("span", { class: "place" }, where(p)) : null),
          ),
        ),
      ),
    ),
  ].flat();
}

/**
 * Where the problems of an element are settled: its page to write on where something is to be written in, its evidence
 * or its links where they are all about those, else its page.
 */
function groupLink(g: ProblemGroup, from: readonly string[]): HTMLElement | null {
  const e = el(g.id);
  if (e === undefined) {
    return null;
  }
  const isAll = (test: (p: Problem) => boolean): boolean => g.problems.every(test);
  const isWritable =
    !store.readOnly &&
    isAll((p) => p.repository === undefined || !store.readOnlyRepositories.has(p.repository));
  const [label, href] =
    isWritable && g.problems.some(isWrittenIn)
      ? ["Edit", hashOf("edit", refOf(e))]
      : isAll((p) => p.code.startsWith("evidence."))
        ? ["Open evidence", hashOf("evidence", refOf(e))]
        : isAll((p) => p.code === LINK_OUTDATED)
          ? ["Review links", hashOf("e", refOf(e))]
          : ["Open", hashOf("e", refOf(e))];
  const back = label === "Review links" ? fromOf("q", "links") : fromOf(...from);
  const name = [shownId(e), e.title ?? ""].filter((x) => x !== "").join(" ");
  return h(
    "a",
    { class: "btn sm", href: leadingBack(href, back) },
    label,
    h("span", { class: "sr" }, `${label.includes(" ") ? " of" : ""} ${name === "" ? e.shortId : name}`),
  );
}

/** A group with its head; `alone` leaves out the head of the messages about no element, which sets nothing apart. */
function groupItem(g: ProblemGroup, view: ProblemView, alone: boolean): HTMLElement {
  const e = el(g.id);
  const [first] = g.problems;
  const id = e === undefined ? first?.elementIdentifier : e.identifier;
  const title = e?.title ?? first?.elementTitle ?? "";
  return h(
    "li",
    { class: "pgroup", "data-id": g.id },
    h("span", { class: "gid" }, id),
    h(
      "span",
      { class: "gtitle" },
      g.id === undefined
        ? !alone && "Not about an element"
        : title !== ""
          ? title
          : id === undefined
            ? (e?.shortId ?? first?.elementShortId ?? g.id)
            : null,
    ),
    groupLink(g, view.from),
    h(
      "div",
      { class: "gmsgs" },
      SEVERITIES.map(([severity, word]) => ({
        severity,
        word,
        own: g.problems.filter((p) => p.severity === severity),
      }))
        .filter(({ own }) => own.length > 0)
        .map(({ severity, word, own }) =>
          h("ul", { class: "msgs", "data-severity": severity }, messages(own, word, view)),
        ),
    ),
  );
}

function groupList(problems: readonly Problem[], view: ProblemView): HTMLElement {
  const groups = groupsOf(problems);
  return h(
    "ul",
    { class: "pgroups" },
    groups.map((g) => groupItem(g, view, groups.length === 1)),
  );
}

/** The pages whose folded messages a person opened: a page drawn again keeps them open. */
const opened = new Set<string>();

/** `problems` as messages by element, and folded below them each info that asks for nothing; nothing without one. */
export function problemList(problems: readonly Problem[], view: ProblemView): Child {
  const cut = SEVERITIES.map(([severity, , words]) => {
    const own = problems.filter((p) => p.severity === severity);
    return { words, own: own.slice(0, SHOWN), more: Math.max(0, own.length - SHOWN) };
  });
  const all = cut.flatMap((c) => c.own);
  const open = all.filter((p) => !isNote(p));
  const folded = all.filter(isNote);
  const page = view.from.join("/");
  const rest = (words: string, more: number): HTMLElement | null =>
    more === 0 ? null : h("p", { class: "pmore" }, `${String(more)} more ${words} not shown.`);
  const notes = h(
    "details",
    { class: "pnotes", open: opened.has(page) },
    h("summary", null, folded.length === 1 ? "1 note (info)" : `${String(folded.length)} notes (info)`),
    groupList(folded, view),
  );
  notes.addEventListener("toggle", () => {
    if (notes.open) {
      opened.add(page);
    } else {
      opened.delete(page);
    }
  });
  return [
    open.length === 0 ? null : groupList(open, view),
    cut.map((c) => rest(c.words, c.more)),
    folded.length === 0 ? null : notes,
  ];
}
