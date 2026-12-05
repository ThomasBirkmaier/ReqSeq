// The file `.mcp.json` that `workspace.init` writes on request (`mcpJson`, SR-227 AK8, SR-014 AK1, D-068): the
// entry of `workspace.connectAgent` for Claude Code (AK7, `mcpJsonOf`) for the system ReqSeq runs on, in the folder
// AK7 names, only when nothing is at that path, not even a link. In this order, nothing written before the last step:
// 1. AK7 gives no entry at all (the app runs translocated, AK4) or none for this system (a character `cmd` reads in
//    the relative path on Windows): no file;
// 2. the SR-142 check of the call, or, for the web UI, which may create a workspace anywhere (SR-248 AK4), that of
//    the new workspace (`LocalPaths.confinedTo`): outside the repositories, no file and nothing read there;
// 3. `lstat`: anything at the path (a file, a folder, a link, also a broken one) is left as it is;
// 4. the folder must not lie in Git (D-036), then `writeFileAtomic` creates the file, refusing one that appeared
//    meanwhile.
// Each case without a file is one warning `workspace.mcp-json-not-written` with the place and the reason, and the
// output names the AK7 entries; the workspace stays created. After a write, the output names the entries for the
// other systems and, when no folder of the process's PATH holds `reqseq` (`reqseq.cmd` on Windows), that the server
// does not start for this PATH, with the command of AK2. Entries of the PATH on a network share (`//`, `\\`, on
// Windows also `/\` and `\/`) are not looked at (SR-078).
import fs from "node:fs/promises";
import path from "node:path";
import type { CommandContext, CommandOutput, LocalPaths } from "../../../catalog.js";
import { CommandError } from "../../../catalog.js";
import type { Problem } from "../../../generated/types.js";
import type { McpJson, McpJsonEntry, SetupFacts } from "../../../agent-setup.js";
import { claudeCodeCommand, mcpJsonOf, refusalOf, serverOf } from "../../../agent-setup.js";
import { writeFileAtomic } from "../../../files/index.js";
import type { Workspace } from "../../../runtime/workspace.js";
import { refuseGitAt } from "../../../workspace/index.js";
import { isNetworkPlace } from "../../../workspace/path-text.js";
import { repositoryOf, setupFactsOf } from "../agent/facts.js";

/** The name of the file (AK7). */
const MCP_JSON = ".mcp.json";

type McpJsonOutput = NonNullable<CommandOutput<"workspace.init">["mcpJson"]>;

/** What the step gives `workspace.init`: the file written, if any, the output and the warnings. */
export interface McpJsonResult {
  readonly file?: string;
  readonly output: McpJsonOutput;
  readonly problems: readonly Problem[];
}

/** The system ReqSeq runs on, as AK7 names the forms of the entry. */
const systemsOf = (platform: string): McpJsonEntry["systems"] =>
  platform === "win32" ? "windows" : "macos-linux";

/** The name of the launcher of a delivery on the PATH (ADR-0020): `reqseq`, on Windows `reqseq.cmd`. */
const launcherName = (platform: string): string => (platform === "win32" ? "reqseq.cmd" : "reqseq");

/**
 * Whether a folder of `pathVariable` holds a file, or a link to a file, named `reqseq` (`reqseq.cmd` on Windows),
 * by `isFile`, which follows links. An entry that starts with `//` or `\\`, on Windows with any two of `/` and `\`,
 * names a network share and is not looked at (SR-078); an empty one is skipped.
 */
export const launcherOnPath = async (
  pathVariable: string | undefined,
  platform: string,
  isFile: (file: string) => Promise<boolean>,
): Promise<boolean> => {
  const p = platform === "win32" ? path.win32 : path.posix;
  for (const raw of (pathVariable ?? "").split(p.delimiter)) {
    // Windows allows an entry in double quotes.
    const folder = platform === "win32" ? raw.replaceAll('"', "") : raw;
    if (folder === "" || isNetworkPlace({ platform }, folder)) {
      continue;
    }
    if (await isFile(p.join(folder, launcherName(platform)))) {
      return true;
    }
  }
  return false;
};

/** Whether `file` is a file, following links. */
const isFileOnDisk = async (file: string): Promise<boolean> =>
  fs.stat(file).then(
    (stat) => stat.isFile(),
    () => false,
  );

const notWritten = (file: string, reason: string): Problem => ({
  code: "workspace.mcp-json-not-written",
  severity: "warning",
  message: `Not written: ${file}: ${reason}`,
  file,
});

/** The entries of AK7 the output names, as plain objects. */
const entriesOf = (entries: readonly McpJsonEntry[]): McpJsonOutput["entries"] =>
  entries.map((entry) => ({ ...entry }));

/** The sentence that the server of the file does not start for this PATH, with the command of AK2. */
const notOnPathNote = (facts: SetupFacts | undefined, platform: string): string => {
  // Without the command line of this installation there is no command with its paths (`setupFactsOf`).
  const command =
    facts === undefined ? "reqseq workspace connect-agent --client claude-code" : claudeCodeCommand(facts);
  const shell = platform === "win32" ? "PowerShell" : "a terminal";
  return `No folder of the PATH of this process holds ${launcherName(platform)}, so the server of ${MCP_JSON} does not start for this PATH; to connect Claude Code on this machine, run this in ${shell}: ${command}`;
};

/** The reason of a write that failed: a refusal's message, else only the code, as it may hold absolute paths (ADR-0009). */
const failureOf = (error: unknown): string =>
  `it cannot be written: ${
    error instanceof CommandError
      ? error.message.replace(/^Not written: /, "")
      : ((error as NodeJS.ErrnoException | undefined)?.code ?? "unknown")
  }`;

/** The facts of the process the step reads; tests set others, so every system is tested on any. */
export interface McpJsonSystem {
  /** `process.platform`. */
  readonly platform: string;
  /** The PATH of the process. */
  readonly pathVariable: string | undefined;
  /** Whether a file is there, following links. */
  readonly isFile: (file: string) => Promise<boolean>;
}

/**
 * Writes `.mcp.json` for the new workspace `created` (AK8), or says why not. Its path in the output, `file` and the
 * warning is relative to the real path of the workspace folder, as the skill file's is.
 */
export const writeMcpJson = async (
  ctx: Pick<CommandContext, "localPaths">,
  created: Workspace,
  workspaceName: string,
  system: McpJsonSystem = {
    platform: process.platform,
    pathVariable: process.env["PATH"],
    isFile: isFileOnDisk,
  },
): Promise<McpJsonResult> => {
  const { platform } = system;
  const real = await fs.realpath(created.root);
  const found = await setupFactsOf(real, () => Promise.resolve(workspaceName));
  const facts = found === undefined ? undefined : { ...found, platform };
  const repository = facts?.repository ?? (await repositoryOf(real));
  const absolute = path.join(repository.folder, MCP_JSON);
  const file = path.relative(real, absolute).split(path.sep).join("/");
  // AK4: no entry at all while the app runs from a place macOS gave it for this start; for Claude Code, this is the
  // only refusal there is.
  const refusal = facts === undefined ? undefined : refusalOf("claude-code", facts, serverOf(facts));
  if (refusal !== undefined) {
    return { output: { path: file, entries: [] }, problems: [notWritten(file, refusal.message)] };
  }
  const entry: McpJson = mcpJsonOf({ repository });
  const missing = { ...(entry.windowsMissing === undefined ? {} : { windowsMissing: entry.windowsMissing }) };
  const unwritten = (reason: string): McpJsonResult => ({
    output: { path: file, entries: entriesOf(entry.entries), ...missing },
    problems: [notWritten(file, reason)],
  });
  const systems = systemsOf(platform);
  const own = entry.entries.find((candidate) => candidate.systems === systems);
  if (own === undefined) {
    // Only the form for Windows is ever left out, and then with its reason (AK7).
    return unwritten(String(entry.windowsMissing));
  }
  const refused = await checkAccess(ctx.localPaths, created, absolute);
  if (refused !== undefined) {
    return unwritten(refused);
  }
  // Any other failure to look leaves the path to the write, which refuses what is there and reports what fails.
  const there = await fs.lstat(absolute).then(
    () => true,
    () => false,
  );
  if (there) {
    return unwritten("something is already at this path, and ReqSeq changes no existing file there");
  }
  try {
    await refuseGitAt(repository.folder, MCP_JSON);
    await writeFileAtomic(repository.folder, MCP_JSON, `${own.text}\n`, null);
  } catch (error) {
    return unwritten(failureOf(error));
  }
  const onPath = await launcherOnPath(system.pathVariable, platform, system.isFile);
  return {
    file,
    output: {
      path: file,
      written: systems,
      entries: entriesOf(entry.entries.filter((candidate) => candidate !== own)),
      ...missing,
      ...(onPath ? {} : { pathNote: notOnPathNote(facts, platform) }),
    },
    problems: [],
  };
};

/**
 * The SR-142 check of the file: the rule of the call, or, where the call may create a workspace outside the
 * repositories it is confined to (the web UI), that of the new workspace. The reason of a refusal, or undefined.
 */
const checkAccess = async (
  localPaths: LocalPaths,
  created: Workspace,
  absolute: string,
): Promise<string | undefined> => {
  const rule = localPaths.confinedTo?.(created) ?? localPaths;
  try {
    await rule.check([{ field: MCP_JSON, path: absolute }]);
    return undefined;
  } catch (error) {
    if (!(error instanceof CommandError)) {
      throw error;
    }
    const reason = (error.details as { reason?: unknown } | undefined)?.reason;
    return reason === "outside-repositories"
      ? "it lies outside the repositories of the workspace, and through the API, the MCP server and the web UI ReqSeq writes only inside them"
      : "its place cannot be checked";
  }
};
