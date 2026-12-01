// workspace.forget (SR-256): takes entries off the list of recent workspaces. The cross-access test
// (packages/cli/test/cross-access.test.ts, scenarios/workspace/forget.ts) runs it through every access;
// the matching rules and the refusals in detail: workspace/recent.test.ts.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommandInput, CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { lockCacheFile } from "../../workspace/cache.js";
import { RECENT_WORKSPACES_FILE, recentWorkspacesFolder, rememberWorkspace } from "../../workspace/recent.js";
import { WORKSPACE_FILE } from "../../workspace/workspace-file.js";

let fixture: FixtureWorkspace;
let home = "";

beforeAll(async () => {
  fixture = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
});

afterAll(async () => {
  await fixture.cleanup();
});

// The OS cache folder of this process (Linux, macOS, Windows) lies in a test folder.
beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-forget-")));
  for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
    vi.stubEnv(name, home);
  }
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fs.rm(home, { recursive: true, force: true, maxRetries: 3 });
});

const at = (minute: number): Date => new Date(Date.UTC(2026, 9, 27, 10, minute));

const listFile = (): string => path.join(recentWorkspacesFolder(), RECENT_WORKSPACES_FILE);

/** A fresh list with `roots`, the first one opened last (at minute `roots.length - 1` … 0). */
const listOf = async (roots: readonly string[]): Promise<void> => {
  await fs.rm(listFile(), { force: true });
  for (const [index, root] of [...roots].reverse().entries()) {
    await rememberWorkspace(root, { now: at(index) });
  }
};

/** A folder `name` in the test folder, with `reqseq-workspace.yaml` unless `workspace` is false. */
const folder = async (name: string, workspace = true): Promise<string> => {
  const root = path.join(home, name);
  await fs.mkdir(root, { recursive: true });
  if (workspace) {
    await fs.writeFile(path.join(root, WORKSPACE_FILE), "reqseq-workspace: 1\n");
  }
  return root;
};

/** workspace.forget on the workspace at `root` (default: a folder without a workspace). */
const forget = async (
  input: Partial<CommandInput<"workspace.forget">>,
  root = home,
): Promise<CommandOutput<"workspace.forget">> => {
  const workspace = new Workspace(root);
  try {
    return (await invoke("workspace.forget", input, { workspace })) as CommandOutput<"workspace.forget">;
  } finally {
    await workspace.close();
  }
};

/** The error the call rejects with, as the schema defines it. */
const refusal = async (input: Partial<CommandInput<"workspace.forget">>, root?: string): Promise<unknown> => {
  try {
    await forget(input, root);
  } catch (error) {
    return error instanceof CommandError ? error.toJSON() : error;
  }
  throw new Error("not refused");
};

/** workspace.recent, as another process reads the list (it reads the file on every call). */
const recent = async (): Promise<{ root: string; opened: string }[]> => {
  const workspace = new Workspace(fixture.root);
  try {
    const output = (await invoke("workspace.recent", {}, { workspace })) as CommandOutput<"workspace.recent">;
    return output.workspaces.map(({ root, opened }) => ({ root, opened }));
  } finally {
    await workspace.close();
  }
};

/** The names and contents of the files below `root`. */
const contents = async (root: string): Promise<Record<string, string>> => {
  const names = (await fs.readdir(root, { recursive: true })).sort();
  const files: Record<string, string> = {};
  for (const name of names) {
    const file = path.join(root, name);
    files[name] = (await fs.stat(file)).isFile() ? await fs.readFile(file, "utf8") : "<folder>";
  }
  return files;
};

/** `fs.stat` that answers `answer` for `<root>/reqseq-workspace.yaml` of `root`, else as it is. */
const statFor = (root: string, answer: () => Promise<never>): void => {
  const stat = fs.stat.bind(fs);
  vi.spyOn(fs, "stat").mockImplementation((...args: Parameters<typeof fs.stat>) =>
    String(args[0]) === path.join(root, WORKSPACE_FILE) ? answer() : stat(...args),
  );
};

describe("workspace.forget", () => {
  it("[SR-256/AK-mh43] takes a named workspace off the list, keeps the others with their times, and leaves its folder as it is", async () => {
    const a = path.join(home, "gone");
    const b = await folder("b");
    const c = await folder("c");
    await listOf([a, b, c]);
    const before = await recent();

    // A gone folder, named as workspace.recent gives it, from a folder without a workspace.
    expect(await forget({ roots: [a] })).toEqual({
      answer: "Took 1 workspace off the list of recent workspaces.",
      removed: [a],
      notInList: [],
      notChecked: [],
    });
    expect(await recent()).toEqual(before.slice(1));

    // An existing folder, from a workspace whose repositories do not hold it: the folder stays as it was.
    const files = await contents(b);
    expect((await forget({ roots: [b] }, fixture.root)).removed).toEqual([b]);
    expect(await contents(b)).toEqual(files);
    expect(await recent()).toEqual(before.slice(2));

    // The last entry: workspace.recent then gives none.
    await forget({ roots: [c] });
    expect(await recent()).toEqual([]);
  });

  it("[SR-256/AK-mh43] takes the path with links resolved and a trailing separator, never another spelling, and never looks the path up", async () => {
    const target = await folder("target");
    const other = await folder("other");
    const link = path.join(home, "link");
    await fs.symlink(target, link, "junction");
    await listOf([link, other]);

    // The other spellings of `.` and `..` parts and a double separator name no entry.
    const spellings = [
      `${home}${path.sep}.${path.sep}link`,
      `${home}${path.sep}x${path.sep}..${path.sep}link`,
      `${link}${path.sep}${path.sep}`,
    ];
    expect(await forget({ roots: spellings })).toEqual({
      answer: "Took 0 workspaces off the list of recent workspaces; 3 paths not in the list.",
      removed: [],
      notInList: spellings,
      notChecked: [],
    });

    // The link points elsewhere now: its path still names its own entry only, as the list holds it.
    await fs.rm(link);
    await fs.symlink(other, link, "junction");
    // No file-system call at the given path: neither looked at nor resolved.
    const touched: string[] = [];
    for (const name of ["stat", "lstat", "realpath", "access", "readdir", "opendir"] as const) {
      const original = fs[name].bind(fs) as (...args: unknown[]) => Promise<unknown>;
      vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
        touched.push(String(args[0]));
        return original(...args);
      }) as never);
    }
    expect((await forget({ roots: [`${link}${path.sep}`] })).removed).toEqual([link]);
    expect(touched.filter((file) => file.startsWith(link))).toEqual([]);
    vi.restoreAllMocks();
    expect((await recent()).map(({ root }) => root)).toEqual([other]);

    // The path with links resolved, as the list stored it for the link, also once the link is gone.
    await fs.rm(link);
    await fs.symlink(target, link, "junction");
    await listOf([link, other]);
    await fs.rm(link);
    expect((await forget({ roots: [target] })).removed).toEqual([link]);
    expect((await recent()).map(({ root }) => root)).toEqual([other]);
  });

  it("[SR-256/AK-t34c] with missing, takes off exactly the entries found without reqseq-workspace.yaml, once each", async () => {
    const present = await folder("present");
    const empty = await folder("empty", false);
    const gone = path.join(home, "gone");
    const unreadable = await folder("unreadable");
    await listOf([present, empty, gone, unreadable]);
    statFor(unreadable, () => Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" })));

    // `empty` is also named: it goes once, and the named `gone` needs no check to go.
    expect(await forget({ roots: [empty, gone], missing: true })).toEqual({
      answer: "Took 2 workspaces off the list of recent workspaces; 1 workspace not checked.",
      removed: [empty, gone],
      notInList: [],
      notChecked: [unreadable],
    });
    expect(await recent()).toEqual([
      { root: present, opened: at(3).toISOString() },
      { root: unreadable, opened: at(0).toISOString() },
    ]);
  });

  it("[SR-256/AK-t34c] keeps an entry without an answer within 1 s, and one marked again after its check", async () => {
    const slow = await folder("slow");
    const again = path.join(home, "again");
    await listOf([slow, again]);
    const stat = fs.stat.bind(fs);
    vi.spyOn(fs, "stat").mockImplementation(async (...args: Parameters<typeof fs.stat>) => {
      const file = String(args[0]);
      if (file === path.join(slow, WORKSPACE_FILE)) {
        return new Promise(() => undefined);
      }
      if (file === path.join(again, WORKSPACE_FILE)) {
        // Opened again by another process between the check and the write.
        await rememberWorkspace(again, { now: at(10) });
      }
      return stat(...args);
    });

    const started = Date.now();
    expect(await forget({ missing: true })).toEqual({
      answer: "Took 0 workspaces off the list of recent workspaces; 1 workspace not checked.",
      removed: [],
      notInList: [],
      notChecked: [slow],
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(await recent()).toEqual([
      { root: again, opened: at(10).toISOString() },
      { root: slow, opened: at(1).toISOString() },
    ]);
  });

  it("[SR-256/AK-ckgw] names a path that names no entry, takes off the others, and writes or creates no list for nothing", async () => {
    const a = await folder("a");
    const b = await folder("b");
    const elsewhere = path.join(home, "elsewhere");

    // No list: nothing created.
    expect(await forget({ roots: [elsewhere], missing: true })).toEqual({
      answer: "Took 0 workspaces off the list of recent workspaces; 1 path not in the list.",
      removed: [],
      notInList: [elsewhere],
      notChecked: [],
    });
    await expect(fs.stat(recentWorkspacesFolder())).rejects.toThrow();

    // A list in a form ReqSeq does not write itself: written again, it would change.
    const list = {
      format: 1,
      workspaces: [a, b].map((root, minute) => ({ root, key: root, opened: at(minute).toISOString() })),
    };
    await fs.mkdir(recentWorkspacesFolder(), { recursive: true });
    await fs.writeFile(listFile(), JSON.stringify(list));
    expect((await forget({ roots: [elsewhere] })).notInList).toEqual([elsewhere]);
    expect((await forget({ missing: true })).removed).toEqual([]);
    expect(await fs.readFile(listFile(), "utf8")).toBe(JSON.stringify(list));

    // One named path in the list, one not.
    expect(await forget({ roots: [elsewhere, a] })).toMatchObject({ removed: [a], notInList: [elsewhere] });
    expect((await recent()).map(({ root }) => root)).toEqual([b]);
  });

  it("[SR-256/AK-g0jv] refuses a list it cannot read, and with something to take off one it cannot write, changing nothing", async () => {
    const a = await folder("a");
    await fs.mkdir(recentWorkspacesFolder(), { recursive: true });
    for (const content of ["not a list\n", "", "[]", JSON.stringify({ format: 2, workspaces: [] })]) {
      await fs.writeFile(listFile(), content);
      // Also with nothing to take off.
      expect(await refusal({ roots: [path.join(home, "elsewhere")], missing: true })).toEqual({
        code: "file.faulty",
        message:
          "Nothing taken off: the list of recent workspaces cannot be read, or it is no list of ReqSeq; move the file recent-workspaces.json in the folder reqseq of the OS cache folder away",
        details: { reason: "unreadable" },
      });
      expect(await fs.readFile(listFile(), "utf8")).toBe(content);
    }

    await listOf([a]);
    const text = await fs.readFile(listFile(), "utf8");
    const lock = await lockCacheFile(recentWorkspacesFolder(), RECENT_WORKSPACES_FILE);
    onTestFinished(async () => {
      await lock?.release();
    });
    expect(await refusal({ roots: [a] })).toEqual({
      code: "file.changed-on-disk",
      message:
        "Nothing taken off: another process is writing the list of recent workspaces; run the command again",
      details: { reason: "locked" },
    });
    // Nothing to take off: no refusal while the list is locked.
    expect((await forget({ roots: [path.join(home, "elsewhere")] })).removed).toEqual([]);
    await lock?.release();

    const open = fs.open.bind(fs);
    vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) =>
      String(args[0]).endsWith(".reqseq-tmp")
        ? Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }))
        : open(...args),
    );
    expect(await refusal({ roots: [a] })).toEqual({
      code: "file.read-only",
      message:
        "Nothing taken off: the list of recent workspaces cannot be written; check the permissions of the folder reqseq in the OS cache folder",
      details: { reason: "unwritable" },
    });
    expect(await fs.readFile(listFile(), "utf8")).toBe(text);
  });

  it("[SR-256/AK-g0jv] refuses to write the list inside a repository of the workspace it runs on (D-036)", async () => {
    for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
      vi.stubEnv(name, fixture.root);
    }
    const before = await contents(fixture.root);
    // Nothing to take off: no list, nothing refused.
    expect((await forget({ roots: [home] }, fixture.root)).notInList).toEqual([home]);
    // An entry to take off.
    await rememberWorkspace(home, { now: at(1) });
    const listed = await contents(fixture.root);
    expect(await refusal({ roots: [home] }, fixture.root)).toEqual({
      code: "file.read-only",
      message:
        "Nothing taken off: the list of recent workspaces would lie inside a repository of this workspace, and ReqSeq never writes into a working tree; point XDG_CACHE_HOME or LOCALAPPDATA elsewhere",
      details: { reason: "inside-repository" },
    });
    expect(await contents(fixture.root)).toEqual(listed);
    // The first folder of the cache path below the root: `reqseq` on Linux and Windows, `Library` on macOS.
    const [top = ""] = path.relative(fixture.root, recentWorkspacesFolder()).split(path.sep);
    await fs.rm(path.join(fixture.root, top), { recursive: true });
    expect(await contents(fixture.root)).toEqual(before);
  });

  it("[SR-256/AK-qcbh] refuses an input that names nothing or a path it cannot hold, before it reads the list", async () => {
    // A list that cannot be read: each refusal is of the input, not of the list.
    await fs.mkdir(recentWorkspacesFolder(), { recursive: true });
    await fs.writeFile(listFile(), "not a list\n");
    const absolute = path.join(home, "a");
    const inputs: Partial<CommandInput<"workspace.forget">>[] = [
      {},
      { roots: [] },
      { missing: false },
      { roots: Array.from({ length: 21 }, (_, n) => `${absolute}${String(n)}`) },
      { roots: [absolute, "relative"], missing: true },
      { roots: [`${absolute}\u0000`] },
      { roots: [`${absolute}${"x".repeat(4096)}`] },
    ];
    const refusals = [];
    for (const input of inputs) {
      refusals.push(await refusal(input));
    }
    expect(refusals.map((each) => (each as { code: string }).code)).toEqual(
      inputs.map(() => "input.invalid"),
    );
    expect(refusals.slice(0, 3)).toEqual(
      Array.from({ length: 3 }, () => ({
        code: "input.invalid",
        message:
          "Nothing to take off: name the paths of workspaces as workspace.recent gives them, or ask for those whose reqseq-workspace.yaml is missing",
        details: { field: "roots", reason: "nothing-named" },
      })),
    );
    expect(refusals.slice(4, 6)).toEqual([
      {
        code: "input.invalid",
        message: "Path 2 of roots is not an absolute path without NUL: name it as workspace.recent gives it",
        details: { field: "roots", index: 1, reason: "not-absolute" },
      },
      {
        code: "input.invalid",
        message: "Path 1 of roots is not an absolute path without NUL: name it as workspace.recent gives it",
        details: { field: "roots", index: 0, reason: "not-absolute" },
      },
    ]);
    expect(await fs.readFile(listFile(), "utf8")).toBe("not a list\n");
  });
});
