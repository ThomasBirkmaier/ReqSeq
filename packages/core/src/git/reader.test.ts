import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace, MadeCommit } from "@reqseq/testkit";
import type * as ChildProcess from "node:child_process";
import type { ExecFileOptions, SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { gitProgram } from "./program.js";
import * as reader from "./reader.js";
import type { ObjectInfos, ObjectReader } from "./reader.js";
import {
  changedPaths,
  commitBlobs,
  commitsBetween,
  fileHistory,
  fileMoves,
  headCommit,
  headFiles,
  symbolicHead,
  trackedChanges,
  firstParentChanges,
  historyRange,
  openObjectReader,
  resolveCommit,
  trackedFile,
  workTreeOf,
} from "./reader.js";

interface Call {
  readonly file: string;
  readonly args: readonly string[];
  readonly options: ExecFileOptions | SpawnOptions;
}

type Callback = (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void;

/** A canned answer instead of running git: an error or stdout. */
type Fake = { readonly error: Error } | { readonly stdout: string };

/** A canned `cat-file` process: what it prints once it read its first input, and how it ends. */
interface FakeProcess {
  readonly output?: readonly (string | Buffer)[];
  readonly errors?: string;
  /** Exit code after the output; left out, it runs until it is killed. */
  readonly code?: number;
  /** An error instead of a start (a missing program). */
  readonly error?: Error;
}

// Records the calls of the reader (not those of the testkit) and passes them on to the real
// execFile and spawn, unless a test sets a fake answer (fake git output, timeouts, a missing
// program, an old git).
const mock = vi.hoisted(() => ({
  calls: [] as Call[],
  fake: undefined as Fake | ((args: readonly string[]) => Fake | undefined) | undefined,
  process: undefined as ((args: readonly string[]) => FakeProcess | undefined) | undefined,
  dropped: [] as string[],
}));

/** A child process that plays `run`. */
const fakeChild = (run: FakeProcess): EventEmitter => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let closed = false;
  const child = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr,
    kill: (): boolean => {
      close(null);
      return true;
    },
  });
  const close = (code: number | null): void => {
    if (!closed) {
      closed = true;
      stdout.end();
      stderr.end();
      // After the output is read.
      setImmediate(() => child.emit("close", code));
    }
  };
  if (run.error !== undefined) {
    const error = run.error;
    setImmediate(() => {
      child.emit("error", error);
      close(-2);
    });
    return child;
  }
  let started = false;
  const start = (): void => {
    if (started) {
      return;
    }
    started = true;
    // The reader may stop it after any piece it read.
    for (const chunk of run.output ?? []) {
      if (!closed) {
        stdout.write(chunk);
      }
    }
    if (!closed) {
      stderr.write(run.errors ?? "");
    }
    if (run.code !== undefined) {
      close(run.code);
    }
  };
  // A process starts on its first input, or, for one that gets none, when its input ends.
  stdin.once("data", start);
  stdin.once("finish", start);
  return child;
};

vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof ChildProcess>();
  const { promisify } = await import("node:util");
  const execFile = (
    file: string,
    args: readonly string[],
    options: ExecFileOptions,
    callback: Callback,
  ): unknown => {
    if (args[0] !== "--no-pager") {
      return original.execFile(file, args, options, callback);
    }
    mock.calls.push({ file, args, options });
    const fake = typeof mock.fake === "function" ? mock.fake(args) : mock.fake;
    if (fake === undefined) {
      return original.execFile(file, args, options, callback);
    }
    queueMicrotask(() => {
      if ("error" in fake) {
        callback(fake.error, Buffer.alloc(0), "");
      } else {
        callback(null, Buffer.from(fake.stdout), "");
      }
    });
    // No standard input: the reader writes to it only when there is one.
    return { stdin: null };
  };
  const spawn = (file: string, args: readonly string[], options: SpawnOptions): unknown => {
    if (args[0] !== "--no-pager") {
      return original.spawn(file, args, options);
    }
    mock.calls.push({ file, args, options });
    const fake = mock.process?.(args);
    if (fake !== undefined) {
      return fakeChild(fake);
    }
    // A test can take a variable away that the reader sets, to check what the rest still holds off.
    const env = Object.fromEntries(
      Object.entries(options.env ?? {}).filter(([k]) => !mock.dropped.includes(k)),
    );
    return original.spawn(file, args, { ...options, env });
  };
  // The testkit uses promisify(execFile): keep the real promisified form for it.
  return {
    ...original,
    execFile: Object.assign(execFile, { [promisify.custom]: promisify(original.execFile) }),
    spawn,
  };
});

const fixture = async (git?: readonly string[]): Promise<FixtureWorkspace> => {
  const ws = await createFixtureWorkspace({
    files: { "repo/a.md": "a\n", "plain/b.md": "b\n" },
    ...(git ? { git } : {}),
  });
  onTestFinished(() => ws.cleanup());
  return ws;
};

const execError = (message: string, props: Record<string, unknown>): Error =>
  Object.assign(new Error(message), props);

/** The answer of a git run that timed out. */
const TIMEOUT: Fake = { error: execError("Command failed", { killed: true }) };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  mock.calls.length = 0;
  mock.fake = undefined;
  mock.process = undefined;
  mock.dropped = [];
});

/** The options before every command (ADR-0006). */
const FIXED = [
  "--no-pager",
  "-c",
  "core.fsmonitor=",
  "-c",
  "core.useBuiltinFSMonitor=false",
  "-c",
  "protocol.allow=never",
];

describe("git reader", () => {
  it("exports only typed functions and checks, no way to run another subcommand or argument", () => {
    expect(Object.keys(reader).sort()).toEqual([
      "changedPaths",
      "commitBlobs",
      "commitsBetween",
      "fileHistory",
      "fileMoves",
      "firstParentChanges",
      "headCommit",
      "headFiles",
      "historyRange",
      "isGitPath",
      "isRevision",
      "openObjectReader",
      "resolveCommit",
      "symbolicHead",
      "trackedChanges",
      "trackedFile",
      "workTreeOf",
    ]);
  });

  it("reads the HEAD commit of a repository", async () => {
    const ws = await fixture(["repo"]);
    expect(await headCommit(ws.path("repo"))).toEqual({
      known: true,
      commit: await ws.head("repo"),
      shallow: false,
    });
  });

  it("tells a shallow clone", async () => {
    const ws = await fixture(["repo"]);
    await ws.git(["clone", "--quiet", "--depth", "1", pathToFileURL(ws.path("repo")).href, "shallow"]);
    expect(await headCommit(ws.path("shallow"))).toEqual({
      known: true,
      commit: await ws.head("repo"),
      shallow: true,
    });
    expect(await headFiles(ws.path("shallow"))).toMatchObject({
      commit: await ws.head("repo"),
      shallow: true,
    });
  });

  it("knows no commit for a folder that is not a repository", async () => {
    const ws = await fixture(["repo"]);
    expect(await headCommit(ws.path("plain"))).toMatchObject({ known: false, reason: "not-a-repository" });
  });

  it("reads the HEAD commit of the repository a subfolder lies in (ThomasBirkmaier/ReqSeq-archive#377)", async () => {
    const ws = await fixture(["."]);
    const head = { known: true, commit: await ws.head(), shallow: false };
    expect(await headCommit(ws.path("repo"))).toEqual(head);
    expect(await headCommit(ws.root)).toEqual(head);
  });

  it("knows no commit for a repository without commits", async () => {
    const ws = await fixture();
    await ws.git(["init", "--quiet"], "plain");
    expect(await headCommit(ws.path("plain"))).toMatchObject({ known: false, reason: "not-a-repository" });
  });

  it("tells a HEAD that names a branch, also without commits, from one that names a commit or none", async () => {
    const ws = await fixture(["repo"]);
    expect(await symbolicHead(ws.path("plain"))).toMatchObject({ known: false, reason: "not-a-repository" });
    await ws.git(["init", "--quiet"], "plain");
    expect(await symbolicHead(ws.path("plain"))).toEqual({ known: true });
    expect(await symbolicHead(ws.path("repo"))).toEqual({ known: true });
    await ws.git(["checkout", "--quiet", "--detach"], "repo");
    expect(await symbolicHead(ws.path("repo"))).toMatchObject({ known: false });
  });

  it("knows no commit when git prints something else", async () => {
    const ws = await fixture(["repo"]);
    mock.fake = { stdout: `${ws.path("repo")}\n${"a".repeat(40)}\n` };
    expect(await headCommit(ws.path("repo"))).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: `unexpected output of git rev-parse: ${ws.path("repo")}\n${"a".repeat(40)}\n`,
    });
  });

  it("knows no commit when the git program is missing", async () => {
    const ws = await fixture();
    mock.fake = { error: execError("spawn git ENOENT", { code: "ENOENT" }) };
    expect(await headCommit(ws.path("repo"))).toEqual({
      known: false,
      reason: "no-git",
      detail: "spawn git ENOENT",
    });
  });

  it("knows no commit when git times out or is stopped, and tells too much output apart", async () => {
    const ws = await fixture(["repo"]);
    mock.fake = { error: execError("Command failed", { killed: true, signal: "SIGKILL" }) };
    expect(await headCommit(ws.path("repo"))).toMatchObject({ known: false, reason: "timeout" });
    mock.fake = {
      error: execError("stdout maxBuffer length exceeded", {
        killed: true,
        code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
      }),
    };
    expect(await headCommit(ws.path("repo"))).toMatchObject({ known: false, reason: "not-a-repository" });
    mock.fake = undefined;
    expect(await headCommit(ws.path("repo"), { signal: AbortSignal.abort() })).toMatchObject({
      known: false,
      reason: "timeout",
    });
  });

  it("tells when git refuses a repository owned by someone else", async () => {
    const ws = await fixture();
    mock.fake = {
      error: execError("fatal: detected dubious ownership in repository at '/x'", { code: 128 }),
    };
    expect(await headCommit(ws.path("repo"))).toMatchObject({ known: false, reason: "refused" });
  });

  it("is not redirected by inherited repository variables", async () => {
    const ws = await fixture(["repo", "plain"]);
    vi.stubEnv("GIT_DIR", ws.path("plain/.git"));
    expect(await headCommit(ws.path("repo"))).toMatchObject({ known: true, commit: await ws.head("repo") });
  });

  it("runs the git on PATH, never a git program in the repository (#940)", async () => {
    const ws = await fixture(["repo"]);
    const repo = ws.path("repo");
    const commit = await ws.head("repo");
    // git runs in the repository. Node on Windows looks for a bare program name in the working
    // folder of the child before PATH; elsewhere a relative entry of PATH (".") names that folder.
    // On Windows the planted program is a small one of the system that rejects git's options, so
    // the test writes no large file just before a git call with a 10 s limit (#2484).
    if (process.platform === "win32") {
      const system = path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32");
      await fs.copyFile(path.join(system, "whoami.exe"), path.join(repo, "git.exe"));
    } else {
      await fs.writeFile(path.join(repo, "git"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      vi.stubEnv("PATH", `.${path.delimiter}${process.env["PATH"] ?? ""}`);
    }
    // All fields, so that a failure shows the reason and git's message.
    expect(await headCommit(repo)).toEqual({ known: true, commit, shallow: false });
  });

  it("starts no git when PATH holds none (#940)", async () => {
    const ws = await fixture(["repo"]);
    const repo = ws.path("repo");
    const commit = await ws.head("repo");
    vi.stubEnv("PATH", ws.path("plain"));
    const none = { known: false, reason: "no-git", detail: "git was not found on PATH" };
    expect(await headCommit(repo)).toEqual(none);
    expect(await commitBlobs(repo, commit, ["a.md"])).toEqual(none);
    const objects = openObjectReader(repo);
    onTestFinished(() => {
      objects.close();
    });
    expect(await objects.info([`${commit}:a.md`])).toEqual(none);
    expect(mock.calls).toEqual([]);
  });

  it("runs git with the fixed command line, environment and time limit of ADR-0006", async () => {
    const ws = await fixture(["repo"]);
    vi.stubEnv("GIT_OPTIONAL_LOCKS", "1");
    vi.stubEnv("GIT_TERMINAL_PROMPT", "1");
    await headCommit(ws.path("repo"));
    expect(mock.calls).toHaveLength(1);
    const [call] = mock.calls;
    expect(call?.file).toBe(gitProgram());
    expect(call?.args).toEqual([
      ...FIXED,
      "rev-parse",
      "--show-toplevel",
      "--is-shallow-repository",
      "--verify",
      "HEAD",
    ]);
    expect(call?.options).toMatchObject({ timeout: 10_000, killSignal: "SIGKILL", cwd: ws.path("repo") });
    expect(call?.options.env).toMatchObject({
      GIT_OPTIONAL_LOCKS: "0",
      GIT_TERMINAL_PROMPT: "0",
      GIT_LITERAL_PATHSPECS: "1",
      GIT_NO_LAZY_FETCH: "1",
      LC_ALL: "C",
      LANGUAGE: "C",
    });
  });

  it("runs git with English messages whatever the locale of the user (ThomasBirkmaier/ReqSeq-archive#414)", async () => {
    vi.stubEnv("LANG", "de_DE.UTF-8");
    vi.stubEnv("LC_ALL", "de_DE.UTF-8");
    vi.stubEnv("LANGUAGE", "de");
    onTestFinished(() => void vi.unstubAllEnvs());
    const ws = await fixture();
    await headCommit(ws.path("plain"));
    expect(mock.calls[0]?.options.env).toMatchObject({ LANG: "de_DE.UTF-8", LC_ALL: "C", LANGUAGE: "C" });
  });
});

describe("HEAD from the files of the Git folder", () => {
  /** A repository `repo` with two commits on `main`, checked out, and `side` at the first. */
  const repository = async (): Promise<{ ws: FixtureWorkspace; first: string; second: string }> => {
    const ws = await fixture(["repo"]);
    const made = await ws.commitHistory(
      [
        { name: "first", parents: [await ws.head("repo")], files: { "a.md": "1\n" } },
        { name: "second", files: { "a.md": "2\n" } },
      ],
      { repository: "repo", branch: "main" },
    );
    await ws.git(["branch", "side", String(made["first"]?.id)], "repo");
    return { ws, first: String(made["first"]?.id), second: String(made["second"]?.id) };
  };
  const git = (ws: FixtureWorkspace, file: string): string => ws.path(`repo/.git/${file}`);

  it("names the commit of the branch file, then of packed-refs, and of a detached HEAD", async () => {
    const { ws, first, second } = await repository();
    const loose = await headFiles(ws.path("repo"));
    expect(loose).toMatchObject({ commit: second, shallow: false });
    expect(await headFiles(ws.path("repo"))).toEqual(loose);
    await ws.git(["pack-refs", "--all"], "repo");
    const packed = await headFiles(ws.path("repo"));
    expect(packed).toMatchObject({ commit: second, shallow: false });
    expect(packed?.stamp).not.toBe(loose?.stamp);
    // A new commit on the branch changes the stamp.
    await fs.writeFile(git(ws, "refs/heads/main"), `${first}\n`);
    expect(await headFiles(ws.path("repo"))).toMatchObject({ commit: first });
    await fs.writeFile(git(ws, "HEAD"), `${second}\n`);
    expect(await headFiles(ws.path("repo"))).toMatchObject({ commit: second });
    // No commit yet on the branch HEAD names.
    await fs.writeFile(git(ws, "HEAD"), "ref: refs/heads/unborn\n");
    const unborn = await headFiles(ws.path("repo"));
    expect(unborn).toEqual({ stamp: expect.any(String) as string, shallow: false });
  });

  it("follows the .git file of a linked worktree to the branches of the main one", async () => {
    const { ws, first } = await repository();
    await ws.git(["worktree", "add", "--quiet", "../linked", "side"], "repo");
    expect(await headFiles(ws.path("linked"))).toMatchObject({ commit: first, shallow: false });
  });

  it("resolves the relative gitdir of a .git file below the top level from the file's folder", async () => {
    const { ws } = await repository();
    const head = await headFiles(ws.path("repo"));
    // As a submodule has it: `gitdir: ../.git/modules/x`, relative to the folder of the file.
    await fs.mkdir(ws.path("outer/sub"), { recursive: true });
    await fs.writeFile(ws.path("outer/.git"), "gitdir: ../repo/.git\n");
    expect(head?.commit).toBeDefined();
    expect(await headFiles(ws.path("outer/sub"))).toMatchObject({ commit: head?.commit, shallow: false });
  });

  it("cannot tell without a Git folder, for a reftable repository, an odd HEAD or a symbolic branch", async () => {
    const { ws } = await repository();
    expect(await headFiles(ws.path("plain"))).toBeUndefined();
    await fs.writeFile(ws.path("plain/.git"), "not a gitdir line\n");
    expect(await headFiles(ws.path("plain"))).toBeUndefined();
    await fs.writeFile(git(ws, "refs/heads/alias"), "ref: refs/heads/main\n");
    await fs.writeFile(git(ws, "HEAD"), "ref: refs/heads/alias\n");
    expect(await headFiles(ws.path("repo"))).toBeUndefined();
    for (const odd of ["nonsense\n", "ref: refs/heads/../../HEAD\n", "ref: refs/tags/v1\n"]) {
      await fs.writeFile(git(ws, "HEAD"), odd);
      expect(await headFiles(ws.path("repo"))).toBeUndefined();
    }
    await fs.writeFile(git(ws, "HEAD"), "ref: refs/heads/main\n");
    expect(await headFiles(ws.path("repo"))).toBeDefined();
    await fs.mkdir(git(ws, "reftable"));
    expect(await headFiles(ws.path("repo"))).toBeUndefined();
  });

  it("reads no file outside the repository's Git folders and writes none", async () => {
    const { ws } = await repository();
    const before = await fs.readdir(ws.path("repo/.git"), { recursive: true });
    await headFiles(ws.path("repo"));
    expect(await fs.readdir(ws.path("repo/.git"), { recursive: true })).toEqual(before);
    expect(mock.calls).toEqual([]);
  });
});

/** Text, binary bytes with a NUL and line breaks, and a name that is a glob in pathspec syntax. */
const BINARY = Uint8Array.of(0, 10, 13, 10, 255, 0);
const NFD = "Müller.md";
/** More than a pipe passes at once, so its bytes come in several pieces. */
const LARGE = Buffer.alloc(300_000, "x");

/**
 * One history for the history and object tests, made with one `git fast-import` (few git processes,
 * ThomasBirkmaier/ReqSeq-archive#206): `a.md` changed on main and on a side branch, a merge that resolves it, `[x].md` (a glob in
 * pathspec syntax) deleted later, `x.md` that the glob would match, a name in NFD, a symbolic link,
 * a large file and a submodule entry.
 */
interface History {
  readonly ws: FixtureWorkspace;
  readonly folder: string;
  readonly made: Readonly<Record<string, MadeCommit>>;
}

let history: History | undefined;

const madeHistory = async (): Promise<History> => {
  if (history !== undefined) {
    return history;
  }
  const ws = await createFixtureWorkspace();
  await ws.git(["init", "--quiet", "--initial-branch=main"]);
  const made = await ws.commitHistory(
    [
      {
        name: "first",
        files: { "a.md": "a1\n", "[x].md": "g\n", "x.md": "x1\n", [NFD]: "n\n", "img/b.bin": BINARY },
      },
      {
        name: "second",
        files: { "a.md": "a2\n", "x.md": "x2\n", "img/l.png": { link: "../a.md" }, "large.bin": LARGE },
      },
      { name: "side", files: { "a.md": "side\n" } },
      { name: "main", parents: ["second"], files: { "a.md": "main\n" } },
      { name: "merge", parents: ["main", "side"], files: { "a.md": "resolved\n" } },
      { name: "left", parents: ["merge"], files: { "a.md": "left\n" } },
      { name: "right", parents: ["merge"], files: { "[x].md": "g2\n" } },
      { name: "together", parents: ["left", "right"], files: { "[x].md": "g2\n" } },
      { name: "deleted", deleted: ["[x].md"], files: { sub: { submodule: "0".repeat(40) } } },
      { name: "other", files: { "c.md": "c\n" } },
    ],
    { branch: "main" },
  );
  history = { ws, folder: ws.root, made };
  return history;
};

afterAll(async () => {
  await history?.ws.cleanup();
});

const id = (h: History, name: string): string => String(h.made[name]?.id);
/** ADR-0005: in UTC with `Z`, whole seconds. */
const utc = (h: History, name: string): string =>
  String(h.made[name]?.date.toISOString().replace(".000Z", "Z"));

describe("file history", () => {
  it("lists the commits that changed the paths, newest first, with dates, parents and the paths they changed", async () => {
    const h = await madeHistory();
    const result = await fileHistory(h.folder, id(h, "other"), ["a.md", "[x].md", NFD, "img/l.png"]);
    const commit = (name: string, parents: readonly string[], paths: readonly string[]): unknown => ({
      commit: id(h, name),
      date: utc(h, name),
      parents: parents.map((p) => id(h, p)),
      paths,
    });
    expect(result).toEqual({
      known: true,
      commits: [
        commit("deleted", ["together"], ["[x].md"]),
        // A merge that took each path from one side changed none of them (`--cc`).
        commit("together", ["left", "right"], []),
        commit("right", ["merge"], ["[x].md"]),
        commit("left", ["merge"], ["a.md"]),
        // A merge names a path it changed against every parent.
        commit("merge", ["main", "side"], ["a.md"]),
        commit("main", ["second"], ["a.md"]),
        commit("side", ["second"], ["a.md"]),
        commit("second", ["first"], ["a.md", "img/l.png"]),
        commit("first", [], [NFD, "[x].md", "a.md"]),
      ],
    });
  });

  it("lists every merge, with the parents among the listed commits, past those it leaves out", async () => {
    const h = await madeHistory();
    // No history simplification (`--full-history`): `together` took `[x].md` from `right` and is
    // listed anyway, so the answer never depends on the other paths of the call. The parents of
    // `merge` both lead to `first`, which git names once.
    expect(await fileHistory(h.folder, id(h, "other"), ["[x].md"])).toMatchObject({
      known: true,
      commits: [
        { commit: id(h, "deleted"), parents: [id(h, "together")], paths: ["[x].md"] },
        { commit: id(h, "together"), parents: [id(h, "merge"), id(h, "right")], paths: [] },
        { commit: id(h, "right"), parents: [id(h, "merge")], paths: ["[x].md"] },
        { commit: id(h, "merge"), parents: [id(h, "first")], paths: [] },
        { commit: id(h, "first"), parents: [], paths: ["[x].md"] },
      ],
    });
  });

  it("takes paths literally and from the given commit", async () => {
    const h = await madeHistory();
    // `[x].md` would match `x.md` as a glob.
    expect(await fileHistory(h.folder, id(h, "second"), ["[x].md"])).toEqual({
      known: true,
      commits: [{ commit: id(h, "first"), date: utc(h, "first"), parents: [], paths: ["[x].md"] }],
    });
  });

  it("runs no git for no paths, and refuses a commit or path git cannot take", async () => {
    const h = await madeHistory();
    expect(await fileHistory(h.folder, id(h, "other"), [])).toEqual({ known: true, commits: [] });
    expect(mock.calls).toEqual([]);
    await expect(fileHistory(h.folder, "HEAD", ["a.md"])).rejects.toThrow(/commit ID/);
    for (const bad of ["a\nb.md", "/a.md", " a.md", "a.md\r", "", "../a.md", "img/../../a.md"]) {
      await expect(fileHistory(h.folder, id(h, "other"), [bad])).rejects.toThrow(/cannot pass/);
    }
  });

  it("runs log with the fixed command line and the paths on standard input", async () => {
    const h = await madeHistory();
    await fileHistory(h.folder, id(h, "other"), ["a.md"]);
    // The prefix of the folder is asked beside it, always (the next tests).
    const logs = mock.calls.filter((c) => c.args.includes("log"));
    expect(logs.map((c) => [c.args, (c.options as ExecFileOptions).timeout])).toEqual([
      [
        [
          ...FIXED,
          "-c",
          "diff.relative=false",
          "log",
          "--no-show-signature",
          "--no-follow",
          "--no-renames",
          "--root",
          "--full-history",
          "--cc",
          "--name-only",
          "-z",
          "--parents",
          "--format=%H %cI %P%x00",
          "--stdin",
          id(h, "other"),
        ],
        60_000,
      ],
    ]);
  });

  it("is unknown when git fails or prints something else", async () => {
    const ws = await fixture();
    const commit = "a".repeat(40);
    expect(await fileHistory(ws.path("plain"), commit, ["b.md"])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    // More paths than a pipe holds: git exits before it read them (EPIPE), and that is all.
    expect(
      await fileHistory(
        ws.path("plain"),
        commit,
        Array.from({ length: 200_000 }, () => "b.md"),
      ),
    ).toMatchObject({ known: false, reason: "not-a-repository" });
    mock.fake = { stdout: "b.md\0" };
    expect(await fileHistory(ws.path("plain"), commit, ["b.md"])).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "unexpected output of git log: b.md",
    });
    mock.fake = { stdout: `${commit} yesterday \0\0` };
    expect(await fileHistory(ws.path("plain"), commit, ["b.md"])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
  });
});

describe("file moves", () => {
  it("lists the files each commit moved within the folder, relative to it, and runs one log for all", async () => {
    const ws = await createFixtureWorkspace();
    onTestFinished(() => ws.cleanup());
    await ws.git(["init", "--quiet", "--initial-branch=main"]);
    const made = await ws.commitHistory(
      [
        { name: "first", files: { "spec/a/x.md": "x\nline\n", "outside.md": "o\n", "spec/b.md": "b\n" } },
        // From outside the folder is an addition; a changed file still counts when it is similar.
        {
          name: "moved",
          deleted: ["spec/a/x.md", "outside.md"],
          files: { "spec/c/x.md": "x\nline\nmore\n", "spec/o.md": "o\n" },
        },
        { name: "edited", files: { "spec/b.md": "b2\n" } },
        { name: "side", parents: ["first"], files: { "spec/s.md": "s\n" } },
        // A merge prints no moves.
        {
          name: "merge",
          parents: ["edited", "side"],
          deleted: ["spec/b.md"],
          files: { "spec/d.md": "b2\n" },
        },
      ],
      { branch: "main" },
    );
    await ws.git(["reset", "--hard", "--quiet"]);
    const ids = ["first", "moved", "edited", "merge"].map((name) => String(made[name]?.id));
    expect(await fileMoves(ws.path("spec"), ids)).toEqual({
      known: true,
      moves: new Map([[made["moved"]?.id, [{ from: "a/x.md", to: "c/x.md" }]]]),
    });
    const logs = mock.calls.filter((c) => c.args.includes("log"));
    expect(logs.map((c) => [c.args, (c.options as ExecFileOptions).timeout])).toEqual([
      [
        [
          ...FIXED,
          "-c",
          "log.showRoot=false",
          "log",
          "--no-show-signature",
          "--no-walk",
          "--relative",
          "--find-renames=50%",
          "-l1000",
          "--diff-filter=R",
          "--raw",
          "--no-abbrev",
          "-z",
          "--format=%H",
          "--stdin",
        ],
        60_000,
      ],
    ]);
  });

  it("finds only unchanged moves in a partial clone, or where the Git folder cannot tell, as it needs no blob there", async () => {
    const ws = await createFixtureWorkspace();
    onTestFinished(() => ws.cleanup());
    await ws.git(["init", "--quiet", "--initial-branch=main"]);
    const made = await ws.commitHistory(
      [
        { name: "first", files: { "a.md": "a\nline\n", "b.md": "b\n" } },
        { name: "moved", deleted: ["a.md", "b.md"], files: { "c.md": "a\nline\nmore\n", "d.md": "b\n" } },
      ],
      { branch: "main" },
    );
    await ws.git(["reset", "--hard", "--quiet"]);
    await ws.git(["config", "uploadpack.allowFilter", "true"]);
    const moved = String(made["moved"]?.id);
    const both = new Map([
      [
        moved,
        [
          { from: "a.md", to: "c.md" },
          { from: "b.md", to: "d.md" },
        ],
      ],
    ]);
    const unchanged = new Map([[moved, [{ from: "b.md", to: "d.md" }]]]);
    // A blobless clone: comparing `a.md` with `c.md` would need a blob it must not fetch.
    await ws.git(["clone", "--quiet", "--filter=blob:none", pathToFileURL(ws.root).href, "partial"]);
    expect(await fileMoves(ws.path("partial"), [moved])).toEqual({ known: true, moves: unchanged });
    expect(mock.calls.at(-1)?.args).toContain("--find-renames=100%");
    // Without a config file, a repository is no partial clone.
    await fs.rm(path.join(ws.root, ".git", "config"));
    expect(await fileMoves(ws.root, [moved])).toEqual({ known: true, moves: both });
    // A reftable repository: only git can read its HEAD, so it counts as a partial clone.
    await fs.mkdir(path.join(ws.root, ".git", "reftable"));
    expect(await fileMoves(ws.root, [moved])).toEqual({ known: true, moves: unchanged });
    // A partial clone as older git marks it.
    await fs.rm(path.join(ws.root, ".git", "reftable"), { recursive: true });
    await fs.writeFile(
      path.join(ws.root, ".git", "config"),
      "[core]\n\tbare = false\n[extensions]\n\tpartialClone = origin\n",
    );
    expect(await fileMoves(ws.root, [moved])).toEqual({ known: true, moves: unchanged });
    // Other layouts of the config file, as git reads them: the key counts only in its own section,
    // as the whole key, with or without white space around it, and `promisor` only when true.
    const layouts: readonly (readonly [string, boolean])[] = [
      ["[core]\n\tpartialClone = origin\n", false],
      ["[core]\n\tpromisor = true\n", false],
      ['[remote "origin"]\n\tpromisor = false\n', false],
      ['[remote "origin"]\n\tnopromisor = true\n', false],
      ["[extensions]\n\tnopartialClone = origin\n", false],
      ['[remote "origin"]\n\tpromisor\n', true],
      ['[Remote "origin"]\npromisor=1\n', true],
      ['[remote "origin"]\n \t promisor  =  yes \n', true],
      ["[extensions]\npartialclone=origin\n", true],
      ["[extensions]\n  \tpartialClone   = origin\n", true],
    ];
    for (const [config, partial] of layouts) {
      await fs.writeFile(path.join(ws.root, ".git", "config"), config);
      expect(await fileMoves(ws.root, [moved]), config).toEqual({
        known: true,
        moves: partial ? unchanged : both,
      });
    }
  });

  it("runs no git for no commits, refuses what is no commit ID, and is unknown when git fails or prints something else", async () => {
    const ws = await fixture();
    expect(await fileMoves(ws.path("plain"), [])).toEqual({ known: true, moves: new Map() });
    expect(mock.calls).toEqual([]);
    await expect(fileMoves(ws.path("plain"), ["HEAD"])).rejects.toThrow(/commit IDs/);
    const commit = "a".repeat(40);
    expect(await fileMoves(ws.path("plain"), [commit])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    // The run after the partial-clone check fails: its own reason, not a parse of its output.
    mock.fake = TIMEOUT;
    expect(await fileMoves(ws.path("plain"), [commit])).toEqual({
      known: false,
      reason: "timeout",
      detail: "Command failed",
    });
    mock.fake = { stdout: "b.md\0" };
    expect(await fileMoves(ws.path("plain"), [commit])).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "unexpected output of git log: b.md",
    });
    // A rename entry without its two paths.
    mock.fake = { stdout: `${commit}\0\n:100644 100644 ${commit} ${commit} R100\0x.md\0` };
    expect(await fileMoves(ws.path("plain"), [commit])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
  });
});

/** Opens a reader on `folder` that is closed when the test ends. */
const open = (folder: string, signal?: AbortSignal): ObjectReader => {
  const objects = openObjectReader(folder, signal === undefined ? {} : { signal });
  onTestFinished(() => {
    objects.close();
  });
  return objects;
};

/** Reads `names` with `objects` and gives each object's bytes (null where Git has none). */
const contents = async (
  objects: ObjectReader,
  names: readonly string[],
): Promise<{ result: ObjectInfos; bytes: (Buffer | null)[] }> => {
  const chunks = names.map((): Buffer[] => []);
  const result = await objects.read(names, (_, i) => (chunk) => {
    chunks[i]?.push(chunk);
  });
  return {
    result,
    bytes: chunks.map((c, i) => (result.known && result.objects[i] !== null ? Buffer.concat(c) : null)),
  };
};

const OBJECT_ID = expect.stringMatching(/^[0-9a-f]{40}$/) as string;

// In written order, although tests run shuffled elsewhere (#2707): the last test teaches the module that git knows no
// `cat-file --batch-command`, and the module keeps that for the rest of the file. The other tests that read objects
// assert no git arguments, so they pass on either path.
describe("object reader", { shuffle: false }, () => {
  it("tells ID, type and size of objects by commit and path or by ID; null for what is not there", async () => {
    const h = await madeHistory();
    const at = (name: string, file: string): string => `${id(h, name)}:${file}`;
    const blob = (await h.ws.git(["rev-parse", at("first", "img/b.bin")])).trim();
    const objects = open(h.folder);
    expect(
      await objects.info([
        at("first", "img/b.bin"),
        at("second", "img/l.png"),
        at("first", "img"),
        at("first", "nope.md"),
        at("deleted", "[x].md"),
        at("deleted", "sub"),
        at("deleted", "sub/inside.png"),
        at("first", NFD),
        at("first", NFD.normalize("NFC")),
        blob,
      ]),
    ).toEqual({
      known: true,
      objects: [
        { id: blob, type: "blob", size: BINARY.length },
        { id: OBJECT_ID, type: "blob", size: "../a.md".length },
        { id: OBJECT_ID, type: "tree", size: expect.any(Number) as number },
        null,
        null,
        // A submodule entry has no object in this repository, nor anything below it.
        null,
        null,
        { id: OBJECT_ID, type: "blob", size: 2 },
        // Paths are compared exactly: the NFC spelling of an NFD name is not there.
        null,
        { id: blob, type: "blob", size: BINARY.length },
      ],
    });
  });

  it("reads objects as Git stores them, in rounds of one git process", async () => {
    const h = await madeHistory();
    const at = (name: string, file: string): string => `${id(h, name)}:${file}`;
    const objects = open(h.folder);
    const { result, bytes } = await contents(objects, [
      at("first", "img/b.bin"),
      at("first", "nope.md"),
      at("second", "img/l.png"),
      at("second", "large.bin"),
      at("first", "a.md"),
    ]);
    expect(result).toMatchObject({ known: true, objects: [{ type: "blob" }, null, {}, {}, {}] });
    expect(bytes).toEqual([
      Buffer.from(BINARY),
      null,
      // A symbolic link is its link text.
      Buffer.from("../a.md"),
      LARGE,
      Buffer.from("a1\n"),
    ]);
    // More rounds, also with nothing to ask, in the same process.
    expect(await objects.info([at("other", "c.md")])).toMatchObject({ known: true, objects: [{ size: 2 }] });
    expect(await objects.info([])).toEqual({ known: true, objects: [] });
    expect((await contents(objects, [at("first", "x.md")])).bytes).toEqual([Buffer.from("x1\n")]);
    expect(mock.calls.map((c) => c.args.slice(FIXED.length))).toEqual([
      ["cat-file", "--batch-command", "--buffer"],
    ]);
    // After `close`, a round starts a new process.
    objects.close();
    objects.close();
    expect(await objects.info([at("first", "x.md")])).toMatchObject({ known: true });
    expect(mock.calls).toHaveLength(2);
    expect(mock.calls[0]?.options).toMatchObject({ cwd: h.folder, windowsHide: true });
    expect(mock.calls[0]?.options.env).toMatchObject({ GIT_NO_LAZY_FETCH: "1", GIT_LITERAL_PATHSPECS: "1" });
  });

  it("starts no git for no names, and refuses names git cannot take", async () => {
    const h = await madeHistory();
    const objects = open(h.folder);
    expect(await objects.info([])).toEqual({ known: true, objects: [] });
    expect(await objects.read([], () => () => undefined)).toEqual({ known: true, objects: [] });
    expect(mock.calls).toEqual([]);
    for (const bad of [
      "HEAD:a.md",
      `${id(h, "first")}:`,
      `${id(h, "first")}:/a.md`,
      `${id(h, "first")}:../a.md`,
      "abc",
      `${id(h, "first")}:a\nb`,
    ]) {
      await expect(objects.info([bad])).rejects.toThrow(/object name/);
      await expect(objects.read([bad], () => () => undefined)).rejects.toThrow(/object name/);
    }
  });

  it("is unknown when git fails, and then answers nothing more", async () => {
    const ws = await fixture();
    const name = "a".repeat(40);
    const objects = open(ws.path("plain"));
    // More names than a pipe holds: git exits before it read them (EPIPE), and that is all.
    const failed = await objects.info(Array.from({ length: 200_000 }, () => name));
    expect(failed).toMatchObject({ known: false, reason: "not-a-repository" });
    expect(await objects.info([name])).toBe(failed);
    expect(mock.calls).toHaveLength(1);
  });

  it("gives null for every answer of git that names no object (git-cat-file(1) batch output)", async () => {
    const ws = await fixture();
    const names = ["a", "b", "c", "d", "e"].map((c) => c.repeat(40));
    const [a = "", b = "", c = "", d = "", e = ""] = names;
    mock.process = () => ({
      output: [
        `${a} missing\n${b} ambiguous\n${c} excluded\n`,
        // A submodule entry whose commit is not in the repository (newer git): by the entry's ID.
        `${"0".repeat(40)} submodule\n${"f".repeat(64)} submodule\n`,
      ],
    });
    expect(
      await open(ws.path("plain")).read([a, b, c, `${d}:sub`, `${e}:lib/sub`], () => () => undefined),
    ).toEqual({
      known: true,
      objects: [null, null, null, null, null],
    });
    // Another word, or one for another name, is not such an answer.
    mock.process = () => ({ output: [`${b} missing\n`] });
    expect(await open(ws.path("plain")).info([a])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    mock.process = () => ({ output: [`${a} dangling\n`] });
    expect(await open(ws.path("plain")).info([a])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
  });

  it("is unknown when git prints something else or ends early, read in any pieces", async () => {
    const ws = await fixture();
    const name = "a".repeat(40);
    const unknownFor = async (run: FakeProcess): Promise<ObjectInfos> => {
      mock.process = () => run;
      return open(ws.path("plain")).read([name], () => () => undefined);
    };
    expect(await unknownFor({ output: ["fatal: something\n"], code: 0 })).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: `unexpected output of git cat-file for ${name}: fatal: something`,
    });
    expect(await unknownFor({ output: [`${name} blob 2\n`, "abX"], code: 0 })).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "git cat-file printed no line break after an object",
    });
    expect(await unknownFor({ output: [`${name} blob 1\nx\n`, "more\n"], code: 0 })).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "unexpected output of git cat-file: more",
    });
    expect(await unknownFor({ output: [`${name} blob 5\nab`], code: 0 })).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "git cat-file ended (0)",
    });
    expect(
      await unknownFor({ errors: "fatal: detected dubious ownership in repository", code: 128 }),
    ).toEqual({
      known: false,
      reason: "refused",
      detail: "fatal: detected dubious ownership in repository",
    });
    expect(await unknownFor({ error: execError("spawn git ENOENT", { code: "ENOENT" }) })).toEqual({
      known: false,
      reason: "no-git",
      detail: "spawn git ENOENT",
    });
    // A header and an object in pieces of one byte.
    mock.process = () => ({
      output: [...Buffer.from(`${name} blob 3\nabc\n`)].map((b) => Buffer.of(b)),
      code: 0,
    });
    const { bytes } = await contents(open(ws.path("plain")), [name]);
    expect(bytes).toEqual([Buffer.from("abc")]);
  });

  it("stops a git that does not answer in time or that the caller stops", async () => {
    const h = await madeHistory();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mock.process = () => ({});
    const pending = open(h.folder).info([id(h, "first")]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await pending).toEqual({
      known: false,
      reason: "timeout",
      detail: "git cat-file did not answer in time",
    });
    vi.useRealTimers();
    mock.process = undefined;
    expect(await open(h.folder, AbortSignal.abort()).info([id(h, "first")])).toMatchObject({
      known: false,
      reason: "timeout",
    });
  });

  it("never fetches a missing object of a partial clone (git before 2.44 too)", async () => {
    const ws = await fixture(["repo"]);
    await ws.git(["config", "uploadpack.allowFilter", "true"], "repo");
    await ws.git([
      "clone",
      "--quiet",
      "--filter=blob:none",
      "--no-checkout",
      pathToFileURL(ws.path("repo")).href,
      "partial",
    ]);
    const objectsOf = async (): Promise<string[]> =>
      (await fs.readdir(ws.path("partial/.git/objects"), { recursive: true })).sort();
    const before = await objectsOf();
    const commit = (await ws.git(["rev-parse", "HEAD"], "partial")).trim();
    /**
     * The blob is never read: git 2.44 and newer answer `missing` (null), an older git, or one
     * whose fetch `protocol.allow=never` refuses, fails (unknown). Both are documented answers.
     */
    const notRead = async (): Promise<unknown> => {
      const result = await open(ws.path("partial")).read([`${commit}:a.md`], () => () => undefined);
      return result.known ? result.objects : result.reason;
    };
    const answers = [[null], "not-a-repository"];
    expect(answers).toContainEqual(await notRead());
    // Without GIT_NO_LAZY_FETCH (git before 2.44 ignores it), `protocol.allow=never` still holds.
    mock.dropped = ["GIT_NO_LAZY_FETCH"];
    expect(answers).toContainEqual(await notRead());
    // Nothing was fetched: no new pack, no new loose object.
    expect(await objectsOf()).toEqual(before);
  });

  it("reads with one process per round from a git before 2.36", async () => {
    // Last in its block, which keeps its order: the reader keeps the answer for the module (another module instance
    // would split its coverage).
    const h = await madeHistory();
    // Such a git refuses `--batch-command` with its usage.
    mock.process = (args) =>
      args.includes("--batch-command") ? { errors: "usage: git cat-file", code: 129 } : undefined;
    const objects = openObjectReader(h.folder);
    onTestFinished(() => {
      objects.close();
    });
    const at = (name: string, file: string): string => `${id(h, name)}:${file}`;
    expect(await objects.info([at("first", "a.md"), at("first", "nope")])).toMatchObject({
      known: true,
      objects: [{ type: "blob", size: 3 }, null],
    });
    expect((await contents(objects, [at("first", "a.md"), at("second", "large.bin")])).bytes).toEqual([
      Buffer.from("a1\n"),
      LARGE,
    ]);
    // Asked once; afterwards every round runs alone.
    const another = openObjectReader(h.folder);
    onTestFinished(() => {
      another.close();
    });
    expect(await another.info([at("first", "x.md")])).toMatchObject({ known: true });
    expect(mock.calls.map((c) => c.args.slice(FIXED.length))).toEqual([
      ["cat-file", "--batch-command", "--buffer"],
      ["cat-file", "--batch-check", "--buffer"],
      ["cat-file", "--batch", "--buffer"],
      ["cat-file", "--batch-check", "--buffer"],
    ]);
    // A failing round there is final too.
    mock.process = () => ({ errors: "fatal: not a git repository", code: 128 });
    const failing = openObjectReader(h.folder);
    const failed = await failing.info([at("first", "x.md")]);
    expect(failed).toMatchObject({ known: false, reason: "not-a-repository" });
    expect(await failing.info([at("first", "a.md")])).toBe(failed);
  });
});

describe("commits and changes since a commit (SR-092)", () => {
  /** `repo` with `a.md` in its first commit (with the annotated tag `v1`) and `b.md` added in a second. */
  const changes = async (): Promise<{
    ws: FixtureWorkspace;
    folder: string;
    first: string;
    second: string;
  }> => {
    const ws = await fixture(["repo"]);
    const first = await ws.head("repo");
    await ws.git(["tag", "-a", "-m", "v1", "v1"], "repo");
    await ws.write("repo/b.md", "b\n");
    const second = await ws.commit("repo");
    return { ws, folder: ws.path("repo"), first, second };
  };

  /** Every file below `folder` with its bytes. */
  const snapshot = async (folder: string): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const entry of await fs.readdir(folder, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) {
        const file = `${entry.parentPath}/${entry.name}`;
        out[file] = (await fs.readFile(file)).toString("base64");
      }
    }
    return out;
  };

  it("names the commit of a revision, peeled; none for a name that is no commit here", async () => {
    const { ws, folder, first, second } = await changes();
    expect(await resolveCommit(folder, "HEAD")).toEqual({ known: true, commit: second });
    expect(await resolveCommit(folder, "v1")).toEqual({ known: true, commit: first });
    expect(await resolveCommit(folder, "HEAD~1")).toEqual({ known: true, commit: first });
    expect(await resolveCommit(folder, first.slice(0, 12))).toEqual({ known: true, commit: first });
    const tree = (await ws.git(["rev-parse", "HEAD^{tree}"], "repo")).trim();
    for (const none of [
      "no-such-branch",
      "0".repeat(40),
      tree,
      "HEAD:a.md",
      "--output=out.txt",
      "my branch",
    ]) {
      expect(await resolveCommit(folder, none)).toEqual({ known: true, commit: undefined });
    }
    // The revision goes to standard input: the name that looks like an option wrote no file.
    await expect(fs.stat(ws.path("repo/out.txt"))).rejects.toThrow();
    expect(mock.calls.at(-1)?.args).toEqual([...FIXED, "cat-file", "--batch-check", "--buffer"]);
  });

  it("is unknown where git fails or prints something else, and refuses a revision git cannot take", async () => {
    const ws = await fixture();
    expect(await resolveCommit(ws.path("plain"), "HEAD")).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    for (const bad of ["", " HEAD", "HEAD\n", "a\nb"]) {
      await expect(resolveCommit(ws.path("plain"), bad)).rejects.toThrow(/cannot pass the revision/);
    }
    mock.fake = { stdout: "what\n" };
    expect(await resolveCommit(ws.path("plain"), "HEAD")).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "unexpected output of git cat-file for HEAD^{commit}: what",
    });
  });

  it("lists the files of the working copy that differ from a commit, and the untracked ones, relative to the folder", async () => {
    const { ws, folder, first, second } = await changes();
    await ws.write("repo/a.md", "a2\n");
    await ws.git(["add", "a.md"], "repo");
    await ws.write("repo/sub/d.md", "d\n");
    await ws.write("repo/.gitignore", "*.log\n");
    await ws.write("repo/x.log", "ignored\n");
    // A file named like the commit: `--` keeps it from being read as the revision.
    await ws.write(`repo/${first}`, "named like the commit\n");
    const since = await changedPaths(folder, first);
    expect(since.known ? [...since.paths].sort() : since).toEqual(
      [".gitignore", "a.md", "b.md", first, "sub/d.md"].sort(),
    );
    // Without the untracked files: the tracked ones only.
    const tracked = await trackedChanges(folder, first);
    expect(tracked.known ? [...tracked.paths].sort() : tracked).toEqual(["a.md", "b.md"]);
    await expect(trackedChanges(folder, "HEAD")).rejects.toThrow(/needs a commit ID/);
    // Below a subfolder only, relative to it.
    expect(await changedPaths(ws.path("repo/sub"), first)).toEqual({ known: true, paths: ["d.md"] });
    // A rename is a deletion and an addition.
    await ws.git(["mv", "b.md", "moved.md"], "repo");
    const renamed = await changedPaths(folder, second);
    expect(renamed.known ? [...renamed.paths].sort() : renamed).toEqual(
      [".gitignore", "a.md", "b.md", first, "moved.md", "sub/d.md"].sort(),
    );
  });

  it("runs diff and ls-files with the fixed command lines, `--` after the commit, and writes nothing", async () => {
    const { ws, folder, first, second } = await changes();
    // Changed after the index was written: git must not refresh the index (D-036). A file with only
    // new stat data (same bytes, later time) is what `diff` would otherwise write into the index.
    await ws.write("repo/a.md", "a3\n");
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(ws.path("repo/b.md"), later, later);
    const before = await snapshot(ws.path("repo/.git"));
    mock.calls.length = 0;
    await changedPaths(folder, first);
    // The filter drivers of the user's own configuration are switched off too; the test leaves them out.
    const withoutFilters = (args: readonly string[]): string[] =>
      args.filter(
        (arg, i) =>
          !arg.startsWith("filter.") && !(arg === "-c" && (args[i + 1] ?? "").startsWith("filter.")),
      );
    expect(mock.calls.map((c) => [withoutFilters(c.args), (c.options as ExecFileOptions).timeout])).toEqual(
      expect.arrayContaining([
        [
          [
            ...FIXED,
            "-c",
            "diff.autoRefreshIndex=false",
            "diff",
            "--no-ext-diff",
            "--ignore-submodules=dirty",
            "--no-renames",
            "--relative",
            "--name-only",
            "-z",
            first,
            "--",
          ],
          60_000,
        ],
        [
          [...FIXED, "-c", "core.untrackedCache=false", "ls-files", "--others", "--exclude-standard", "-z"],
          60_000,
        ],
        [[...FIXED, "config", "--null", "--name-only", "--list"], 10_000],
      ]),
    );
    expect(mock.calls).toHaveLength(3);
    // The file with only new stat data counts as changed: more, never less.
    expect(await changedPaths(folder, second)).toEqual({ known: true, paths: ["a.md", "b.md"] });
    await resolveCommit(folder, "HEAD");
    expect(await snapshot(ws.path("repo/.git"))).toEqual(before);
  });

  it("is unknown when git fails, and refuses what is no commit ID", async () => {
    const ws = await fixture();
    expect(await changedPaths(ws.path("plain"), "a".repeat(40))).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    const { folder, first } = await changes();
    mock.fake = (args) =>
      args.includes("ls-files")
        ? { error: execError("Command failed", { killed: true, signal: "SIGKILL" }) }
        : undefined;
    expect(await changedPaths(folder, first)).toMatchObject({ known: false, reason: "timeout" });
    // The changes run fails while the untracked files are listed: its reason, not its output.
    mock.fake = (args) => (args.includes("diff") ? TIMEOUT : undefined);
    expect(await changedPaths(folder, first)).toEqual({
      known: false,
      reason: "timeout",
      detail: "Command failed",
    });
    await expect(changedPaths(folder, "HEAD")).rejects.toThrow(/needs a commit ID/);
  });

  it("switches off every configured filter driver for diff, and is unknown for one it cannot name (SR-208)", async () => {
    const { folder, first } = await changes();
    const names = (...listed: string[]): Fake => ({ stdout: listed.map((n) => `${n}\0`).join("") });
    mock.fake = (args) =>
      args.includes("config")
        ? names("core.bare", "filter.x", "filter.My Lfs.required", "filter.a.b.smudge")
        : undefined;
    mock.calls.length = 0;
    expect(await changedPaths(folder, first)).toMatchObject({ known: true });
    const diff = mock.calls.find((c) => c.args.includes("diff"));
    expect(diff?.args.slice(FIXED.length, FIXED.length + 12)).toEqual([
      "-c",
      "filter.My Lfs.clean=",
      "-c",
      "filter.My Lfs.process=",
      "-c",
      "filter.My Lfs.required=false",
      "-c",
      "filter.a.b.clean=",
      "-c",
      "filter.a.b.process=",
      "-c",
      "filter.a.b.required=false",
    ]);
    mock.fake = (args) => (args.includes("config") ? names("filter.a=b.clean") : undefined);
    mock.calls.length = 0;
    expect(await changedPaths(folder, first)).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: 'the filter driver "a=b" cannot be switched off',
    });
    expect(mock.calls.some((c) => c.args.includes("diff"))).toBe(false);
    mock.fake = (args) => (args.includes("config") ? TIMEOUT : undefined);
    expect(await changedPaths(folder, first)).toMatchObject({ known: false, reason: "timeout" });
  });
});

describe("a repository folder below the top level of its work tree (ThomasBirkmaier/ReqSeq-archive#377)", () => {
  /**
   * A repository whose folder `docs/spec` holds `a.md` and `deep/b.md`, beside `top.md` and
   * `docs/other.md` outside it: `a.md` and `top.md` changed on main and on a side branch and both
   * resolved by a merge, then a commit that changed only files outside the folder. Checked out at
   * that last commit.
   */
  const nested = async (): Promise<{
    ws: FixtureWorkspace;
    folder: string;
    made: Readonly<Record<string, MadeCommit>>;
  }> => {
    const ws = await createFixtureWorkspace();
    onTestFinished(() => ws.cleanup());
    await ws.git(["init", "--quiet", "--initial-branch=main"]);
    const made = await ws.commitHistory(
      [
        {
          name: "first",
          files: {
            "top.md": "t1\n",
            "docs/other.md": "o1\n",
            "docs/spec/a.md": "a1\n",
            "docs/spec/deep/b.md": "b1\n",
          },
        },
        { name: "second", files: { "docs/spec/a.md": "a2\n", "top.md": "t2\n" } },
        { name: "side", parents: ["first"], files: { "docs/spec/a.md": "side\n", "top.md": "side\n" } },
        {
          name: "merge",
          parents: ["second", "side"],
          files: { "docs/spec/a.md": "merged\n", "top.md": "merged\n" },
        },
        { name: "outside", files: { "top.md": "t3\n", "docs/other.md": "o2\n" } },
      ],
      { branch: "main" },
    );
    await ws.git(["reset", "--hard", "--quiet"]);
    mock.calls.length = 0;
    // Built with the separator of the platform (`\` on Windows), as the workspace layout gives it.
    return { ws, folder: path.join(ws.root, "docs", "spec"), made };
  };

  const commitOf = (made: Readonly<Record<string, MadeCommit>>, name: string): string =>
    String(made[name]?.id);

  it("finds the nearest .git entry at or above the folder, without git", async () => {
    const { ws, folder } = await nested();
    expect(await workTreeOf(folder)).toEqual({ topLevel: ws.root, depth: 2 });
    expect(await workTreeOf(`${folder}${path.sep}`)).toEqual({ topLevel: ws.root, depth: 2 });
    expect(await workTreeOf(ws.root)).toEqual({ topLevel: ws.root, depth: 0 });
    // A nested repository keeps its own Git.
    await ws.git(["init", "--quiet"], "docs/spec/deep");
    expect(await workTreeOf(path.join(folder, "deep"))).toEqual({
      topLevel: path.join(folder, "deep"),
      depth: 0,
    });
    expect(await workTreeOf(path.join(ws.root, "gone"))).toBeUndefined();
    const plain = await fixture();
    expect(await workTreeOf(plain.path("plain"))).toBeUndefined();
    expect(mock.calls).toEqual([]);
  });

  it("skips a .git folder that git does not accept and goes on to the one above (ThomasBirkmaier/ReqSeq-archive#414)", async () => {
    const { ws, folder } = await nested();
    // Git takes a `.git` folder only with a HEAD file and `objects` and `refs` folders.
    const entry = path.join(folder, ".git");
    await fs.mkdir(entry);
    expect(await workTreeOf(folder)).toEqual({ topLevel: ws.root, depth: 2 });
    await fs.writeFile(path.join(entry, "HEAD"), "ref: refs/heads/main\n");
    expect(await workTreeOf(folder)).toEqual({ topLevel: ws.root, depth: 2 });
    await fs.mkdir(path.join(entry, "objects"));
    expect(await workTreeOf(folder)).toEqual({ topLevel: ws.root, depth: 2 });
    await fs.mkdir(path.join(entry, "refs"));
    expect(await workTreeOf(folder)).toEqual({ topLevel: folder, depth: 0 });
    // Without HEAD it is no Git folder either.
    await fs.rm(path.join(entry, "HEAD"));
    expect(await workTreeOf(folder)).toEqual({ topLevel: ws.root, depth: 2 });
    // A `.git` file is read by git and stops the search, valid or not.
    await fs.rm(entry, { recursive: true });
    await fs.writeFile(entry, "gitdir: elsewhere\n");
    expect(await workTreeOf(folder)).toEqual({ topLevel: folder, depth: 0 });
    // Also at the top level: an empty `.git` folder there is no top level.
    const plain = await fixture();
    await fs.mkdir(plain.path("plain/.git"));
    expect(await workTreeOf(plain.path("plain"))).toBeUndefined();
    expect(mock.calls).toEqual([]);
  });

  it("reads HEAD from git and from the files of the Git folder above", async () => {
    const { ws, folder, made } = await nested();
    const head = commitOf(made, "outside");
    expect(await headCommit(folder)).toEqual({ known: true, commit: head, shallow: false });
    expect(await headFiles(folder)).toEqual(await headFiles(ws.root));
    expect(await headFiles(folder)).toMatchObject({ commit: head, shallow: false });
    // An empty `.git` folder is none for git, and so none here: the one above counts (ThomasBirkmaier/ReqSeq-archive#414).
    await fs.mkdir(path.join(folder, "deep", ".git"));
    expect(await headFiles(path.join(folder, "deep"))).toEqual(await headFiles(ws.root));
    // A Git folder without a HEAD that names a commit or a branch: only git can tell.
    await fs.mkdir(path.join(folder, "deep", ".git", "objects"));
    await fs.mkdir(path.join(folder, "deep", ".git", "refs"));
    await fs.writeFile(path.join(folder, "deep", ".git", "HEAD"), "garbage\n");
    expect(await headFiles(path.join(folder, "deep"))).toBeUndefined();
    // A `.git` file that names a Git folder which is not there: git stops there too.
    await fs.rm(path.join(folder, "deep", ".git"), { recursive: true });
    await fs.writeFile(path.join(folder, "deep", ".git"), "gitdir: elsewhere\n");
    expect(await headFiles(path.join(folder, "deep"))).toBeUndefined();
  });

  it("lists the history with paths relative to the folder, also those of a merge", async () => {
    const { folder, made } = await nested();
    const commit = (name: string, parents: readonly string[], paths: readonly string[]): unknown => ({
      commit: commitOf(made, name),
      date: String(made[name]?.date.toISOString().replace(".000Z", "Z")),
      parents: parents.map((p) => commitOf(made, p)),
      paths,
    });
    // The combined diff of a merge (`--cc`) names its paths from the top level even with
    // `--relative`; the reader takes the prefix off every path.
    expect(await fileHistory(folder, commitOf(made, "outside"), ["a.md", "deep/"])).toEqual({
      known: true,
      commits: [
        commit("merge", ["second", "side"], ["a.md"]),
        commit("side", ["first"], ["a.md"]),
        commit("second", ["first"], ["a.md"]),
        commit("first", [], ["a.md", "deep/b.md"]),
      ],
    });
    // Both run at once, in the folder.
    expect(
      mock.calls.map((c) => [
        c.args.slice(FIXED.length, FIXED.length + 4),
        (c.options as ExecFileOptions).timeout,
        c.options.cwd,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [["rev-parse", "--show-prefix"], 10_000, folder],
        [["-c", "diff.relative=false", "log", "--no-show-signature"], 60_000, folder],
      ]),
    );
    expect(mock.calls).toHaveLength(2);
  });

  it("lists the same history with diff.relative=true in the configuration of the user", async () => {
    const { ws, folder, made } = await nested();
    const before = await fileHistory(folder, commitOf(made, "outside"), ["a.md", "deep/"]);
    expect(before).toHaveProperty("commits.3");
    // Without `-c diff.relative=false`, the commits would name their paths relative to the folder and the
    // merge from the top level, and the prefix would be taken off twice.
    await ws.git(["config", "diff.relative", "true"]);
    expect(await fileHistory(folder, commitOf(made, "outside"), ["a.md", "deep/"])).toEqual(before);
  });

  it("lists a range with the real parents and paths relative to the folder, also with diff.relative=true and log.showRoot=false", async () => {
    const { ws, folder, made } = await nested();
    const commit = (name: string, parents: readonly string[], paths: readonly string[]): unknown => ({
      commit: commitOf(made, name),
      date: String(made[name]?.date.toISOString().replace(".000Z", "Z")),
      parents: parents.map((p) => commitOf(made, p)),
      paths,
    });
    const range = await historyRange(folder, commitOf(made, "first"), commitOf(made, "outside"), ["a.md"]);
    // `outside` changed only files outside the folder and is listed anyway, with its real parent.
    expect(range).toEqual({
      known: true,
      commits: [
        commit("outside", ["merge"], []),
        commit("merge", ["second", "side"], ["a.md"]),
        commit("side", ["first"], ["a.md"]),
        commit("second", ["first"], ["a.md"]),
      ],
      more: false,
    });
    await ws.git(["config", "diff.relative", "true"]);
    await ws.git(["config", "log.showRoot", "false"]);
    expect(await historyRange(folder, commitOf(made, "first"), commitOf(made, "outside"), ["a.md"])).toEqual(
      range,
    );
    // The revisions and paths on standard input, after a fixed command line.
    const logs = mock.calls.filter((c) => c.args.includes("log"));
    expect(logs.map((c) => [c.args.slice(FIXED.length), (c.options as ExecFileOptions).timeout])).toEqual(
      Array.from({ length: 2 }, () => [
        [
          "-c",
          "diff.relative=false",
          "log",
          "--no-show-signature",
          "--no-follow",
          "--no-renames",
          "--root",
          "--full-history",
          "--sparse",
          "--cc",
          "--name-only",
          "-z",
          "--parents",
          "--format=%H %cI %P%x00",
          "--max-count=1001",
          "--stdin",
        ],
        60_000,
      ]),
    );
  });

  it("lists the commits one commit reaches and another does not, without diffs", async () => {
    const { folder, made } = await nested();
    expect(await commitsBetween(folder, commitOf(made, "outside"), commitOf(made, "second"))).toEqual({
      known: true,
      commits: ["outside", "merge", "side"].map((n) => commitOf(made, n)),
      more: false,
    });
    expect(mock.calls.map((c) => c.args.slice(FIXED.length))).toEqual([
      ["log", "--no-show-signature", "--format=%H", "--max-count=1001", "--stdin"],
    ]);
    expect(await commitsBetween(folder, commitOf(made, "first"), commitOf(made, "outside"))).toEqual({
      known: true,
      commits: [],
      more: false,
    });
  });

  it("says when a range or a list has more than 1,000 commits, and gives 1,000", async () => {
    const { folder, made } = await nested();
    const line = (i: number): string => `${i.toString(16).padStart(40, "0")} 2026-01-01T00:00:00Z \0\0`;
    mock.fake = (args) =>
      args.includes("--parents")
        ? { stdout: Array.from({ length: 1001 }, (_, i) => line(i)).join("") }
        : args.includes("log")
          ? { stdout: Array.from({ length: 1001 }, (_, i) => i.toString(16).padStart(40, "0")).join("\n") }
          : undefined;
    const range = await historyRange(folder, commitOf(made, "first"), commitOf(made, "outside"), ["a.md"]);
    expect(range).toMatchObject({ known: true, more: true });
    expect(range.known && range.commits.length).toBe(1000);
    const list = await commitsBetween(folder, commitOf(made, "outside"), commitOf(made, "first"));
    expect(list).toMatchObject({ known: true, more: true });
    expect(list.known && list.commits.length).toBe(1000);
  });

  it("is unknown when git cannot give a range or a list, and refuses what it cannot pass", async () => {
    const { folder, made } = await nested();
    const [first, outside] = [commitOf(made, "first"), commitOf(made, "outside")];
    mock.fake = (args) => (args.includes("--show-prefix") ? TIMEOUT : undefined);
    expect(await historyRange(folder, first, outside, ["a.md"])).toMatchObject({
      known: false,
      reason: "timeout",
    });
    mock.fake = (args) => (args.includes("log") ? TIMEOUT : undefined);
    expect(await historyRange(folder, first, outside, ["a.md"])).toMatchObject({
      known: false,
      reason: "timeout",
    });
    expect(await commitsBetween(folder, outside, first)).toMatchObject({ known: false, reason: "timeout" });
    mock.fake = (args) => (args.includes("log") ? { stdout: "a.md\0" } : undefined);
    expect(await historyRange(folder, first, outside, ["a.md"])).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "unexpected output of git log: a.md",
    });
    mock.fake = undefined;
    await expect(historyRange(folder, "HEAD", outside, ["a.md"])).rejects.toThrow(/commit IDs/);
    await expect(historyRange(folder, first, "HEAD", ["a.md"])).rejects.toThrow(/commit IDs/);
    await expect(historyRange(folder, first, outside, [])).rejects.toThrow(/cannot pass/);
    await expect(historyRange(folder, first, outside, ["../a.md"])).rejects.toThrow(/cannot pass/);
    await expect(commitsBetween(folder, "HEAD", first)).rejects.toThrow(/commit IDs/);
    await expect(commitsBetween(folder, first, "x")).rejects.toThrow(/commit IDs/);
  });

  it("lists what commits changed against their first parent, relative to the folder, whatever the settings of the user (SR-082 AK4)", async () => {
    const { ws, folder, made } = await nested();
    const nfd = "Bild-\u00e4.md".normalize("NFD");
    const more = await ws.commitHistory(
      [
        // The side moves a.md (a rename to Git) and adds a file in NFD.
        {
          name: "moved",
          parents: [commitOf(made, "outside")],
          deleted: ["docs/spec/a.md"],
          files: { "docs/spec/c.md": "merged\n", [`docs/spec/${nfd}`]: "n\n" },
        },
        // The merge takes the side's files (a commit's tree is its first parent's with its files).
        {
          name: "merged",
          parents: [commitOf(made, "outside"), "moved"],
          deleted: ["docs/spec/a.md"],
          files: { "docs/spec/c.md": "merged\n", [`docs/spec/${nfd}`]: "n\n" },
        },
        // The first parent's files kept: nothing changed against it.
        { name: "ours", parents: ["merged", commitOf(made, "side")], files: {} },
      ],
      { branch: "main" },
    );
    await ws.git(["reset", "--hard", "--quiet"]);
    mock.calls.length = 0;
    const asked = [
      commitOf(more, "merged"),
      commitOf(made, "merge"),
      commitOf(made, "outside"),
      commitOf(more, "ours"),
    ];
    const expected = {
      known: true,
      // Each with its real parents.
      changes: new Map([
        // Both paths of the move, the new file as Git stores it.
        [
          commitOf(more, "merged"),
          {
            parents: [commitOf(made, "outside"), commitOf(more, "moved")],
            paths: [nfd, "a.md", "c.md"].sort(),
          },
        ],
        // Against `second`; top.md lies outside the folder.
        [
          commitOf(made, "merge"),
          { parents: [commitOf(made, "second"), commitOf(made, "side")], paths: ["a.md"] },
        ],
        [commitOf(made, "outside"), { parents: [commitOf(made, "merge")], paths: [] }],
        [commitOf(more, "ours"), { parents: [commitOf(more, "merged"), commitOf(made, "side")], paths: [] }],
      ]),
    };
    const sorted = (listed: Awaited<ReturnType<typeof firstParentChanges>>): unknown =>
      listed.known
        ? {
            known: true,
            changes: new Map([...listed.changes].map(([c, p]) => [c, { ...p, paths: [...p.paths].sort() }])),
          }
        : listed;
    expect(sorted(await firstParentChanges(folder, asked))).toEqual(expected);
    // Without the fixed options, a merge would list nothing (log.diffMerges), a move only its new
    // path (diff.renames), and the paths of the folder relative to it (diff.relative).
    for (const [key, value] of [
      ["log.diffMerges", "combined"],
      ["log.diffMerges", "off"],
      ["diff.renames", "true"],
      ["diff.relative", "true"],
    ] as const) {
      await ws.git(["config", key, value]);
      expect(sorted(await firstParentChanges(folder, asked))).toEqual(expected);
      await ws.git(["config", "--unset", key]);
    }
    // The commits on standard input, after a fixed command line.
    const logs = mock.calls.filter((c) => c.args.includes("log"));
    expect(new Set(logs.map((c) => JSON.stringify(c.args.slice(FIXED.length))))).toEqual(
      new Set([
        JSON.stringify([
          "-c",
          "diff.relative=false",
          "log",
          "--no-show-signature",
          "--no-follow",
          "--no-renames",
          "--no-walk",
          "--diff-merges=first-parent",
          "--name-only",
          "-z",
          "--format=%H %cI %P%x00",
          "--stdin",
        ]),
      ]),
    );
  });

  it("is unknown when git cannot list what commits changed against their first parent, and refuses what is no commit ID", async () => {
    const { folder, made } = await nested();
    const merge = commitOf(made, "merge");
    expect(await firstParentChanges(folder, [])).toEqual({ known: true, changes: new Map() });
    expect(mock.calls).toEqual([]);
    mock.fake = (args) => (args.includes("--show-prefix") ? TIMEOUT : undefined);
    expect(await firstParentChanges(folder, [merge])).toMatchObject({ known: false, reason: "timeout" });
    mock.fake = (args) => (args.includes("log") ? TIMEOUT : undefined);
    expect(await firstParentChanges(folder, [merge])).toMatchObject({ known: false, reason: "timeout" });
    // git before 2.31 does not know --diff-merges.
    mock.fake = (args) =>
      args.includes("log")
        ? { error: execError("fatal: unrecognized argument: --diff-merges=first-parent", { code: 128 }) }
        : undefined;
    expect(await firstParentChanges(folder, [merge])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    mock.fake = (args) => (args.includes("log") ? { stdout: "a.md\0" } : undefined);
    expect(await firstParentChanges(folder, [merge])).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "unexpected output of git log: a.md",
    });
    mock.fake = undefined;
    await expect(firstParentChanges(folder, ["HEAD"])).rejects.toThrow(/commit IDs/);
  });

  it("takes the prefix from git where the folder holds a .git entry that git skips", async () => {
    const { folder, made } = await nested();
    const before = await fileHistory(folder, commitOf(made, "outside"), ["a.md", "deep/"]);
    // An empty folder is no Git folder: git goes on to the one above, so the prefix is not empty.
    await fs.mkdir(path.join(folder, ".git"));
    expect(await fileHistory(folder, commitOf(made, "outside"), ["a.md", "deep/"])).toEqual(before);
  });

  it("is unknown when git cannot tell the prefix of the folder or the history", async () => {
    const { folder, made } = await nested();
    mock.fake = (args) =>
      args.includes("--show-prefix") ? { error: execError("Command failed", { killed: true }) } : undefined;
    expect(await fileHistory(folder, commitOf(made, "outside"), ["a.md"])).toMatchObject({
      known: false,
      reason: "timeout",
    });
    // The prefix is known and the history run fails: its own reason, not a parse of its output.
    mock.fake = (args) => (args.includes("log") ? TIMEOUT : undefined);
    expect(await fileHistory(folder, commitOf(made, "outside"), ["a.md"])).toEqual({
      known: false,
      reason: "timeout",
      detail: "Command failed",
    });
    mock.fake = undefined;
    // A commit the repository does not have: the prefix is known, the history is not.
    expect(await fileHistory(folder, "0".repeat(40), ["a.md"])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    // Outside a work tree, git fails for the prefix as for the history.
    const plain = await fixture();
    expect(await fileHistory(plain.path("plain"), commitOf(made, "outside"), ["b.md"])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
  });

  it("reads objects by paths relative to the folder, and the folder itself as `.`", async () => {
    const { folder, made } = await nested();
    const at = (file: string): string => `${commitOf(made, "outside")}:${file}`;
    const objects = open(folder);
    const { result, bytes } = await contents(objects, [
      at("a.md"),
      at("deep/b.md"),
      at("top.md"),
      at("docs/spec/a.md"),
    ]);
    expect(result).toMatchObject({ known: true, objects: [{ type: "blob" }, { type: "blob" }, null, null] });
    expect(bytes).toEqual([Buffer.from("merged\n"), Buffer.from("b1\n"), null, null]);
    expect(await objects.info([at("."), at("deep")])).toMatchObject({
      known: true,
      objects: [{ type: "tree" }, { type: "tree" }],
    });
    await expect(objects.info([at("../other.md")])).rejects.toThrow(/object name/);
  });

  it("lists the changed and untracked files below the folder, relative to it", async () => {
    const { ws, folder, made } = await nested();
    await ws.write("docs/spec/a.md", "changed\n");
    await ws.write("docs/spec/deep/new.md", "new\n");
    await ws.write("top.md", "changed\n");
    await ws.write("docs/other.md", "changed\n");
    await ws.write("docs/untracked.md", "new\n");
    const since = await changedPaths(folder, commitOf(made, "first"));
    expect(since.known ? [...since.paths].sort() : since).toEqual(["a.md", "deep/new.md"]);
  });

  it("lists the blobs of a commit below the folder, relative to it (#439)", async () => {
    const { ws, folder, made } = await nested();
    const head = commitOf(made, "outside");
    const blob = async (file: string): Promise<string> =>
      (await ws.git(["rev-parse", `${head}:${file}`])).trim();
    const listed = await commitBlobs(folder, head, ["a.md", "deep/b.md", "top.md", "docs/spec/a.md", "deep"]);
    expect(listed).toEqual({
      known: true,
      ids: new Map([
        ["a.md", await blob("docs/spec/a.md")],
        ["deep/b.md", await blob("docs/spec/deep/b.md")],
      ]),
    });
    // No `--full-tree`: git lists only the folder, so a path outside it is never there.
    expect(mock.calls.map((c) => [c.args.slice(FIXED.length), c.options.cwd])).toEqual([
      [["ls-tree", "-r", "-z", head], folder],
    ]);
  });
});

describe("blobs of a commit (#439)", () => {
  /** `repo` with `a.md`, then `b.md`, `sub/c.md` and a name git would quote without `-z`. */
  const tree = async (): Promise<{ ws: FixtureWorkspace; folder: string; first: string; second: string }> => {
    const ws = await fixture(["repo"]);
    const first = await ws.head("repo");
    await ws.write("repo/b.md", "b\n");
    await ws.write("repo/sub/c.md", "c\n");
    await ws.write("repo/ä b.md", "odd\n");
    const second = await ws.commit("repo");
    mock.calls.length = 0;
    return { ws, folder: ws.path("repo"), first, second };
  };
  const blob = async (ws: FixtureWorkspace, name: string): Promise<string> =>
    (await ws.git(["rev-parse", name], "repo")).trim();

  it("keeps only the asked paths that are blobs in that commit, from one listing", async () => {
    const { ws, folder, first, second } = await tree();
    const asked = ["a.md", "b.md", "sub/c.md", "sub", "ä b.md", "gone.md"];
    expect(await commitBlobs(folder, second, asked)).toEqual({
      known: true,
      ids: new Map([
        ["a.md", await blob(ws, `${second}:a.md`)],
        ["b.md", await blob(ws, `${second}:b.md`)],
        ["sub/c.md", await blob(ws, `${second}:sub/c.md`)],
        ["ä b.md", await blob(ws, `${second}:ä b.md`)],
      ]),
    });
    // An earlier commit has only its own files.
    expect(await commitBlobs(folder, first, asked)).toEqual({
      known: true,
      ids: new Map([["a.md", await blob(ws, `${first}:a.md`)]]),
    });
    // Nothing asked: no git.
    expect(await commitBlobs(folder, second, [])).toEqual({ known: true, ids: new Map() });
    expect(mock.calls.map((c) => c.args)).toEqual([
      [...FIXED, "ls-tree", "-r", "-z", second],
      [...FIXED, "ls-tree", "-r", "-z", first],
    ]);
  });

  it("refuses anything but a commit ID before it starts git", async () => {
    const { folder } = await tree();
    for (const name of ["HEAD", "--output=x", "a".repeat(39), `${"a".repeat(40)} b`]) {
      await expect(commitBlobs(folder, name, ["a.md"])).rejects.toThrow(/needs a commit ID/);
    }
    expect(mock.calls).toEqual([]);
  });

  it("is unknown when git fails, is missing, does not answer in time or is stopped", async () => {
    const { folder, second } = await tree();
    // A submodule entry and a tree are no blobs; an entry may come in pieces.
    const id = "b".repeat(40);
    mock.process = () => ({
      output: [
        `160000 commit ${"c".repeat(40)}\tmodule\u0000040000 tree ${"d".repeat(40)}\tsub\u0000100644 bl`,
        `ob ${id}\ta.md\0`,
      ],
      code: 0,
    });
    expect(await commitBlobs(folder, second, ["a.md", "module", "sub"])).toEqual({
      known: true,
      ids: new Map([["a.md", id]]),
    });
    mock.process = () => ({ errors: "fatal: not a git repository", code: 128 });
    expect(await commitBlobs(folder, second, ["a.md"])).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "fatal: not a git repository",
    });
    mock.process = () => ({ errors: "fatal: detected dubious ownership", code: 128 });
    expect(await commitBlobs(folder, second, ["a.md"])).toMatchObject({ known: false, reason: "refused" });
    mock.process = () => ({ code: 1 });
    expect(await commitBlobs(folder, second, ["a.md"])).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "git ls-tree ended (1)",
    });
    mock.process = () => ({ error: execError("spawn git ENOENT", { code: "ENOENT" }) });
    expect(await commitBlobs(folder, second, ["a.md"])).toMatchObject({ known: false, reason: "no-git" });
    // Another start failure is no timeout.
    mock.process = () => ({ error: execError("spawn git EACCES", { code: "EACCES" }) });
    expect(await commitBlobs(folder, second, ["a.md"])).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: "spawn git EACCES",
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mock.process = () => ({});
    const pending = commitBlobs(folder, second, ["a.md"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await pending).toEqual({
      known: false,
      reason: "timeout",
      detail: "git ls-tree did not answer in time",
    });
    vi.useRealTimers();
    mock.process = undefined;
    expect(await commitBlobs(folder, second, ["a.md"], { signal: AbortSignal.abort() })).toMatchObject({
      known: false,
      reason: "timeout",
    });
    // A commit the repository does not have.
    expect(await commitBlobs(folder, "0".repeat(40), ["a.md"])).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
  });

  it("writes nothing into the Git folder", async () => {
    const { ws, folder, second } = await tree();
    const files = async (): Promise<Record<string, number>> => {
      const out: Record<string, number> = {};
      for (const entry of await fs.readdir(ws.path("repo/.git"), { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) {
          const file = path.join(entry.parentPath, entry.name);
          out[file] = (await fs.stat(file)).mtimeMs;
        }
      }
      return out;
    };
    const before = await files();
    expect(await commitBlobs(folder, second, ["a.md"])).toMatchObject({ known: true });
    expect(await files()).toEqual(before);
  });
});

describe("whether Git tracks a file (SR-004 AK8, #1456)", () => {
  const FILE = ".reqseq/local.yaml";

  it("[SR-004/AK-m7c2] finds a committed file, a staged one, one staged for removal and an unmerged one; an untracked one is not", async () => {
    const ws = await fixture(["repo"]);
    const folder = ws.path("repo");
    await ws.write(`repo/${FILE}`, "reqseq-local: 1\n");
    // Untracked: neither in the index nor in HEAD.
    expect(await trackedFile(folder, FILE)).toEqual({ known: true, tracked: false });
    // Staged only.
    await ws.git(["add", FILE], "repo");
    expect(await trackedFile(folder, FILE)).toEqual({ known: true, tracked: true });
    // Committed, then its index entry removed: HEAD still holds it.
    await ws.commit("repo");
    await ws.git(["rm", "--cached", "--quiet", FILE], "repo");
    expect(await trackedFile(folder, FILE)).toEqual({ known: true, tracked: true });
    // Unmerged: only the stages 1 and 3 in the index (a modify/delete conflict), HEAD without it.
    await ws.git(["commit", "--quiet", "--no-verify", "-m", "drop"], "repo");
    expect(await trackedFile(folder, FILE)).toEqual({ known: true, tracked: false });
    const blob = (await ws.git(["hash-object", "-w", "--stdin"], "repo", Buffer.from("x\n"))).trim();
    await ws.git(
      ["update-index", "--index-info"],
      "repo",
      Buffer.from(`100644 ${blob} 1\t${FILE}\n100644 ${blob} 3\t${FILE}\n`),
    );
    expect(await trackedFile(folder, FILE)).toEqual({ known: true, tracked: true });
    // One cat-file and one ls-files, both under the short time limit; the names on standard input.
    const calls = mock.calls
      .slice(-2)
      .map((c) => [c.args.slice(FIXED.length), (c.options as ExecFileOptions).timeout]);
    expect(calls).toEqual([
      [["cat-file", "--batch-check", "--buffer"], 10_000],
      [["ls-files", "--cached", "-z"], 10_000],
    ]);
  });

  it("[SR-004/AK-m7c2] finds an index entry under another name for the same file on disk, and no other file", async () => {
    const ws = await fixture(["repo"]);
    const folder = ws.path("repo");
    await ws.write(`repo/${FILE}`, "reqseq-local: 1\n");
    await ws.write("repo/.reqseq/other.yaml", "another file\n");
    const blob = (await ws.git(["hash-object", "-w", "--stdin"], "repo", Buffer.from("x\n"))).trim();
    const real = await fs.stat(ws.path(`repo/${FILE}`), { bigint: true });
    /** `trackedFile` with the index entry `name` added for the call, and whether `name` opens the same file here. */
    const withEntry = async (name: string): Promise<readonly [boolean, boolean]> => {
      await ws.git(["update-index", "--add", "--cacheinfo", `100644,${blob},${name}`], "repo");
      const tracked = await trackedFile(folder, FILE);
      await ws.git(["update-index", "--force-remove", name], "repo");
      const here = await fs
        .stat(path.join(folder, ...name.split("/")), { bigint: true })
        .catch(() => undefined);
      return [tracked.known && tracked.tracked, here?.dev === real.dev && here.ino === real.ino];
    };
    // Spellings a case-insensitive file system, Unicode folding or 8.3 names may map onto the file:
    // tracked exactly where this file system opens them as the same file. The container's file system
    // is case-sensitive, so here none is; macOS and Windows in CI open some of them as the file.
    for (const name of [
      ".REQSEQ/local.yaml",
      ".reqseq/LOCAL.yaml",
      ".req\u017fseq/local.yaml",
      "REQSEQ~1/local.yaml",
    ]) {
      const [tracked, same] = await withEntry(name);
      expect([name, tracked]).toEqual([name, same]);
    }
    // Another file, and a name that is no file: not tracked on any file system.
    expect(await withEntry(".reqseq/other.yaml")).toEqual([false, false]);
    expect(await withEntry(".reqseq-old/local.yaml")).toEqual([false, false]);
    // The same file under other names on every file system: a linked folder (a junction on Windows)
    // and a hard link.
    await fs.symlink(ws.path("repo/.reqseq"), ws.path("repo/alias"), "junction");
    expect(await withEntry("alias/local.yaml")).toEqual([true, true]);
    await fs.link(ws.path(`repo/${FILE}`), ws.path("repo/.reqseq/copy.yaml"));
    expect(await withEntry(".reqseq/copy.yaml")).toEqual([true, true]);
  });

  it("finds no aliased entry when the file is not on disk", async () => {
    const ws = await fixture(["repo"]);
    const blob = (await ws.git(["hash-object", "-w", "--stdin"], "repo", Buffer.from("x\n"))).trim();
    await ws.git(["update-index", "--add", "--cacheinfo", `100644,${blob},.REQSEQ/local.yaml`], "repo");
    expect(await trackedFile(ws.path("repo"), FILE)).toEqual({ known: true, tracked: false });
  });

  it("[SR-004/AK-m7c2] asks a repository without commits about its index", async () => {
    const ws = await fixture();
    await ws.git(["init", "--quiet", "--template="], "plain");
    await ws.write(`plain/${FILE}`, "reqseq-local: 1\n");
    expect(await trackedFile(ws.path("plain"), FILE)).toEqual({ known: true, tracked: false });
    await ws.git(["add", FILE], "plain");
    expect(await trackedFile(ws.path("plain"), FILE)).toEqual({ known: true, tracked: true });
  });

  it("is unknown outside a repository, without git, or for output it does not expect", async () => {
    const ws = await fixture();
    expect(await trackedFile(ws.path("plain"), FILE)).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    mock.fake = { error: execError("spawn git ENOENT", { code: "ENOENT" }) };
    expect(await trackedFile(ws.path("plain"), FILE)).toMatchObject({ known: false, reason: "no-git" });
    mock.fake = (args) => (args.includes("ls-files") ? { error: execError("fatal", {}) } : { stdout: "" });
    expect(await trackedFile(ws.path("plain"), FILE)).toMatchObject({
      known: false,
      reason: "not-a-repository",
    });
    mock.fake = { stdout: `:./${FILE} missing\n` };
    expect(await trackedFile(ws.path("plain"), FILE)).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: `unexpected output of git cat-file: :./${FILE} missing\n`,
    });
    mock.fake = { stdout: "what\n".repeat(5) };
    expect(await trackedFile(ws.path("plain"), FILE)).toEqual({
      known: false,
      reason: "not-a-repository",
      detail: `unexpected output of git cat-file for :./${FILE}: what`,
    });
  });

  it("refuses a path that leaves the folder", async () => {
    await expect(trackedFile(".", "../x")).rejects.toThrow("trackedFile cannot ask");
  });
});
