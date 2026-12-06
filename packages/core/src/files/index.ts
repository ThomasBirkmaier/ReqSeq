// The `files` block (ADR-0007): reading and writing element and YAML files, scanning XML files
// (ADR-0012), JSON text larger than one string (`jsonChunks`, #277), and new folders written as a whole
// (`openStagedFolder`, SR-270). The only module that writes
// to disk. Core blocks import it relatively; it is not part of the package's public API, except
// `isTempFile` and the JSON text functions the adapters stream with (`src/index.ts`).
export { lastBlockScalar } from "./block-scalar.js";
export type { RangedNode } from "./block-scalar.js";
export { findConflictMarker } from "./conflict-markers.js";
export { openExportFolder, STAGING_FOLDER } from "./export-folder.js";
export type { ExportFolder, IgnoredEntry, MarkerSpec } from "./export-folder.js";
export { createFolder, createFolders, removeEmptyFolders } from "./folder.js";
export { imageExtension } from "./image-type.js";
export { openStagedFolder } from "./staged-folder.js";
export type { StagedFolder } from "./staged-folder.js";
export { linksStayInside } from "./links.js";
export { errorCode, isTakenForGit, resolveInRoot, systemForm } from "./paths.js";
export { TRANSIENT_CODES } from "./retry.js";
export { splitFrontmatter } from "./frontmatter.js";
export type { FrontmatterSplit, LineEnding } from "./frontmatter.js";
export { FRONTMATTER_FIRST_LINE, fileProblem, parseFileBytes, parseYamlFileBytes } from "./parse.js";
export type { ParsedContent, ParsedYaml, ParseOutcome, YamlParseOutcome } from "./parse.js";
export {
  bodyOf,
  readEditableFile,
  readElementBodySync,
  readElementFile,
  readElementFrontmatterSync,
  readElementFileSync,
  readElementText,
  readElementTextSync,
  readElementFiles,
  readFileSha256,
  readFileSnapshot,
  readJsonlSnapshot,
  readFileStat,
  readRawSync,
  readYamlFile,
  readYamlFileFast,
} from "./read.js";
export type {
  BodyReadResult,
  RawFile,
  EditableElementFile,
  FileHash,
  FileReadResult,
  FileStat,
  ParsedFile,
  ReadFilesOptions,
  ReadFilesResult,
  JsonlSnapshotReadResult,
  SnapshotReadResult,
  YamlFile,
  YamlReadResult,
} from "./read.js";
export { sha256 } from "./snapshot.js";
export type { FileSnapshot } from "./snapshot.js";
export { LOCK_STALE_MS, lockPrivateFile, processRuns } from "./lock.js";
export type { PrivateLock } from "./lock.js";
export { createPrivateFolder, removePrivateFile, writePrivateFile } from "./private.js";
export {
  checkReplaceable,
  createFilesAtomic,
  deleteSavedFile,
  isTempFile,
  notDeleted,
  removeCreatedFiles,
  renameFileAtomic,
  replaceRefusal,
  TEMP_FILE_PATTERN,
  writeFileAtomic,
} from "./write.js";
export type { FileContent, FileKind, NewFile, WriteOptions } from "./write.js";
export { JSON_CHUNK_LENGTH, jsonByteLength, jsonChunks } from "./json-text.js";
export type { JsonChunkOptions } from "./json-text.js";
export { jsonLines } from "./json-lines.js";
export type { JsonLinesSpec } from "./json-lines.js";
export { DATA_HEAD_BYTES, isJsonlDataFile } from "./jsonl-data.js";
export { editElementFile, zip } from "./edit.js";
export { editYamlDocument, renderYamlDocument } from "./yaml-document.js";
export { appendListItem, endingBlockLine, refuseShared, removeListItem, setMapValue } from "./yaml-list.js";
export type { YamlPath } from "./yaml-list.js";
export { yamlPointerLine } from "./yaml-pointer.js";
export { listFolderFiles } from "./list-folder.js";
export type { FolderListing } from "./list-folder.js";
export type { EditableYaml, YamlEditResult, YamlKeyEdit } from "./yaml-document.js";
export { bodyForText, elementText } from "./text.js";
export type { EditableFile, FileEditRequest, FileEditResult, FrontmatterEdit } from "./edit.js";
export type { FlowMappingValue, ItemValue, PropertyValue, ScalarValue } from "./yaml-text.js";
export { scanXml, shown, xmlAttribute } from "./xml-scan.js";
export type { XmlAttribute, XmlDocument, XmlElement, XmlRefusalReason, XmlScanOutcome } from "./xml-scan.js";
