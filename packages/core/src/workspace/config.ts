// Reading `reqseq-workspace.yaml` (D-041, SR-004) and the untracked `.reqseq/local.yaml` of one
// person. Both are checked against their schema in schemas/ (ADR-0003).
import fs from "node:fs/promises";
import path from "node:path";
import type { Problem } from "../catalog.js";
import { CommandError } from "../catalog.js";
import type { YamlFile, YamlReadResult } from "../files/index.js";
import { readYamlFile } from "../files/index.js";
import type { WorkspaceFile, WorkspaceLocalFile, WorkspaceRepository } from "../generated/types.js";
import { contractsBundle, fileSchemaErrors, fileSchemaValidator } from "../runtime/contracts.js";
import { fileMessage, inputViolations } from "../runtime/input-errors.js";
import { createWorkspaceStep } from "../next-steps.js";
import { PRODUCT_VERSION, isPinnableVersion, releasePage } from "../product.js";
import { PRACTICES_FOLDER, WORKSPACE_FILE } from "./workspace-file.js";

export { WORKSPACE_FILE };

/** Local overrides of one person, next to the workspace file; never committed. */
export const LOCAL_FILE = ".reqseq/local.yaml";

/**
 * `reqseq-workspace.yaml` after the schema check. `minItems: 1` is not part of the generated
 * `WorkspaceFile`; a file that passed the check has a first repository, so it is typed here.
 */
export type CheckedWorkspaceFile = WorkspaceFile & {
  readonly repositories: readonly [WorkspaceRepository, ...WorkspaceRepository[]];
};

export interface Read<T> {
  readonly data: T;
  /** YAML warnings of the file. */
  readonly problems: readonly Problem[];
}

const exists = async (file: string): Promise<boolean> =>
  fs.lstat(file).then(
    () => true,
    () => false,
  );

/** At most this many workspaces one level below are named in `workspace.not-found`. */
const BELOW_SHOWN = 3;

/**
 * The folders directly below `root` that hold a workspace file, sorted, for the message of
 * `workspace.not-found` (#640): a call from the repository root of a workspace in `spec/` then names
 * it. Only read when there is no workspace file; a folder that cannot be read gives none, and a link
 * to a folder is not followed. The practices workspace `reqseq-practices` is never one of them (SR-226 AK1, AK6).
 */
const workspacesBelow = async (root: string): Promise<readonly string[]> => {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const folders = entries
    .filter((entry) => entry.isDirectory() && entry.name !== PRACTICES_FOLDER)
    .map((entry) => entry.name);
  const found = await Promise.all(
    folders.map(async (name) => ((await exists(path.join(root, name, WORKSPACE_FILE))) ? name : undefined)),
  );
  return found.filter((name) => name !== undefined).sort();
};

const isFolder = async (folder: string): Promise<boolean> =>
  fs.stat(folder).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

/** Whether `workspace.init` can create a workspace in `root`: a folder, or a missing one in a folder (#637). */
const creatable = async (root: string): Promise<boolean> =>
  (await isFolder(root)) || (!(await exists(root)) && (await isFolder(path.dirname(root))));

const notFound = async (given: string): Promise<CommandError> => {
  const root = path.resolve(given);
  const below = await workspacesBelow(root);
  const shown = below.slice(0, BELOW_SHOWN).map((name) => `${name}/${WORKSPACE_FILE}`);
  const more = below.length > BELOW_SHOWN ? ` and ${String(below.length - BELOW_SHOWN)} more` : "";
  const hint =
    below.length === 0
      ? ""
      : `; one level below lies ${shown.join(", ")}${more}: open that folder as the workspace`;
  // Without a workspace one level below, the next step creates one in this folder (SR-226 AK1), where init can.
  const next = below.length === 0 && (await creatable(root)) ? { next: [createWorkspaceStep(root)] } : {};
  return new CommandError("workspace.not-found", `No ${WORKSPACE_FILE} in the workspace folder${hint}`, {
    file: WORKSPACE_FILE,
    ...(below.length === 0 ? next : { below }),
  });
};

/** Schema violations as `workspace.invalid` problems of `file`. */
const violations = (schema: string, file: string, data: unknown): readonly Problem[] => {
  if (fileSchemaValidator(schema)(data)) {
    return [];
  }
  // Readable as input errors are (ThomasBirkmaier/ReqSeq-archive#309, #851).
  return inputViolations(fileSchemaErrors(schema, data), {
    input: data,
    schemas: contractsBundle.schemas,
  }).map((v) => ({
    code: "workspace.invalid",
    severity: "error",
    file,
    message: `Invalid ${file}: ${fileMessage(v)}`,
  }));
};

/** Repository names must be unique; JSON Schema cannot say that, so it is checked here. */
const duplicateNames = (data: WorkspaceFile): readonly Problem[] => {
  const seen = new Set<string>();
  return data.repositories.flatMap((entry): Problem[] => {
    if (!seen.has(entry.name)) {
      seen.add(entry.name);
      return [];
    }
    const message = `Invalid ${WORKSPACE_FILE}: repository ${entry.name} is listed twice`;
    return [{ code: "workspace.invalid", severity: "error", file: WORKSPACE_FILE, message }];
  });
};

/** Schema violations, then (for a file that matches the schema) duplicate repository names. */
const workspaceFileProblems = (data: unknown): readonly Problem[] => {
  const invalid = violations("workspace.schema.json", WORKSPACE_FILE, data);
  return invalid.length > 0 ? invalid : duplicateNames(data as WorkspaceFile);
};

/**
 * The pinned ReqSeq version a faulty workspace file still names (SR-255 AK5, SR-008 AK4): its YAML parsed (a key
 * given twice does not), its top level is a mapping, and `reqseq-version` is text of the form x.y.z that is not the
 * running ReqSeq version; else undefined. Nothing else of the file is used.
 */
const pinnedOfFaulty = (data: unknown): string | undefined => {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return undefined;
  }
  const value = (data as Record<string, unknown>)["reqseq-version"];
  return isPinnableVersion(value) && value !== PRODUCT_VERSION ? value : undefined;
};

/** What the message of a faulty workspace file adds for its pinned ReqSeq version (SR-255 AK5). */
const installNote = (version: string): string =>
  `; its pinned ReqSeq version is ${version}: install that ReqSeq version (release page: ${releasePage(version)})`;

/**
 * The workspace file as read, checked as `readWorkspaceFile` checks it (also by `workspace.pinVersion`, which
 * reads the file again before it writes it): `file.faulty` as described there.
 */
export const checkedWorkspaceFile = (read: YamlReadResult): YamlFile => {
  const problems = read.kind === "problem" ? [read.problem] : workspaceFileProblems(read.file.data);
  if (read.kind === "problem" || problems.length > 0) {
    const pinned = read.kind === "problem" ? undefined : pinnedOfFaulty(read.file.data);
    throw new CommandError(
      "file.faulty",
      `${WORKSPACE_FILE} is faulty: ${problems.map((p) => p.message).join("; ")}${pinned === undefined ? "" : installNote(pinned)}`,
      { file: WORKSPACE_FILE, problems, ...(pinned === undefined ? {} : { pinnedVersion: pinned }) },
    );
  }
  return read.file;
};

/**
 * Reads and checks `reqseq-workspace.yaml` in `root`. Throws `workspace.not-found` when there is
 * none (naming workspaces one level below, `details.below`) and `file.faulty` (with `details.problems`) when it is not valid YAML, does not match
 * `workspace.schema.json` or names a repository twice: a faulty workspace file is never used in part, except that the
 * message names its pinned ReqSeq version (`details.pinnedVersion`, SR-255 AK5).
 */
export const readWorkspaceFile = async (root: string): Promise<Read<CheckedWorkspaceFile>> => {
  if (!(await exists(path.join(root, WORKSPACE_FILE)))) {
    throw await notFound(root);
  }
  const file = checkedWorkspaceFile(await readYamlFile(root, WORKSPACE_FILE));
  return { data: file.data as CheckedWorkspaceFile, problems: file.warnings };
};

/** A problem of the local file, downgraded to a warning: the local file never stops a workspace. */
const localProblem = (problem: Problem): Problem => ({
  ...problem,
  severity: "warning",
  message: `${problem.message}; ${LOCAL_FILE} is ignored`,
});

/**
 * Reads `.reqseq/local.yaml` in `root` if there is one. A faulty file is reported as warnings and
 * ignored (`data` is undefined), so the workspace opens with the paths of the workspace file.
 */
export const readLocalFile = async (root: string): Promise<Read<WorkspaceLocalFile | undefined>> => {
  if (!(await exists(path.join(root, LOCAL_FILE)))) {
    return { data: undefined, problems: [] };
  }
  const read = await readYamlFile(root, LOCAL_FILE);
  if (read.kind === "problem") {
    return { data: undefined, problems: [localProblem(read.problem)] };
  }
  const invalid = violations("workspace-local.schema.json", LOCAL_FILE, read.file.data);
  if (invalid.length > 0) {
    return { data: undefined, problems: [...read.file.warnings, ...invalid.map(localProblem)] };
  }
  return { data: read.file.data as WorkspaceLocalFile, problems: read.file.warnings };
};
