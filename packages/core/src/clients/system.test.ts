import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { setInstallation } from "../installation.js";
import { envValue, invocationFactsOf, launcherExistsFor, processSystem, thisInstallation } from "./system.js";

afterEach(() => {
  setInstallation(undefined);
});

describe("this computer as the client commands see it", () => {
  it("takes the installation with its real paths, and none without bin.js", async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-system-")));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    const entry = path.join(root, "bin.js");
    await fs.writeFile(entry, "");
    setInstallation({ runtime: path.join(root, "no-runtime"), entry });
    expect(await thisInstallation()).toEqual({ runtime: path.join(root, "no-runtime"), entry });
    setInstallation({ runtime: process.execPath, entry: path.join(root, "missing.js") });
    expect(await thisInstallation()).toBeUndefined();
    // A folder is no bin.js.
    setInstallation({ runtime: process.execPath, entry: root });
    expect(await thisInstallation()).toBeUndefined();
    setInstallation(undefined);
    const argv = process.argv;
    process.argv = argv.slice(0, 1);
    try {
      expect(await thisInstallation()).toBeUndefined();
    } finally {
      process.argv = argv;
    }
    setInstallation({ runtime: process.execPath, entry: path.join(root, "missing.js") });
    const system = await processSystem();
    expect([system.installation, system.launcherExists, invocationFactsOf(system)]).toEqual([
      undefined,
      false,
      undefined,
    ]);
    expect(system.home).toBe(os.homedir());
    expect(
      await launcherExistsFor({ runtime: "/d/runtime/node", entry: "/d/lib/dist/bin.js" }, "linux"),
    ).toBe(false);
  });

  it("looks a variable up in any case on Windows only", () => {
    expect(envValue({ platform: "win32", env: { Path: "a" } }, "PATH")).toBe("a");
    expect(envValue({ platform: "win32", env: {} }, "PATH")).toBeUndefined();
    expect(envValue({ platform: "linux", env: { Path: "a" } }, "PATH")).toBeUndefined();
  });

  it("reads at most one byte more than the bound", async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-system-")));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    const file = path.join(root, "f");
    await fs.writeFile(file, "abcdef");
    const { files } = await processSystem();
    expect(Buffer.from(await files.read(file, 10)).toString()).toBe("abcdef");
    expect((await files.read(file, 3)).byteLength).toBe(4);
    expect((await files.lstat(file)).isFile()).toBe(true);
    // A file that grows while it is read (its size said 2 bytes) is read again, up to the bound.
    const open = fs.open.bind(fs);
    vi.spyOn(fs, "open").mockImplementationOnce(async (...args: Parameters<typeof fs.open>) => {
      const handle = await open(...args);
      const stat = handle.stat.bind(handle);
      return Object.assign(handle, { stat: async () => Object.assign(await stat(), { size: 2 }) });
    });
    expect(Buffer.from(await files.read(file, 10)).toString()).toBe("abcdef");
  });
});
