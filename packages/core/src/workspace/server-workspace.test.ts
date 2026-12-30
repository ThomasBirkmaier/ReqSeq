// The workspace of a server started without a fixed one (SR-266, `server-workspace.ts`), and its switch (SR-271).
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../catalog.js";
import { Workspace, defineWorkspaceState } from "../runtime/workspace.js";
import { readGuideFacts } from "../commands/tool/guide/facts.js";
import { workspaceLayoutState } from "./layout.js";
import type { CacheEnvironment } from "./cache.js";
import { osCacheFolder } from "./cache.js";
import { RECENT_WORKSPACES_FILE, rememberWorkspace } from "./recent.js";
import type { SourceStartOptions } from "./server-workspace.js";
import {
  MAX_FOLDERS_BELOW,
  WORKSPACE_SWITCH_TOOL,
  WorkspaceSource,
  recentWorkspace,
  searchStart,
  searchWorkspace,
} from "./server-workspace.js";
import { WORKSPACE_FILE } from "./workspace-file.js";

let top = "";
let environment: CacheEnvironment;

beforeEach(async () => {
  top = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-server-ws-")));
  const cache = path.join(top, "cache");
  environment = {
    platform: process.platform,
    env: { XDG_CACHE_HOME: cache, LOCALAPPDATA: cache },
    home: cache,
  };
});

afterEach(async () => {
  await fs.rm(top, { recursive: true, force: true, maxRetries: 3 });
});

/** A folder below the test folder, with `reqseq-workspace.yaml` when `workspace` is true. */
const folder = async (name: string, workspace = false): Promise<string> => {
  const root = path.join(top, name);
  await fs.mkdir(root, { recursive: true });
  if (workspace) {
    await fs.writeFile(path.join(root, WORKSPACE_FILE), "reqseq-workspace: 1\n");
  }
  return root;
};

const refusal = (choice: Awaited<ReturnType<typeof searchWorkspace>>): CommandError => {
  if (!("refusal" in choice)) {
    throw new Error(`expected a refusal, got ${choice.root}`);
  }
  return choice.refusal;
};

describe("searchStart", () => {
  it("[SR-266/AK-tzmn] starts in the working folder, or in the readable absolute folder the variable names", async () => {
    const cwd = await folder("cwd");
    const named = await folder("named");
    await fs.writeFile(path.join(top, "file"), "");
    expect(await searchStart({ cwd })).toBe(cwd);
    expect(await searchStart({ cwd, variable: "START", env: { START: named } })).toBe(named);
    // Not set, empty, relative, a network path, missing, a file: the working folder.
    for (const value of [
      undefined,
      "",
      "named",
      "//server/share",
      "\\\\server\\share",
      path.join(top, "gone"),
      path.join(top, "file"),
    ]) {
      expect(await searchStart({ cwd, variable: "START", env: { START: value } }), String(value)).toBe(cwd);
    }
    // On Windows, any two of `/` and `\` at the start name a network share too (SR-078): not opened, even if it
    // would answer. Elsewhere `/\server\share` is a local folder.
    const opendir = vi
      .spyOn(fs, "opendir")
      .mockResolvedValue({ close: () => Promise.resolve() } as unknown as Awaited<
        ReturnType<typeof fs.opendir>
      >);
    try {
      for (const value of ["/\\server\\share", "\\/server/share"]) {
        expect(
          await searchStart({ cwd, variable: "START", env: { START: value }, platform: "win32" }),
          value,
        ).toBe(cwd);
      }
      expect(opendir).not.toHaveBeenCalled();
      expect(
        await searchStart({ cwd, variable: "START", env: { START: "/\\server" }, platform: "linux" }),
      ).toBe(path.resolve("/\\server"));
    } finally {
      opendir.mockRestore();
    }
  });

  it("[SR-266/AK-tzmn] starts in the working folder when the named folder does not answer within 1 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const cwd = path.join(top, "cwd");
    let answer = (): void => undefined;
    // A late answer is closed; a failure of that close goes nowhere.
    const closed = vi.fn(() => Promise.reject(new Error("close failed")));
    const opendir = vi.spyOn(fs, "opendir").mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => {
            resolve({ close: closed } as unknown as Awaited<ReturnType<typeof fs.opendir>>);
          };
        }),
    );
    try {
      const started = searchStart({ cwd, variable: "START", env: { START: path.join(top, "share") } });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await started).toBe(cwd);
      answer();
      await vi.waitFor(() => {
        expect(closed).toHaveBeenCalled();
      });
    } finally {
      opendir.mockRestore();
      vi.useRealTimers();
    }
  });

  it("reads the process environment without env", async () => {
    const cwd = await folder("cwd");
    expect(await searchStart({ cwd, variable: "REQSEQ_TEST_UNSET_VARIABLE" })).toBe(cwd);
  });
});

describe("searchWorkspace", () => {
  it("[SR-266/AK-tzmn] takes the workspace upwards first, as without --workspace", async () => {
    const root = await folder("repo", true);
    await folder("repo/spec", true);
    const start = await folder("repo/src/deep");
    expect(await searchWorkspace(start)).toEqual({ root });
  });

  it("[SR-266/AK-tzmn] takes the one folder directly below with a workspace file, not the practices folder", async () => {
    const start = await folder("repo");
    const spec = await folder("repo/spec", true);
    await folder("repo/reqseq-practices", true);
    await folder("repo/src");
    await folder("repo/docs/deeper", true);
    expect(await searchWorkspace(start)).toEqual({ root: spec });
  });

  it("[SR-266/AK-tzmn] follows no link below the start", async () => {
    const start = await folder("repo");
    const target = await folder("elsewhere", true);
    try {
      await fs.symlink(target, path.join(start, "link"), "junction");
    } catch {
      return; // A system that allows no links has none to follow.
    }
    expect(await searchWorkspace(start)).toEqual({ root: start });
  });

  it("[SR-266/AK-tzmn] takes the start itself when it finds none, as a folder without --workspace", async () => {
    const start = await folder("empty");
    await folder("empty/reqseq-practices", true);
    expect(await searchWorkspace(start)).toEqual({ root: start });
    const missing = path.join(top, "missing");
    expect(await searchWorkspace(missing)).toEqual({ root: missing });
  });

  it("[SR-266/AK-tzmn] takes none of several and names them in the refusal", async () => {
    const start = await folder("repo");
    await folder("repo/b", true);
    await folder("repo/a", true);
    const error = refusal(await searchWorkspace(start));
    expect(error.code).toBe("workspace.not-found");
    expect(error.message).toBe(
      `No workspace taken: several folders directly below ${start} hold ${WORKSPACE_FILE}: a, b; name one with --workspace`,
    );
    expect(error.details).toEqual({ file: WORKSPACE_FILE, below: ["a", "b"] });
  });

  it("[SR-266/AK-tzmn] takes none below a start with more than 200 folders, and names the cause", async () => {
    const start = await folder("many");
    await Promise.all(
      Array.from({ length: MAX_FOLDERS_BELOW + 1 }, (_, i) => fs.mkdir(path.join(start, `f${String(i)}`))),
    );
    await fs.writeFile(path.join(start, "f0", WORKSPACE_FILE), "reqseq-workspace: 1\n");
    const error = refusal(await searchWorkspace(start));
    expect(error.message).toBe(
      `No workspace taken: 201 folders lie directly below ${start}, more than 200 are not searched; name one with --workspace`,
    );
    expect(error.details).toEqual({ file: WORKSPACE_FILE });
    // 200 are searched.
    await fs.rm(path.join(start, "f200"), { recursive: true });
    expect(await searchWorkspace(start)).toEqual({ root: path.join(start, "f0") });
  });

  it("[SR-266/AK-tzmn] takes none when the start does not answer within 1 s, and names the cause", async () => {
    const start = await folder("share");
    const hanging = { readdir: () => new Promise<readonly Dirent[]>(() => undefined), stat: fs.stat };
    const error = refusal(await searchWorkspace(start, { fileSystem: hanging, timeoutMs: 20 }));
    expect(error.message).toBe(
      `No workspace taken: ${start} did not answer within 0.02 s; name one with --workspace`,
    );
  });

  it("passes on a failure of the look below", async () => {
    const start = await folder("broken");
    const failing = { readdir: () => Promise.reject(new Error("boom")), stat: fs.stat };
    // A start that cannot be read has no folders below.
    expect(await searchWorkspace(start, { fileSystem: failing })).toEqual({ root: start });
    const throwing = {
      readdir: () => Promise.resolve([{ isDirectory: () => true, name: "x" } as Dirent]),
      stat: () => Promise.reject(new Error("no")),
    };
    expect(await searchWorkspace(start, { fileSystem: throwing })).toEqual({ root: start });
  });
});

describe("recentWorkspace", () => {
  it("[SR-266/AK-f5jx] takes the first entry of the list and no other", async () => {
    const older = await folder("older", true);
    const newer = await folder("newer", true);
    await rememberWorkspace(older, { environment, now: new Date(Date.UTC(2026, 0, 1)) });
    await rememberWorkspace(newer, { environment, now: new Date(Date.UTC(2026, 0, 2)) });
    expect(await recentWorkspace({ environment })).toEqual({ root: newer });
    await fs.rm(path.join(newer, WORKSPACE_FILE));
    const error = (await recentWorkspace({ environment })) as { refusal: CommandError };
    expect(error.refusal.code).toBe("workspace.not-found");
    expect(error.refusal.message).toBe(
      `No workspace is open: ${newer}, the first entry of the list of recently opened workspaces, holds no ${WORKSPACE_FILE}; open or create a workspace in the web UI, then call again`,
    );
    expect(error.refusal.details).toEqual({ file: WORKSPACE_FILE });
  });

  it("[SR-266/AK-f5jx] takes none without a list, with an empty one or one that cannot be read", async () => {
    const message =
      "No workspace is open: the list of recently opened workspaces has no entry or cannot be read; open or create a workspace in the web UI, then call again";
    const none = (await recentWorkspace({ environment })) as { refusal: CommandError };
    expect(none.refusal.message).toBe(message);
    expect(none.refusal.details).toBeUndefined();
    const list = path.join(osCacheFolder(environment), "reqseq", RECENT_WORKSPACES_FILE);
    await fs.mkdir(path.dirname(list), { recursive: true });
    for (const text of ['{"format":1,"workspaces":[]}', "", "[1]"]) {
      await fs.writeFile(list, text);
      expect(((await recentWorkspace({ environment })) as { refusal: CommandError }).refusal.message).toBe(
        message,
      );
    }
  });

  it("[SR-266/AK-f5jx] takes none when the first entry does not answer within 1 s", async () => {
    const root = await folder("share", true);
    await rememberWorkspace(root, { environment });
    const error = (await recentWorkspace({ environment, check: () => Promise.resolve(["timeout"]) })) as {
      refusal: CommandError;
    };
    expect(error.refusal.message).toBe(
      `No workspace is open: ${root}, the first entry of the list of recently opened workspaces, did not answer within 1 s; open or create a workspace in the web UI, then call again`,
    );
  });
});

describe("WorkspaceSource", () => {
  const probe = defineWorkspaceState("probe", (workspace) => workspace.root);
  const refused = new CommandError("workspace.not-found", "No workspace is open");

  it("gives its fixed workspace to every command and closes it", async () => {
    const workspace = new Workspace(top);
    const source = WorkspaceSource.of(workspace);
    expect(source.workspace).toBe(workspace);
    expect(source.current).toBe(workspace);
    expect(await source.forCommand("element.get")).toBe(workspace);
    await source.close();
    expect(workspace.closed).toBe(true);
  });

  it("refuses a command that needs a workspace, and runs the commands that need none on the placeholder", async () => {
    const placeholder = new Workspace(top);
    const source = new WorkspaceSource({ refusal: refused, placeholder });
    expect(source.workspace).toBeUndefined();
    expect(source.current).toBe(placeholder);
    await expect(source.forCommand("element.get")).rejects.toBe(refused);
    for (const command of ["workspace.forget", "workspace.recent"]) {
      expect(await source.forCommand(command)).toBe(placeholder);
    }
    await source.close();
    expect(placeholder.closed).toBe(true);
  });

  it("[SR-229/AK-hyqj] runs tool.guide without a workspace on one whose workspace file reads as the refusal", async () => {
    const placeholder = new Workspace(top);
    const later = new CommandError("workspace.not-found", "Still none");
    let looks = 0;
    const source = new WorkspaceSource({
      refusal: refused,
      placeholder,
      again: () => {
        looks += 1;
        return Promise.resolve(later);
      },
    });
    const guide = await source.forCommand("tool.guide");
    expect(looks).toBe(1);
    expect(guide).not.toBe(placeholder);
    expect(guide.root).toBe(placeholder.root);
    await expect(guide.get(workspaceLayoutState)).rejects.toBe(later);
    expect(guide.get(probe)).toBe(guide.root);
    expect(await readGuideFacts(guide)).toEqual({ reason: "Still none", noWorkspace: true });
    await source.close();
    expect([guide.closed, placeholder.closed]).toEqual([true, true]);
  });

  it("[SR-229/AK-hyqj] gives the guide the step of each refusal: the web UI after --recent, none after a search", async () => {
    const start = await folder("repo");
    await folder("repo/a", true);
    await folder("repo/b", true);
    const hanging = { readdir: () => new Promise<readonly Dirent[]>(() => undefined), stat: fs.stat };
    const many = await folder("many");
    await Promise.all(
      Array.from({ length: MAX_FOLDERS_BELOW + 1 }, (_, i) => fs.mkdir(path.join(many, `f${String(i)}`))),
    );
    const gone = await folder("gone", true);
    const searches = [
      refusal(await searchWorkspace(start)),
      refusal(await searchWorkspace(many)),
      refusal(await searchWorkspace(start, { fileSystem: hanging, timeoutMs: 20 })),
    ];
    const empty = refusal(await recentWorkspace({ environment }));
    await rememberWorkspace(gone, { environment });
    await fs.rm(path.join(gone, WORKSPACE_FILE));
    const recents = [
      empty,
      refusal(await recentWorkspace({ environment })),
      refusal(await recentWorkspace({ environment, check: () => Promise.resolve(["timeout"]) })),
    ];
    const stepOf = async (error: CommandError): Promise<unknown> => {
      const source = new WorkspaceSource({ refusal: error, placeholder: new Workspace(top) });
      const facts = await readGuideFacts(await source.forCommand("tool.guide"));
      await source.close();
      return facts;
    };
    for (const error of searches) {
      expect(await stepOf(error)).toEqual({ reason: error.message, noWorkspace: true, step: "none" });
    }
    for (const error of recents) {
      expect(await stepOf(error)).toEqual({ reason: error.message, noWorkspace: true, step: "web-ui" });
    }
  });

  it("[SR-266/AK-f5jx] looks again at each command that needs one, once at a time, and keeps what it takes", async () => {
    const placeholder = new Workspace(top);
    const found = new Workspace(path.join(top, "found"));
    const later = new CommandError("workspace.not-found", "Still none");
    const answers: (Workspace | CommandError)[] = [later, found];
    let looks = 0;
    const source = new WorkspaceSource({
      refusal: refused,
      placeholder,
      again: async () => {
        looks += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        const [next = found] = answers.splice(0, 1);
        return next;
      },
    });
    const taken: Workspace[] = [];
    source.onTaken((workspace) => taken.push(workspace));
    // The command that needs none does not look.
    expect(await source.forCommand("workspace.recent")).toBe(placeholder);
    expect(looks).toBe(0);
    await expect(source.forCommand("element.get")).rejects.toBe(later);
    const [a, b] = await Promise.all([source.forCommand("element.get"), source.forCommand("trace.chain")]);
    expect([a, b]).toEqual([found, found]);
    expect(looks).toBe(2);
    expect(taken).toEqual([found]);
    expect(await source.forCommand("workspace.recent")).toBe(found);
    expect(looks).toBe(2);
    await source.close();
    expect([found.closed, placeholder.closed]).toEqual([true, true]);
  });

  it("closes a workspace a running look takes after close, and looks no more", async () => {
    const placeholder = new Workspace(top);
    const late = new Workspace(path.join(top, "late"));
    let release = (): void => undefined;
    let looks = 0;
    const source = new WorkspaceSource({
      refusal: refused,
      placeholder,
      again: () => {
        looks += 1;
        return new Promise((resolve) => {
          release = () => {
            resolve(late);
          };
        });
      },
    });
    const taken: Workspace[] = [];
    source.onTaken((workspace) => taken.push(workspace));
    const command = source.forCommand("element.get");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const closing = source.close();
    release();
    await closing;
    await expect(command).rejects.toBe(refused);
    expect([late.closed, placeholder.closed, source.workspace, taken]).toEqual([true, true, undefined, []]);
    await expect(source.forCommand("element.get")).rejects.toBe(refused);
    expect(looks).toBe(1);
  });

  it("passes a failed look to its command, and closes after it", async () => {
    const placeholder = new Workspace(top);
    const failure = new Error("watch failed");
    const source = new WorkspaceSource({
      refusal: refused,
      placeholder,
      again: () =>
        new Promise((_, reject) =>
          setTimeout(() => {
            reject(failure);
          }, 5),
        ),
    });
    const command = source.forCommand("element.get");
    await source.close();
    await expect(command).rejects.toBe(failure);
    expect(placeholder.closed).toBe(true);
  });

  it("does not fail the command that took the workspace when a listener throws", async () => {
    const found = new Workspace(top);
    const source = new WorkspaceSource({
      refusal: refused,
      placeholder: found,
      again: () => Promise.resolve(found),
    });
    source.onTaken(() => {
      throw new Error("listener failed");
    });
    expect(await source.forCommand("element.get")).toBe(found);
    await source.close();
  });

  it("closes both and rejects with the first failure", async () => {
    const placeholder = new Workspace(top);
    const broken = new Workspace(top);
    broken.close = () => Promise.reject(new Error("close failed"));
    const source = new WorkspaceSource({
      refusal: refused,
      placeholder,
      again: () => Promise.resolve(broken),
    });
    await source.forCommand("element.get");
    await expect(source.close()).rejects.toThrow("close failed");
    expect(placeholder.closed).toBe(true);
  });
});

describe("WorkspaceSource.switchTo (SR-271)", () => {
  const refused = new CommandError("workspace.not-found", "No workspace is open");

  /** A workspace folder named `name` whose workspace file names it `title`; its repository and metamodel are missing. */
  const station = async (name: string, title = name): Promise<string> => {
    const root = path.join(top, name);
    await fs.mkdir(root, { recursive: true });
    await fs.writeFile(
      path.join(root, WORKSPACE_FILE),
      `reqseq-workspace: 1\nname: ${title}\nrepositories:\n  - { name: system, url: "git@example.com:s.git", main: true }\nmetamodel: { repository: system, path: metamodel }\n`,
    );
    return root;
  };

  /** Marks `roots` as opened, the last one first. */
  const opened = async (...roots: string[]): Promise<void> => {
    for (const [index, root] of roots.entries()) {
      await rememberWorkspace(root, { environment, now: new Date(Date.UTC(2026, 0, index + 1)) });
    }
  };

  // The list where rememberWorkspace keeps it: ~/Library/Caches on macOS, the cache variable elsewhere.
  const listFile = (): string => path.join(osCacheFolder(environment), "reqseq", RECENT_WORKSPACES_FILE);

  /** Opens a plain workspace, as the CLI opens a watched one. */
  const open = (root: string): Promise<Workspace> => Promise.resolve(new Workspace(root));

  const recent = () => ({ start: "recent", open, environment }) as const;

  const refusalOf = async (promise: Promise<unknown>): Promise<CommandError> => {
    const error = await promise.then(
      () => undefined,
      (e: unknown) => e,
    );
    if (!(error instanceof CommandError)) {
      throw new Error(`expected a CommandError, got ${String(error)}`);
    }
    return error;
  };

  it("[SR-271/AK-ppqk] takes the first entry, from a workspace or from none, and every call after it runs there", async () => {
    const a = await station("a", "Station A");
    const b = await station("b", "Station B");
    await opened(a, b);
    const old = new Workspace(a);
    const source = WorkspaceSource.of(old, recent());
    const taken: string[] = [];
    source.onTaken((workspace) => taken.push(workspace.root));
    // Its repository and metamodel folder are missing: the switch reads only the workspace file.
    expect(await source.switchTo({})).toEqual({
      answer: `Switched from ${a} (Station A) to ${b} (Station B). Read the agent guide again with tool_guide.`,
      switched: true,
      workspace: { path: b, name: "Station B" },
      previous: { path: a, name: "Station A" },
    });
    expect(await source.run("element.get", (workspace) => Promise.resolve(workspace.root))).toBe(b);
    expect([taken, old.closed, source.workspace?.root]).toEqual([[b], true, b]);
    await source.close();

    const none = new WorkspaceSource({ ...recent(), refusal: refused, placeholder: new Workspace(top) });
    expect(await none.switchTo({})).toEqual({
      answer: `Switched from no workspace to ${b} (Station B). Read the agent guide again with tool_guide.`,
      switched: true,
      workspace: { path: b, name: "Station B" },
      previous: null,
    });
    expect(await none.forCommand("element.get")).toBe(none.workspace);
    await none.close();
  });

  it("[SR-271/AK-pjjd] takes the entry a path names: as listed or with links resolved, with or without a separator at the end", async () => {
    const a = await station("a");
    const b = await station("b");
    const link = path.join(top, "link");
    await fs.symlink(b, link, "junction");
    // b is listed as the link, its key is b itself.
    await opened(link, a);
    const source = new WorkspaceSource({ ...recent(), refusal: refused, placeholder: new Workspace(top) });
    expect((await source.switchTo({ path: b })).workspace).toEqual({ path: link, name: "b" });
    expect((await source.switchTo({ path: `${a}${path.sep}` })).workspace).toEqual({ path: a, name: "a" });
    expect((await source.switchTo({ path: link })).workspace).toEqual({ path: link, name: "b" });
    await source.close();
  });

  it("[SR-271/AK-pjjd] takes the entry listed with exactly the path when it names several, else refuses", async () => {
    const p = await station("p");
    const q = await station("q");
    // Written as a list can hold it: the key of one entry is the root of the other.
    await fs.mkdir(path.dirname(listFile()), { recursive: true });
    const at = "2026-01-01T00:00:00.000Z";
    await fs.writeFile(
      listFile(),
      JSON.stringify({
        format: 1,
        workspaces: [
          { root: p, key: q, opened: at },
          { root: q, key: path.join(top, "r"), opened: at },
        ],
      }),
    );
    const source = new WorkspaceSource({ ...recent(), refusal: refused, placeholder: new Workspace(top) });
    expect((await source.switchTo({ path: q })).workspace.path).toBe(q);
    const several = await refusalOf(source.switchTo({ path: `${q}${path.sep}` }));
    expect([several.code, several.message, several.details]).toEqual([
      "ref.ambiguous",
      `Not switched: ${q}${path.sep} names several entries of the list of recently opened workspaces; name one exactly as workspace_recent gives it`,
      { path: `${q}${path.sep}` },
    ]);
    expect(source.workspace?.root).toBe(q);
    await source.close();
  });

  it("[SR-271/AK-b0fs] refuses a wrong path before it reads the list, a path that names no entry, and an entry it cannot take, and keeps its workspace", async () => {
    const a = await station("a");
    const source = new WorkspaceSource({ ...recent(), refusal: refused, placeholder: new Workspace(top) });
    // No list: a wrong path is refused for its text, before the list is read.
    // The path is named: in the message where it is path text, in details always (SR-271 AK3).
    const relative = await refusalOf(source.switchTo({ path: "a" }));
    expect([relative.code, relative.message, relative.details]).toEqual([
      "input.invalid",
      "Not switched: a is not absolute; name an entry as workspace_recent gives it",
      { field: "path", reason: "not-absolute", path: "a" },
    ]);
    for (const wrong of [`${a}\u0000`, `/${"x".repeat(4096)}`]) {
      const error = await refusalOf(source.switchTo({ path: wrong }));
      expect([error.code, error.message, error.details]).toEqual([
        "input.invalid",
        "Not switched: the path is longer than 4096 characters or holds NUL; name an entry as workspace_recent gives it",
        { field: "path", reason: "not-absolute", path: wrong },
      ]);
    }
    for (const shape of [null, [], "a", { path: 1 }, { root: a }]) {
      expect((await refusalOf(source.switchTo(shape))).details).toEqual({ field: "path", reason: "shape" });
    }
    const noList = await refusalOf(source.switchTo({}));
    expect([noList.code, noList.message]).toEqual([
      "workspace.not-found",
      "Not switched: the list of recently opened workspaces has no entry or cannot be read; open the folder once in the ReqSeq web UI, which records it as opened, then call workspace_switch again",
    ]);
    await fs.mkdir(path.dirname(listFile()), { recursive: true });
    await fs.writeFile(listFile(), "[1]");
    expect((await refusalOf(source.switchTo({}))).message).toBe(noList.message);
    const named = await refusalOf(source.switchTo({ path: a }));
    expect([named.code, named.message, named.details]).toEqual([
      "workspace.not-found",
      `Not switched: ${a}: the list of recently opened workspaces has no entry or cannot be read; open the folder once in the ReqSeq web UI, which records it as opened, then call workspace_switch again`,
      { path: a },
    ]);
    await opened(a);
    for (const other of [
      path.join(a, "sub"),
      `${top}${path.sep}.${path.sep}a`,
      `${top}${path.sep}${path.sep}a`,
      `${a}${path.sep}..${path.sep}a`,
    ]) {
      const error = await refusalOf(source.switchTo({ path: other }));
      expect([error.code, error.message]).toEqual([
        "workspace.not-found",
        `Not switched: ${other} names no entry of the list of recently opened workspaces; name one as workspace_recent gives it, or open the folder once in the ReqSeq web UI, which records it as opened, then call workspace_switch again`,
      ]);
    }
    await fs.writeFile(path.join(a, WORKSPACE_FILE), "name: [\n");
    const faulty = await refusalOf(source.switchTo({ path: a }));
    expect([
      faulty.code,
      faulty.message.startsWith(`Not switched to ${a}: ${WORKSPACE_FILE} is faulty: `),
    ]).toEqual(["file.faulty", true]);
    await fs.rm(path.join(a, WORKSPACE_FILE));
    const missing = await refusalOf(source.switchTo({}));
    expect([missing.code, missing.message.startsWith(`Not switched to ${a}: No ${WORKSPACE_FILE}`)]).toEqual([
      "workspace.not-found",
      true,
    ]);
    await fs.rm(a, { recursive: true });
    expect((await refusalOf(source.switchTo({}))).message).toMatch(
      `Not switched to ${a}: No ${WORKSPACE_FILE}`,
    );
    expect([source.workspace, await refusalOf(source.forCommand("element.get"))]).toEqual([
      undefined,
      refused,
    ]);
    await source.close();
  });

  it("[SR-271/AK-b0fs] refuses an entry whose folder does not answer within 1 s, or whose file cannot be read", async () => {
    const a = await station("a");
    await opened(a);
    const old = new Workspace(top);
    const hanging = WorkspaceSource.of(old, { ...recent(), readName: () => new Promise(() => undefined) });
    const late = await refusalOf(hanging.switchTo({}));
    expect([late.code, late.message, late.details]).toEqual([
      "workspace.not-found",
      `Not switched to ${a}: it did not answer within 1 s`,
      { file: WORKSPACE_FILE },
    ]);
    expect(hanging.workspace).toBe(old);
    await hanging.close();
    const failing = WorkspaceSource.of(new Workspace(top), {
      ...recent(),
      readName: () => Promise.reject(new Error("EIO")),
    });
    expect((await refusalOf(failing.switchTo({}))).message).toBe(
      `Not switched to ${a}: ${WORKSPACE_FILE} cannot be read`,
    );
    await failing.close();
  });

  it("[SR-271/AK-ppqk] names the previous workspace by its path alone when its name cannot be read within 1 s", async () => {
    const a = await station("a");
    await opened(a);
    const hanging = WorkspaceSource.of(new Workspace(top), {
      ...recent(),
      readName: (root) => (root === a ? Promise.resolve("A") : new Promise(() => undefined)),
    });
    expect((await hanging.switchTo({})).previous).toEqual({ path: top });
    await hanging.close();
    const unreadable = WorkspaceSource.of(new Workspace(path.join(top, "gone")), recent());
    expect((await unreadable.switchTo({})).previous).toEqual({ path: path.join(top, "gone") });
    await unreadable.close();
    // An old folder without an answer to the bounded check is not read (should a share hang).
    const reads: string[] = [];
    const silent = WorkspaceSource.of(new Workspace(top), {
      ...recent(),
      check: (roots) => Promise.resolve(roots.map((root) => (root === a ? true : "timeout"))),
      readName: (root) => {
        reads.push(root);
        return Promise.resolve("A");
      },
    });
    expect((await silent.switchTo({})).previous).toEqual({ path: top });
    expect(reads).toEqual([a]);
    await silent.close();
  });

  it("[SR-271/AK-bqg4] answers that it already runs on the chosen workspace, also named by its key, and changes nothing", async () => {
    const b = await station("b", "Station B");
    const link = path.join(top, "link");
    await fs.symlink(b, link, "junction");
    await opened(link);
    // Taken from the list at the start, so its root is the entry's; named here by the path with links resolved.
    const current = new Workspace(link);
    const source = WorkspaceSource.of(current, recent());
    const taken: Workspace[] = [];
    source.onTaken((workspace) => taken.push(workspace));
    expect(await source.switchTo({ path: b })).toEqual({
      answer: `The server already runs on ${link} (Station B).`,
      switched: false,
      workspace: { path: link, name: "Station B" },
    });
    expect([source.workspace, current.closed, taken]).toEqual([current, false, []]);
    await source.close();
  });

  it("[SR-271/AK-wyc1] refuses on a server started otherwise, naming how, and keeps its workspace", async () => {
    const a = await station("a");
    await opened(a);
    const cases: [SourceStartOptions, string][] = [
      [{ start: "workspace", open }, "started with --workspace"],
      [{ start: "search", open }, "started with --search"],
      [{ start: "search-from-env", open }, "started with --search-from-env"],
      [{ open }, "started without --workspace, --search, --search-from-env or --recent"],
      [{ start: "recent" }, "started without a way to open a workspace"],
    ];
    for (const [options, why] of cases) {
      const fixed = new Workspace(top);
      const source = WorkspaceSource.of(fixed, { ...options, environment });
      // Every call, also one with a path a --recent server refuses for its text (SR-271 AK3).
      for (const input of [{}, { path: a }, { path: "relative" }, null]) {
        const refusal = await refusalOf(source.switchTo(input));
        expect([refusal.code, refusal.message, refusal.details]).toEqual([
          "workspace.fixed",
          `Not switched: this MCP server was ${why}; only a server started with --recent switches its workspace`,
          { start: source.start },
        ]);
      }
      expect(source.workspace).toBe(fixed);
      await source.close();
    }
  });

  it("[SR-271/AK-s2h8] lets running calls end on the old workspace, runs calls that come meanwhile on the new one, and switches one after the other", async () => {
    const a = await station("a");
    const b = await station("b");
    await opened(b, a);
    const old = new Workspace(a);
    const source = WorkspaceSource.of(old, recent());
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = source.run("element.get", async (workspace) => {
      await held;
      return [workspace.root, workspace.closed];
    });
    const first = source.switchTo({ path: b });
    // A second switch runs after the first and compares with what it left.
    const second = source.switchTo({ path: b });
    const meanwhile = source.run("element.get", (workspace) => Promise.resolve(workspace.root));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(source.workspace).toBe(old);
    release();
    expect(await running).toEqual([a, false]);
    expect(await meanwhile).toBe(b);
    expect((await first).switched).toBe(true);
    expect((await second).switched).toBe(false);
    expect(old.closed).toBe(true);
    // A refused switch: the calls meanwhile run on the workspace it keeps.
    const refusedSwitch = source.switchTo({ path: path.join(top, "none") });
    const after = source.run("element.get", (workspace) => Promise.resolve(workspace.root));
    await expect(refusedSwitch).rejects.toBeInstanceOf(CommandError);
    expect(await after).toBe(b);
    await source.close();
  });

  it("[SR-271/AK-s2h8] runs calls and switches that arrive without a pause in their order", async () => {
    const a = await station("a");
    const b = await station("b");
    await opened(b, a);
    const source = WorkspaceSource.of(new Workspace(a), recent());
    const root = (): Promise<string> =>
      source.run("element.get", (workspace) => Promise.resolve(workspace.root));
    const switched = async (to: string): Promise<boolean> => (await source.switchTo({ path: to })).switched;
    expect(await Promise.all([root(), switched(b), root(), switched(a), root()])).toEqual([
      a,
      true,
      b,
      true,
      a,
    ]);
    await source.close();
  });

  it("[SR-271/AK-s2h8] lets a call that writes during the switch write only in the old workspace", async () => {
    const a = await station("a");
    const b = await station("b");
    await opened(b, a);
    const source = WorkspaceSource.of(new Workspace(a), recent());
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writing = source.run("element.update", async (workspace) => {
      await held;
      await fs.writeFile(path.join(workspace.root, "written.txt"), "x");
    });
    const switching = source.switchTo({ path: b });
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await writing;
    expect((await switching).switched).toBe(true);
    expect([
      await fs.readFile(path.join(a, "written.txt"), "utf8"),
      await fs.access(path.join(b, "written.txt")).then(
        () => true,
        () => false,
      ),
    ]).toEqual(["x", false]);
    await source.close();
  });

  it("[SR-271/AK-wngh] leaves the list as it is, after a switch and after a refusal", async () => {
    const a = await station("a");
    const b = await station("b");
    await opened(a, b);
    const before = await fs.readFile(listFile(), "utf8");
    const source = WorkspaceSource.of(new Workspace(a), recent());
    await source.switchTo({});
    await refusalOf(source.switchTo({ path: path.join(top, "c") }));
    await source.switchTo({ path: a });
    expect(await fs.readFile(listFile(), "utf8")).toBe(before);
    await source.close();
  });

  it("closes a workspace a switch opens while the source closes, and keeps none", async () => {
    const a = await station("a");
    await opened(a);
    let release = (): void => undefined;
    const late = new Workspace(a);
    const source = new WorkspaceSource({
      ...recent(),
      refusal: refused,
      placeholder: new Workspace(top),
      open: () =>
        new Promise((resolve) => {
          release = () => {
            resolve(late);
          };
        }),
    });
    const switching = source.switchTo({});
    await new Promise((resolve) => setTimeout(resolve, 50));
    const closing = source.close();
    release();
    await closing;
    const stopping = await refusalOf(switching);
    expect([stopping.code, stopping.message, stopping.details]).toEqual([
      "internal",
      "Not switched: the server is stopping",
      { aborted: true },
    ]);
    expect([late.closed, source.workspace]).toEqual([true, undefined]);
  });

  it("[SR-271/AK-s2h8] waits for a look that runs, so the switch decides the workspace, and leaves none open", async () => {
    const a = await station("a");
    const b = await station("b");
    await opened(a, b);
    const looked = new Workspace(a);
    let release = (): void => undefined;
    const placeholder = new Workspace(top);
    const source = new WorkspaceSource({
      ...recent(),
      refusal: refused,
      placeholder,
      again: () =>
        new Promise((resolve) => {
          release = () => {
            resolve(looked);
          };
        }),
    });
    const call = source.run("element.get", (workspace) => Promise.resolve(workspace.root));
    const switching = source.switchTo({});
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    expect(await call).toBe(a);
    const output = await switching;
    expect([output.previous, output.workspace.path, source.workspace?.root]).toEqual([
      { path: a, name: "a" },
      b,
      b,
    ]);
    const taken = source.workspace;
    await source.close();
    expect([looked.closed, taken?.closed, placeholder.closed]).toEqual([true, true, true]);
  });

  it("[SR-271/AK-pjjd] refuses a path that names two entries listed with exactly that path", async () => {
    const p = await station("p");
    await fs.mkdir(path.dirname(listFile()), { recursive: true });
    const at = "2026-01-01T00:00:00.000Z";
    await fs.writeFile(
      listFile(),
      JSON.stringify({
        format: 1,
        workspaces: [
          { root: p, key: path.join(top, "k1"), opened: at },
          { root: p, key: path.join(top, "k2"), opened: at },
        ],
      }),
    );
    const source = new WorkspaceSource({ ...recent(), refusal: refused, placeholder: new Workspace(top) });
    expect((await refusalOf(source.switchTo({ path: p }))).message).toContain("names several entries");
    // Without a path the first entry is the one.
    expect((await source.switchTo({})).workspace.path).toBe(p);
    await source.close();
  });

  it("[SR-271/AK-b0fs] refuses an entry whose bounded check has no answer within 1 s, without reading it", async () => {
    const a = await station("a");
    await opened(a);
    let reads = 0;
    const source = new WorkspaceSource({
      ...recent(),
      refusal: refused,
      placeholder: new Workspace(top),
      check: () => Promise.resolve(["timeout"]),
      readName: () => {
        reads += 1;
        return Promise.resolve("a");
      },
    });
    expect((await refusalOf(source.switchTo({}))).message).toBe(
      `Not switched to ${a}: it did not answer within 1 s`,
    );
    expect(reads).toBe(0);
    await source.close();
  });

  it("keeps a switch that succeeded when the old workspace fails to close, and keys the next comparison by the entry", async () => {
    const a = await station("a");
    const b = await station("b");
    await opened(a, b);
    const old = new Workspace(a);
    old.close = () => Promise.reject(new Error("close failed"));
    const source = WorkspaceSource.of(old, recent());
    expect((await source.switchTo({})).switched).toBe(true);
    expect((await source.switchTo({ path: b })).switched).toBe(false);
    await source.close();
  });

  it("[SR-271/AK-ppqk] takes a workspace whose name is the word timeout", async () => {
    const a = await station("a", "timeout");
    await opened(a);
    const source = WorkspaceSource.of(new Workspace(top), recent());
    expect((await source.switchTo({})).workspace).toEqual({ path: a, name: "timeout" });
    await source.close();
  });

  describe("origin (SR-161 AK5)", () => {
    /** A clock that gives `times` one after the other. */
    const clock = (...times: number[]): (() => Date) => {
      const queue = [...times];
      return () => new Date(queue.shift() ?? Number.NaN);
    };
    const at = (ms: number): string => new Date(ms).toISOString();

    it("[SR-161/AK-gdzf] names the start option of a workspace the server has from its start on, without a time", async () => {
      const cases: [SourceStartOptions, string][] = [
        [{ start: "workspace" }, "workspace-option"],
        [{}, "working-folder"],
        [{ start: "search" }, "search"],
        [{ start: "search-from-env" }, "search-from-env"],
        [{ start: "recent", open }, "recent-at-start"],
      ];
      for (const [options, kind] of cases) {
        const fixed = new Workspace(top);
        const source = WorkspaceSource.of(fixed, { ...options, environment });
        expect(source.origin).toEqual({ kind });
        expect(
          await source.run("tool.info", (workspace, origin) => Promise.resolve([workspace, origin])),
        ).toEqual([fixed, { kind }]);
        await source.close();
      }
    });

    it("[SR-161/AK-gdzf] names none while there is none, and the time a look took one after the start", async () => {
      const placeholder = new Workspace(top);
      const found = new Workspace(path.join(top, "found"));
      const answers: (Workspace | CommandError)[] = [refused, found];
      const source = new WorkspaceSource({
        ...recent(),
        refusal: refused,
        placeholder,
        now: clock(Date.UTC(2026, 11, 7, 20, 30)),
        again: () => Promise.resolve(answers.shift() ?? refused),
      });
      expect(source.origin).toBeUndefined();
      expect(await source.run("workspace.recent", (_, origin) => Promise.resolve(origin))).toBeUndefined();
      await expect(source.run("element.get", () => Promise.resolve())).rejects.toBe(refused);
      expect(await source.run("tool.guide", (_, origin) => Promise.resolve(origin))).toEqual({
        kind: "recent-after-start",
        at: at(Date.UTC(2026, 11, 7, 20, 30)),
      });
      await source.close();
    });

    it("[SR-161/AK-gdzf] names the time of the last switch that took another workspace or one while there was none", async () => {
      const a = await station("a");
      const b = await station("b");
      await opened(a, b);
      const t1 = Date.UTC(2026, 11, 7, 21);
      const t2 = Date.UTC(2026, 11, 7, 22);
      const none = new WorkspaceSource({
        ...recent(),
        refusal: refused,
        placeholder: new Workspace(top),
        now: clock(t1, t2),
      });
      expect((await none.switchTo({})).switched).toBe(true);
      expect(none.origin).toEqual({ kind: "switched", at: at(t1) });
      // A switch to the workspace it runs on, and a refused one, change nothing.
      expect((await none.switchTo({ path: b })).switched).toBe(false);
      await expect(none.switchTo({ path: path.join(top, "x") })).rejects.toBeInstanceOf(CommandError);
      expect(none.origin).toEqual({ kind: "switched", at: at(t1) });
      expect((await none.switchTo({ path: a })).switched).toBe(true);
      expect(await none.run("tool.info", (_, origin) => Promise.resolve(origin))).toEqual({
        kind: "switched",
        at: at(t2),
      });
      await none.close();

      // Taken from the list at the start: a switch to the same workspace keeps that origin.
      const kept = WorkspaceSource.of(new Workspace(b), { ...recent(), now: clock(t1) });
      expect((await kept.switchTo({})).switched).toBe(false);
      expect(kept.origin).toEqual({ kind: "recent-at-start" });
      await kept.close();
    });

    it("takes the system clock by default", async () => {
      const a = await station("a");
      await opened(a);
      const source = new WorkspaceSource({ ...recent(), refusal: refused, placeholder: new Workspace(top) });
      const heard: Date[] = [];
      source.onTaken((_, at) => heard.push(at));
      const before = Date.now();
      await source.switchTo({});
      const origin = source.origin as { readonly at?: string } | undefined;
      const time = Date.parse(origin?.at ?? "");
      expect(time >= before && time <= Date.now()).toBe(true);
      // The listeners hear the same instant, which the MCP server records as the connection's begin.
      expect(heard.map((at) => at.toISOString())).toEqual([origin?.at]);
      await source.close();
    });
  });

  it("is a tool outside the catalog that takes at most a path", () => {
    expect(WORKSPACE_SWITCH_TOOL.name).toBe("workspace_switch");
    expect(WORKSPACE_SWITCH_TOOL.inputSchema.additionalProperties).toBe(false);
    expect(Object.keys(WORKSPACE_SWITCH_TOOL.inputSchema.properties)).toEqual(["path"]);
  });
});
