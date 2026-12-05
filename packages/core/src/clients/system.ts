// What the client commands (SR-265) read of this computer: the platform, the environment, the home folder, the
// installation that runs the command, the fixed folders of the command search (AK3), bounded file-system calls
// (AK1, AK2: no answer within 1 s counts as none), and how a client's command is started and ended (AK8, AK9). The
// default comes from the process (`processSystem`); tests pass their own, with every place in a temporary folder.
import type { SpawnOptions } from "node:child_process";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import type { InvocationFacts } from "../agent-setup.js";
import { deliveryLauncher } from "../agent-setup.js";
import type { Installation } from "../installation.js";
import { currentInstallation } from "../installation.js";
import type { BoundedRun } from "../workspace/recent.js";
import { EXISTS_TIMEOUT_MS, listRun } from "../workspace/recent.js";

/** The answer of `stat` or `lstat` the client commands look at. */
export interface PathFacts {
  readonly mode: number;
  readonly size: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

/** The file-system calls the client commands make; tests stand in for them. */
export interface ClientFiles {
  readonly stat: (file: string) => Promise<PathFacts>;
  readonly lstat: (file: string) => Promise<PathFacts>;
  /**
   * The bytes of `file`, at most `maxBytes + 1` of them read (a longer answer means the file is larger); a link is
   * followed unless `noLink`. Rejects with the Node error (`ELOOP` for a link with `noLink`, where the OS can tell),
   * and with `NOT_A_FILE` when no file is at the path once it is open (a FIFO or a device); opening never waits.
   */
  readonly read: (file: string, maxBytes: number, noLink?: boolean) => Promise<Uint8Array>;
}

/** A started program as the client commands see it: a `ChildProcess` of Node, or a stub in tests. */
export interface StartedProcess {
  readonly pid?: number | undefined;
  readonly stderr: Readable | null;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  once(event: "error", listener: (error: Error) => void): this;
}

/** Starts `file` with `args` (`spawn` of Node, never with a shell); may throw at once, as `spawn` does. */
export type StartProgram = (file: string, args: readonly string[], options: SpawnOptions) => StartedProcess;

export interface ClientSystem {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  /** The installation that runs the command with its real paths; undefined when its `bin.js` is missing. */
  readonly installation: Installation | undefined;
  /** Whether the launcher of the delivery exists (SR-227 AK3). */
  readonly launcherExists: boolean;
  /** The folders outside the home folder searched after the search path on macOS and Linux (AK3). */
  readonly systemFolders: readonly string[];
  readonly files: ClientFiles;
  /** How long a call may take before it counts as no answer (1 s, AK1, AK2). */
  readonly timeoutMs: number;
  /** The slots the calls run in (`listRun` of this process). */
  readonly run: BoundedRun;
  /** Starts a client's command, and `taskkill.exe` on Windows (AK8, AK9). */
  readonly start: StartProgram;
  /** Sends `signal` to a process, or with a negative id to its process group (`process.kill`). */
  readonly signal: (pid: number, signal: NodeJS.Signals) => void;
  /** How long a client's command may run before ReqSeq ends it (30 s, AK9). */
  readonly commandTimeoutMs: number;
}

/** The limit of a client's command (AK9). */
export const COMMAND_TIMEOUT_MS = 30_000;

/** `process.kill` of Node. */
export const signalProcess: ClientSystem["signal"] = process.kill.bind(process);

/** `spawn` of Node. */
export const startProgram: StartProgram = (file, args, options) => spawn(file, [...args], options);

/** The folders of AK3 outside the home folder, on macOS and Linux. */
export const SYSTEM_FOLDERS: readonly string[] = ["/opt/homebrew/bin", "/usr/local/bin"];

/** The code a read rejects with when no file is at the path once it is open. */
export const NOT_A_FILE = "NOT_A_FILE";

/**
 * Opening never waits: a FIFO or a device in place of the file opens at once and is then no file, as in
 * `workspace/cache.ts`. Windows has neither O_NONBLOCK nor O_NOFOLLOW (undefined, which `|` takes as 0), nor a FIFO
 * at a path.
 */
const READ_NOW = fs.constants.O_RDONLY | fs.constants.O_NONBLOCK;
/** As `READ_NOW`, and a link at the path is not followed (`ELOOP`), so none can be swapped in after an `lstat`. */
const READ_NO_LINK = READ_NOW | fs.constants.O_NOFOLLOW;

/** The first bytes of `handle`, at most `length`. */
const readInto = async (handle: fs.FileHandle, length: number): Promise<Uint8Array> => {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  let bytesRead: number;
  do {
    ({ bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled));
    filled += bytesRead;
  } while (bytesRead > 0 && filled < buffer.length);
  return buffer.subarray(0, filled);
};

/**
 * At most `maxBytes + 1` bytes of `file`. The buffer is as large as the file and one byte more, so a small file
 * never costs the bound; a file that grew while it was read is read again up to the bound.
 */
const readAtMost = async (file: string, maxBytes: number, noLink = false): Promise<Uint8Array> => {
  const handle = await fs.open(file, noLink ? READ_NO_LINK : READ_NOW);
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      throw Object.assign(new Error(`No file at ${file}`), { code: NOT_A_FILE });
    }
    const { size } = stats;
    // A size above the bound needs no read at all.
    if (size > maxBytes) {
      return new Uint8Array(maxBytes + 1);
    }
    const bytes = await readInto(handle, size + 1);
    return bytes.byteLength <= size ? bytes : await readInto(handle, maxBytes + 1);
  } finally {
    await handle.close();
  }
};

/** The file-system calls of the process. */
export const PROCESS_FILES: ClientFiles = {
  stat: (file) => fs.stat(file),
  lstat: (file) => fs.lstat(file),
  read: readAtMost,
};

/** The real path of a file; undefined when there is none. */
const realFile = async (file: string): Promise<string | undefined> => {
  try {
    const real = await fs.realpath(file);
    return (await fs.stat(real)).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The installation that runs this process with real paths, so that a delivery reached through a link or another
 * spelling of its folder is found; undefined when its command line (`bin.js`) is missing.
 */
export const thisInstallation = async (): Promise<Installation | undefined> => {
  const given = currentInstallation();
  if (given === undefined) {
    return undefined;
  }
  const entry = await realFile(given.entry);
  if (entry === undefined) {
    return undefined;
  }
  return { ...given, entry, runtime: (await realFile(given.runtime)) ?? given.runtime };
};

/** Whether the launcher of the delivery of `installation` exists on `platform`. */
export const launcherExistsFor = async (installation: Installation, platform: string): Promise<boolean> => {
  const launcher = deliveryLauncher(installation, platform);
  return launcher !== undefined && (await realFile(launcher)) !== undefined;
};

/** The facts of this process. */
export const processSystem = async (): Promise<ClientSystem> => {
  const installation = await thisInstallation();
  return {
    platform: process.platform,
    env: process.env,
    home: os.homedir(),
    installation,
    launcherExists:
      installation === undefined ? false : await launcherExistsFor(installation, process.platform),
    systemFolders: SYSTEM_FOLDERS,
    files: PROCESS_FILES,
    timeoutMs: EXISTS_TIMEOUT_MS,
    run: listRun,
    start: startProgram,
    signal: signalProcess,
    commandTimeoutMs: COMMAND_TIMEOUT_MS,
  };
};

/** The paths of the platform of `system`. */
export const pathsOf = (system: Pick<ClientSystem, "platform">): path.PlatformPath =>
  system.platform === "win32" ? path.win32 : path.posix;

/** The value of the environment variable `name`; on Windows its name in any case, as Windows looks it up. */
export const envValue = (
  system: Pick<ClientSystem, "platform" | "env">,
  name: string,
): string | undefined => {
  if (system.platform !== "win32") {
    return system.env[name];
  }
  const wanted = name.toUpperCase();
  const found = Object.keys(system.env).find((key) => key.toUpperCase() === wanted);
  return found === undefined ? undefined : system.env[found];
};

/**
 * Whether `place` lies on another computer, which ReqSeq never looks at (SR-078): it starts with `//` or `\\`, and
 * on Windows with any two of `/` and `\`, which Windows reads as a network path too (`/\server`, `\/server`).
 */
export const isNetworkPlace = (system: Pick<ClientSystem, "platform">, place: string): boolean =>
  system.platform === "win32" ? /^[\\/]{2}/.test(place) : place.startsWith("//") || place.startsWith("\\\\");

/** The facts the program of this installation is made from; undefined without an installation. */
export const invocationFactsOf = (system: ClientSystem): InvocationFacts | undefined =>
  system.installation === undefined
    ? undefined
    : { installation: system.installation, platform: system.platform, launcherExists: system.launcherExists };

/** Runs `job` in a slot of `system.run`, bounded by `system.timeoutMs`. */
export const bounded = <T>(system: ClientSystem, job: () => Promise<T>): Promise<T | "timeout"> =>
  system.run(job, system.timeoutMs);
