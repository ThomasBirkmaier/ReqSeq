// A `ClientSystem` for tests: every place (home, environment, the fixed folders of the command search, the
// installation) in a temporary folder, the real file-system calls, and a helper that fails when a path leaves it.
// Windows cases use `fakeFiles`, a file system in memory, so they run on every system.
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "vitest";
import { createBoundedRunner } from "../workspace/recent.js";
import { userPlacesIn } from "./places.js";
import type { ClientFiles, ClientSystem, PathFacts } from "./system.js";
import { COMMAND_TIMEOUT_MS, PROCESS_FILES, signalProcess, startProgram } from "./system.js";

/**
 * The variables of the process a test system keeps, by their names in any case (Windows spells them as it likes):
 * the folder of Windows, and the temporary folder, so a started
 * command sees the same temporary folder as the test (on macOS it is `TMPDIR`, below `/var/folders`).
 */
const KEPT_VARIABLES: ReadonlySet<string> = new Set(["SYSTEMROOT", "TMPDIR", "TEMP", "TMP"]);

export interface TestSystem {
  readonly root: string;
  readonly home: string;
  readonly system: ClientSystem;
  /** Fails unless `place` lies below the temporary folder. */
  readonly inside: (place: string) => void;
  readonly cleanup: () => Promise<void>;
}

/** A system of this OS (POSIX paths unless on Windows) with everything below a new temporary folder. */
export const testSystem = async (overrides: Partial<ClientSystem> = {}): Promise<TestSystem> => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "reqseq-clients-")));
  const home = path.join(root, "home");
  await mkdir(home);
  const runtime = path.join(root, "install", "node");
  const entry = path.join(root, "install", "cli", "dist", "bin.js");
  await mkdir(path.dirname(entry), { recursive: true });
  await writeFile(runtime, "");
  await writeFile(entry, "");
  const system: ClientSystem = {
    platform: process.platform,
    // The user places below the home folder, so a started command sees them too, and `KEPT_VARIABLES`.
    env: {
      ...userPlacesIn(home),
      PATH: path.join(root, "path-bin"),
      ...Object.fromEntries(
        Object.entries(process.env).filter(([name]) => KEPT_VARIABLES.has(name.toUpperCase())),
      ),
    },
    home,
    installation: { runtime, entry },
    launcherExists: false,
    systemFolders: [path.join(root, "opt-homebrew-bin"), path.join(root, "usr-local-bin")],
    files: PROCESS_FILES,
    timeoutMs: 1_000,
    run: createBoundedRunner(2),
    start: startProgram,
    signal: signalProcess,
    commandTimeoutMs: COMMAND_TIMEOUT_MS,
    ...overrides,
  };
  return {
    root,
    home,
    system,
    inside: (place) => {
      const relative = path.relative(root, place);
      expect([place, relative.split(path.sep)[0], path.isAbsolute(relative)]).not.toEqual(
        expect.arrayContaining([".."]),
      );
      expect([place, path.isAbsolute(relative)]).toEqual([place, false]);
    },
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
};

/** One entry of `fakeFiles`: a file with its text, or a folder. */
export type FakeEntry = { readonly kind: "file"; readonly text: string } | { readonly kind: "folder" };

/** File-system calls on `entries`, by their paths as given; links are none. */
export const fakeFiles = (entries: Readonly<Record<string, FakeEntry>>): ClientFiles => {
  const facts = (file: string): Promise<PathFacts> => {
    const entry = entries[file];
    if (entry === undefined) {
      return Promise.reject(Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" }));
    }
    const bytes = entry.kind === "file" ? Buffer.byteLength(entry.text) : 0;
    return Promise.resolve({
      mode: 0o644,
      size: bytes,
      isFile: () => entry.kind === "file",
      isDirectory: () => entry.kind === "folder",
      isSymbolicLink: () => false,
    });
  };
  return {
    stat: facts,
    lstat: facts,
    read: async (file, maxBytes) => {
      await facts(file);
      const entry = entries[file] as { readonly text: string };
      return Buffer.from(entry.text).subarray(0, maxBytes + 1);
    },
  };
};
