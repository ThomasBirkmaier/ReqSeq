// The folder `reqseq-practices` that `workspace.init` writes on request (`practices`, SR-270, D-079): the practices
// for requirements work that ReqSeq ships (`practices-shipped.json`, taken from the practices shelf by
// scripts/practices/import.mjs), as a workspace of their own in the root of the Git repository of the new workspace.
// Before the workspace file, `practicesIgnore` says whether it leaves the folder out (AK3, AK5). After the workspace,
// `writePractices` runs these steps, nothing written before the last one:
// 1. no Git root: no folder (AK4), the warning names the workspace folder;
// 2. the SR-142 check of the call for the folder and the Git root it is written in (the web UI's `workspace.init` is
//    unconfined, `UNCONFINED_COMMANDS`, so it writes there as it writes the skill files; API and MCP only inside the
//    repositories): outside, no folder and nothing read there;
// 3. the workspace folder is the folder or lies in it (the same file by `stat`, so another case counts where the file
//    system ignores case), or anything is at its path (`lstat`, also an empty folder, a file or a link): no folder;
// 4. the files go into a staging folder beside it, which then becomes the folder without replacing anything
//    (`openStagedFolder` of the files block); a failure leaves nothing at the place, and names what is left behind.
// Each case without a folder is one warning `workspace.practices-not-written`; the workspace stays created. After a
// write, a workspace file in the Git root above the workspace that does not leave the folder out, or cannot be read,
// is one warning `workspace.practices-not-ignored` with the entry to add (AK6); ReqSeq does not change it.
import fs from "node:fs/promises";
import path from "node:path";
import type { LocalPaths } from "../../../catalog.js";
import { CommandError } from "../../../catalog.js";
import { openStagedFolder } from "../../../files/index.js";
import type { StagedFolder } from "../../../files/index.js";
import type { Problem, WorkspaceFile } from "../../../generated/types.js";
import { ignoreMatcher } from "../../../model/ignore.js";
import { isPinnableVersion } from "../../../product.js";
import {
  DEFAULT_EVIDENCE_FOLDER,
  DEFAULT_METAMODEL_FOLDER,
  EVIDENCE_KEEP_FILE,
  GITIGNORE_LINES,
  PRACTICES_FOLDER,
  WORKSPACE_FILE,
  gitRootOf,
  readWorkspaceFile,
  refuseGitAt,
  workspaceFileText,
} from "../../../workspace/index.js";
import shipped from "./practices-shipped.json" with { type: "json" };

/** The files that ReqSeq ships for the folder, by their path in it (`metamodel/…`, `packages/<name>/…`). */
export const SHIPPED_FILES: Readonly<Record<string, string>> = shipped.files;

/** The packages of the shipped files: one repository each (AK1). */
export const SHIPPED_PACKAGES: readonly string[] = [
  ...new Set(
    Object.keys(SHIPPED_FILES).flatMap((file) => {
      const [top, name] = file.split("/");
      return top === "packages" && name !== undefined ? [name] : [];
    }),
  ),
];

/** The name of the practices workspace and of its main repository (AK1). */
const WORKSPACE_NAME = "Practices";
const MAIN_REPOSITORY = "practices";

/** The entry that leaves the folder out of a workspace (SR-003 AK1). */
export const PRACTICES_IGNORE = `${PRACTICES_FOLDER}/**`;

/** The workspace file of the folder (AK1), pinned as SR-255 AK1 says. */
const practicesWorkspaceFile = (reqseqVersion: string): WorkspaceFile => ({
  "reqseq-workspace": 1,
  name: WORKSPACE_NAME,
  ...(isPinnableVersion(reqseqVersion) ? { "reqseq-version": reqseqVersion } : {}),
  repositories: [
    { name: MAIN_REPOSITORY, url: "", main: true },
    ...SHIPPED_PACKAGES.map((name) => ({ name, url: "", path: `packages/${name}` })),
  ],
  metamodel: { repository: MAIN_REPOSITORY, path: DEFAULT_METAMODEL_FOLDER },
  evidence: [{ repository: MAIN_REPOSITORY, path: DEFAULT_EVIDENCE_FOLDER }],
});

const exists = async (file: string): Promise<boolean> =>
  fs.lstat(file).then(
    () => true,
    () => false,
  );

/**
 * What the new workspace file of the folder `root` leaves out (`ignore`): the folder `reqseq-practices` when the
 * folder is itself the root of its Git repository and the practices are asked for (AK5, also when they are then not
 * written), or when the folder holds something named exactly `reqseq-practices`, with or without the input, Git root
 * or not (AK3, AK5 as #2874 answers it, SR-003 AK1); else nothing.
 * Judged before anything is written.
 */
export const practicesIgnore = async (root: string, practices: boolean): Promise<readonly string[]> => {
  const names = await fs.readdir(root).catch(() => [] as string[]);
  if (names.includes(PRACTICES_FOLDER)) {
    return [PRACTICES_IGNORE];
  }
  if (!practices) {
    return [];
  }
  // A folder that is still missing holds no `.git`, so it is no Git root.
  const real = await fs.realpath(root).catch(() => undefined);
  return real !== undefined && (await gitRootOf(real)) === real ? [PRACTICES_IGNORE] : [];
};

/** What the step gives `workspace.init`: the files written (relative to the workspace), the folder, the warnings. */
export interface PracticesResult {
  readonly files: readonly string[];
  readonly path?: string;
  readonly problems: readonly Problem[];
}

const notWritten = (file: string, reason: string): PracticesResult => ({
  files: [],
  problems: [
    {
      code: "workspace.practices-not-written",
      severity: "warning",
      message: `The practices were not written: ${file}: ${reason}`,
      file,
    },
  ],
});

/** A path relative to the workspace folder, with `/`. */
const shown = (real: string, absolute: string): string =>
  path.relative(real, absolute).split(path.sep).join("/") || ".";

/** The reason of a failed write: a refusal's message, else only the code, as it may hold absolute paths (ADR-0009). */
const failureOf = (error: unknown): string =>
  error instanceof CommandError
    ? error.message.replace(/^Not (?:written|created): /, "").replace(/\.$/, "")
    : `the file system refused it (${(error as NodeJS.ErrnoException | undefined)?.code ?? "unknown"})`;

/** Whether the first name of `relative` below `gitRoot` is the same file as the folder (AK4). */
const liesInFolder = async (gitRoot: string, relative: string, place: string): Promise<boolean> => {
  if (relative === "") {
    return false;
  }
  const folder = await fs.stat(place, { bigint: true }).catch(() => undefined);
  if (folder === undefined) {
    return false;
  }
  // The name below the Git root on the way to the workspace folder, which exists.
  const first = await fs.stat(path.join(gitRoot, relative.split(path.sep, 1).join("")), { bigint: true });
  return first.dev === folder.dev && first.ino === folder.ino;
};

/**
 * The SR-142 check of the folder and of the Git root it is written in: the reason of a refusal (outside the
 * repositories, also through a link), or undefined.
 */
const checkAccess = async (
  localPaths: LocalPaths,
  gitRoot: string,
  place: string,
): Promise<string | undefined> =>
  localPaths
    .check([
      { field: "practices folder", path: place },
      { field: "practices folder", path: gitRoot },
    ])
    .then(
      () => undefined,
      () =>
        "it lies outside the repositories of the workspace, and through the API and the MCP server ReqSeq writes only inside them",
    );

/** Writes every file of the folder into the staging folder, in the order they are listed (AK1). */
const writeAll = async (staging: StagedFolder, reqseqVersion: string): Promise<readonly string[]> => {
  const written: string[] = [];
  written.push(
    await staging.write(WORKSPACE_FILE, workspaceFileText(practicesWorkspaceFile(reqseqVersion)), "yaml"),
  );
  written.push(
    await staging.write(".gitignore", GITIGNORE_LINES.map((line) => `${line}\n`).join(""), "copy"),
  );
  for (const [file, text] of Object.entries(SHIPPED_FILES)) {
    written.push(await staging.write(file, text, "copy"));
  }
  written.push(await staging.write(EVIDENCE_KEEP_FILE, "", "copy"));
  return written;
};

/** The warning on a workspace file in the Git root above that does not leave the folder out (AK6); none else. */
const rootWorkspaceFile = async (
  real: string,
  gitRoot: string,
  folder: string,
): Promise<readonly Problem[]> => {
  const file = shown(real, path.join(gitRoot, WORKSPACE_FILE));
  const read = await readWorkspaceFile(gitRoot).then(
    (found) => ({ ignore: found.data.ignore ?? [] }),
    (error: unknown) =>
      error instanceof CommandError && error.code === "workspace.not-found" ? undefined : "faulty",
  );
  if (read === undefined || (read !== "faulty" && ignoreMatcher(read.ignore)(PRACTICES_FOLDER))) {
    return [];
  }
  const state = read === "faulty" ? "cannot be read, so it may read" : "does not leave out";
  return [
    {
      code: "workspace.practices-not-ignored",
      severity: "warning",
      message: `${file} ${state} the practices in ${folder} as its own elements; ReqSeq does not change it: add the entry ignore: ["${PRACTICES_IGNORE}"]`,
      file,
    },
  ];
};

/** The facts of the process the step reads; tests set others. */
export interface PracticesOptions {
  /** The ReqSeq version, pinned in the workspace file of the folder when it has the form x.y.z (SR-255 AK1). */
  readonly reqseqVersion: string;
  /** `process.platform`, for the way the folder is renamed into place (`openStagedFolder`). */
  readonly platform?: NodeJS.Platform;
}

/**
 * Writes the folder `reqseq-practices` for the new workspace in `root` (AK1), or says why not (AK4), then checks the
 * workspace file in the Git root above (AK6). Paths in the result are relative to the real path of the workspace
 * folder, as the skill files' are.
 */
export const writePractices = async (
  localPaths: LocalPaths,
  root: string,
  options: PracticesOptions,
): Promise<PracticesResult> => {
  const real = await fs.realpath(root);
  const gitRoot = await gitRootOf(real);
  if (gitRoot === undefined) {
    // The warning names the workspace folder as its place (AK4).
    return notWritten(
      ".",
      `the workspace folder lies in no Git repository, and ReqSeq writes the folder ${PRACTICES_FOLDER} only in the root of one`,
    );
  }
  const place = path.join(gitRoot, PRACTICES_FOLDER);
  const folder = shown(real, place);
  const refused = await checkAccess(localPaths, gitRoot, place);
  if (refused !== undefined) {
    return notWritten(folder, refused);
  }
  if (await liesInFolder(gitRoot, path.relative(gitRoot, real), place)) {
    return notWritten(folder, "the workspace folder is this folder or lies in it");
  }
  const taken = "something named reqseq-practices is already there, and ReqSeq replaces nothing there";
  if (await exists(place)) {
    return notWritten(folder, taken);
  }
  let staging: StagedFolder | undefined;
  let written: readonly string[];
  try {
    await refuseGitAt(gitRoot, PRACTICES_FOLDER);
    staging = await openStagedFolder(gitRoot, PRACTICES_FOLDER, options.platform);
    written = await writeAll(staging, options.reqseqVersion);
    await staging.publish();
  } catch (error) {
    const left = (await staging?.discard()) ?? [];
    // Something that appeared at the place meanwhile is named as such, not by the error of the rename.
    const reason = !left.includes(PRACTICES_FOLDER) && (await exists(place)) ? taken : failureOf(error);
    const behind =
      left.length === 0
        ? ""
        : `; ReqSeq left ${left.map((name) => shown(real, path.join(gitRoot, name))).join(" and ")} behind: remove it, as a workspace there may read it as elements`;
    return notWritten(folder, `${reason}${behind}`);
  }
  // The folder is written: the check of the workspace file above is no part of the write (AK6).
  return {
    files: written.map((file) => `${folder}/${file}`),
    path: folder,
    problems: await rootWorkspaceFile(real, gitRoot, folder),
  };
};
