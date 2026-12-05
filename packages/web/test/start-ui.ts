// The test starter of the web UI (ADR-0020, Tests; not shipped): a generated workspace in a temporary folder and
// the UI server of `reqseq ui` on it, with the pages of `dist/` (`pnpm --filter @reqseq/web build`). The tests
// read what they expect through core's `invoke` on the same folder, never through the page.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandRunner, UiServer } from "@reqseq/api";
import { createUiServer } from "@reqseq/api";
import type { CommandTypes, InvokeContext } from "@reqseq/core";
import { USER_PLACE_VARIABLES, Workspace, getCommandRuntime, invoke, userPlacesIn } from "@reqseq/core";
import type { FixtureWorkspace, RunCommand } from "@reqseq/testkit";
import {
  createNoIdentifierWorkspace,
  createOrbitLabWorkspace,
  createSpecCopyWorkspace,
} from "@reqseq/testkit";

/** The built pages. */
export const PAGES = path.join(import.meta.dirname, "..", "dist");

/**
 * The workspaces the tests run on, each written by the test kit; each Playwright project takes one: a copy of the
 * specification with a generated Git history (`spec`), a workspace with an unusual metamodel (`orbit`), and one
 * without identifiers (`no-identifier`).
 */
export type WorkspaceKind = "spec" | "orbit" | "no-identifier";

/** Runs a catalog command in the workspace at `root`, as the test kit writes its workspaces. */
const runCommand: RunCommand = (root, command, input) =>
  runOn(root)(command as keyof CommandTypes, input as never);

const CREATE: Readonly<Record<WorkspaceKind, () => Promise<FixtureWorkspace>>> = {
  spec: () => createSpecCopyWorkspace({ run: runCommand }),
  orbit: () => createOrbitLabWorkspace({ run: runCommand }),
  "no-identifier": () => createNoIdentifierWorkspace({ run: runCommand }),
};

export const createWorkspace = (kind: WorkspaceKind): Promise<FixtureWorkspace> => CREATE[kind]();

export type Run = <K extends keyof CommandTypes>(
  command: K,
  input?: Partial<CommandTypes[K]["input"]>,
) => Promise<CommandTypes[K]["output"]>;

/** Runs a catalog command on the workspace at `root` in this process, as a fresh `Workspace` reads it. */
export const runOn =
  (root: string): Run =>
  async (command, input = {}) => {
    const workspace = new Workspace(root);
    try {
      return (await invoke(command, input, { workspace })) as never;
    } finally {
      await workspace.close();
    }
  };

/**
 * The product's runtime, except that `workspace.markOpened` and `workspace.forget` change nothing: the list of
 * recent workspaces lies in the OS cache folder of the user who runs the tests, and the temporary workspaces would
 * push out theirs. `workspace.forget` answers as for paths not in the list (`withOsCache` runs it for real).
 */
export const runner: CommandRunner = (() => {
  const runtime = getCommandRuntime();
  return {
    contracts: runtime.contracts,
    invoke: (name: string, input: unknown, ctx: InvokeContext): Promise<unknown> =>
      name === "workspace.markOpened"
        ? Promise.resolve({ answer: "", root: ctx.workspace.root, opened: new Date().toISOString() })
        : name === "workspace.forget"
          ? Promise.resolve({
              answer: "",
              removed: [],
              notInList: (input as { roots?: string[] }).roots ?? [],
              notChecked: [],
            })
          : runtime.invoke(name, input, ctx),
  };
})();

/** The variables the OS cache folder is taken from, on every OS (`osCacheFolder` of core). */
const CACHE_VARIABLES = ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"] as const;

/**
 * Runs `use` with the OS cache folder of this process in a new folder, so the product's runtime can change the
 * list of recent workspaces there; the variables are set back afterwards and the folder removed.
 */
export async function withOsCache(use: (folder: string) => Promise<void>): Promise<void> {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-web-cache-")));
  const before = CACHE_VARIABLES.map((name) => [name, process.env[name]] as const);
  for (const name of CACHE_VARIABLES) {
    process.env[name] = folder;
  }
  try {
    await use(folder);
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
    await fs.rm(folder, { recursive: true, force: true });
  }
}

/** The UI server on `workspace`, or without one; `run` runs its commands (default `runner`). */
export const startUi = (workspace?: string, run: CommandRunner = runner): Promise<UiServer> =>
  createUiServer({ pages: PAGES, runner: run, ...(workspace === undefined ? {} : { workspace }) });

/**
 * Runs `use` with every user place of this process (home, OS configuration and cache folders, the folders of the
 * clients: `USER_PLACE_VARIABLES` of core) below a new temporary folder, so `tool.clients` and the commands that add
 * and remove ReqSeq's entry never reach the real configuration of a client (ADR-0022). The variables are set back
 * afterwards and the folder removed. `use` gets the folder.
 */
export async function withUserPlaces(use: (home: string) => Promise<void>): Promise<void> {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-web-places-")));
  const before = USER_PLACE_VARIABLES.map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, userPlacesIn(home));
  try {
    await use(home);
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
    await fs.rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
}
