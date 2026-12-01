import fs from "node:fs/promises";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { StatAnswer } from "./stat-pool.js";
import {
  STAT_CHUNK,
  STAT_FILE,
  STAT_NONE,
  STAT_OTHER,
  STAT_SLOTS,
  STAT_WORKER,
  serveStats,
  statFiles,
  statInWorkers,
  statWorkers,
} from "./stat-pool.js";

/** A folder with a file, a folder, and the names of a missing file and of one `lstat` refuses. */
const folder = async (): Promise<{ readonly root: string; readonly files: string[] }> => {
  const created = await createFixtureWorkspace({ files: { "a.md": "# a\n", "sub/b.md": "# bb\n" } });
  onTestFinished(() => created.cleanup());
  return { root: created.root, files: ["a.md", "sub", "gone.md", "nul\u0000.md", "sub/b.md"] };
};

/** A worker entry made of `code`, as a data URL. */
const script = (code: string): URL => new URL(`data:text/javascript,${encodeURIComponent(code)}`);

describe("statFiles", () => {
  it("gives what lstat gives for each file, and nothing for one that is not there or refused", async () => {
    const { root, files } = await folder();
    const stats = statFiles(root, files);
    expect(stats).toHaveLength(files.length * STAT_SLOTS);
    const a = await fs.lstat(path.join(root, "a.md"), { bigint: true });
    expect([...stats.subarray(0, STAT_SLOTS)]).toEqual([STAT_FILE, a.size, a.mtimeNs, a.ino, a.ctimeNs]);
    expect(stats[STAT_SLOTS]).toBe(STAT_OTHER);
    expect([...stats.subarray(2 * STAT_SLOTS, 4 * STAT_SLOTS)]).toEqual(
      Array<bigint>(2 * STAT_SLOTS).fill(STAT_NONE),
    );
    expect(stats[4 * STAT_SLOTS + 1]).toBe(5n);
  });
});

describe("statInWorkers", () => {
  it("gives per request what statFiles gives, in chunks over several workers", async () => {
    const { root, files } = await folder();
    const many = Array.from({ length: STAT_CHUNK * 2 + 1 }, (_, n) => files[n % files.length] ?? "");
    const requests = [
      { folder: root, files: many },
      { folder: root, files: [] },
      { folder: path.join(root, "sub"), files: ["b.md"] },
    ];
    expect(await statInWorkers(requests, 2)).toEqual(requests.map((r) => statFiles(r.folder, r.files)));
    expect(await statInWorkers([{ folder: root, files }])).toEqual([statFiles(root, files)]);
  });

  it("rejects when a worker fails or stops, and starts at least one", async () => {
    const request = [{ folder: "/nowhere", files: ["a.md"] }];
    await expect(statInWorkers(request, 0, script("throw new Error('broken worker')"))).rejects.toThrow(
      "broken worker",
    );
    await expect(statInWorkers(request, 1, script("process.exit(3)"))).rejects.toThrow(
      "A stat worker stopped with exit code 3",
    );
  });

  it("ignores an answer that belongs to no chunk", async () => {
    const stray = `import { parentPort } from "node:worker_threads";
parentPort.on("message", (job) => { parentPort.postMessage({ id: -1, stats: new BigInt64Array(0) }); parentPort.postMessage({ id: job.id, stats: new BigInt64Array(${String(STAT_SLOTS)}).fill(7n) }); });`;
    expect(await statInWorkers([{ folder: "/nowhere", files: ["a.md"] }], 1, script(stray))).toEqual([
      new BigInt64Array(STAT_SLOTS).fill(7n),
    ]);
  });
});

describe("statWorkers", () => {
  it("is one per core minus one, from one to three", () => {
    expect(statWorkers(16)).toBe(3);
    expect(statWorkers(2)).toBe(1);
    expect(statWorkers(1)).toBe(1);
    expect(statWorkers()).toBeGreaterThanOrEqual(1);
  });
});

describe("serveStats", () => {
  it("does nothing without a port or in a thread that is no stat worker", async () => {
    expect(() => {
      serveStats(null, STAT_WORKER);
    }).not.toThrow();
    const { port1, port2 } = new MessageChannel();
    serveStats(port1, { some: "other pool's data" });
    expect(port1.listenerCount("message")).toBe(0);
    port1.close();
    port2.close();
    // The entry of a worker, loaded in a Vitest fork (no parent port, other data): it serves nothing.
    await expect(import("./stat-worker.js")).resolves.toBeDefined();
  });

  it("answers each job with the lstats of its files", async () => {
    const { root, files } = await folder();
    const { port1, port2 } = new MessageChannel();
    onTestFinished(() => {
      port1.close();
      port2.close();
    });
    serveStats(port1, STAT_WORKER);
    const answer = new Promise<StatAnswer>((resolve) => {
      port2.once("message", resolve);
    });
    port2.postMessage({ id: 4, folder: root, files });
    expect(await answer).toEqual({ id: 4, stats: statFiles(root, files) });
  });
});
