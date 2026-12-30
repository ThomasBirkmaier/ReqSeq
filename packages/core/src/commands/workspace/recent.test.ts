// workspace.recent (SR-131): the list of the workspaces opened last, as a read command. The cross-access test (packages/cli/test/cross-access.test.ts) runs it through every access.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { RECENT_WORKSPACES_FILE, recentWorkspacesFolder, rememberWorkspace } from "../../workspace/recent.js";
import { WORKSPACE_FILE } from "../../workspace/workspace-file.js";

let top = "";

// The OS cache folder of this process (Linux, macOS, Windows) lies in the test folder.
beforeEach(async () => {
  top = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-workspace-recent-")));
  for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
    vi.stubEnv(name, path.join(top, "home"));
  }
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(top, { recursive: true, force: true, maxRetries: 3 });
});

/** A folder `name` in the test folder, with `reqseq-workspace.yaml` unless `workspace` is false. */
const folder = async (name: string, workspace = true): Promise<string> => {
  const root = path.join(top, name);
  await fs.mkdir(root, { recursive: true });
  if (workspace) {
    await fs.writeFile(path.join(root, WORKSPACE_FILE), "reqseq-workspace: 1\n");
  }
  return root;
};

const at = (minute: number): Date => new Date(Date.UTC(2026, 9, 27, 10, minute));

/** workspace.recent on a workspace object of `root` (a folder that need not hold a workspace). */
const recent = async (root: string): Promise<CommandOutput<"workspace.recent">> => {
  const workspace = new Workspace(root);
  try {
    return (await invoke("workspace.recent", {}, { workspace })) as CommandOutput<"workspace.recent">;
  } finally {
    await workspace.close();
  }
};

/** Every file below `root`, relative, with its text. */
const filesOf = async (root: string): Promise<Record<string, string>> => {
  const entries = await fs.readdir(root, { recursive: true, withFileTypes: true });
  const files = entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [path.relative(root, file), await fs.readFile(file, "utf8")]),
    ),
  ) as Record<string, string>;
};

describe("workspace.recent (SR-131)", () => {
  it("[SR-131/AK-y2k4] workspace.recent lists the recent workspaces, the last opened first, with whether each still holds a workspace", async () => {
    const wind = await folder("wind");
    const rain = await folder("rain");
    const gone = await folder("gone", false);
    await rememberWorkspace(gone, { now: at(1) });
    await rememberWorkspace(wind, { now: at(2) });
    await rememberWorkspace(rain, { now: at(3) });
    await rememberWorkspace(wind, { now: at(4) });

    expect(await recent(rain)).toEqual({
      answer: "The list of recent workspaces holds 3 workspaces.",
      workspaces: [
        { root: wind, opened: at(4).toISOString(), exists: true },
        { root: rain, opened: at(3).toISOString(), exists: true },
        { root: gone, opened: at(1).toISOString(), exists: false },
      ],
    });
  });

  it("gives the same list from a folder without a workspace, and reads nothing of the workspace of the call", async () => {
    const wind = await folder("wind");
    await rememberWorkspace(wind, { now: at(2) });
    const elsewhere = await folder("elsewhere", false);

    const expected = {
      answer: "The list of recent workspaces holds 1 workspace.",
      workspaces: [{ root: wind, opened: at(2).toISOString(), exists: true }],
    };
    expect(await recent(elsewhere)).toEqual(expected);
    expect(await recent(path.join(top, "not-there"))).toEqual(expected);
  });

  it("names each workspace as its workspace file does, and leaves the name out where the file gives none", async () => {
    const files: readonly (readonly [string, string])[] = [
      ["named", "reqseq-workspace: 1\nname: Weather station\n"],
      ["timeout", "name: timeout\n"],
      ["nameless", "reqseq-workspace: 1\n"],
      ["number", "name: 7\n"],
      ["empty", 'name: ""\n'],
      ["blank", ""],
      ["faulty", "name: [\n"],
      ["large", `name: Large\n#${"x".repeat(64 * 1024)}\n`],
    ];
    for (const [minute, [name, text]] of files.toReversed().entries()) {
      const root = await folder(name);
      await fs.writeFile(path.join(root, WORKSPACE_FILE), text);
      await rememberWorkspace(root, { now: at(minute) });
    }
    const { workspaces } = await recent(top);
    expect(workspaces.map(({ root, name, exists }) => [path.basename(root), name, exists])).toEqual([
      ["named", "Weather station", true],
      ["timeout", "timeout", true],
      ...["nameless", "number", "empty", "blank", "faulty", "large"].map((root) => [root, undefined, true]),
    ]);
  });

  it("a workspace file that does not answer takes no name but its own", async () => {
    for (const [minute, name] of ["c", "b", "a", "slow"].entries()) {
      const root = await folder(name);
      await fs.writeFile(path.join(root, WORKSPACE_FILE), `name: ${name}\n`);
      await rememberWorkspace(root, { now: at(minute) });
    }
    const open = fs.open.bind(fs);
    let answer = (): void => undefined;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const spy = vi.spyOn(fs, "open").mockImplementation(async (file, ...rest) => {
      if (String(file).includes(`${path.sep}slow${path.sep}`)) {
        await answered;
      }
      return open(file, ...rest);
    });
    const names = async (): Promise<unknown> => (await recent(top)).workspaces.map((w) => w.name);
    // The second call waits for the read that hangs, and does not start another one.
    expect(await names()).toEqual([undefined, "a", "b", "c"]);
    expect(await names()).toEqual([undefined, "a", "b", "c"]);
    const slow = spy.mock.calls.filter(([file]) => String(file).includes(`${path.sep}slow${path.sep}`));
    expect(slow).toHaveLength(1);
    answer();
    await vi.waitFor(async () => {
      expect(await names()).toEqual(["slow", "a", "b", "c"]);
    });
    spy.mockRestore();
  });

  it("is the empty list when the app recorded none", async () => {
    expect(await recent(await folder("wind"))).toEqual({
      answer: "The list of recent workspaces holds 0 workspaces.",
      workspaces: [],
    });
  });

  it("writes nothing: neither the list nor the workspace changes", async () => {
    const wind = await folder("wind");
    await rememberWorkspace(wind, { now: at(2) });
    const list = path.join(recentWorkspacesFolder(), RECENT_WORKSPACES_FILE);
    const before = { cache: await filesOf(path.join(top, "home")), workspace: await filesOf(wind) };
    const { mtimeMs } = await fs.stat(list);

    await recent(wind);

    expect({ cache: await filesOf(path.join(top, "home")), workspace: await filesOf(wind) }).toEqual(before);
    expect((await fs.stat(list)).mtimeMs).toBe(mtimeMs);
  });
});
