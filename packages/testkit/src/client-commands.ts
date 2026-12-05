// Stand-ins for the commands `claude` and `codex` of SR-265 (AK8 to AK11, AK16): no test starts the real ones.
// `fakeClientCommand` writes a fake that logs each call (arguments, working folder, search path, input, environment)
// and adds or removes the entry `reqseq` the way the client does, in `~/.claude.json` or `$CODEX_HOME/config.toml`;
// it refuses (exit code 99) unless the home folder and `CODEX_HOME` lie below the temporary folder, and opens no
// connection. `guardClientCommands` writes guards that only leave a mark and exit with 97; the Vitest setup file
// puts them on the search path, so a test that would reach a real client's command fails instead.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/** What the fake does for `mcp add` or `mcp remove`. */
export type FakeBehaviour =
  /** As the client: writes or removes the entry; fails when there is nothing to remove or the entry exists. */
  | "ok"
  /** Exit code 1 with more than 2,000 characters of error output that end with escape sequences. */
  | "fail"
  /** Exit code 0, and nothing written. */
  | "silent"
  /** Starts another process, writes both process ids to `pids`, and never ends. */
  | "hang";

export interface FakeClientCommand {
  /** The path of the command as the search finds it (`claude`, or `claude.cmd` on Windows). */
  readonly command: string;
  /** The file each call is logged to, one JSON line per call. */
  readonly log: string;
  /** The file a `hang` call writes its process ids to. */
  readonly pids: string;
}

/** One call of a fake, as it logged it. */
export interface FakeCall {
  readonly argv: readonly string[];
  readonly cwd: string;
  /** The search path it was started with. */
  readonly path: string;
  /** The bytes it could read from its input, or the error code of reading it. */
  readonly stdin: number | string;
  readonly env: Readonly<Record<string, string>>;
}

/** The error output of `fail`: more than 2,000 characters, and an end in red through escape sequences. */
export const FAKE_ERROR_OUTPUT = `start ${"x".repeat(2_400)} \u001b[31mend of the error output\u001b[0m\n`;

/** The program of a fake: Node with the settings of the fake inlined. */
const script = (settings: object): string => `"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const settings = ${JSON.stringify(settings)};
// The real paths (on Windows with long names, not RUNNER~1), compared without case on Windows.
const real = (place) => { try { return fs.realpathSync.native(place); } catch { return place; } };
const spelled = (place) => (process.platform === "win32" ? place.toLowerCase() : place);
const below = (place) => {
  const at = spelled(real(place));
  return [os.tmpdir(), real(os.tmpdir())].map(spelled).some((root) => {
    const rest = path.relative(root, at);
    return rest !== "" && !rest.startsWith("..") && !path.isAbsolute(rest);
  });
};
const home = os.homedir();
const codexHome = process.env.CODEX_HOME || path.join(home, ".codex");
if (!below(home) || !below(codexHome)) {
  process.stderr.write("The fake client command runs only with its places below the temporary folder.\\n");
  process.exit(99);
}
let stdin;
try { stdin = fs.readFileSync(0).length; } catch (error) { stdin = String(error.code); }
const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH");
const args = process.argv.slice(2);
fs.appendFileSync(settings.log, JSON.stringify({
  argv: args, cwd: process.cwd(), path: pathKey === undefined ? "" : process.env[pathKey], stdin, env: process.env,
}) + "\\n");
const verb = args[1];
const behaviour = settings.behaviour[verb] || "ok";
const fail = (text) => { process.stderr.write(text); process.exit(1); };
if (behaviour === "fail") fail(settings.errorOutput);
if (behaviour === "silent") process.exit(0);
if (behaviour === "hang") {
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "ignore", "inherit"] });
  fs.writeFileSync(settings.pids, JSON.stringify({ command: process.pid, started: other.pid }));
  setInterval(() => {}, 1000);
} else if (settings.name === "claude") {
  const file = path.join(home, ".claude.json");
  const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const servers = data.mcpServers || {};
  if (verb === "add") {
    if (servers.reqseq !== undefined) fail("MCP server reqseq already exists in user config\\n");
    const dash = args.indexOf("--");
    servers.reqseq = { type: "stdio", command: args[dash + 1], args: args.slice(dash + 2), env: {} };
  } else {
    if (servers.reqseq === undefined) fail("No user-scoped MCP server found with name: reqseq\\n");
    delete servers.reqseq;
  }
  data.mcpServers = servers;
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
} else {
  const file = path.join(codexHome, "config.toml");
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  let skip = false;
  const kept = text.split("\\n").filter((line) => {
    if (/^\\s*\\[/.test(line)) skip = line.trim() === "[mcp_servers.reqseq]";
    return !skip;
  }).join("\\n");
  if (verb === "add") {
    const dash = args.indexOf("--");
    const table = "[mcp_servers.reqseq]\\ncommand = " + JSON.stringify(args[dash + 1]) + "\\nargs = " + JSON.stringify(args.slice(dash + 2)) + "\\n";
    fs.mkdirSync(codexHome, { recursive: true });
    fs.writeFileSync(file, (kept.trim() === "" ? "" : kept.trimEnd() + "\\n\\n") + table);
  } else {
    if (kept === text) fail("No MCP server named 'reqseq' found.\\n");
    fs.writeFileSync(file, kept);
  }
}
`;

/** A text for a POSIX shell in single quotes. */
const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** Writes a program `name` into `folder` that runs `node <file>`: a shell script, or a `.cmd` on Windows. */
const writeLauncher = (
  folder: string,
  name: string,
  body: { readonly posix: string; readonly windows: string },
  platform: NodeJS.Platform,
): string => {
  if (platform === "win32") {
    const command = path.join(folder, `${name}.cmd`);
    writeFileSync(command, `${body.windows}\r\n`);
    return command;
  }
  const command = path.join(folder, name);
  writeFileSync(command, `#!/bin/sh\n${body.posix}\n`);
  chmodSync(command, 0o755);
  return command;
};

/**
 * Writes the fake command `name` (`claude` or `codex`) into `folder`, with a behaviour for `mcp add` and one for
 * `mcp remove` (default `ok`). On Windows it is a `.cmd`, so it is started through `cmd.exe` as the real one is.
 */
export const fakeClientCommand = (
  folder: string,
  name: "claude" | "codex",
  behaviour: { readonly add?: FakeBehaviour; readonly remove?: FakeBehaviour } = {},
  platform: NodeJS.Platform = process.platform,
): FakeClientCommand => {
  mkdirSync(folder, { recursive: true });
  const log = path.join(folder, `${name}.calls.jsonl`);
  const pids = path.join(folder, `${name}.pids.json`);
  const program = path.join(folder, `${name}.fake.cjs`);
  writeFileSync(program, script({ name, log, pids, behaviour, errorOutput: FAKE_ERROR_OUTPUT }));
  const command = writeLauncher(
    folder,
    name,
    {
      posix: `exec ${quoted(process.execPath)} ${quoted(program)} "$@"`,
      windows: `@"${process.execPath}" "${program}" %*`,
    },
    platform,
  );
  return { command, log, pids };
};

/** The calls a fake logged, in order; none when it was never started. */
export const fakeCalls = (fake: Pick<FakeClientCommand, "log">): FakeCall[] =>
  existsSync(fake.log)
    ? readFileSync(fake.log, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as FakeCall)
    : [];

/** The mark a guard leaves in its folder when it is started. */
const GUARD_MARK = /^started-(.+)$/;

/**
 * Writes the guards `claude` and `codex` into `folder`: started, each leaves the file `started-<name>` there and
 * exits with 97, and starts nothing else.
 */
export const guardClientCommands = (folder: string, platform: NodeJS.Platform = process.platform): void => {
  mkdirSync(folder, { recursive: true });
  for (const name of ["claude", "codex"]) {
    const mark = path.join(folder, `started-${name}`);
    writeLauncher(
      folder,
      name,
      { posix: `: > ${quoted(mark)}\nexit 97`, windows: `@type nul > "${mark}"\r\n@exit /b 97` },
      platform,
    );
  }
};

/** The names of the guards in `folder` that were started. */
export const startedGuards = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder).flatMap((file) => {
        const found = GUARD_MARK.exec(file);
        return found === null ? [] : [String(found[1])];
      })
    : [];

/** The name of the folder the setup file puts first on the search path, for the fakes of a test. */
export const TEST_BIN = "test-bin";
