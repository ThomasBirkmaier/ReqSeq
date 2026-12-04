// The verification status of an element in one view as every display words it (ADR-0019 point 4): the status, and
// for a requirement whose status comes from its own records the acceptance criteria they verify (SR-031 AK5). One
// long form for a page or a line, one short form for a cell or a badge; the app, the HTML export and the CLI's text
// output all take their words from `verificationLabel`.
import type { DataExportVerificationEntry, EvidenceListOutput } from "../generated/types.js";
import { criterionLabel } from "../model/criterion-items.js";

/** The verification status of an element in one view, as `element.get` and `element.list` give it. */
export type VerificationCell = Pick<
  DataExportVerificationEntry,
  "view" | "status" | "criteria" | "missingChildren" | "notApplying"
>;

/** Which form of the words: `long` on a page or a line, `short` in a cell or a badge. */
export type LabelForm = "long" | "short";

/**
 * The words of `cell`: long "open, 2 of 3 criteria, AK3 (k7f3) not verified, AK4 (m2vv) not applying", short
 * "open · 2 of 3"; the status alone without counted criteria. The long form names the criteria that do not hold in
 * the view (SR-031 AK16). The missing children of an open requirement (SR-034 AK2) are not part of it:
 * each display names them as links of its own.
 */
export const verificationLabel = (
  cell: {
    readonly status: string;
    readonly criteria?: VerificationCell["criteria"];
    readonly notApplying?: VerificationCell["notApplying"];
  },
  form: LabelForm,
): string => {
  const { status, criteria } = cell;
  // The criteria that do not hold in the view, named in the long form only (SR-031 AK16).
  const notApplying = form === "long" ? (cell.notApplying ?? []).map(criterionLabel) : [];
  const marked = notApplying.length === 0 ? "" : `, ${notApplying.join(", ")} not applying`;
  if (criteria === undefined) {
    return `${status}${marked}`;
  }
  const count = `${String(criteria.verified)} of ${String(criteria.total)}`;
  if (form === "short") {
    return `${status} · ${count}`;
  }
  const open = (criteria.notVerified ?? []).map(criterionLabel);
  return `${status}, ${count} criteria${open.length === 0 ? "" : `, ${open.join(", ")} not verified`}${marked}`;
};

/** A row of the Evidence section of `evidence.list` (`display.rows`). */
type EvidenceRow = Pick<EvidenceListOutput["display"]["rows"][number], "kind" | "criterion" | "status">;

/**
 * The verification status of each of the `count` acceptance criteria of a requirement, by position (criterion 1
 * first), as the verification rows of `evidence.list` `display` give it in the view it was asked for (#2234); `open`
 * for a criterion without a row, since no record bears on it (SR-031 AK5: a criterion is verified only by a passed
 * record).
 */
export const criterionStatuses = (rows: readonly EvidenceRow[], count: number): string[] =>
  Array.from(
    { length: count },
    (_, at) => rows.find((row) => row.kind === "verification" && row.criterion === at + 1)?.status ?? "open",
  );
