// Starting the command of Claude Code or Codex CLI (SR-265 AK8, AK9, AK11). `commandLineOf` builds the command line
// for the platform, a pure function: the program by its absolute path without a shell, and on Windows a `.cmd`
// through `cmd.exe /d /s /c` by its absolute path, every word in double quotes, refused when a word holds a
// character `cmd.exe` reads itself. `runCommand` starts it in the home folder with no input, drops its standard
// output, keeps the last bytes of its error output, and ends the command and the processes it starts after the
// limit: on POSIX through its process group, on Windows through `taskkill.exe /t /f`. A run counts as finished when
// the command exits (after a short wait for the rest of its error output) or cannot be started, or when the limit
// has ended it; it never waits for a stream a process it started may hold open.
import type { SpawnOptions } from "node:child_process";
import path from "node:path";
import { quoteWindowsArgument } from "../agent-setup.js";
import type { ClientSystem, StartedProcess } from "./system.js";
import { envValue, pathsOf } from "./system.js";

/** How many characters (code points) of the error output a result names at most (AK8). */
export const ERROR_OUTPUT_CHARACTERS = 2_000;

/**
 * The bytes of error output kept: 2,000 code points of at most 4 bytes each, and the 3 bytes of a character cut at
 * the start of the kept part, so the last 2,000 characters are always whole.
 */
export const ERROR_OUTPUT_BYTES = 8_192;

/** How long the rest of the error output may take after the command exited. */
export const DRAIN_MS = 1_000;

/** How long `taskkill.exe` may take. */
export const TASKKILL_TIMEOUT_MS = 5_000;

/** The characters `cmd.exe` reads itself, even inside double quotes (AK9), with their names for people. */
const CMD_CHARACTERS: Readonly<Record<string, string>> = {
  '"': "a double quote",
  "%": "%",
  "!": "!",
  "^": "^",
  "\r": "a line end",
  "\n": "a line end",
};

/** A program with its arguments and the options it is started with. */
export interface CommandLine {
  readonly file: string;
  readonly args: readonly string[];
  readonly options: SpawnOptions;
}

/** The command line, or why nothing is started. */
export type CommandLineOutcome = { readonly line: CommandLine } | { readonly refused: string };

/** The folder of Windows from `SystemRoot`, or why there is none: it must be a path with a drive letter. */
export const systemRootOf = (
  system: Pick<ClientSystem, "platform" | "env">,
): { readonly root: string } | { readonly refused: string } => {
  const root = envValue(system, "SystemRoot");
  // A drive letter first: no relative path and no place on another computer (SR-078).
  return root !== undefined && /^[A-Za-z]:[\\/]/.test(root)
    ? { root }
    : {
        refused:
          "SystemRoot does not name an absolute path on this computer, so ReqSeq does not start cmd.exe or taskkill.exe",
      };
};

/**
 * The environment of a started command: the one the clients were looked for with, and `folder`, where the command
 * was found, first in the search path (AK9). On Windows the search path keeps the name it has, so there is one.
 */
export const environmentOf = (
  system: Pick<ClientSystem, "platform" | "env">,
  folder: string,
): Record<string, string> => {
  const windows = system.platform === "win32";
  const isPathKey = (key: string): boolean => (windows ? key.toUpperCase() === "PATH" : key === "PATH");
  const key = Object.keys(system.env).find(isPathKey) ?? "PATH";
  const rest = envValue(system, "PATH");
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(system.env)) {
    if (value !== undefined && !isPathKey(name)) {
      env[name] = value;
    }
  }
  env[key] = rest === undefined || rest === "" ? folder : `${folder}${pathsOf(system).delimiter}${rest}`;
  return env;
};

/** The command line that starts `program` with `args` in the home folder (AK8, AK9), or why it is not started. */
export const commandLineOf = (
  system: Pick<ClientSystem, "platform" | "env" | "home">,
  program: string,
  args: readonly string[],
): CommandLineOutcome => {
  const options: SpawnOptions = {
    cwd: system.home,
    env: environmentOf(system, pathsOf(system).dirname(program)),
    // No input, and standard output dropped, so a full pipe never holds the command.
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  };
  if (system.platform !== "win32") {
    // A process group of its own, so the limit ends the processes the command starts too.
    return { line: { file: program, args, options: { ...options, detached: true } } };
  }
  if (!/\.cmd$/i.test(program)) {
    return { line: { file: program, args, options } };
  }
  const windows = systemRootOf(system);
  if ("refused" in windows) {
    return windows;
  }
  for (const word of [program, ...args]) {
    const found = /["%!^\r\n]/.exec(word);
    if (found !== null) {
      return {
        refused: `ReqSeq does not start ${program} through cmd.exe, because ${word} holds ${String(CMD_CHARACTERS[found[0]])}, which cmd.exe would read itself`,
      };
    }
  }
  const line = [program, ...args].map(quoteWindowsArgument).join(" ");
  return {
    line: {
      file: path.win32.join(windows.root, "System32", "cmd.exe"),
      args: ["/d", "/s", "/c", `"${line}"`],
      options: { ...options, windowsVerbatimArguments: true },
    },
  };
};

/** How a run ended: the exit code 0, or why not; with the last characters of the error output. */
export type RunOutcome =
  | { readonly ok: true; readonly errorOutput: string }
  | { readonly ok: false; readonly reason: string; readonly errorOutput: string };

/** The last `ERROR_OUTPUT_BYTES` bytes of a stream. */
class Tail {
  private chunks: Buffer[] = [];
  private size = 0;

  /** A chunk of the stream, which gives bytes as no encoding is set. */
  add(bytes: Buffer): void {
    this.chunks.push(bytes);
    this.size += bytes.length;
    if (this.size > 2 * ERROR_OUTPUT_BYTES) {
      const kept = Buffer.concat(this.chunks).subarray(-ERROR_OUTPUT_BYTES);
      this.chunks = [kept];
      this.size = kept.length;
    }
  }

  /** The last 2,000 characters, decoded as UTF-8 with U+FFFD for bytes that are none. */
  text(): string {
    const bytes = Buffer.concat(this.chunks).subarray(-ERROR_OUTPUT_BYTES);
    return Array.from(new TextDecoder("utf-8").decode(bytes)).slice(-ERROR_OUTPUT_CHARACTERS).join("");
  }
}

const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException | undefined)?.code);

/** `ms` in seconds for people. */
const seconds = (ms: number): string => `${String(ms / 1000)} s`;

/**
 * Ends the `started` command and the processes it started; resolves with what went wrong, else "". On POSIX the process group
 * gets SIGKILL (a group already gone is fine); on Windows `taskkill.exe /t /f` runs, itself bounded.
 */
const endAll = (system: ClientSystem, started: StartedProcess): Promise<string> => {
  const pid = started.pid;
  if (pid === undefined) {
    return Promise.resolve("");
  }
  if (system.platform !== "win32") {
    try {
      system.signal(-pid, "SIGKILL");
    } catch (error) {
      const code = codeOf(error);
      return Promise.resolve(code === "ESRCH" ? "" : `; ending it failed (${code})`);
    }
    return Promise.resolve("");
  }
  const windows = systemRootOf(system);
  if ("refused" in windows) {
    return Promise.resolve(`; ${windows.refused}`);
  }
  return new Promise((resolve) => {
    let killer: StartedProcess;
    try {
      killer = system.start(
        path.win32.join(windows.root, "System32", "taskkill.exe"),
        ["/t", "/f", "/pid", String(pid)],
        { stdio: "ignore", windowsHide: true },
      );
    } catch (error) {
      resolve(`; taskkill.exe could not be started (${codeOf(error)})`);
      return;
    }
    const timer = setTimeout(() => {
      resolve(`; taskkill.exe did not end within ${seconds(TASKKILL_TIMEOUT_MS)}`);
    }, TASKKILL_TIMEOUT_MS);
    killer.once("error", (error) => {
      clearTimeout(timer);
      resolve(`; taskkill.exe could not be started (${codeOf(error)})`);
    });
    killer.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? "" : `; taskkill.exe ended with exit code ${String(code)}`);
    });
  });
};

/**
 * Runs `line` (AK8, AK9) and resolves once it exited, could not be started, or was ended after the limit
 * (`system.commandTimeoutMs`). `label` names the command in a reason, such as "The command claude mcp add".
 */
export const runCommand = (system: ClientSystem, line: CommandLine, label: string): Promise<RunOutcome> =>
  new Promise((resolve) => {
    const tail = new Tail();
    let started: StartedProcess;
    try {
      started = system.start(line.file, line.args, line.options);
    } catch (error) {
      resolve({ ok: false, reason: `${label} could not be started (${codeOf(error)})`, errorOutput: "" });
      return;
    }
    let finished = false;
    // Set at the limit: the exit the end causes, or an error of it, must not stand for the reason.
    let ended = false;
    const finish = (reason: string | undefined): void => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(limit);
      started.stderr?.destroy();
      const errorOutput = tail.text();
      resolve(reason === undefined ? { ok: true, errorOutput } : { ok: false, reason, errorOutput });
    };
    const limit = setTimeout(() => {
      ended = true;
      void endAll(system, started).then((failed) => {
        finish(
          `${label} did not end within ${seconds(system.commandTimeoutMs)}, so ReqSeq ended it${failed}`,
        );
      });
    }, system.commandTimeoutMs);
    started.stderr?.on("data", (chunk: Buffer) => {
      tail.add(chunk);
    });
    started.once("error", (error) => {
      if (!ended) {
        finish(`${label} could not be started (${codeOf(error)})`);
      }
    });
    started.once("exit", (code, signal) => {
      if (finished || ended) {
        return;
      }
      clearTimeout(limit);
      const reason =
        code === 0
          ? undefined
          : code === null
            ? `${label} was ended by the signal ${String(signal)}`
            : `${label} ended with exit code ${String(code)}`;
      const stderr = started.stderr;
      if (stderr === null || stderr.closed) {
        finish(reason);
        return;
      }
      // The rest of the error output, but no longer than `DRAIN_MS`: a process the command started may hold it.
      const drain = setTimeout(() => {
        finish(reason);
      }, DRAIN_MS);
      stderr.once("close", () => {
        clearTimeout(drain);
        finish(reason);
      });
    });
  });
