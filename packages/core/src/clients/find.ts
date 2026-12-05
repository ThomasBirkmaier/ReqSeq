// Finding the clients of SR-265 and their commands: whether the folder of each client exists (AK1), the file its
// entry is read from (AK2), and where the command `claude` or `codex` lies (AK3). Only `stat` calls, each bounded
// (`bounded`); no program is started and nothing is created or changed.
import { configFile } from "../agent-setup.js";
import type { ClientSystem } from "./system.js";
import { isNetworkPlace } from "../workspace/path-text.js";
import { bounded, envValue, pathsOf } from "./system.js";

/** The clients of SR-265, in the order the output names them. */
export const CLIENT_NAMES = ["claude-desktop", "claude-code", "codex-cli"] as const;

export type ClientName = (typeof CLIENT_NAMES)[number];

/** The name of each client for people. */
export const CLIENT_TITLES: Readonly<Record<ClientName, string>> = {
  "claude-desktop": "Claude Desktop",
  "claude-code": "Claude Code",
  "codex-cli": "Codex CLI",
};

/** The command of the clients configured through it (AK3). */
export const CLIENT_COMMANDS: Readonly<Record<"claude-code" | "codex-cli", "claude" | "codex">> = {
  "claude-code": "claude",
  "codex-cli": "codex",
};

/** Where a client was looked for: its folder, whether it is there, and the file of its entry (AK1, AK2). */
export interface ClientPlace {
  readonly client: ClientName;
  /** The folder looked at; left out when there is none to look at (`CODEX_HOME` not absolute). */
  readonly folder?: string;
  readonly found: boolean;
  /** Why the client counts as not found. */
  readonly reason?: string;
  /** The file the entry is read from (AK2). */
  readonly file: string;
}

/** The folder of a client (AK1), or why there is none to look at. */
const folderOf = (
  client: ClientName,
  system: ClientSystem,
): { readonly folder: string } | { readonly reason: string } => {
  const p = pathsOf(system);
  if (client === "claude-desktop") {
    const env = {
      APPDATA: envValue(system, "APPDATA"),
      XDG_CONFIG_HOME: envValue(system, "XDG_CONFIG_HOME"),
    };
    return {
      folder: p.dirname(configFile("claude-desktop", { platform: system.platform, home: system.home, env })),
    };
  }
  if (client === "claude-code") {
    return { folder: p.join(system.home, ".claude") };
  }
  const codexHome = envValue(system, "CODEX_HOME");
  if (codexHome === undefined || codexHome === "") {
    return { folder: p.join(system.home, ".codex") };
  }
  return p.isAbsolute(codexHome)
    ? { folder: codexHome }
    : { reason: "CODEX_HOME does not name an absolute path, so ReqSeq does not look for Codex CLI" };
};

/** The file of a client's entry (AK2). */
const fileOf = (client: ClientName, folder: string | undefined, system: ClientSystem): string => {
  const p = pathsOf(system);
  if (client === "claude-code") {
    return p.join(system.home, ".claude.json");
  }
  const name = client === "claude-desktop" ? "claude_desktop_config.json" : "config.toml";
  // Without a folder (CODEX_HOME not absolute) the file is named where it would be relative to it.
  return folder === undefined ? name : p.join(folder, name);
};

/** Whether `folder` is a folder (links followed): true, false, or `"timeout"` without an answer in time. */
const isFolder = async (system: ClientSystem, folder: string): Promise<boolean | "timeout"> =>
  bounded(system, async () => {
    try {
      return (await system.files.stat(folder)).isDirectory();
    } catch {
      return false;
    }
  });

/** Where `client` is looked for, and whether it is found (AK1). */
export const findClient = async (client: ClientName, system: ClientSystem): Promise<ClientPlace> => {
  const place = folderOf(client, system);
  if ("reason" in place) {
    return { client, found: false, reason: place.reason, file: fileOf(client, undefined, system) };
  }
  const { folder } = place;
  const file = fileOf(client, folder, system);
  if (isNetworkPlace(system, folder)) {
    return {
      client,
      folder,
      found: false,
      reason: `The folder ${folder} lies on another computer (it starts with // or \\\\), so ReqSeq does not look at it`,
      file,
    };
  }
  const answer = await isFolder(system, folder);
  if (answer === "timeout") {
    return { client, folder, found: false, reason: `The folder ${folder} did not answer within 1 s`, file };
  }
  return answer
    ? { client, folder, found: true, file }
    : { client, folder, found: false, reason: `The folder ${folder} does not exist`, file };
};

/** Where every client is looked for (AK1), in the order of `clients`. */
export const findClients = (clients: readonly ClientName[], system: ClientSystem): Promise<ClientPlace[]> =>
  Promise.all(clients.map((client) => findClient(client, system)));

/** The folders the command of a client is looked for in, in order (AK3); none on another computer (SR-078). */
export const commandFolders = (name: string, system: ClientSystem): readonly string[] =>
  allCommandFolders(name, system).filter((folder) => !isNetworkPlace(system, folder));

/** The folders of AK3, a folder on another computer included. */
const allCommandFolders = (name: string, system: ClientSystem): readonly string[] => {
  const p = pathsOf(system);
  const searchPath = (envValue(system, "PATH") ?? "")
    .split(p.delimiter)
    .filter((folder) => folder !== "" && p.isAbsolute(folder));
  if (system.platform === "win32") {
    const appData = envValue(system, "APPDATA");
    const roaming =
      appData !== undefined && p.isAbsolute(appData) ? appData : p.join(system.home, "AppData", "Roaming");
    return [...searchPath, p.join(system.home, ".local", "bin"), p.join(roaming, "npm")];
  }
  return [
    ...searchPath,
    p.join(system.home, ".local", "bin"),
    ...(name === "claude" ? [p.join(system.home, ".claude", "local")] : []),
    p.join(system.home, ".npm-global", "bin"),
    ...system.systemFolders,
  ];
};

/**
 * Where the command `name` lies (AK3): the first file, or link to a file, of that name in `commandFolders`, on
 * Windows within each folder with `.exe` first, then with `.cmd` (assumption of #2832); undefined when there is
 * none. The places are looked at one after the other, so the first one found wins without asking the rest; a place
 * without an answer within 1 s counts as none.
 */
export const findCommand = async (name: string, system: ClientSystem): Promise<string | undefined> => {
  const p = pathsOf(system);
  const names = system.platform === "win32" ? [`${name}.exe`, `${name}.cmd`] : [name];
  const candidates = commandFolders(name, system).flatMap((folder) =>
    names.map((file) => p.join(folder, file)),
  );
  for (const candidate of candidates) {
    const answer = await bounded(system, async () => {
      try {
        return (await system.files.stat(candidate)).isFile();
      } catch {
        return false;
      }
    });
    if (answer === true) {
      return candidate;
    }
  }
  return undefined;
};
