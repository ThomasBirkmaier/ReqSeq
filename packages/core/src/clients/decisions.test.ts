import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lockCacheFile } from "../workspace/cache.js";
import {
  CLIENT_ENTRIES_FILE,
  decisionsFolder,
  parseDecisions,
  readDecisions,
  recordDecisions,
} from "./decisions.js";

const file = (): string => path.join(decisionsFolder(), CLIENT_ENTRIES_FILE);
const now = new Date(Date.UTC(2026, 11, 5, 10));

beforeEach(async () => {
  await rm(decisionsFolder(), { recursive: true, force: true });
});
afterEach(async () => {
  await rm(decisionsFolder(), { recursive: true, force: true });
});

describe("the remembered decisions", () => {
  it("[SR-265/AK-jqyr] has none without the file, and creates it on the first record", async () => {
    expect(await readDecisions()).toEqual({ decisions: {} });
    expect(await recordDecisions(["codex-cli", "claude-desktop"], "declined", { now })).toBeUndefined();
    expect(await recordDecisions(["claude-desktop"], "agreed", { now })).toBeUndefined();
    expect(JSON.parse(await readFile(file(), "utf8"))).toEqual({
      format: 1,
      clients: {
        "claude-desktop": { decision: "agreed", decided: "2026-12-05T10:00:00.000Z" },
        "codex-cli": { decision: "declined", decided: "2026-12-05T10:00:00.000Z" },
      },
    });
    expect(await readDecisions()).toEqual({
      decisions: {
        "claude-desktop": { decision: "agreed", decided: "2026-12-05T10:00:00.000Z" },
        "codex-cli": { decision: "declined", decided: "2026-12-05T10:00:00.000Z" },
      },
    });
    // Nothing to record touches nothing.
    await rm(file());
    expect(await recordDecisions([], "agreed")).toBeUndefined();
    await expect(readFile(file())).rejects.toThrow();
  });

  it("[SR-265/AK-jqyr] never overwrites a file it cannot read as its own", async () => {
    await mkdir(decisionsFolder(), { recursive: true });
    for (const text of [
      "",
      "not json",
      "[]",
      '{"format": 2, "clients": {}}',
      '{"format": 1, "clients": {"cursor": {"decision": "agreed", "decided": "2026-12-05T10:00:00Z"}}}',
      '{"format": 1, "clients": {"codex-cli": {"decision": "maybe", "decided": "2026-12-05T10:00:00Z"}}}',
      '{"format": 1, "clients": {}, "more": 1}',
      '{"format": 1, "clients": []}',
      `{"format": 1, "clients": {}, "pad": "${"x".repeat(64 * 1024)}"}`,
    ]) {
      await writeFile(file(), text);
      expect([text.slice(0, 40), await readDecisions()]).toEqual([
        text.slice(0, 40),
        { refused: "unreadable" },
      ]);
      expect(await recordDecisions(["codex-cli"], "declined")).toBe("unreadable");
      expect(await readFile(file(), "utf8")).toBe(text);
    }
    await rm(file());
    await mkdir(file());
    expect(await readDecisions()).toEqual({ refused: "unreadable" });
    expect(await recordDecisions(["codex-cli"], "declined")).toBe("unreadable");
  });

  it("[SR-265/AK-jqyr] counts a file whose lock another process holds as not writable", async () => {
    await mkdir(decisionsFolder(), { recursive: true });
    const lock = await lockCacheFile(decisionsFolder(), CLIENT_ENTRIES_FILE);
    try {
      expect(await recordDecisions(["claude-code"], "declined")).toBe("locked");
    } finally {
      await lock?.release();
    }
    await expect(readFile(file())).rejects.toThrow();
  });

  it("refuses inside a repository and when the folder cannot be written", async () => {
    expect(
      await recordDecisions(["claude-code"], "declined", { writable: () => Promise.resolve(false) }),
    ).toBe("inside-repository");
    // A file where the folder of the decisions would be: neither its lock nor the file can be written.
    await rm(decisionsFolder(), { recursive: true, force: true });
    await mkdir(path.dirname(decisionsFolder()), { recursive: true });
    await writeFile(decisionsFolder(), "");
    try {
      expect(await recordDecisions(["claude-code"], "declined")).toBe("unwritable");
      expect(await readDecisions()).toEqual({ decisions: {} });
    } finally {
      await rm(decisionsFolder(), { force: true });
    }
  });

  it("refuses when the file cannot be written under the lock", async () => {
    const cache = await import("../workspace/cache.js");
    expect(parseDecisions('{"format": 1, "clients": {}}')).toEqual({});
    vi.spyOn(cache, "writeCacheFile").mockRejectedValue(Object.assign(new Error("full"), { code: "ENOSPC" }));
    expect(await recordDecisions(["claude-code"], "agreed")).toBe("unwritable");
  });

  it("counts a place it cannot look at as unreadable", async () => {
    const fs = await import("node:fs/promises");
    vi.spyOn(fs.default, "lstat").mockRejectedValue(Object.assign(new Error("denied"), { code: "EACCES" }));
    expect(await readDecisions()).toEqual({ refused: "unreadable" });
  });
});
