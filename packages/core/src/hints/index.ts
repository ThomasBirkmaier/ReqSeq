// The `hints` block (architecture README section 5): hints that someone settles by confirming them
// (D-042). Stage 2: outdated relations and inline references (SR-025) with their stable hint IDs,
// which `hint.confirm` (SR-027) resolves, and outdated evidence (SR-025 AK4), whose records stage 4
// reads; the list of all open hints (`hint.list`, SR-026) and the hints at one element in its view.
// Stage 5: the changed core requirements at their replacements (SR-045) and at a variant since its
// newest baseline (SR-103), which are not confirmed but go with a new baseline. The elements changed since their
// status was set (SR-175), which are not confirmed but end when a person sets the status again.
export { outdatedEvidenceFindings, outdatedEvidenceProblemsState } from "./evidence.js";
export type { ConfirmableCode, HintTarget } from "./hint-id.js";
export {
  CONFIRMABLE_CODES,
  CORE_CHANGED_CODE,
  OUTDATED_CODE,
  TEXT_SEGMENT,
  hintIdOf,
  parseHintId,
} from "./hint-id.js";
export { changedSinceStatusState, withStatusDates } from "./changed-since-status.js";
export type {
  Candidate as OutdatedCandidate,
  DatedFinding,
  OutdatedContext,
  OutdatedFinding,
  ShownContext,
} from "./outdated.js";
export {
  datedProblems,
  outdatedAmong,
  outdatedFindingsOf,
  outdatedOfShown,
  outdatedRelationsState,
} from "./outdated.js";
export type { ConfirmedHints } from "./confirm.js";
export { confirmHints } from "./confirm.js";
export { elementHints } from "./element.js";
export type { SinceBaselineContext } from "./since-baseline.js";
export {
  CHANGED_SINCE_BASELINE_CODE,
  NEW_SINCE_BASELINE_CODE,
  SINCE_BASELINE_CODES,
  sinceBaselineProblems,
} from "./since-baseline.js";
export type { HintFilter } from "./list.js";
export { HINT_STATES, hintsByElement, hintsOf, isHint, listHints, resolveHintFilter } from "./list.js";
