// What the bar of a new element says: the identifier it gets, what is still missing, and the status it starts with. All
// of it is the answer of the dry run of `element.create` (SR-064, SR-245), which nobody waits for (`asking.ts`).
import type { Problem } from "@reqseq/core";
import { elementProblemGroups } from "@reqseq/core/displays";
import type { InputOf, OutputOf } from "../api.js";
import { call, explain } from "../api.js";
import { h } from "../dom.js";
import { propLabel, propOfType, relKind, statusName, typeDef, typeName } from "../meaning.js";
import { store } from "../store.js";
import { Asking } from "./asking.js";
import type { IdentifierChoice, Refusal } from "./draft.js";
import { createInput, refusalOf } from "./draft.js";
import type { Previewed, Written } from "./preview.js";
import { MISSING, NO_PARENT, plainWords } from "../problem-words.js";
import { TOO_FEW } from "./relation-view.js";
import { and } from "./words.js";

/** How long a person pauses before the page asks what creating does. */
const PAUSE = 300;

type Created = OutputOf<"element.create">;

/** What ReqSeq says of the identifier. */
export interface Planning {
  /** The next identifier, as it is now. */
  readonly next?: string | undefined;
  readonly refusal?: Refusal | undefined;
  /** A repository is not there, so its identifiers did not count (SR-245 AK9). */
  readonly isIncomplete: boolean;
}

const missingOf = (problems: readonly Problem[]): string[] => [
  ...new Set(
    problems.flatMap(({ code, key }) =>
      key === undefined
        ? []
        : code === MISSING
          ? [propLabel(store.mm, key)]
          : code === TOO_FEW
            ? [relKind(store.mm, key)?.name ?? key]
            : [],
    ),
  ),
];

/** What else ReqSeq would report on the element: in plain words, else by the title of each kind. */
function othersOf(problems: readonly Problem[]): string {
  const isRelationMissing = problems.some(({ code }) => code === TOO_FEW);
  const rest = problems.filter(
    ({ code }) => code !== MISSING && code !== TOO_FEW && !(code === NO_PARENT && isRelationMissing),
  );
  const groups = elementProblemGroups(rest).map((g) => ({ ...g, plain: plainWords(g.code, g.problems) }));
  const titles = groups.flatMap(({ plain, title }) => (plain === undefined ? [title] : []));
  return [
    ...groups.flatMap(({ plain }) => plain ?? []),
    ...(titles.length === 0 ? [] : [`ReqSeq then reports: ${titles.join(", ")}.`]),
  ].join(" ");
}

export class Planned implements Previewed {
  /** There are no changes to show: everything is new. */
  readonly button = h("button", { type: "button", hidden: true });
  readonly isShown = false;
  /** How the element gets its identifier; the sheet sets it before the bar is drawn. */
  choice: IdentifierChoice = {};
  private readonly asking: Asking<InputOf<"element.create">, Created>;
  /** The type and the identifier the answer is for: one for another choice says nothing of this one. */
  private asked = "";
  private type = "";

  constructor(onAnswer: () => void) {
    this.asking = new Asking((input) => call("element.create", { ...input, dryRun: true }), onAnswer, PAUSE);
  }

  back(): boolean {
    return false;
  }

  uncover(): void {
    // Nothing covers the fields.
  }

  askAgain(): void {
    this.asking.again();
  }

  close(): void {
    this.asking.stop();
  }

  get planning(): Planning {
    const { last } = this.asking;
    return {
      next: this.choice.own === undefined ? last?.out?.element.identifier : undefined,
      refusal: last?.error === undefined ? undefined : refusalOf(last.error, typeName(store.mm, this.type)),
      isIncomplete: last?.out?.incomplete === true,
    };
  }

  /** The relation kinds the element has too few of; undefined while ReqSeq has not said. */
  get needed(): readonly string[] | undefined {
    return this.asking.last?.out?.problems?.flatMap(({ code, key }) =>
      code === TOO_FEW && key !== undefined ? [key] : [],
    );
  }

  show({ got, input, isBusy, canSave, parts }: Written): string {
    const { type } = got.element;
    const identifier = propOfType(store.mm, type, "identifier");
    const asked = JSON.stringify([type, this.choice]);
    if (!canSave || asked !== this.asked) {
      this.asking.stop();
    }
    this.asked = asked;
    this.type = type;
    if (canSave) {
      if (isBusy) {
        this.asking.stop(true);
      } else {
        this.asking.want(createInput({ type, identifier: this.choice }, input, identifier));
      }
    }
    parts.forEach((part) => {
      part.compare(false);
    });
    const { last, isCurrent } = this.asking;
    this.button.closest(".wr-bar")?.classList.toggle("is-older", last !== undefined && !isCurrent);
    if (last?.out !== undefined) {
      return this.words(
        last.out,
        identifier !== undefined,
        (typeDef(store.mm, type)?.statuses.length ?? 0) > 0,
      );
    }
    if (last === undefined) {
      return "";
    }
    return (
      refusalOf(last.error, typeName(store.mm, type))?.words ??
      `ReqSeq cannot say what creating does. ${explain(last.error).todo}`
    );
  }

  private words(
    { element: { identifier = "", status }, problems = [] }: Created,
    hasIdentifier: boolean,
    hasStatuses: boolean,
  ): string {
    const missing = missingOf(problems);
    // Without a title nothing can be created; everything else can follow.
    const title = store.mm.properties.find((p) => p.meaning === "title")?.key;
    const isReady = title === undefined || !missing.includes(propLabel(store.mm, title));
    const starts =
      status !== undefined
        ? `Starts as ${statusName(store.mm, status)}.`
        : hasStatuses
          ? "Starts without a status."
          : "Nothing is missing.";
    return [
      !hasIdentifier
        ? ""
        : identifier === ""
          ? "Gets no ID."
          : this.choice.own === undefined
            ? `Gets the next ID, now ${identifier}.`
            : `Gets the ID ${identifier}.`,
      missing.length === 0
        ? starts
        : isReady
          ? `Not filled in yet: ${and(missing)} (required). A warning stays until you add ${missing.length === 1 ? "it" : "them"}.`
          : `Still missing: ${and(missing)}.`,
      othersOf(problems),
    ]
      .filter((each) => each !== "")
      .join(" ");
  }
}
