// The workspace of a server started without a fixed one (SR-266, `server-workspace.ts`).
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
import { rememberWorkspace } from "./recent.js";
import {
  MAX_FOLDERS_BELOW,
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
    const list = path.join(top, "cache", "reqseq", "recent-workspaces.json");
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
