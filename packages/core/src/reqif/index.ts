// The `reqif` block (SR-052..SR-059, ADR-0013): ReqIF import and export with a saved mapping.
// Core blocks and commands import it relatively; it is not part of the package's public API.
export {
  MAPPING_FILE_EXTENSION,
  MAPPING_KEYS,
  checkMapping,
  checkOmitted,
  mappingFileName,
  mappingTarget,
  readMappingFile,
  samePath,
} from "./mapping.js";
export type { AnyMapping, MappingFile, MappingTarget } from "./mapping.js";
export { REQIF_LIMITS, parseReqif } from "./parse.js";
export { readDelivery } from "./delivery.js";
export { planImport } from "./import.js";
export { checkOmissions, exportOmissions, saveOmissions } from "./omit.js";
export { unusedEntries } from "./omit-others.js";
export type { Omissions } from "./omit.js";
export type {
  ConflictChoices,
  ImportOrigin,
  ImportPlan,
  PlannedImage,
  PlannedUpdate,
  PlannedUpdateImage,
  RepeatOptions,
} from "./import.js";
export { NO_EXISTING, existingElements, unreadableFiles } from "./repeat.js";
export type { ExistingElement, ExistingElements } from "./repeat.js";
export { importDate, originKeys } from "./origin.js";
export { OWN_TOOL_ID, ownMapping } from "./own.js";
export type { OwnMappingFile } from "./own.js";
export { ownMappingOf } from "./own-mapping.js";
export type { OwnMapping, SavedMapping } from "./own-mapping.js";
export type { OriginKeys } from "./origin.js";
export { markdownToXhtml, prepareMarkdown, xhtmlToMarkdown } from "./xhtml-markdown.js";
export type {
  MarkdownOfXhtml,
  PreparedMarkdown,
  XhtmlImage,
  XhtmlLoss,
  XhtmlOfMarkdown,
  XhtmlOptions,
} from "./xhtml-markdown.js";
export { IMAGE_LIMIT_BYTES, ImageNames, imageContent, imageReader } from "./images.js";
export type { ImageFile, ImageRead, ImageReader } from "./images.js";
export { problemText, writeReqif } from "./write.js";
export type { ReqifWritable, ReqifWriteOutcome, ReqifWriteProblem } from "./write.js";
