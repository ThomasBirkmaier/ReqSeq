// The places of the client scenarios (SR-265, scenarios/tool/*Clients.ts): Claude Desktop's folder, the folders and
// files of Claude Code and Codex CLI, the fakes of their commands and the file of decisions, all outside the copy, in
// the folders the test process names (the setup file and cross-access.test.ts put them into temporary folders).
// Each scenario prepares them before every access, so every access starts from the same state.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLIENT_ENTRIES_FILE, recentWorkspacesFolder } from "@reqseq/core";
import type { FakeBehaviour } from "@reqseq/testkit";
import { TEST_BIN, fakeClientCommand } from "@reqseq/testkit";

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

/** The home folder of the process, where Claude Code keeps its folder and file. */
const home = (): string => String(process.env[process.platform === "win32" ? "USERPROFILE" : "HOME"]);

export const claudeCodeFile = (): string => path.join(home(), ".claude.json");

export const codexFile = (): string => path.join(String(process.env["CODEX_HOME"]), "config.toml");

/** The folder of the fakes: the first of the search path, which the setup file puts below the temporary folder. */
const testBin = async (): Promise<string> => {
  const key = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const first = String(process.env[key]).split(path.delimiter)[0] ?? "";
  if (path.basename(first) !== TEST_BIN) {
    throw new Error(`${first} is not the folder of the fakes; run the test with its setup file`);
  }
  return temporary(first);
};

/**
 * Claude Code and Codex CLI found, with `claude` and `codex` as fakes of `behaviour`, their files with `files` (none
 * when undefined), no decisions and no Claude Desktop.
 */
export const commandClientsWith = async (
  files: { readonly claudeCode?: string; readonly codex?: string },
  behaviour: { readonly add?: FakeBehaviour; readonly remove?: FakeBehaviour } = {},
): Promise<void> => {
  // Every place is checked before anything is removed.
  const places = await Promise.all(
    [
      path.join(home(), ".claude"),
      claudeCodeFile(),
      path.resolve(String(process.env["CODEX_HOME"])),
      desktopFolder(),
      await testBin(),
    ].map(temporary),
  );
  for (const place of places) {
    await fs.rm(place, { recursive: true, force: true });
  }
  await fs.rm(decisionsFile(), { force: true });
  const [claude, , codex, , bin] = places as [string, string, string, string, string];
  await fs.mkdir(claude, { recursive: true });
  await fs.mkdir(codex, { recursive: true });
  if (files.claudeCode !== undefined) {
    await fs.writeFile(claudeCodeFile(), files.claudeCode);
  }
  if (files.codex !== undefined) {
    await fs.writeFile(codexFile(), files.codex);
  }
  fakeClientCommand(bin, "claude", behaviour);
  fakeClientCommand(bin, "codex", behaviour);
};

/** The text of a file, or "none". */
export const textOf = async (file: string): Promise<string> => fs.readFile(file, "utf8").catch(() => "none");
