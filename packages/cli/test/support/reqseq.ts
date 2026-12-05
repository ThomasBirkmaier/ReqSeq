// Runs the built `reqseq` binary (packages/cli/dist/bin.js) as a new process, for the CLI tests that
// spawn it: the e2e suite (`pnpm test:e2e`) and the performance suite (`pnpm test:perf`). Both need
// `pnpm build` first. The process loads the network block of the test run, so it fails any connection
// that leaves the machine (SR-077).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { userPlacesIn } from "@reqseq/core";

const cliDir = fileURLToPath(new URL("../../", import.meta.url));

/** The built binary. */
export const bin = path.join(cliDir, "dist", "bin.js");

/** `--import` URL of the network block (scripts/test-support/block-network.mjs). */
export const blockNetwork = pathToFileURL(
  path.join(cliDir, "..", "..", "scripts", "test-support", "block-network.mjs"),
).href;

/**
 * A temporary home and OS cache folder for every spawned CLI of this test process, so that no model
 * cache (SR-082) or `api.json` lands in the real cache of the user or the runner. Removed when the
 * process exits.
 */
export const cacheHome = mkdtempSync(path.join(os.tmpdir(), "reqseq-cache-home-"));
process.once("exit", () => {
  rmSync(cacheHome, { recursive: true, force: true });
});

/** A folder put first on the search path of every spawned CLI, for the commands a test gives it (SR-265 AK3). */
export const testBin = path.join(cacheHome, "bin");

/**
 * The environment of a spawned CLI: this process's, with every user place (home, OS configuration and cache folders,
 * the folders of the agent clients: `USER_PLACE_VARIABLES` of core) in `home` (default `cacheHome`), and `testBin`
 * first on the search path, which is kept, not replaced.
 */
export const cliEnv = (home: string = cacheHome): NodeJS.ProcessEnv => {
  const searchPath = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  return {
    ...process.env,
    ...userPlacesIn(home),
    // The cache folder of the OS stays `home` itself, where the e2e tests look for the cache.
    XDG_CACHE_HOME: home,
    LOCALAPPDATA: home,
    [searchPath]: [testBin, process.env[searchPath] ?? ""].join(path.delimiter),
  };
};

/** Throws when the binary is not built, naming the command that builds and runs the suite. */
export function requireBuiltCli(suite: string): void {
  if (!existsSync(bin)) {
    throw new Error(`${bin} is missing: run pnpm build before ${suite}`);
  }
}

export interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  readonly cwd: string;
  /** Variables added to the environment of `cliEnv()` (they win over its cache folder). */
  readonly env?: Readonly<Record<string, string>>;
}

/** Runs `reqseq <args>` with an empty stdin and collects its exit code and output. */
export const reqseq = (args: readonly string[], options: RunOptions): Promise<Run> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", blockNetwork, bin, ...args], {
      cwd: options.cwd,
      stdio: "pipe",
      env: { ...cliEnv(), ...options.env },
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
    child.stdin.end();
  });

/**
 * The `fileSha256` that `reqseq element get <ref>` gives: the write precondition a change of the text or
 * the title needs (`--expected-file-sha256`, #269).
 */
export const fileSha256 = async (ref: string, options: RunOptions): Promise<string> => {
  const got = await reqseq(["element", "get", ref, "--json"], options);
  return (JSON.parse(got.stdout) as { fileSha256: string }).fileSha256;
};
