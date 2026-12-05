// `markOpenedWorkspace` records the workspace of `workspace.markOpened` (SR-131, SR-250), never into a
// working tree (D-036).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { afterEach, describe, expect, it } from "vitest";
import { Workspace } from "../runtime/workspace.js";
import type { CacheEnvironment } from "../workspace/cache.js";
import { readRecentWorkspaces, recentWorkspacesFolder, rememberWorkspace } from "../workspace/recent.js";
import { forgetRecentWorkspaces, markOpenedWorkspace, outsideRepositoriesOf } from "./recent-record.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const fixture = async (): Promise<FixtureWorkspace> => {
  const created = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
  cleanups.push(() => created.cleanup());
  return created;
};

/** The OS cache folder in `folder` on every platform. */
const cacheIn = (folder: string): CacheEnvironment => ({
  platform: process.platform,
  env: { XDG_CACHE_HOME: folder, LOCALAPPDATA: folder },
  home: folder,
});

describe("markOpenedWorkspace", () => {
  it("[SR-131/AK-w8h0] records the root of the workspace in the list of recent workspaces, as a later read gives it", async () => {
    const ws = await fixture();
    const cache = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-recent-cache-")));
    cleanups.push(() => fs.rm(cache, { recursive: true, force: true }));
    const environment = cacheIn(cache);
    const now = new Date("2026-10-27T10:00:00Z");
    const entry = { root: ws.root, key: "k", opened: now.toISOString() };
    expect(await markOpenedWorkspace(new Workspace(ws.root), { environment, now, key: "k" })).toEqual(entry);
    expect(await readRecentWorkspaces(environment)).toEqual([entry]);
  });

  it("refuses and writes nothing when the cache folder lies inside a repository of the workspace", async () => {
    const ws = await fixture();
    const environment = cacheIn(ws.root);
    const before = await fs.readdir(ws.root);
    await expect(markOpenedWorkspace(new Workspace(ws.root), { environment })).rejects.toMatchObject({
      code: "file.read-only",
      details: { reason: "inside-repository" },
    });
    expect(await fs.readdir(ws.root)).toEqual(before);
    await expect(fs.stat(recentWorkspacesFolder(environment))).rejects.toThrow();
  });

  it("refuses a root the list cannot hold, naming why, and writes nothing", async () => {
    const ws = await fixture();
    const cache = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-recent-cache-")));
    cleanups.push(() => fs.rm(cache, { recursive: true, force: true }));
    const environment = cacheIn(cache);
    await expect(markOpenedWorkspace(new Workspace(ws.root), { environment, key: "" })).rejects.toMatchObject(
      {
        code: "file.read-only",
        message:
          "Not marked: the list of recent workspaces cannot hold the root of this workspace: it is not absolute, or longer than 4096 characters with links resolved",
        details: { reason: "root-not-held" },
      },
    );
    expect(await readRecentWorkspaces(environment)).toEqual([]);
  });

  it("forgets without a workspace, also in a folder whose workspace file does not parse", async () => {
    const cache = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-recent-cache-")));
    cleanups.push(() => fs.rm(cache, { recursive: true, force: true }));
    const environment = cacheIn(path.join(cache, "os"));
    const gone = path.join(cache, "gone");
    await rememberWorkspace(gone, { environment });
    const request = { roots: [gone], missing: false };
    // A workspace file that does not parse: no repository is known, as without one (SR-256 AK1).
    const other = path.join(cache, "other");
    await rememberWorkspace(other, { environment });
    await fs.writeFile(path.join(cache, "reqseq-workspace.yaml"), "garbage: [\n");
    expect(await forgetRecentWorkspaces(new Workspace(cache), request, { environment })).toEqual({
      removed: [gone],
      notInList: [],
      notChecked: [],
    });
    // No workspace file.
    await fs.rm(path.join(cache, "reqseq-workspace.yaml"));
    expect(
      await forgetRecentWorkspaces(new Workspace(cache), { roots: [other], missing: false }, { environment }),
    ).toEqual({ removed: [other], notInList: [], notChecked: [] });
    expect(await readRecentWorkspaces(environment)).toEqual([]);
  });
});

describe("outsideRepositoriesOf", () => {
  it("keeps a file of the user out of the repositories, and counts a workspace it cannot read as holding it", async () => {
    const ws = await fixture();
    const outside = await fs.realpath(os.tmpdir());
    expect(await outsideRepositoriesOf(new Workspace(ws.root), path.join(ws.root, "cache"))).toBe(false);
    expect(await outsideRepositoriesOf(new Workspace(ws.root), path.join(outside, "elsewhere"))).toBe(true);
    // A workspace file that does not parse: its repositories are unknown, so nothing is written (D-036).
    await fs.writeFile(path.join(ws.root, "reqseq-workspace.yaml"), "garbage: [\n");
    expect(await outsideRepositoriesOf(new Workspace(ws.root), path.join(outside, "elsewhere"))).toBe(false);
    // No workspace file: no repository to keep out of (SR-265 AK14).
    await fs.rm(path.join(ws.root, "reqseq-workspace.yaml"));
    expect(await outsideRepositoriesOf(new Workspace(ws.root), path.join(outside, "elsewhere"))).toBe(true);
  });
});
