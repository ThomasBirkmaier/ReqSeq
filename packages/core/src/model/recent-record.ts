// `workspace.markOpened` (SR-250) records the workspace of the call in the list of recent workspaces
// (SR-131, `workspace/recent.ts`), and `workspace.forget` (SR-256) takes entries off it. Both refuse to
// write when the list would lie inside a repository of that workspace (`XDG_CACHE_HOME` or
// `LOCALAPPDATA` pointed into a checkout): ReqSeq never writes into a working tree (ADR-0008, D-036), the
// same rule as for the cache folder of a copy (`usableCacheFolder`).
import type { CommandErrorCode } from "../catalog.js";
import { CommandError } from "../catalog.js";
import type { Workspace } from "../runtime/workspace.js";
import { workspaceLayoutState } from "../workspace/index.js";
import type {
  ForgetOptions,
  ForgetRefusal,
  ForgetRequest,
  ForgetResult,
  MarkRefusal,
  RecentWorkspace,
  RememberOptions,
} from "../workspace/recent.js";
import { forgetWorkspaces, markWorkspace, recentWorkspacesFolder } from "../workspace/recent.js";
import { insideRepository } from "./model-cache.js";

/**
 * The code and the reason of each refusal of `markWorkspace` and `forgetWorkspaces`; the error keeps the
 * Node error as `cause` (inside the process), and the message names no absolute path (ADR-0009).
 */
const REFUSALS: Readonly<
  Record<MarkRefusal | ForgetRefusal, readonly [code: CommandErrorCode, text: string]>
> = {
  "root-not-held": [
    "file.read-only",
    "the list of recent workspaces cannot hold the root of this workspace: it is not absolute, or longer than 4096 characters with links resolved",
  ],
  locked: [
    "file.changed-on-disk",
    "another process is writing the list of recent workspaces; run the command again",
  ],
  unreadable: [
    "file.faulty",
    "the list of recent workspaces cannot be read, or it is no list of ReqSeq; move the file recent-workspaces.json in the folder reqseq of the OS cache folder away",
  ],
  unwritable: [
    "file.read-only",
    "the list of recent workspaces cannot be written; check the permissions of the folder reqseq in the OS cache folder",
  ],
  "inside-repository": [
    "file.read-only",
    "the list of recent workspaces would lie inside a repository of this workspace, and ReqSeq never writes into a working tree; point XDG_CACHE_HOME or LOCALAPPDATA elsewhere",
  ],
};

/** The error of `refused`, its message starting with what was not done (`Not marked`). */
const refusalOf = (refused: MarkRefusal | ForgetRefusal, done: string, cause?: unknown): CommandError => {
  const [code, text] = REFUSALS[refused];
  return new CommandError(code, `${done}: ${text}`, { reason: refused }, { cause });
};

/** Whether the list may be written for `workspace`: not inside one of its repositories (D-036). */
const listWritableFor = async (
  workspace: Workspace,
  options: RememberOptions | ForgetOptions,
): Promise<boolean> => {
  const layout = await workspace.get(workspaceLayoutState);
  return !insideRepository(recentWorkspacesFolder(options.environment), layout);
};

/**
 * Puts the root of `workspace` first in the list of recent workspaces, strictly (`markWorkspace`,
 * SR-250): resolves the new entry, or rejects with a `CommandError` and leaves the list as it was, also
 * when the folder of the list lies inside a repository of the workspace (`file.read-only`, D-036).
 */
export async function markOpenedWorkspace(
  workspace: Workspace,
  options: RememberOptions = {},
): Promise<RecentWorkspace> {
  if (!(await listWritableFor(workspace, options))) {
    throw refusalOf("inside-repository", "Not marked");
  }
  const outcome = await markWorkspace(workspace.root, options);
  if ("marked" in outcome) {
    return outcome.marked;
  }
  throw refusalOf(outcome.refused, "Not marked", outcome.cause);
}

/**
 * Takes entries off the list of recent workspaces (`forgetWorkspaces`, SR-256): resolves what was taken
 * off, or rejects with a `CommandError` and leaves the list as it was. It refuses to write the list inside
 * a repository of `workspace` (`file.read-only`, D-036); a call without a workspace (no
 * `reqseq-workspace.yaml` at its root, or one that cannot be read) has no repository to keep out of.
 */
export async function forgetRecentWorkspaces(
  workspace: Workspace,
  request: ForgetRequest,
  options: ForgetOptions = {},
): Promise<ForgetResult> {
  const outcome = await forgetWorkspaces(request, {
    ...options,
    // No workspace file, or one that cannot be read: no repository is known to keep the list out of, and the
    // command runs without a workspace (SR-256 AK1).
    writable: () => listWritableFor(workspace, options).catch(() => true),
  });
  if ("forgot" in outcome) {
    return outcome.forgot;
  }
  throw refusalOf(outcome.refused, "Nothing taken off", outcome.cause);
}

/**
 * Whether a file of the user in `folder` may be written for a call on `workspace`: not inside one of its
 * repositories (D-036, ADR-0008). A call without a workspace (no `reqseq-workspace.yaml` at its root) has no
 * repository to keep out of (SR-265 AK14); a workspace whose repositories cannot be told counts as holding it.
 */
export async function outsideRepositoriesOf(workspace: Workspace, folder: string): Promise<boolean> {
  try {
    const layout = await workspace.get(workspaceLayoutState);
    return !insideRepository(folder, layout);
  } catch (error) {
    return error instanceof CommandError && error.code === "workspace.not-found";
  }
}
