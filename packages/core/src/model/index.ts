// The `model` block (ADR-0008, SR-003): the element store of a workspace. Core blocks and commands
// import it relatively; it is not part of the package's public API.
export type { DiscoveredFiles, ListedKind } from "./discover.js";
export {
  ELEMENT_FILE_EXTENSION,
  SKIPPED_NAMES,
  listFiles,
  listMarkdownFiles,
  listsFile,
  windowsChanges,
} from "./discover.js";
export { classifyFile, isUuid, keyLinesOf } from "./elements.js";
export { evidenceFilesState, ownEvidenceWrite, registerEvidenceCheck } from "./evidence-files.js";
export { FILE_NAME_DIGITS, fileNameFor } from "./file-name.js";
export type { FileNameParts } from "./file-name.js";
export type { Classified, ElementMatch, ElementRecord } from "./elements.js";
export { duplicateIdFindings, duplicateIdProblemsState, resolveId } from "./duplicates.js";
export {
  allDuplicateIdentifierFindings,
  duplicateIdentifierFindings,
  duplicateIdentifierProblemsState,
} from "./identifiers.js";
export type { IdentifierContext } from "./identifiers.js";
export { identifierKeyOf } from "./identifier-index.js";
export { emergentKeyOf, isEmergent } from "./emergent.js";
export {
  acceptanceCriteriaKeyOf,
  carriedCriteria,
  compareCriterionRefs,
  criteriaCount,
  criteriaItemsOf,
  newCriterionKey,
  resolveCriterionRefs,
  reconcileCriteria,
  withCriterionKeys,
} from "./acceptance-criteria.js";
export type {
  CriterionRef,
  CriterionRefProblem,
  RandomInt,
  ResolvedCriterion,
} from "./acceptance-criteria.js";
export type {
  BracketReference,
  CriterionValidity,
  CriterionValidityIds,
  CriterionValidityOutput,
  KeyedCriterion,
} from "./criterion-items.js";
export {
  CRITERION_KEY,
  criterionKey,
  criterionLabel,
  criterionNameAt,
  namedCriterionKey,
  criterionReference,
  criterionReferenceOf,
  criterionText,
  criterionValidity,
  criterionValidityField,
  criterionValidityIds,
  isCriterionKey,
  isCriterionMapping,
  isKeyedCriterion,
  mapCriterionEntries,
  validitiesDiffer,
} from "./criterion-items.js";
export {
  criterionKeysOf,
  criterionReferencesOf,
  referenceNameOf,
  requirementTypesOf,
} from "./criterion-references.js";
export type {
  CriterionKeys,
  CriterionReferenceContext,
  CriterionReferences,
} from "./criterion-references.js";
export type {
  CriterionEntry,
  CriterionEntryContext,
  CriterionEntryIndex,
  CriterionEntryState,
  EntryReader,
  EntryTarget,
} from "./criterion-entries.js";
export {
  criterionEntryIndexOf,
  criterionEntrySourcesOf,
  criterionEntryState,
  criterionEntryTargetFor,
  criterionValidityItems,
  isEntryInForm,
  readEntries,
  typeHoldsValidity,
} from "./criterion-entries.js";
export { criterionValidityFindings, criterionValidityProblemsState } from "./criterion-validity-findings.js";
export {
  allCriterionKeyFindings,
  criterionKeyFindings,
  criterionKeyProblemsState,
} from "./criterion-keys.js";
export { compileGlob, ignoreMatcher } from "./ignore.js";
export { findingLine, locateFindings } from "./locate.js";
export type { LocatableFinding, LocateOptions } from "./locate.js";
export {
  applyStoreChange,
  carryStoreUpdate,
  contributionIn,
  storeUpdate,
  elementStoreState,
  ignoredBy,
  loadElements,
  updateElements,
  recordWrites,
  StoreFallback,
  withWrittenFiles,
} from "./store.js";
export type {
  Contribution,
  ElementStore,
  RepositoryChanges,
  RepositoryContents,
  RepositoryFile,
  StoreUpdate,
  WrittenFile,
} from "./store.js";
export { metamodelEffects } from "./metamodel-effects.js";
export type { MetamodelEffects } from "./metamodel-effects.js";
export {
  USES_NAMED,
  hasStatus,
  holdsKey,
  keptDefinitions,
  keptNote,
  lostUses,
  mentioningFiles,
  metamodelUses,
  metamodelUsesState,
  propertyUse,
  refuseIncompleteStore,
  refuseUses,
  useOf,
  usingElements,
  valueUse,
  withSubtypes,
} from "./metamodel-uses.js";
export type { Kept, MetamodelUses, Use, UseKind, UseList } from "./metamodel-uses.js";
export { writeMetamodel } from "./metamodel-write.js";
export type { MetamodelWrite } from "./metamodel-write.js";
export { allRequiredFindings, requiredFindings, requiredProblemsState } from "./required.js";
export type { RequiredFinding } from "./required.js";
export { allStatusFindings, statusFindings, statusProblemsState } from "./status-findings.js";
export {
  CHANGED_SINCE_STATUS_CODE,
  STATUS_VERSION_INVALID_CODE,
  changedSinceStatusProblem,
  readStatusVersion,
  statusVersionFindings,
  statusVersionOf,
  statusVersionProblemsState,
} from "./status-version.js";
export type { StatusVersionRead } from "./status-version.js";
export type { StatusFinding } from "./status-findings.js";
export { allStatementFindings, statementFindings, statementProblemsState } from "./statement-findings.js";
export { valueFindings, valueKindFindings, valueKindProblemsState } from "./values.js";
export { allItemLimitFindings, itemLimitFindings, itemLimitProblemsState } from "./item-limits.js";
export type { ValueFinding, ValueKind, ValuePath } from "./values.js";
export {
  allRelationTypeFindings,
  relationTypeFindings,
  relationTypeProblemsState,
} from "./relation-types.js";
export type { RelationTypeContext, RelationTypeFinding } from "./relation-types.js";
export {
  allRelationLimitFindings,
  limitCount,
  limitedType,
  relationLimitFindings,
  relationLimitProblemsState,
} from "./relation-limits.js";
export type { LimitCountContext, RelationLimitContext } from "./relation-limits.js";
export {
  allMissingReferenceFindings,
  allMissingTargetFindings,
  missingReferenceFindings,
  missingTargetFindings,
  missingTargetProblemsState,
} from "./missing-targets.js";
export { unresolvedLinkProblems, unresolvedLinkProblemsState } from "./unresolved-links.js";
export {
  crossRepositoryTitleFindings,
  crossRepositoryTitleProblemsState,
} from "./cross-repository-titles.js";
export type { CrossRepositoryTitleContext } from "./cross-repository-titles.js";
export type { UnresolvedLinkContext } from "./unresolved-links.js";
export { hasId, relationItems, relationKey } from "./relation-keys.js";
export type { RelationKey, TargetItem } from "./relation-keys.js";
export type {
  MissingReferenceFinding,
  MissingTargetContext,
  MissingTargetFinding,
} from "./missing-targets.js";
export { allUnknownFindings, unknownFindings, unknownProblemsState } from "./unknown.js";
export type { UnknownFinding } from "./unknown.js";
export {
  followTargets,
  isRelationTarget,
  isUnavailableRepository,
  resolveTarget,
  targetState,
} from "./relations.js";
export type { FollowedTargets, TargetState } from "./relations.js";
export { embeddedImages, imageLink, imageLinks, imageMemo } from "./images.js";
export type { EmbeddedImage, ImageLink, ImageMemo, ImageSource } from "./images.js";
export {
  buildCurrentVersions,
  carryCurrentVersions,
  checkImages,
  currentVersions,
  embedsOf,
  currentVersionsIfBuilt,
  currentVersionsOf,
  currentVersionsState,
  currentFormsOf,
  currentVersionOf,
  formsOfEntry,
} from "./current-versions.js";
export type { CurrentVersion, CurrentVersions } from "./current-versions.js";
export { markdownBlocks, markdownDefinitions, markdownImages, markdownLinks } from "./markdown-links.js";
export type { MarkdownBlock, MarkdownLink } from "./markdown-links.js";
export { currentTarget, setInlineReferences, setMarkdownReferences, setRelationTargets } from "./targets.js";
export type { TargetContext } from "./targets.js";
export {
  inlineReferences,
  placeOfReference,
  elementLinks,
  referenceTargetState,
  referenceRepository,
  referencesOf,
  resolveReference,
  unavailableRepositoryHint,
} from "./references.js";
export type {
  InlineReference,
  LinkedReference,
  PropertyReference,
  ReferenceTargetState,
  TextReference,
} from "./references.js";
export {
  SHORT_ID_MIN_LENGTH,
  UNKNOWN_TYPE_PREFIX,
  buildShortIds,
  identifierField,
  problemElement,
  problemTarget,
  shortIdState,
  shortIdsBuiltFrom,
} from "./short-id.js";
export type { ShortIdMatch, ShortIds } from "./short-id.js";
export { resolveInRepository, resolveListRef, resolveRef } from "./resolve.js";
export type { ElementCopy, InRepository } from "./resolve.js";
export { isKnownVersion, isOutdatedVersion, isVersion } from "./is-version.js";
export {
  elementVersion,
  elementVersions,
  elementView,
  listedElement,
  noVersionProblem,
  relationLink,
  sourceLink,
  titleKeyOf,
  titleKeyOrEmpty,
} from "./view.js";
export type { ElementViewInput, LinkInput, ListedElementInput } from "./view.js";
export type { ListContext, ListOptions } from "./list.js";
export { listElements } from "./list.js";
export { namesField, namesOf, namesOfRecords } from "./names.js";
export type { NameContext } from "./names.js";
export { setElementStatus, statusValues } from "./status.js";
export type { SetStatusInput, SetStatusResult } from "./status.js";
export { supersedeElement } from "./supersede.js";
export type { SupersedeInput, SupersedeResult } from "./supersede.js";
export { getElement, readNamedElement, showElement } from "./get.js";
export type { ElementHints, ShowContext, ShownElement } from "./get.js";
export {
  elementLabel,
  invalidStatuses,
  supersededFindingsOf,
  supersededTargetFindings,
  supersededTargetProblems,
  supersededTargetProblemsState,
} from "./superseded.js";
export type { SupersededContext } from "./superseded.js";
export { buildSuccessionIndex, successionIndexState, successionsFor, successionsOf } from "./successors.js";
export type { Succession, SuccessionIndex } from "./successors.js";
export {
  CARRY_LIMIT,
  buildIncomingIndex,
  incomingFor,
  incomingIn,
  incomingState,
  incomingTo,
  outgoingLinks,
  relationKeysOf,
  relationPath,
} from "./incoming.js";
export { changedFiles, restrictTo, treeAt } from "./changed.js";
export { fileSince } from "./file-since.js";
export type { FileSince } from "./file-since.js";
export { filesAtCommit } from "./files-at-commit.js";
export type { AskedFile, FileAtCommit, FilesAtCommit, FilesAtCommitOptions } from "./files-at-commit.js";
export { fieldDifference, fieldName } from "./field-difference.js";
export type {
  ChangedCriterion,
  ChangedRelation,
  ElementContent,
  FieldDifference,
} from "./field-difference.js";
export { NO_COMMIT_TEXT, repositoryCommit } from "./repository-commit.js";
export type { NoCommitReason, RepositoryCommit } from "./repository-commit.js";
export {
  DEFAULT_STATE_READER,
  gitBlobId,
  isStateFile,
  repositoryState,
  stateFiles,
  stateRules,
  relativeIn,
  uncommittedFiles,
  uncommittedStateFiles,
} from "./uncommitted.js";
export type { RepositoryState, StateReader, StateRules, UncommittedFiles } from "./uncommitted.js";
export {
  UNDATED_CODES,
  classifyUndated,
  sortReasonProblems,
  undatedProblems,
  undatedWarnings,
} from "./undated.js";
export type { UndatedReason, UndatedRepository, UndatedVersion } from "./undated.js";
export type { ChangedFiles, ChangedInput, Changes, Restriction, RestrictionContext } from "./changed.js";
export type { IncomingIndex, IncomingLink, IncomingReference, IncomingRelation } from "./incoming.js";
export { directLinks, directlyAffectedCount } from "./affected.js";
export {
  compareElementFiles,
  restartWatcher,
  startWatcher,
  watchWorkspace,
  watcherProblems,
} from "./watch.js";
export { MODEL_CACHE_FILE, RACY_MS, changeStamp } from "./model-cache.js";
export { warmModel } from "./warm.js";
export { FolderTree } from "./watch-tree.js";
export type { FolderTreeOptions } from "./watch-tree.js";
export type {
  ChangedElements,
  WatchFunction,
  WatcherOptions,
  WorkspaceChange,
  WorkspaceChangeListener,
  WorkspaceWatcher,
} from "./watch.js";
export {
  addRelation,
  itemsUnder,
  notFoundProblem,
  relationStateOf,
  removalEdits,
  removalMatch,
  removeRelation,
  writeSourceEdits,
} from "./relation-write.js";
export type {
  AddedRelation,
  RelationInput,
  RelationState,
  RemovedRelation,
  RemoveRelationInput,
} from "./relation-write.js";
export {
  addAttachment,
  attachmentStem,
  clashKey,
  IMAGE_EXTENSIONS,
  portableName,
  sourceLocation,
} from "./attachment.js";
export { readImage } from "./read-image.js";
export { createElementFiles, plannedVersions } from "./new-files.js";
export type { NewElementFile, NewImageFile } from "./new-files.js";
export type { NewElementBase } from "./write.js";
export {
  assertElementWritable,
  createElement,
  initialStatus,
  newElementBase,
  propertyKeyRefusal,
  newElementBytes,
  refuseUnlisted,
  updateElement,
  workspacePath,
  writtenElement,
} from "./write.js";
export { foldersAbove } from "./export-folders.js";
export type { ExportTarget } from "./export-folders.js";
export { assignCriterionKeys } from "./assign-criterion-keys.js";
export type { AssignCriterionKeysResult, KeyedElement, UnknownTypeElement } from "./assign-criterion-keys.js";
export { bulkUpdateElements } from "./bulk-update.js";
export type {
  BulkOperation,
  BulkSelection,
  BulkUpdateInput,
  BulkUpdateResult,
  NamedElement,
  SkippedElement,
} from "./bulk-update.js";
export type {
  CreateElementInput,
  DryRun,
  ElementWriteResult,
  ReadElement,
  UpdateElementInput,
  UpdateElementResult,
  WriteCheck,
} from "./write.js";
export { LayeredMap } from "./layered-map.js";
export type { VersionForms } from "../version/version.js";
export { NORMAL_FORM, formOf, sameVersion, storedForms } from "../version/version.js";
export { PatchedMap } from "./patched-map.js";
export { withPlannedNames } from "./planned-names.js";
export { byPath } from "./path-order.js";
export { recordsById } from "./by-id.js";
