import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { RunCliOptions } from "./main.js";

const mocks = vi.hoisted(() => {
  const io = {
    stdout: { write: (): boolean => true },
    stderr: { write: (): boolean => true },
    signal: new AbortController().signal,
    writeFailed: false,
  };
  const order: string[] = [];
  return {
    io,
    order,
    enableCompileCache: vi.fn((folder: string) => {
      order.push(`cache ${folder}`);
      return { status: 1 };
    }),
    compileCacheFolder: vi.fn((): string => "/cache/reqseq/node-compile-cache"),
    runCli: vi.fn<(options: RunCliOptions) => Promise<number>>(() => Promise.resolve(1)),
    connectProcess: vi.fn(() => io),
    release: vi.fn(),
    inputEnded: vi.fn(() => ({ ended: Promise.resolve(), release: mocks.release })),
  };
});
vi.mock("node:module", () => ({ enableCompileCache: mocks.enableCompileCache }));
vi.mock("@reqseq/core/os-cache", () => ({ compileCacheFolder: mocks.compileCacheFolder }));
vi.mock("./main.js", () => ({ EXIT: { internal: 3 }, runCli: mocks.runCli }));
vi.mock("./process.js", () => ({ connectProcess: mocks.connectProcess, inputEnded: mocks.inputEnded }));

afterEach(() => {
  process.exitCode = undefined;
  mocks.io.writeFailed = false;
  mocks.order.length = 0;
  mocks.enableCompileCache.mockClear();
  vi.resetModules();
});

describe("bin", () => {
  it("runs the command line with the connected process and sets the exit code", async () => {
    await import("./bin.js");
    expect(mocks.connectProcess).toHaveBeenCalledWith(process);
    expect(process.exitCode).toBe(1);
    const [options] = mocks.runCli.mock.calls[0] ?? [];
    expect(options).toEqual({
      argv: process.argv.slice(2),
      cwd: process.cwd(),
      stdin: process.stdin,
      stdout: mocks.io.stdout,
      stderr: mocks.io.stderr,
      signal: mocks.io.signal,
    });
  });

  it("enables Node's compile cache in the per-user folder before it loads the rest of the CLI (#178)", async () => {
    // Fresh factories, so that they run when bin.js loads the modules.
    vi.doMock("./main.js", () => {
      mocks.order.push("main.js");
      return { EXIT: { internal: 3 }, runCli: mocks.runCli };
    });
    vi.doMock("./process.js", () => {
      mocks.order.push("process.js");
      return { connectProcess: mocks.connectProcess, inputEnded: mocks.inputEnded };
    });
    await import("./bin.js");
    expect(mocks.order).toEqual(["cache /cache/reqseq/node-compile-cache", "main.js", "process.js"]);
  });

  it("runs without the cache when its folder cannot be found (#178)", async () => {
    // A mock implementation, not vi.doMock: a module mock outlives the test, and the next test would find no folder.
    mocks.compileCacheFolder.mockImplementation(() => {
      throw new Error("uv_os_homedir returned ENOENT");
    });
    await import("./bin.js");
    expect(mocks.enableCompileCache).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("ends `reqseq ui` with its standard input only under REQSEQ_UI_END_WITH_STDIN=1, as the desktop shell starts it", async () => {
    await import("./bin.js");
    expect(mocks.runCli.mock.calls[0]?.[0].inputEnded).toBeUndefined();
    vi.resetModules();
    mocks.runCli.mockClear();
    vi.stubEnv("REQSEQ_UI_END_WITH_STDIN", "1");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    mocks.runCli.mockImplementationOnce(async (options) => {
      await options.inputEnded?.();
      return 0;
    });
    await import("./bin.js");
    expect(mocks.inputEnded).toHaveBeenCalledWith(process.stdin);
    expect(mocks.release).toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it("exits 3 when a write failed", async () => {
    mocks.io.writeFailed = true;
    await import("./bin.js");
    expect(process.exitCode).toBe(3);
  });
});
