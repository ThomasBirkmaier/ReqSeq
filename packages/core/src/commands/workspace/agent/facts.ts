// The facts of this system that the setup of an AI agent is made from (agent-setup.ts, SR-227), gathered once for
// `workspace.connectAgent` (AK2, AK3, AK7) and for the `.mcp.json` of `workspace.init` (AK8): the installation that
// runs the command with its real paths, whether the delivery's launcher exists, the home folder and the variables
// that move configuration folders, and the folder of `.mcp.json` with the workspace relative to it (D-079). It only
// reads.
import { realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SetupFacts } from "../../../agent-setup.js";
import { deliveryLauncher } from "../../../agent-setup.js";
import { currentInstallation } from "../../../installation.js";
import { gitRootOf } from "../../../workspace/index.js";

/** The real path of a file; undefined when there is none. */
const realFile = async (file: string): Promise<string | undefined> => {
  try {
    const real = await realpath(file);
    return (await stat(real)).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
};

const exists = async (file: string | undefined): Promise<boolean> =>
  file !== undefined && (await realFile(file)) !== undefined;

/**
 * The folder of `.mcp.json` (AK7): the Git root the workspace folder lies in, else that folder, as D-079 finds
 * the folder of the skill files; and the workspace relative to it, with `/`, `.` for the folder itself.
 */
export const repositoryOf = async (root: string): Promise<{ folder: string; workspace: string }> => {
  const real = await realpath(root);
  const folder = (await gitRootOf(real)) ?? real;
  const relative = path.relative(folder, real).split(path.sep).join("/");
  return { folder, workspace: relative === "" ? "." : relative };
};

/**
 * The facts for the workspace at `root`, whose name `nameOf` reads only once the installation is found; undefined
 * when the command line of this installation (its `bin.js`) is missing, so no client could start it.
 */
export const setupFactsOf = async (
  root: string,
  nameOf: () => Promise<string>,
): Promise<SetupFacts | undefined> => {
  const given = currentInstallation();
  const entry = given === undefined ? undefined : await realFile(given.entry);
  if (given === undefined || entry === undefined) {
    return undefined;
  }
  // Real paths, so that a delivery reached through a link or another spelling of its folder is found.
  const installation = { ...given, entry, runtime: (await realFile(given.runtime)) ?? given.runtime };
  const workspaceName = await nameOf();
  return {
    installation,
    platform: process.platform,
    launcherExists: await exists(deliveryLauncher(installation, process.platform)),
    home: os.homedir(),
    env: { APPDATA: process.env["APPDATA"], XDG_CONFIG_HOME: process.env["XDG_CONFIG_HOME"] },
    workspace: root,
    workspaceName,
    repository: await repositoryOf(root),
  };
};
