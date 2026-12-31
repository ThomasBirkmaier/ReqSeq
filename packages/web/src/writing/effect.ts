// What saving does besides writing the text, read from the dry run of `element.update` (SR-246): the evidence that
// becomes outdated, the elements affected, and whether the element differs from what its status was set for. Core
// finds all of it; here the hints of the dry run are held against those the element has now, and put into words. No
// version is compared.
import type { ElementGetOutput } from "@reqseq/core";
import type { OutputOf } from "../api.js";
import { CHANGED_SINCE_STATUS } from "../queues.js";
import { and } from "./words.js";

const EVIDENCE_OUTDATED = "evidence.outdated";

type DryRun = OutputOf<"element.update">;
type Problems = NonNullable<DryRun["problems"]>;

export interface Effect {
  /** The views with evidence that is outdated only after saving, and those with evidence that no longer is then. */
  readonly outdated: readonly string[];
  readonly again: readonly string[];
  /** The IDs of the affected elements, each with its short ID. */
  readonly affected: readonly { readonly id: string; readonly shortId: string }[];
  /** How the element stands to what its status was set for: it differs from now on, differed already, or fits again. */
  readonly status: "differs" | "differed" | "fits" | undefined;
  /** The version ReqSeq gives the element. */
  readonly version: string | undefined;
}

type Problem = Problems[number];

/** The record a hint names. */
const recordOf = ({ repository, file, line }: Problem): string => JSON.stringify([repository, file, line]);
const keysOf = ({ criteria = [] }: Problem): string[] =>
  criteria.map(({ key, criterion }) => key ?? String(criterion));
const isWhole = ({ criteria }: Problem): boolean => criteria === undefined;

/**
 * What the change does to the evidence of one view. A hint without criteria is about all of a verification or a
 * validation and names its newest record, one with criteria is about a part of a verification.
 */
function evidenceIn(was: readonly Problem[], is: readonly Problem[]): { outdated: boolean; again: boolean } {
  const isIn = (all: readonly Problem[], hint: Problem): boolean =>
    all.some((each) => isWhole(each) && recordOf(each) === recordOf(hint));
  // All of it was outdated and still is.
  const [before, after] = [
    was.filter((hint) => !isWhole(hint) || !isIn(is, hint)),
    is.filter((hint) => !isWhole(hint) || !isIn(was, hint)),
  ];
  const part = after.find((hint) => !isWhole(hint));
  if (part === undefined) {
    return { outdated: after.length > 0, again: after.length === 0 && before.length > 0 };
  }
  const partBefore = before.find((hint) => !isWhole(hint));
  const [keysBefore, keysAfter] = [partBefore === undefined ? undefined : keysOf(partBefore), keysOf(part)];
  return {
    outdated:
      after.length > 1 ||
      before.length === 0 ||
      (keysBefore !== undefined && keysAfter.some((key) => !keysBefore.includes(key))),
    // A part is left of all of it, or fewer criteria.
    again: before.length > 0 && (keysBefore?.some((key) => !keysAfter.includes(key)) ?? true),
  };
}
const isChanged = (problems: Problems): boolean => problems.some(({ code }) => code === CHANGED_SINCE_STATUS);

export function effectOf({ element }: ElementGetOutput, out: DryRun): Effect {
  const [was, is] = [element.problems ?? [], out.problems ?? []];
  const inView = (all: Problems, view: string): Problem[] =>
    all.filter((hint) => hint.code === EVIDENCE_OUTDATED && (hint.view ?? "core") === view);
  const evidence = [...new Set([...is, ...was].map(({ view = "core" }) => view))].map((view) => ({
    view,
    ...evidenceIn(inView(was, view), inView(is, view)),
  }));
  return {
    outdated: evidence.filter((each) => each.outdated).map(({ view }) => view),
    again: evidence.filter((each) => each.again).map(({ view }) => view),
    affected: out.affectedElements,
    status: isChanged(is) ? (isChanged(was) ? "differed" : "differs") : isChanged(was) ? "fits" : undefined,
    version: out.element.version,
  };
}

/** The most elements the bar names one by one. */
const MOST = 3;

/** The effect in one or two short sentences; `nameOf` names an element, `status` is the name of its status. */
export function effectWords(
  { outdated, again, affected, status }: Effect,
  nameOf: (element: Effect["affected"][number]) => string,
  statusIs: string,
): string {
  const names = affected.slice(0, MOST).map(nameOf);
  const rest = affected.length - names.length;
  const parts = [
    outdated.length > 0 ? "evidence becomes outdated" : "",
    again.length > 0 ? "evidence counts again" : "",
    affected.length === 0
      ? ""
      : `${rest > 0 ? `${names.join(", ")} and ${String(rest)} more` : and(names)} affected`,
  ].filter((part) => part !== "");
  const statusWords =
    status === "differs"
      ? `${statusIs} stays, marked as changed.`
      : status === "fits"
        ? `${statusIs} is no longer marked as changed.`
        : "";
  if (parts.length === 0 && statusWords === "") {
    return "Evidence, status and other elements stay as they are.";
  }
  return [`New version${parts.length === 0 ? "" : `: ${parts.join(", ")}`}.`, statusWords].join(" ").trim();
}
