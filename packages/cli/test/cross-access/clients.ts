// The places of the client scenarios (SR-265, scenarios/tool/*Clients.ts): Claude Desktop's folder and the file of
// decisions, both outside the copy, in the folders the test process names (the setup file and cross-access.test.ts
// put them into temporary folders). Each scenario prepares them before every access, so every access starts from
// the same state.
import fs from "node:fs/promises";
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

/** Claude Desktop with `text` as its file (none when undefined), no backup, no decisions, no Codex CLI folder. */
export const clientsWith = async (text: string | undefined): Promise<void> => {
  await fs.rm(desktopFolder(), { recursive: true, force: true });
  await fs.mkdir(desktopFolder(), { recursive: true });
  if (text !== undefined) {
    await fs.writeFile(desktopFile(), text);
  }
  await fs.rm(decisionsFile(), { force: true });
  const codex = process.env["CODEX_HOME"];
  if (codex === undefined || !path.isAbsolute(codex)) {
    throw new Error("CODEX_HOME is not set by the setup file");
  }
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
