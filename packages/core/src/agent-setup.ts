// The setup of workspace.connectAgent (SR-227): how a client of an AI agent starts the MCP server of a
// workspace, as the program with its arguments (AK3), and as the command or JSON block the user pastes (AK2),
// written for the client from its documentation (named in the PR of #1888). Pure: the facts of the system come
// in as values, so every system can be tested on any system. The templates are data; a new client is a
// spec change (SR-227).
import path from "node:path";
import type { Installation } from "./installation.js";

export const CLIENTS = [
  { value: "claude-code", title: "Claude Code" },
  { value: "claude-desktop", title: "Claude Desktop" },
  { value: "cursor", title: "Cursor" },
  { value: "vscode", title: "VS Code" },
  { value: "codex-cli", title: "Codex CLI" },
  { value: "other", title: "Other" },
] as const;

export type Client = (typeof CLIENTS)[number]["value"];

/** The name of the server in the client's configuration. */
export const SERVER_NAME = "reqseq";

/** The launcher of a delivery on macOS and Linux (ADR-0020). */
const LAUNCHER = "reqseq";

/** What the setup is made from. */
export interface SetupFacts {
  readonly installation: Installation;
  /** `process.platform`. */
  readonly platform: string;
  /** Whether the launcher of a delivery exists at the place `deliveryLauncher` names. */
  readonly launcherExists: boolean;
  /** The home folder, and the environment variables that move the configuration folders. */
  readonly home: string;
  readonly env: { readonly APPDATA?: string | undefined; readonly XDG_CONFIG_HOME?: string | undefined };
  /** The absolute path and the name of the workspace. */
  readonly workspace: string;
  readonly workspaceName: string;
  /**
   * The folder of `.mcp.json` (AK7): the root of the Git repository the workspace folder lies in, else the
   * workspace folder (D-079, `gitRootOf`), absolute; and the workspace relative to it, with `/`, `.` for itself.
   */
  readonly repository: { readonly folder: string; readonly workspace: string };
}

export interface Server {
  readonly command: string;
  readonly args: readonly string[];
  /** Empty: the program of an installation needs no environment variable (AK3). */
  readonly env: Readonly<Record<string, string>>;
}

export interface Setup {
  readonly answer: string;
  readonly server: Server;
  readonly setup: {
    readonly form: "command" | "json";
    readonly shell?: "sh" | "powershell";
    readonly text: string;
    readonly file?: string;
  };
  readonly valid: string;
  /** What to mind when entering the setup. */
  readonly note: string;
  /** The steps after it, in order; only where there are any. */
  readonly steps?: readonly string[];
  /** The call that writes the skill files, for every client but Claude Desktop (AK2). */
  readonly skillFiles?: SkillFiles;
  /** The entry for `.mcp.json`, for Claude Code only (AK7). */
  readonly mcpJson?: McpJson;
}

/** The call that writes the skill files, and the sentence that says what it is for. */
export interface SkillFiles {
  readonly note: string;
  readonly command: string;
}

/** One form of the `.mcp.json` entry and the systems it is for (AK7). */
export interface McpJsonEntry {
  readonly systems: "macos-linux" | "windows";
  readonly title: "macOS and Linux" | "Windows";
  readonly text: string;
}

/** The entry for `.mcp.json` in `folder`, without absolute paths (AK7). */
export interface McpJson {
  readonly folder: string;
  readonly entries: readonly McpJsonEntry[];
  /** Why the form for Windows is left out; only then. */
  readonly windowsMissing?: string;
  readonly note: string;
}

/** Why no setup can be given: the error code and its message. */
export interface SetupRefusal {
  readonly code: "agent.app-translocated" | "agent.path-unsupported";
  readonly message: string;
}

const pathsOf = (platform: string): path.PlatformPath => (platform === "win32" ? path.win32 : path.posix);

/** Whether two paths are the same; Windows and macOS compare names without case. */
const sameFolder = (platform: string, a: string, b: string): boolean =>
  platform === "win32" || platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b;

/**
 * The folder of the delivery an installation belongs to (ADR-0020), the one a user moves: its runtime is
 * `<folder>/runtime/node` (`node.exe` on Windows) and its entry `<folder>/lib/dist/bin.js`.
 */
const deliveryOf = (installation: Installation, platform: string): string | undefined => {
  const p = pathsOf(platform);
  const folder = p.dirname(p.dirname(p.dirname(installation.entry)));
  const runtime = p.join(folder, "runtime", platform === "win32" ? "node.exe" : "node");
  const entry = p.join(folder, "lib", "dist", "bin.js");
  return sameFolder(platform, installation.runtime, runtime) &&
    sameFolder(platform, installation.entry, entry)
    ? folder
    : undefined;
};

/** Where the launcher of the delivery would be; undefined on Windows (its `.cmd` starts only through a shell) and outside a delivery. */
export const deliveryLauncher = (installation: Installation, platform: string): string | undefined => {
  const folder = platform === "win32" ? undefined : deliveryOf(installation, platform);
  return folder === undefined ? undefined : pathsOf(platform).join(folder, "bin", LAUNCHER);
};

/** The program, arguments and environment that run the command line of this installation with `words`. */
const invocationOf = (facts: SetupFacts, words: readonly string[]): Server => {
  const { installation, platform } = facts;
  const launcher = deliveryLauncher(installation, platform);
  if (launcher !== undefined && facts.launcherExists) {
    return { command: launcher, args: [...words], env: {} };
  }
  return { command: installation.runtime, args: [installation.entry, ...words], env: {} };
};

/** The program, arguments and environment that start the MCP server for the workspace (AK3). */
export const serverOf = (facts: SetupFacts): Server =>
  invocationOf(facts, ["mcp", "--workspace", facts.workspace]);

/** A token for a POSIX shell: as it is when it is plain, else in single quotes. */
export const quoteSh = (token: string): string =>
  /^[A-Za-z0-9_./:=@%+-]+$/.test(token) ? token : `'${token.replaceAll("'", `'\\''`)}'`;

/** A token for PowerShell in single quotes, which take everything literally but `'`. */
export const quotePowerShell = (token: string): string =>
  `'${token.replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&")}'`;

/**
 * An argument for a Windows program in double quotes, by the rules programs split their command line with:
 * backslashes before a quote are doubled, and a quote is escaped.
 */
export const quoteWindowsArgument = (token: string): string => {
  let out = '"';
  let backslashes = 0;
  for (const char of token) {
    if (char === "\\") {
      backslashes += 1;
      continue;
    }
    out += char === '"' ? `${"\\".repeat(backslashes * 2 + 1)}"` : `${"\\".repeat(backslashes)}${char}`;
    backslashes = 0;
  }
  return `${out}${"\\".repeat(backslashes * 2)}"`;
};

/** Characters `cmd.exe` interprets outside quotes; `code` is `code.cmd` on Windows, which reads its arguments twice. */
const CMD_SPECIAL = /[&^%<>|!"]/;

/** The arguments of the server that are no path and need no quotes. */
const LITERALS: ReadonlySet<string> = new Set(["mcp", "--workspace"]);

const TITLES: Readonly<Record<Client, string>> = Object.fromEntries(
  CLIENTS.map((entry) => [entry.value, entry.title]),
) as Record<Client, string>;

/** A folder from the environment when it is absolute, else the folder the client takes without it. */
const absoluteOr = (p: path.PlatformPath, value: string | undefined, fallback: string): string =>
  value !== undefined && p.isAbsolute(value) ? value : fallback;

/** The configuration file of the client on this system, for the clients configured by a file. */
const configFile = (client: "claude-desktop" | "cursor", facts: SetupFacts): string => {
  const p = pathsOf(facts.platform);
  if (client === "cursor") {
    return p.join(facts.home, ".cursor", "mcp.json");
  }
  const file = ["Claude", "claude_desktop_config.json"] as const;
  if (facts.platform === "darwin") {
    return p.join(facts.home, "Library", "Application Support", ...file);
  }
  if (facts.platform === "win32") {
    return p.join(absoluteOr(p, facts.env.APPDATA, p.join(facts.home, "AppData", "Roaming")), ...file);
  }
  return p.join(absoluteOr(p, facts.env.XDG_CONFIG_HOME, p.join(facts.home, ".config")), ...file);
};

const entryJson = (server: Server): Record<string, unknown> => ({
  command: server.command,
  args: server.args,
});

const mcpServersJson = (server: Server): string =>
  JSON.stringify({ mcpServers: { [SERVER_NAME]: entryJson(server) } }, null, 2);

/** The terminal command for a client configured by its own command line (AK2). */
const commandText = (
  client: "claude-code" | "vscode" | "codex-cli",
  server: Server,
  windows: boolean,
): string => {
  const quote = windows ? quotePowerShell : quoteSh;
  // A `.ps1` shim (npm installs of claude and codex) would take a bare `--` as the end of its own parameters.
  const separator = windows ? "'--'" : "--";
  const program = [server.command, ...server.args].map((token) =>
    LITERALS.has(token) ? token : quote(token),
  );
  if (client === "claude-code") {
    return ["claude mcp add", "--transport stdio", SERVER_NAME, separator, ...program].join(" ");
  }
  if (client === "codex-cli") {
    return ["codex mcp add", SERVER_NAME, separator, ...program].join(" ");
  }
  const json = JSON.stringify({ name: SERVER_NAME, type: "stdio", ...entryJson(server) });
  // `code` is `code.cmd` on Windows: `--%` hands the rest to it unchanged, in the quoting of the Windows rules.
  return windows ? `code --% --add-mcp ${quoteWindowsArgument(json)}` : `code --add-mcp ${quoteSh(json)}`;
};

const KEEP_ENTRIES = "Create the file if it is missing and keep the other entries under mcpServers.";

/** What to mind when entering the setup, and the steps after it in order, per client. */
const GUIDANCE: Readonly<Record<Client, { readonly note: string; readonly steps?: readonly string[] }>> = {
  "claude-code": {
    note: "Run it in the folder where you start Claude Code. If a server named reqseq exists, remove it first with `claude mcp remove reqseq`.",
    steps: ["Type `/mcp` in Claude Code; it lists reqseq."],
  },
  "claude-desktop": { note: KEEP_ENTRIES, steps: ["Quit and restart Claude Desktop."] },
  cursor: { note: KEEP_ENTRIES, steps: ["Restart Cursor."] },
  vscode: { note: "VS Code adds the server to the MCP configuration of your user profile." },
  "codex-cli": {
    note: "Codex CLI adds the server to its configuration.",
    steps: ["Start a new Codex session; it uses the server."],
  },
  other: { note: "A client with another form takes the same command, args and env." },
};

/** The words of the command line's call that writes the skill files, before the workspace (SR-229 AK8). */
const SKILL_WORDS = ["tool", "guide", "--skill", "--write", "--workspace"] as const;

/**
 * The call that writes the skill files into the workspace's repository (AK2, SR-229 AK8), for a terminal,
 * PowerShell on Windows: the program of this installation with absolute paths, as the setup starts it
 * (AK3), so it needs no `reqseq` on the PATH and, on Windows, no `reqseq.cmd`, which cmd.exe would read.
 */
export const skillCall = (facts: SetupFacts): string => {
  const windows = facts.platform === "win32";
  const run = invocationOf(facts, [...SKILL_WORDS, facts.workspace]);
  const literal: ReadonlySet<string> = new Set(SKILL_WORDS);
  const quote = windows ? quotePowerShell : quoteSh;
  const words = [run.command, ...run.args].map((token) => (literal.has(token) ? token : quote(token)));
  // PowerShell runs a quoted program only after `&`.
  return windows ? `& ${words.join(" ")}` : words.join(" ");
};

/** The skill-file call with the sentence that says what it is for: for every client but Claude Desktop (AK2). */
const skillFilesOf = (client: Client, facts: SetupFacts): SkillFiles | undefined => {
  if (client === "claude-desktop") {
    return undefined;
  }
  const who = client === "other" ? "your agent" : TITLES[client];
  const shell = facts.platform === "win32" ? "PowerShell" : "a terminal";
  return { note: `To give ${who} the skill files, run this in ${shell}.`, command: skillCall(facts) };
};

/**
 * The folder a person moves: on macOS the app bundle when the delivery is its `Contents/Resources` (ADR-0021,
 * SR-249 AK3), else the delivery's folder.
 */
const movedFolder = (folder: string, platform: string): string => {
  const p = path.posix;
  const contents = p.dirname(folder);
  // macOS compares names without case, as `sameFolder` does.
  return platform === "darwin" &&
    p.basename(folder).toLowerCase() === "resources" &&
    p.basename(contents).toLowerCase() === "contents" &&
    p.dirname(contents).toLowerCase().endsWith(".app")
    ? p.dirname(contents)
    : folder;
};

/** The folder whose move ends the setup, as the `valid` sentence names it (AK3). */
const validSentence = (facts: SetupFacts): string => {
  const folder = deliveryOf(facts.installation, facts.platform);
  if (folder !== undefined) {
    return `The setup holds as long as ReqSeq stays in ${movedFolder(folder, facts.platform)}.`;
  }
  const p = pathsOf(facts.platform);
  return `The setup holds as long as the command line stays in ${p.dirname(p.dirname(facts.installation.entry))} and its runtime at ${facts.installation.runtime}.`;
};

/** Why no setup is given for these facts (AK4, and paths `code.cmd` cannot take); undefined when one is. */
export const refusalOf = (client: Client, facts: SetupFacts, server: Server): SetupRefusal | undefined => {
  const { installation } = facts;
  if (
    facts.platform === "darwin" &&
    // Split at both separators, so the check is the same wherever the tests run.
    [installation.runtime, installation.entry].some((value) =>
      value.split(/[\\/]/).includes("AppTranslocation"),
    )
  ) {
    return {
      code: "agent.app-translocated",
      message:
        "ReqSeq runs from a temporary place macOS gave it for this start, so a setup would stop working. Move ReqSeq.app to /Applications, start it from there, and run Connect AI agent again.",
    };
  }
  if (client === "vscode" && facts.platform === "win32") {
    const bad = CMD_SPECIAL.exec([server.command, ...server.args].join(""));
    if (bad !== null) {
      return {
        code: "agent.path-unsupported",
        message: `The path of ReqSeq or of the workspace holds "${bad[0]}", which the VS Code command cannot pass on Windows. Move it to a path without "${bad[0]}", or choose the client other and add its JSON block to VS Code by hand.`,
      };
    }
  }
  return undefined;
};

/** The characters of a relative workspace path that leave out the Windows form of the entry (AK7): `cmd /c` reads them. */
const CMD_UNSAFE = /[ &^%<>|!"(),;=\\]/;

/** The characters of `CMD_UNSAFE` a message names in words, as quotes would not show them. */
const SPOKEN: Readonly<Record<string, string>> = { " ": "a space", '"': "a double quote" };

/**
 * The entry for `.mcp.json` in the folder of D-079 (AK7): `reqseq` from the search path with the workspace
 * relative to that folder, once for macOS and Linux and once for Windows through `cmd /c`, which starts
 * `reqseq.cmd`; the Windows form is left out for a path `cmd` would read.
 */
export const mcpJsonOf = (facts: Pick<SetupFacts, "repository">): McpJson => {
  const { folder, workspace } = facts.repository;
  const args = ["mcp", "--workspace", workspace];
  const json = (command: string, words: readonly string[]): string =>
    JSON.stringify({ mcpServers: { [SERVER_NAME]: { command, args: words } } }, null, 2);
  const bad = CMD_UNSAFE.exec(workspace)?.[0];
  const entries: McpJsonEntry[] = [
    { systems: "macos-linux", title: "macOS and Linux", text: json(LAUNCHER, args) },
  ];
  if (bad === undefined) {
    entries.push({ systems: "windows", title: "Windows", text: json("cmd", ["/c", LAUNCHER, ...args]) });
  }
  const note = [
    `The command is for this installation on this machine. The entry is for the file .mcp.json in ${folder}, for a Git repository that is checked out on machines where reqseq is on the PATH and Claude Code starts in that folder.`,
    "On a machine without reqseq on the PATH the server of the entry does not start; there the command holds.",
    "The entry replaces a server named reqseq in the file and keeps the others; a second workspace in the same Git repository needs another name.",
  ].join(" ");
  return {
    folder,
    entries,
    ...(bad === undefined
      ? {}
      : {
          windowsMissing: `There is no entry for Windows: the path of the workspace, ${workspace}, holds ${SPOKEN[bad] ?? `"${bad}"`}, which cmd would read.`,
        }),
    note,
  };
};

/** The setup for a client (AK2, AK3, AK7), or why there is none. */
export const setupOf = (client: Client, facts: SetupFacts): Setup | SetupRefusal => {
  const server = serverOf(facts);
  const refusal = refusalOf(client, facts, server);
  if (refusal !== undefined) {
    return refusal;
  }
  const title = TITLES[client];
  const to = `to connect ${client === "other" ? "it" : title} to the workspace "${facts.workspaceName}"`;
  const skillFiles = skillFilesOf(client, facts);
  const common = {
    server,
    valid: validSentence(facts),
    ...GUIDANCE[client],
    ...(skillFiles === undefined ? {} : { skillFiles }),
  };
  if (client === "claude-desktop" || client === "cursor") {
    const file = configFile(client, facts);
    return {
      ...common,
      answer: `Add this entry under mcpServers in ${file} ${to}.`,
      setup: { form: "json", text: mcpServersJson(server), file },
    };
  }
  if (client === "other") {
    return {
      ...common,
      answer: `Add this entry to your client's MCP configuration ${to}.`,
      setup: { form: "json", text: mcpServersJson(server) },
    };
  }
  const windows = facts.platform === "win32";
  return {
    ...common,
    answer: `Run this command in ${windows ? "PowerShell" : "a terminal"} ${to}.`,
    setup: {
      form: "command",
      shell: windows ? "powershell" : "sh",
      text: commandText(client, server, windows),
    },
    ...(client === "claude-code" ? { mcpJson: mcpJsonOf(facts) } : {}),
  };
};

/** The terminal command of AK2 that connects Claude Code to the workspace (PowerShell on Windows), as AK8 names it. */
export const claudeCodeCommand = (facts: SetupFacts): string =>
  commandText("claude-code", serverOf(facts), facts.platform === "win32");

/** The answer without a client (AK1). */
const TITLE_LIST = CLIENTS.map((entry) => entry.title);
export const CHOOSE_CLIENT = `Choose the client to connect: ${TITLE_LIST.slice(0, -1).join(", ")} or ${TITLE_LIST.slice(-1).join("")}.`;
