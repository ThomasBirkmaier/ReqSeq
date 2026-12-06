// The `workspace` block (SR-004, SR-006, SR-018): `reqseq-workspace.yaml`, local overrides, where
// the repositories lie, which are available and which are writable. Core blocks and commands import
// it relatively.
export {
  LOCAL_FILE,
  WORKSPACE_FILE,
  checkedWorkspaceFile,
  readLocalFile,
  readWorkspaceFile,
} from "./config.js";
export {
  cacheFolder,
  canonicalRoot,
  lockCacheFile,
  osCacheFolder,
  readCacheFile,
  removeCacheFile,
  writeCacheFile,
} from "./cache.js";
export type { CacheEnvironment } from "./cache.js";
export {
  DEFAULT_EVIDENCE_FOLDER,
  DEFAULT_METAMODEL_FOLDER,
  EVIDENCE_KEEP_FILE,
  FALLBACK_REPOSITORY_NAME,
  GITIGNORE_LINES,
  createWorkspace,
  repositoryNameFor,
  workspaceFileText,
} from "./init.js";
export type { CreatedWorkspace, NewWorkspace } from "./init.js";
export { findWorkspaceRoot } from "./root.js";
export {
  EXISTS_SLOTS,
  EXISTS_TIMEOUT_MS,
  MAX_ROOT_LENGTH,
  RECENT_WORKSPACES_FILE,
  RECENT_WORKSPACES_KEEP,
  createExistenceChecker,
  parseRecentWorkspaces,
  readRecentWorkspaces,
  recentWorkspaceStates,
  recentWorkspacesFolder,
  rememberWorkspace,
  workspaceKey,
} from "./recent.js";
export type {
  ExistenceAnswer,
  ExistenceChecker,
  ExistenceOptions,
  RecentWorkspace,
  RecentWorkspaceState,
  RememberOptions,
} from "./recent.js";
export type { CheckedWorkspaceFile } from "./config.js";
export {
  DEFAULT_FOLDERS,
  availableRepositories,
  loadWorkspaceLayout,
  locate,
  settingLocation,
  variantIndependentOf,
  workspaceLayoutState,
} from "./layout.js";
export type { LocatedFolder, MetamodelLocation, RepositoryLocation, WorkspaceLayout } from "./layout.js";
export { isWritableFolder } from "./writable.js";
export { PIN_VERSION_STEP, pinnedVersionFinding } from "./pinned-version.js";
export type { PinnedVersionFinding } from "./pinned-version.js";
export { gitRootOf } from "./git-root.js";
export { PRACTICES_FOLDER } from "./workspace-file.js";
export type { GitPlace } from "./git-folder.js";
export { GIT_PLACE, gitPlaceOf, refuseGit, refuseGitAt, refuseGitPlace } from "./git-folder.js";
export { shownPath } from "./shown-path.js";
export { localFolder } from "./path-text.js";
