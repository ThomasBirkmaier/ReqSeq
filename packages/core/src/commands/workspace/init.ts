// workspace.init (SR-014): create a workspace with the shipped standard model as its metamodel in
// a folder (created when only it is missing, #637), or with the metamodel its metamodel folder in the main repository
// holds already, which it takes as it is (AK1: `existingMetamodel`, its problems there and not in `problems`, so they
// keep the exit code), then open it once and return its problems (none for a new standard
// workspace; the warning that the evidence folder was not created comes first, SR-230 AK4; an own metamodel repository that is not there yet shows up here, SR-018), with the next steps
// (SR-226 AK2), without those the new workspace refuses while it is read-only (AK6). Unless `skill` is false, it also writes the skill files as `tool.guide` with `write` does,
// without `replace`, at each place of D-079 (SR-229 AK9, `writeSkillFiles`): each place written is listed among the files; an
// existing own file is left and not listed (SR-014 AK1); each place refused is one problem
// `workspace.skill-not-written` with the place and the reason, and the workspace stays created. An error that is
// no refusal (a bug) stops at its place and is one such problem without a place, with only its code. With `mcpJson`,
// it then writes `.mcp.json` with the entry of `workspace.connectAgent` for Claude Code, only where nothing is
// (SR-227 AK8, `writeMcpJson`): listed among the files, or one warning `workspace.mcp-json-not-written`. With
// `practices`, it writes the folder `reqseq-practices` at the Git root after the skill files (SR-270, `writePractices`):
// each file listed, or one warning `workspace.practices-not-written`; the workspace file leaves the folder out where
// `practicesIgnore` says, judged before it is written (AK3, AK5).
import fs from "node:fs/promises";
import path from "node:path";
import type { CommandOutput, LocalPaths } from "../../catalog.js";
import { defineCommand } from "../../catalog.js";
import type { CommandCatalog, Problem } from "../../generated/types.js";
import {
  STANDARD_MODEL_FILE,
  STANDARD_MODEL_TEXT,
  metamodelFileCount,
  metamodelState,
  runnableSteps,
} from "../../metamodel/index.js";
import { PINNED_VERSION_PATTERN, PRODUCT_VERSION } from "../../product.js";
import { contractsBundle } from "../../runtime/contracts.js";
import { Workspace } from "../../runtime/workspace.js";
import { createWorkspace, workspaceLayoutState } from "../../workspace/index.js";
import { counted, filesNote, problemsNote, sentence } from "../answer.js";
import { afterInitSteps } from "../../next-steps.js";
import { writeSkillFiles } from "../tool/guide/skill-file.js";
import { writeMcpJson } from "./init/mcp-json.js";
import { practicesIgnore, writePractices } from "./init/practices.js";

/** The catalog commands of this version, which the skill file `managing-requirements` names. */
const ENTRIES = (contractsBundle.catalog as CommandCatalog).commands;

/** The warning that a skill file was not written at a place, with its message and, when known, the place. */
const notWritten = (message: string, file: string | undefined): Problem => ({
  code: "workspace.skill-not-written",
  severity: "warning",
  message,
  ...(file === undefined ? {} : { file }),
});

/**
 * The skill files of the new workspace (SR-229 AK9), written without `replace` and leaving ReqSeq's own file of
 * another version in place (SR-014 AK1, SR-229 AK9): the places written, and one warning per place not written. The
 * workspace is complete here, so no failure of this step fails the call.
 */
const writeSkill = async (
  created: Workspace,
  localPaths: LocalPaths,
): Promise<{ readonly files: readonly string[]; readonly problems: readonly Problem[] }> => {
  const places = await writeSkillFiles(created, ENTRIES, { replace: false, keepOwn: true, localPaths }).catch(
    (error: unknown) => ({ failed: error }),
  );
  if ("failed" in places) {
    // Only the code: a message of the file system holds absolute paths (ADR-0009).
    const code = (places.failed as NodeJS.ErrnoException | undefined)?.code ?? "unknown";
    return {
      files: [],
      problems: [notWritten(`Not written: the skill files cannot be written (${code})`, undefined)],
    };
  }
  return {
    files: places.flatMap((place) =>
      "refused" in place || place.action === "unchanged" ? [] : [place.path],
    ),
    problems: places.flatMap((place) =>
      "refused" in place ? [notWritten(place.refused.message, place.path)] : [],
    ),
  };
};

/** The note on a metamodel taken as it is (SR-014 AK1), with its number of files and of problems; "" without one. */
const existingNote = (existing: CommandOutput<"workspace.init">["existingMetamodel"]): string =>
  existing === undefined
    ? ""
    : `took the existing metamodel of ${counted(existing.files, "file")}${
        existing.problems.length === 0 ? "" : ` with ${counted(existing.problems.length, "problem")}`
      }`;

/**
 * The note that the new workspace file names no pinned ReqSeq version, as the ReqSeq version does not have the form
 * x.y.z (SR-255 AK1, `createWorkspace` writes it otherwise); "" when it does or nothing was created.
 */
const unpinnedNote = (created: boolean, practices: boolean): string =>
  !created || PINNED_VERSION_PATTERN.test(PRODUCT_VERSION)
    ? ""
    : `wrote no pinned ReqSeq version${practices ? " into either workspace file" : ""}, as the ReqSeq version ${PRODUCT_VERSION} does not have the form x.y.z`;

/** The sentence after the practices were written (SR-270 AK1, SR-257 AK3); "" without them. */
const practicesNote = (practices: CommandOutput<"workspace.init">["practices"]): string =>
  practices === undefined
    ? ""
    : ` Taking the practices in ${practices.path} into the Git repository is a change of its own.`;

/** The systems of an entry of `.mcp.json` by name, as `workspace.connectAgent` titles them (SR-227 AK7). */
const SYSTEMS = { "macos-linux": "macOS and Linux", windows: "Windows" } as const;

/** The note on the written `.mcp.json` and the systems it holds for (SR-227 AK8); "" without one. */
const mcpJsonNote = (mcpJson: CommandOutput<"workspace.init">["mcpJson"]): string =>
  mcpJson?.written === undefined ? "" : `wrote ${mcpJson.path} for ${SYSTEMS[mcpJson.written]}`;

/** The path with links resolved, so two spellings of one folder compare equal; the path itself when it does not exist. */
const realPath = async (folder: string): Promise<string> => fs.realpath(folder).catch(() => folder);

export default defineCommand({
  name: "workspace.init",
  answer: (output, input) =>
    sentence(
      output.files.length === 0 ? `Created no workspace ${input.name}` : `Created workspace ${input.name}`,
      existingNote(output.existingMetamodel),
      unpinnedNote(output.files.length > 0, output.practices !== undefined),
      mcpJsonNote(output.mcpJson),
      filesNote(output.files),
      problemsNote(output.problems),
    ) + practicesNote(output.practices),
  run: async (ctx, input): Promise<CommandOutput<"workspace.init">> => {
    // `localPath`: the CLI passes it absolute, API and MCP relative to the workspace root.
    const root = path.resolve(ctx.workspace.root, input.path);
    const { files, problems, existingMetamodelFiles } = await createWorkspace(root, {
      name: input.name,
      metamodel: input.metamodel,
      metamodelFile: { name: STANDARD_MODEL_FILE, text: STANDARD_MODEL_TEXT },
      existingMetamodelFiles: metamodelFileCount,
      // Pinned as `reqseq-version` when it has the form x.y.z (SR-255 AK1).
      reqseqVersion: PRODUCT_VERSION,
      ignore: await practicesIgnore(root, input.practices),
    });
    const own = (await realPath(root)) === (await realPath(ctx.workspace.root));
    if (own) {
      // Later calls on the same Workspace object (API, MCP, app) see the new workspace file.
      await ctx.workspace.reset(workspaceLayoutState);
    }
    const created = new Workspace(root);
    try {
      const layout = await created.get(workspaceLayoutState);
      const metamodel = await created.get(metamodelState);
      const skill = input.skill ? await writeSkill(created, ctx.localPaths) : { files: [], problems: [] };
      const practices = input.practices
        ? await writePractices(ctx.localPaths, root, { reqseqVersion: PRODUCT_VERSION })
        : { files: [], problems: [] };
      const mcpJson = input.mcpJson ? await writeMcpJson(ctx, created, layout.name) : undefined;
      return {
        files: [
          ...files,
          ...skill.files,
          ...practices.files,
          ...(mcpJson?.file === undefined ? [] : [mcpJson.file]),
        ],
        // An existing metamodel keeps its problems apart (SR-014 AK1).
        ...(existingMetamodelFiles === undefined
          ? {}
          : { existingMetamodel: { files: existingMetamodelFiles, problems: [...metamodel.problems] } }),
        // The next steps run in the new workspace (SR-226 AK2), named by its absolute path; while it is
        // read-only (an own metamodel that is not there yet or a faulty one), without those it refuses then (AK6).
        next: await runnableSteps(created, afterInitSteps(root)),
        problems: [
          ...problems,
          ...layout.problems,
          ...(existingMetamodelFiles === undefined ? metamodel.problems : []),
          ...skill.problems,
          ...practices.problems,
          ...(mcpJson?.problems ?? []),
        ],
        ...(practices.path === undefined ? {} : { practices: { path: practices.path } }),
        ...(mcpJson === undefined ? {} : { mcpJson: mcpJson.output }),
      };
    } finally {
      await created.close();
    }
  },
});
