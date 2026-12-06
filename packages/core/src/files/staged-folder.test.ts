import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { openStagedFolder } from "./staged-folder.js";

const folder = async (): Promise<FixtureWorkspace> => {
  const ws = await createFixtureWorkspace();
  onTestFinished(() => ws.cleanup());
  return ws;
};

/** All entries below `root`, relative, `/` as separator, sorted, folders with a trailing `/`. */
const entries = async (root: string): Promise<string[]> =>
  (await fs.readdir(root, { recursive: true, withFileTypes: true }))
    .map(
      (e) =>
        path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/") +
        (e.isDirectory() ? "/" : ""),
    )
    .sort();

const failing = (code: string) => () => Promise.reject(Object.assign(new Error("boom"), { code }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("openStagedFolder", () => {
  // The way of Linux and macOS (an exclusive claim, then the rename onto it) cannot rename onto a folder on Windows,
  // and the way of Windows (the rename alone) would replace an empty folder elsewhere: each runs where it works.
  for (const platform of ["linux", "win32"] as const) {
    it.skipIf(platform === "linux" && process.platform === "win32")(
      `writes its files beside the target, then renames them into place (${platform})`,
      async () => {
        const ws = await folder();
        const staged = await openStagedFolder(ws.root, "out", platform);
        expect(staged.staging).toMatch(/^out\.[0-9a-f]{8}\.reqseq-tmp$/);
        expect(await staged.write("a/b/c.txt", "c\n", "copy")).toBe("a/b/c.txt");
        expect(await staged.write("top.txt", "t", "copy")).toBe("top.txt");
        expect(await entries(ws.root)).toContain(`${staged.staging}/a/b/c.txt`);
        await expect(fs.lstat(ws.path("out"))).rejects.toMatchObject({ code: "ENOENT" });
        await staged.publish();
        expect(await entries(ws.root)).toEqual([
          "out/",
          "out/a/",
          "out/a/b/",
          "out/a/b/c.txt",
          "out/top.txt",
        ]);
        expect(await staged.discard()).toEqual([]);
        expect(await fs.readFile(ws.path("out/a/b/c.txt"), "utf8")).toBe("c\n");
      },
    );
  }

  it("refuses a target that is there on Linux and macOS before the rename, and removes its staging folder", async () => {
    const ws = await folder();
    await fs.writeFile(ws.path("out"), "mine");
    const staged = await openStagedFolder(ws.root, "out", "linux");
    await staged.write("x.txt", "x", "copy");
    await expect(staged.publish()).rejects.toMatchObject({ code: "EEXIST" });
    expect(await staged.discard()).toEqual([]);
    expect(await entries(ws.root)).toEqual(["out"]);
    expect(await fs.readFile(ws.path("out"), "utf8")).toBe("mine");
  });

  it("removes its own empty claim when the rename fails, and names what it cannot remove", async () => {
    const ws = await folder();
    const rename = vi.spyOn(fs, "rename").mockImplementation(failing("EXDEV"));
    const staged = await openStagedFolder(ws.root, "out", "linux");
    await staged.write("x.txt", "x", "copy");
    await expect(staged.publish()).rejects.toMatchObject({ code: "EXDEV" });
    expect(await staged.discard()).toEqual([]);
    expect(await entries(ws.root)).toEqual([]);
    // Neither the claim nor the staging folder can be removed: both are named.
    const again = await openStagedFolder(ws.root, "out", "linux");
    await expect(again.publish()).rejects.toMatchObject({ code: "EXDEV" });
    vi.spyOn(fs, "rmdir").mockImplementation(failing("EBUSY"));
    vi.spyOn(fs, "rm").mockImplementation(failing("ENOTEMPTY"));
    expect(await again.discard()).toEqual(["out", again.staging]);
    // The fixture's cleanup removes them.
    rename.mockRestore();
    vi.restoreAllMocks();
  });

  it("leaves nothing behind when it fails before the claim", async () => {
    const ws = await folder();
    const staged = await openStagedFolder(ws.root, "out", "win32");
    await staged.write("x.txt", "x", "copy");
    expect(await staged.discard()).toEqual([]);
    expect(await entries(ws.root)).toEqual([]);
  });

  it("rejects when the staging folder cannot be created", async () => {
    const ws = await folder();
    await expect(openStagedFolder(ws.path("missing"), "out")).rejects.toMatchObject({ code: "ENOENT" });
  });

  // The rename of Windows refuses every kind of target; this is the evidence on the system itself (SR-270 AK4).
  it.runIf(process.platform === "win32")(
    "renames on Windows onto no folder, empty or not, file or link that is there",
    async () => {
      const ws = await folder();
      await fs.mkdir(ws.path("empty"));
      await fs.mkdir(ws.path("full"));
      await fs.writeFile(ws.path("full/keep.txt"), "keep");
      await fs.writeFile(ws.path("file"), "keep");
      await fs.symlink(ws.path("full"), ws.path("link"), "junction");
      await fs.symlink(ws.path("gone"), ws.path("broken"), "junction");
      for (const name of ["empty", "full", "file", "link", "broken"]) {
        const staged = await openStagedFolder(ws.root, name, "win32");
        await staged.write("new.txt", "new", "copy");
        await expect(staged.publish()).rejects.toThrow();
        expect(await staged.discard()).toEqual([]);
      }
      expect(await entries(ws.root)).toEqual(["broken", "empty/", "file", "full/", "full/keep.txt", "link"]);
      expect(await fs.readFile(ws.path("file"), "utf8")).toBe("keep");
    },
  );
});
