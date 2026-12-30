// The `evidence` block (ADR-0012, architecture README §5): evidence records, the evidence folders and
// the index by element and test case. Core blocks and commands import it relatively; it never
// imports `commands`. Block doc: docs/evidence-records.md.
export {
  evidenceIndex,
  evidenceIndexState,
  hasVerificationRecord,
  instantOf,
  newestFirst,
  sortNewestFirst,
} from "./by-element.js";
export type { EvidenceIndex, TestCaseEntry } from "./by-element.js";
export { bearingRecords } from "./bearing.js";
export { elementDisplay } from "./element-display.js";
export type { ElementDisplay } from "./element-display.js";
export type { Display, DisplayInput } from "./display.js";
export { displayOf } from "./display.js";
export {
  criterionHoldsIn,
  criterionLabel,
  criterionNameAt,
  elementCriteria,
  namedCriterion,
  NO_OLDER_CRITERIA,
  plainCriteria,
} from "./criteria.js";
export type { CriterionEntryTarget, ElementCriteria, OlderCriteria, ViewCriteria } from "./criteria.js";
export { recordNamer, withNamedExecutions } from "./criterion-names.js";
export { criterionHoldingFindingsOf, criterionHoldingProblemsState } from "./criterion-holding.js";
export type { CriterionHoldingContext } from "./criterion-holding.js";
export type { ListedRecords, RecordNamer } from "./criterion-names.js";
export { changedOlderIds, olderCriteriaOf, olderCriteriaState, olderCriteriaWith } from "./older-criteria.js";
export { coverageOf, coverageRecordsOf, coverageRules } from "./coverage.js";
export { enrichJunitBytes, enrichJunitFile } from "./enrich.js";
export type { VerificationGaps } from "./gaps.js";
export { openRequirementsStep, openRequirementsWhere, pageFor, verificationGaps } from "./gaps.js";
export type {
  EnrichOptions,
  EnrichResult,
  RefResolution,
  UnknownRef,
  VersionLookup,
} from "./enrich-model.js";
export type { CoverageLevel, CoverageRecordLevel, CoverageRules } from "./coverage.js";
export {
  countedIn,
  degreeElements,
  degreeFieldElements,
  degreeOf,
  selectionDegree,
  selectionDegreeElements,
  viewIdOf,
} from "./degree.js";
export { graphVerification, needDegreeElements, rowsVerification, shownCriteria } from "./graph-status.js";
export type { NodeVerification } from "./graph-status.js";
export { isPassedTest, withoutPassedTest } from "./without-passed-test.js";
export type { DegreeElements, VerificationDegree } from "./degree.js";
export { EVIDENCE_FILES, evidenceFiles, isReadEvidenceLocation } from "./folders.js";
export type { EvidenceExtension, EvidenceFile, EvidenceFiles } from "./folders.js";
export { JUNIT_READER, readJunitRecords } from "./junit.js";
export type { JunitLocation } from "./junit.js";
export { MARKDOWN_READER, RECORD_KEY, readMarkdownRecord } from "./markdown.js";
export { evidenceProblemsState, olderCriterionProblems, recordElementProblems } from "./match.js";
export type { ElementCopies, RepositoriesAvailable } from "./match.js";
export { testCaseKey, testCaseKeyOf } from "./record.js";
export type { EvidenceRecord, SkippedTestCase, TestCase, TestCaseName } from "./record.js";
export { EVIDENCE_READERS, evidenceReadState, evidenceRecordsState, readEvidence } from "./state.js";
export type { EvidenceFileRead, EvidenceRead, EvidenceReader } from "./state.js";
export { holdsIn } from "./holds.js";
export { childRulesOf, hasOwnRecordIn, verificationEvaluator } from "./indirect.js";
export type { ChildRules, Shown, VerificationEvaluator, VerificationResult } from "./indirect.js";
export {
  criterionStatusesOf,
  positionsInView,
  hasValidationRecord,
  hasValidationStatus,
  ofVersion,
  validatesType,
  recordStatusOf,
  statusSource,
  validationOf,
  verificationStatusOf,
} from "./status.js";
export type {
  RecordStatus,
  RecordVerificationStatus,
  StatusSource,
  Validation,
  VerificationEntries,
} from "./status.js";
export {
  verificationOf,
  criterionStatusesByView,
  criterionViewsOf,
  notApplyingIn,
  verificationState,
  withEvidenceStatus,
  plannedStatus,
  workspaceStatus,
  workspaceStatusOf,
} from "./verification.js";
export type { VersionReader, ViewCriterionStatuses, ViewHolder, WorkspaceStatus } from "./verification.js";
export { validityIdsOf, variantIdsOf, verificationNameIds } from "./names.js";
export { matrixEvidence, matrixTestCases, showsEvidence, testCaseMark } from "./matrix.js";
export type { MatrixRowEvidence, MatrixTestCase, MatrixTestCaseMark } from "./matrix.js";
export {
  chainEvidenceOf,
  validationRecordsOf,
  listedRecords,
  recordHoldsIn,
  testCasesIn,
  verificationTestCasesIn,
} from "./views.js";
export type { ElementEvidence, RecordKind } from "./views.js";
export {
  evidenceFolder,
  recordDate,
  recordEvidence,
  recordFileName,
  renderRecordFile,
  withRecord,
} from "./write-record.js";
export type { PlacedRecord, RecordDeps, RecordFields } from "./write-record.js";
export { testCaseWithEvidenceSource, withEvidenceSource } from "./evidence-source.js";
export { baselineEvidence } from "./baseline.js";
export type { BaselineEvidence } from "./baseline.js";
