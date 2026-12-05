import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fakeClientCommand } from "@reqseq/testkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandLine } from "./run-command.js";
import {
  DRAIN_MS,
  ERROR_OUTPUT_BYTES,
  TASKKILL_TIMEOUT_MS,
  commandLineOf,
  environmentOf,
  runCommand,
} from "./run-command.js";
import type { TestSystem } from "./system.test-helper.js";
import { testSystem } from "./system.test-helper.js";
import type { ClientSystem, StartProgram } from "./system.js";

/** A started process that does only what a test tells it. */
class Stub extends EventEmitter {
  readonly stderr = new PassThrough();
  pid: number | undefined = 4242;
}

const WINDOWS = {
  platform: "win32" as const,
  home: "C:\\Users\\ann",
  env: { Path: "C:\\Windows\\System32", SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\ann" },
};

const LINE: CommandLine = { file: "/bin/claude", args: ["mcp"], options: {} };

let made: TestSystem;
beforeEach(async () => {
  made = await testSystem();
});
afterEach(async () => {
  vi.useRealTimers();
  await made.cleanup();
});

/** `made.system` with a starter that gives `stubs` in turn and records each call. */
const stubbed = (
  stubs: readonly (Stub | Error)[],
  overrides: Partial<ClientSystem> = {},
): { system: ClientSystem; calls: { file: string; args: readonly string[] }[] } => {
  const calls: { file: string; args: readonly string[] }[] = [];
  const queue = [...stubs];
  const start: StartProgram = (file, args) => {
    calls.push({ file, args });
    const next = queue.shift();
    if (next === undefined || next instanceof Error) {
      throw next ?? new Error("no stub left");
    }
    return next;
  };
  return { system: { ...made.system, start, ...overrides }, calls };
};

describe("the command line of a client's command", () => {
  it("[SR-265/AK-rqvr] starts a .cmd through cmd.exe with every word quoted, and refuses the characters cmd.exe reads", () => {
    const program = "C:\\Users\\ann\\AppData\\Roaming\\npm\\claude.cmd";
    const launcher = "C:\\Program Files\\ReqSeq\\runtime\\node.exe";
    const line = commandLineOf(WINDOWS, program, ["mcp", "add", "--", launcher, "C:\\a b\\"]);
    expect(line).toEqual({
      line: {
        file: "C:\\Windows\\System32\\cmd.exe",
        args: ["/d", "/s", "/c", `""${program}" "mcp" "add" "--" "${launcher}" "C:\\a b\\\\""`],
        options: {
          cwd: "C:\\Users\\ann",
          env: {
            Path: "C:\\Users\\ann\\AppData\\Roaming\\npm;C:\\Windows\\System32",
            SystemRoot: "C:\\Windows",
            USERPROFILE: "C:\\Users\\ann",
          },
          stdio: ["ignore", "ignore", "pipe"],
          windowsHide: true,
          windowsVerbatimArguments: true,
        },
      },
    });
    // An .exe, in any case of its name, is started by itself, without a shell; `.CMD` is a .cmd.
    expect(commandLineOf(WINDOWS, "C:\\bin\\codex.exe", ["mcp"])).toMatchObject({
      line: { file: "C:\\bin\\codex.exe", args: ["mcp"] },
    });
    expect(commandLineOf(WINDOWS, "C:\\bin\\codex.CMD", ["mcp"])).toMatchObject({
      line: { file: "C:\\Windows\\System32\\cmd.exe" },
    });
    // Each character cmd.exe reads, in the program, the launcher and an argument.
    for (const [word, name] of [
      ['C:\\a"b\\claude.cmd', "a double quote"],
      ["C:\\100%\\claude.cmd", "%"],
      ["C:\\hi!\\claude.cmd", "!"],
    ] as const) {
      expect(commandLineOf(WINDOWS, word, ["mcp"])).toEqual({
        refused: `ReqSeq does not start ${word} through cmd.exe, because ${word} holds ${name}, which cmd.exe would read itself`,
      });
    }
    for (const [word, name] of [
      ["C:\\a^b\\node.exe", "^"],
      ["line\r", "a line end"],
      ["line\nend", "a line end"],
    ] as const) {
      expect(commandLineOf(WINDOWS, program, ["mcp", word])).toMatchObject({
        refused: expect.stringContaining(`because ${word} holds ${name}`) as unknown,
      });
    }
    // Without a SystemRoot with a drive letter nothing is started: relative, missing, or on another computer.
    for (const env of [
      { SystemRoot: "Windows" },
      {},
      { SystemRoot: "\\\\server\\Windows" },
      { SystemRoot: "\\Windows" },
    ]) {
      expect(commandLineOf({ ...WINDOWS, env }, program, ["mcp"])).toEqual({
        refused:
          "SystemRoot does not name an absolute path on this computer, so ReqSeq does not start cmd.exe or taskkill.exe",
      });
    }
  });

  it("[SR-265/AK-rqvr] puts the folder of the command first in the search path, under the name it has", () => {
    expect(
      environmentOf({ platform: "win32", env: { pAtH: "C:\\x", path: "C:\\y", A: "1" } }, "C:\\bin"),
    ).toEqual({
      pAtH: "C:\\bin;C:\\x",
      A: "1",
    });
    expect(environmentOf({ platform: "linux", env: { Path: "/x", B: undefined } }, "/bin")).toEqual({
      Path: "/x",
      PATH: "/bin",
    });
    expect(environmentOf({ platform: "linux", env: { PATH: "" } }, "/bin")).toEqual({ PATH: "/bin" });
    expect(
      commandLineOf({ platform: "linux", env: { PATH: "/usr/bin" }, home: "/h" }, "/opt/x/claude", []),
    ).toEqual({
      line: {
        file: "/opt/x/claude",
        args: [],
        options: {
          cwd: "/h",
          env: { PATH: "/opt/x:/usr/bin" },
          stdio: ["ignore", "ignore", "pipe"],
          windowsHide: true,
          detached: true,
        },
      },
    });
  });
});

describe("a run of a client's command", () => {
  it("[SR-265/AK-rqvr] ends the command and the process it started after the limit, and names the limit", async () => {
    const fake = fakeClientCommand(path.join(made.root, "path-bin"), "claude", { add: "hang" });
    const system = { ...made.system, commandTimeoutMs: 3_000 };
    const line = commandLineOf(system, fake.command, ["mcp", "add"]);
    if (!("line" in line)) {
      throw new Error(line.refused);
    }
    const outcome = await runCommand(system, line.line, "The command claude mcp add");
    expect(outcome).toEqual({
      ok: false,
      reason: "The command claude mcp add did not end within 3 s, so ReqSeq ended it",
      errorOutput: "",
    });
    const pids = JSON.parse(await readFile(fake.pids, "utf8")) as { command: number; started: number };
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await vi.waitFor(
      () => {
        expect([alive(pids.command), alive(pids.started)]).toEqual([false, false]);
      },
      { timeout: 5_000 },
    );
  }, 20_000);

  it("[SR-265/AK-rqvr] finishes after the exit with a short wait for an error output that never closes", async () => {
    vi.useFakeTimers();
    const stub = new Stub();
    const { system } = stubbed([stub]);
    const running = runCommand(system, LINE, "The command claude mcp add");
    stub.stderr.write("partial");
    stub.emit("exit", 0, null);
    await vi.advanceTimersByTimeAsync(DRAIN_MS);
    expect(await running).toEqual({ ok: true, errorOutput: "partial" });
    expect(stub.stderr.destroyed).toBe(true);
    // An error output that closes in time ends the wait at once.
    const closing = new Stub();
    const second = runCommand(stubbed([closing]).system, LINE, "The command codex mcp add");
    closing.emit("exit", 2, null);
    closing.stderr.end("bad");
    expect(await second).toEqual({
      ok: false,
      reason: "The command codex mcp add ended with exit code 2",
      errorOutput: "bad",
    });
    // A command ended by a signal, with its error output closed already.
    const signalled = new Stub();
    const third = runCommand(stubbed([signalled]).system, LINE, "The command claude mcp remove");
    signalled.stderr.destroy();
    await vi.advanceTimersByTimeAsync(0);
    signalled.emit("exit", null, "SIGTERM");
    expect(await third).toMatchObject({
      reason: "The command claude mcp remove was ended by the signal SIGTERM",
    });
  });

  it("[SR-265/AK-rqvr] finishes after the limit without waiting for the error output to close", async () => {
    vi.useFakeTimers();
    const stub = new Stub();
    const signals: [number, string][] = [];
    const { system } = stubbed([stub], {
      platform: "linux",
      commandTimeoutMs: 30_000,
      signal: (pid, signal) => {
        signals.push([pid, signal]);
      },
    });
    const running = runCommand(system, LINE, "The command claude mcp add");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await running).toEqual({
      ok: false,
      reason: "The command claude mcp add did not end within 30 s, so ReqSeq ended it",
      errorOutput: "",
    });
    // The whole process group.
    expect(signals).toEqual([[-4242, "SIGKILL"]]);
    // An exit after the end changes nothing.
    stub.emit("exit", 0, null);
    // A group already gone is fine; another failure is named.
    for (const [code, said] of [
      ["ESRCH", ""],
      ["EPERM", "; ending it failed (EPERM)"],
    ] as const) {
      const failing = runCommand(
        stubbed([new Stub()], {
          platform: "linux",
          commandTimeoutMs: 10,
          signal: () => {
            throw Object.assign(new Error(code), { code });
          },
        }).system,
        LINE,
        "The command codex mcp add",
      );
      await vi.advanceTimersByTimeAsync(10);
      expect(await failing).toMatchObject({
        reason: `The command codex mcp add did not end within 0.01 s, so ReqSeq ended it${said}`,
      });
    }
    // A process without an id is not signalled.
    const withoutId = new Stub();
    withoutId.pid = undefined;
    const noPid = runCommand(stubbed([withoutId], { commandTimeoutMs: 10 }).system, LINE, "X");
    await vi.advanceTimersByTimeAsync(10);
    expect(await noPid).toMatchObject({ reason: "X did not end within 0.01 s, so ReqSeq ended it" });
  });

  it("[SR-265/AK-rqvr] ends the process tree on Windows through taskkill.exe, bounded, and names its failure", async () => {
    vi.useFakeTimers();
    const windows = { platform: "win32" as const, env: { SystemRoot: "C:\\Windows" }, commandTimeoutMs: 10 };
    const cases: [string, (killer: Stub) => void, string][] = [
      ["exit 0", (killer) => killer.emit("exit", 0, null), ""],
      ["exit 128", (killer) => killer.emit("exit", 128, null), "; taskkill.exe ended with exit code 128"],
      [
        "error",
        (killer) => killer.emit("error", Object.assign(new Error("x"), { code: "ENOENT" })),
        "; taskkill.exe could not be started (ENOENT)",
      ],
      ["never", () => undefined, "; taskkill.exe did not end within 5 s"],
    ];
    for (const [name, act, said] of cases) {
      const killer = new Stub();
      const target = new Stub();
      const { system, calls } = stubbed([target, killer], windows);
      const running = runCommand(system, LINE, "The command claude.cmd mcp add");
      await vi.advanceTimersByTimeAsync(10);
      // The ended command exits, or fails, before taskkill.exe does: the limit stays the reason.
      target.emit("exit", 1, null);
      target.emit("error", Object.assign(new Error("x"), { code: "EPIPE" }));
      act(killer);
      await vi.advanceTimersByTimeAsync(TASKKILL_TIMEOUT_MS);
      expect([name, await running]).toEqual([
        name,
        {
          ok: false,
          reason: `The command claude.cmd mcp add did not end within 0.01 s, so ReqSeq ended it${said}`,
          errorOutput: "",
        },
      ]);
      expect(calls[1]).toEqual({
        file: "C:\\Windows\\System32\\taskkill.exe",
        args: ["/t", "/f", "/pid", "4242"],
      });
    }
    const thrown = runCommand(
      stubbed([new Stub(), Object.assign(new Error("x"), { code: "EACCES" })], windows).system,
      LINE,
      "X",
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(await thrown).toMatchObject({
      reason: expect.stringContaining("; taskkill.exe could not be started (EACCES)") as unknown,
    });
    const noRoot = runCommand(stubbed([new Stub()], { ...windows, env: {} }).system, LINE, "X");
    await vi.advanceTimersByTimeAsync(10);
    expect(await noRoot).toMatchObject({
      reason: expect.stringContaining("; SystemRoot does not name an absolute path") as unknown,
    });
  });

  it("[SR-265/AK-p2yt] names a command that could not be started, and keeps exactly the last 2,000 characters of its error output", async () => {
    const thrown = await runCommand(
      stubbed([Object.assign(new Error("x"), { code: "EINVAL" })]).system,
      LINE,
      "The command claude mcp add",
    );
    expect(thrown).toEqual({
      ok: false,
      reason: "The command claude mcp add could not be started (EINVAL)",
      errorOutput: "",
    });
    const missing = new Stub();
    const later = runCommand(stubbed([missing]).system, LINE, "The command codex mcp add");
    missing.emit("error", Object.assign(new Error("x"), { code: "ENOENT" }));
    expect(await later).toMatchObject({ reason: "The command codex mcp add could not be started (ENOENT)" });
    // Many chunks, more bytes than are kept, and characters of 2 and 4 bytes across the cut.
    const long = new Stub();
    const running = runCommand(stubbed([long]).system, LINE, "X");
    for (let i = 0; i < 40; i += 1) {
      long.stderr.write(Buffer.from("é😀".repeat(200)));
    }
    long.stderr.write("the end");
    long.stderr.end();
    long.emit("exit", 1, null);
    const outcome = await running;
    const kept = Array.from(outcome.errorOutput);
    expect([
      kept.length,
      outcome.errorOutput.endsWith("é😀the end"),
      outcome.errorOutput.includes("\uFFFD"),
    ]).toEqual([2_000, true, false]);
    expect(ERROR_OUTPUT_BYTES).toBeGreaterThanOrEqual(8_003);
  });
});
