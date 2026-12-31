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
  /** The views whose evidence is outdated only after saving, and those whose evidence is no longer outdated then. */
  readonly outdated: readonly string[];
  readonly again: readonly string[];
  /** The IDs of the affected elements, each with its short ID. */
  readonly affected: readonly { readonly id: string; readonly shortId: string }[];
  /** How the element stands to what its status was set for: it differs from now on, differed already, or fits again. */
  readonly status: "differs" | "differed" | "fits" | undefined;
  /** The version ReqSeq gives the element. */
  readonly version: string | undefined;
}

const viewsOf = (problems: Problems): string[] => [
  ...new Set(problems.filter(({ code }) => code === EVIDENCE_OUTDATED).map(({ view = "core" }) => view)),
];
const isChanged = (problems: Problems): boolean => problems.some(({ code }) => code === CHANGED_SINCE_STATUS);

export function effectOf({ element }: ElementGetOutput, out: DryRun): Effect {
  const [was, is] = [element.problems ?? [], out.problems ?? []];
  const [viewsBefore, viewsAfter] = [viewsOf(was), viewsOf(is)];
  return {
    outdated: viewsAfter.filter((view) => !viewsBefore.includes(view)),
    again: viewsBefore.filter((view) => !viewsAfter.includes(view)),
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
