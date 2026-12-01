// workspace.status (SR-004, SR-011, SR-018; SR-006 extends it): the repositories of the workspace,
// which are available and writable, where the metamodel lies, whether it is valid and whether the
// workspace is read-only. An available repository also gives its absolute folder (`absolutePath`, #1793),
// since a configured path such as `.` does not tell which copy is open. `variantIndependent` shows the mark of the workspace file (SR-173).
// `evidence` lists the evidence locations of the workspace file with whether the evidence walk reads
// each (#625); `workspace.check` says why not. The finding about the pinned ReqSeq version and its step "Pin ReqSeq
// version" come as in a full `workspace.check` (SR-255 AK2, AK3, `workspace/pinned-version.ts`). Its `folder` is in the form evidence.record takes (refused while the repository is not on this machine).
import type { CommandOutput, Problem } from "../../catalog.js";
import { defineCommand } from "../../catalog.js";
import { metamodelState, workspaceAccess } from "../../metamodel/index.js";
import { evidenceFolder, isReadEvidenceLocation } from "../../evidence/index.js";
import { repositoryCommit, watcherProblems } from "../../model/index.js";
import type { RepositoryLocation, WorkspaceLayout } from "../../workspace/index.js";
import { PRODUCT_VERSION } from "../../product.js";
import { isWritableFolder, pinnedVersionFinding, workspaceLayoutState } from "../../workspace/index.js";
import { counted, problemsNote, sentence } from "../answer.js";

type RepositoryStatus = CommandOutput<"workspace.status">["repositories"][number];

interface Checked {
  readonly status: RepositoryStatus;
  readonly problem?: Problem;
}

/**
 * The commit (`repositoryCommit`) and whether the folder is writable are read on every call, not
 * kept: both change while the workspace is open. A read-only repository (SR-018 AK2) is shown,
 * nothing more: it does not make the workspace read-only, writes into it are refused by the files
 * block (`file.read-only`). `readOnly` is left out where it is unknown (Windows, see
 * `isWritableFolder`).
 */
const checkRepository = async (repository: RepositoryLocation): Promise<Checked> => {
  const marked = repository.variantIndependent ? { variantIndependent: true as const } : {};
  if (!repository.available) {
    return { status: { name: repository.name, available: false, path: repository.path, ...marked } };
  }
  const [{ commit, problem }, writable] = await Promise.all([
    repositoryCommit(repository),
    isWritableFolder(repository.folder),
  ]);
  return {
    status: {
      name: repository.name,
      available: true,
      path: repository.path,
      absolutePath: repository.folder,
      ...marked,
      ...(commit === undefined ? {} : { commit }),
      ...(writable === undefined ? {} : { readOnly: !writable }),
    },
    ...(problem === undefined ? {} : { problem }),
  };
};

/**
 * The `evidence` locations as written, each with whether the evidence walk reads it and its folder in the form
 * evidence.record takes (`evidenceFolder`, the same rule), which a location of an unlisted repository lacks.
 */
const evidenceLocations = (layout: WorkspaceLayout): Promise<CommandOutput<"workspace.status">["evidence"]> =>
  Promise.all(
    (layout.file.evidence ?? []).map(async (location) => {
      const folder = evidenceFolder(layout, location);
      return {
        repository: location.repository,
        path: location.path,
        available: await isReadEvidenceLocation(layout, location),
        ...(folder === undefined ? {} : { folder }),
      };
    }),
  );

export default defineCommand({
  name: "workspace.status",
  answer: (output) =>
    sentence(
      `Workspace ${output.name} has ${counted(output.repositories.length, "repository", "repositories")}, ${String(output.repositories.filter((r) => r.available).length)} available`,
      output.readOnly ? "it opens read-only" : "",
      problemsNote(output.problems),
    ),
  run: async (ctx): Promise<CommandOutput<"workspace.status">> => {
    const layout = await ctx.workspace.get(workspaceLayoutState);
    const metamodel = await ctx.workspace.get(metamodelState);
    const access = await workspaceAccess(ctx.workspace);
    const [checked, evidence] = await Promise.all([
      Promise.all(layout.repositories.map(checkRepository)),
      evidenceLocations(layout),
    ]);
    const pinned = pinnedVersionFinding(layout.file["reqseq-version"], PRODUCT_VERSION, false);
    return {
      name: layout.name,
      repositories: checked.map((c) => c.status),
      metamodel: { repository: metamodel.repository, path: metamodel.path, valid: metamodel.valid },
      evidence,
      // A missing or faulty metamodel opens the workspace read-only (SR-011 AK3); a read-only
      // repository, also the metamodel's, does not (SR-018 AK2).
      readOnly: access.readOnly,
      problems: [
        ...layout.problems,
        ...metamodel.problems,
        ...(pinned === undefined ? [] : [pinned.problem]),
        ...checked.flatMap((c) => (c.problem === undefined ? [] : [c.problem])),
        // Folders a running watcher cannot watch (SR-007): their changes need a restart.
        ...watcherProblems(ctx.workspace),
      ],
      ...(pinned?.next === undefined ? {} : { next: [pinned.next] }),
    };
  },
});
