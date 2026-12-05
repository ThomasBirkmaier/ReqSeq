// The places of the client scenarios (SR-265, scenarios/tool/*Clients.ts): Claude Desktop's folder and the file of
// decisions, both outside the copy, in the folders the test process names (the setup file and cross-access.test.ts
// put them into temporary folders). Each scenario prepares them before every access, so every access starts from
// the same state.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLIENT_ENTRIES_FILE, recentWorkspacesFolder } from "@reqseq/core";

/** Claude Desktop's folder on this computer, from the environment of the process. */
export const desktopFolder = (): string => {
  const env = process.env;
  if (process.platform === "darwin") {
    return path.join(String(env["HOME"]), "Library", "Application Support", "Claude");
  }
  return path.join(String(process.platform === "win32" ? env["APPDATA"] : env["XDG_CONFIG_HOME"]), "Claude");
};

export const desktopFile = (): string => path.join(desktopFolder(), "claude_desktop_config.json");

export const decisionsFile = (): string => path.join(recentWorkspacesFolder(), CLIENT_ENTRIES_FILE);

/** Fails unless `place` lies below the temporary folder of the OS, so no real place of the user is ever removed. */
const temporary = async (place: string): Promise<string> => {
  const temp = os.tmpdir();
  // The temporary folder as named and as its real path (macOS names /var/folders, which is /private/var/folders).
  for (const root of [temp, await fs.realpath(temp)]) {
    const below = path.relative(root, place);
    if (below !== "" && !below.startsWith("..") && !path.isAbsolute(below)) {
      return place;
    }
  }
  throw new Error(`${place} is not below the temporary folder; run the test with its setup file`);
};

/** Claude Desktop with `text` as its file (none when undefined), no backup, no decisions, no Codex CLI folder. */
export const clientsWith = async (text: string | undefined): Promise<void> => {
  // Both places are checked before anything is removed.
  const desktop = await temporary(desktopFolder());
  const codex = await temporary(path.resolve(String(process.env["CODEX_HOME"])));
  await fs.rm(desktop, { recursive: true, force: true });
  await fs.mkdir(desktop, { recursive: true });
  if (text !== undefined) {
    await fs.writeFile(desktopFile(), text);
  }
  await fs.rm(decisionsFile(), { force: true });
  await fs.rm(codex, { recursive: true, force: true });
};

/** The text of Claude Desktop's file, or "none". */
export const desktopText = async (): Promise<string> =>
  fs.readFile(desktopFile(), "utf8").catch(() => "none");

/** The remembered decision of each client, or "none" without a file. */
export const decisionsOf = async (): Promise<Record<string, string> | "none"> => {
  const text = await fs.readFile(decisionsFile(), "utf8").catch(() => undefined);
  if (text === undefined) {
    return "none";
  }
  const { clients } = JSON.parse(text) as { clients: Record<string, { decision: string }> };
  return Object.fromEntries(Object.entries(clients).map(([client, { decision }]) => [client, decision]));
};
