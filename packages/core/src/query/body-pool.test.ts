import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { BodyReadResult } from "../files/index.js";
import { bodyOf } from "../files/index.js";
import type { BodyAnswer, BodyJob, BodyPool, BodyRead } from "./body-pool.js";
import {
  BODY_POOL_MINIMUM,
  BODY_WORKER,
  bodyWorkers,
  openBodyPool,
  processBodyReading,
  readBodies,
  readBodiesHere,
  serveBodies,
} from "./body-pool.js";

const uuid = (n: number): string => `6b1f1b9e-2a39-4c4c-9a4e-${n.toString(16).padStart(12, "0")}`;

const element = (n: number): string =>
  `---\nid: ${uuid(n)}\ntype: system-requirement\ntitle: T${String(n)}\n---\n\nText ${String(n)}.\n`;

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/**
 * A folder of `count` element files and the reads of them: every file as its record read it, except
 * the second, changed since, and the third, gone.
 */
const files = async (count: number): Promise<{ readonly root: string; readonly reads: BodyRead[] }> => {
  const created = await createFixtureWorkspace({
    files: Object.fromEntries(Array.from({ length: count }, (_, n) => [`SR-${String(n)}.md`, element(n)])),
  });
  onTestFinished(() => created.cleanup());
  const reads = Array.from({ length: count }, (_, n): BodyRead => [
    created.root,
    `SR-${String(n)}.md`,
    sha(element(n)),
  ]);
  await fs.writeFile(path.join(created.root, "SR-1.md"), element(1).replace("Text", "Changed"));
  await fs.rm(path.join(created.root, "SR-2.md"));
  return { root: created.root, reads };
};

/** A worker entry made of `code`, as a data URL. */
const script = (code: string): URL => new URL(`data:text/javascript,${encodeURIComponent(code)}`);

/** What a test compares of results: a parsed file holds its YAML document, whose functions differ per parse. */
const summary = (results: readonly BodyReadResult[]): unknown[] =>
  results.map((result) =>
    result.kind === "same"
      ? result
      : result.read.kind === "parsed"
        ? { body: result.read.file.body, data: result.read.file.data, snapshot: result.read.file.snapshot }
        : result.read,
  );

const opened = (pool: BodyPool): BodyPool => {
  onTestFinished(() => pool.close());
  return pool;
};

describe("readBodies", () => {
  it("gives through the pool, in order, what reading each file in this thread gives", async () => {
    const { reads } = await files(10);
    const pool = opened(openBodyPool(3));
    expect(pool.size).toBe(3);
    const read = await readBodies(reads, undefined, { pool: () => pool, minimum: 1 });
    expect(summary(read)).toEqual(summary(readBodiesHere(reads)));
    expect(read[0]).toEqual({ kind: "same", body: "\nText 0.\n" });
    expect(read[1]).toMatchObject({
      kind: "changed",
      read: { kind: "parsed", file: { body: "\nChanged 1.\n" } },
    });
    expect(read[2]).toMatchObject({ kind: "changed", read: { kind: "problem" } });
    // A clone drops `Object.freeze`; the snapshot of a changed file is frozen again, as the store keeps it.
    expect(
      read[1]?.kind === "changed" &&
        read[1].read.kind === "parsed" &&
        Object.isFrozen(read[1].read.file.snapshot),
    ).toBe(true);
  });

  it("reads fewer files than the minimum in this thread, without the pool", async () => {
    const { reads } = await files(3);
    const pool = (): BodyPool => {
      throw new Error("no pool for a small page");
    };
    expect(summary(await readBodies(reads, undefined, { pool, minimum: 4 }))).toEqual(
      summary(readBodiesHere(reads)),
    );
    expect(await readBodies([], undefined, { pool, minimum: 1 })).toEqual([]);
  });

  it("reads in this thread when the pool fails, and closes it", async () => {
    const { reads } = await files(4);
    const pool = opened(openBodyPool(1, script("throw new Error('broken worker')")));
    let closed = false;
    const failing: BodyPool = {
      ...pool,
      close: async () => {
        closed = true;
        await pool.close();
      },
    };
    expect(summary(await readBodies(reads, undefined, { pool: () => failing, minimum: 1 }))).toEqual(
      summary(readBodiesHere(reads)),
    );
    expect(closed).toBe(true);
  });

  it("reads in this thread when the pool cannot be started", async () => {
    const { reads } = await files(4);
    // A worker entry Node refuses at once (no file or data URL): `new Worker` throws.
    const refused = new URL("http://localhost/body-worker.js");
    expect(() => openBodyPool(2, refused)).toThrow();
    const pool = (): BodyPool => openBodyPool(2, refused);
    expect(summary(await readBodies(reads, undefined, { pool, minimum: 1 }))).toEqual(
      summary(readBodiesHere(reads)),
    );
  });

  it("rejects with the reason of an aborted signal, also when the pool fails", async () => {
    const { reads } = await files(4);
    const stop = AbortSignal.abort(new Error("stop"));
    const pool = opened(openBodyPool(1));
    await expect(readBodies(reads, stop, { pool: () => pool, minimum: 1 })).rejects.toThrow("stop");
    const broken = opened(openBodyPool(1, script("process.exit(3)")));
    await expect(broken.read(reads)).rejects.toThrow("A body worker stopped with exit code 3");
    await expect(readBodies(reads, stop, { pool: () => broken, minimum: 1 })).rejects.toThrow("stop");
  });

  it("rejects when the signal is aborted while the workers read", async () => {
    const { reads } = await files(4);
    const pool = opened(openBodyPool(1));
    const controller = new AbortController();
    const reading = pool.read(reads, controller.signal);
    controller.abort(new Error("stopped meanwhile"));
    await expect(reading).rejects.toThrow("stopped meanwhile");
  });

  it("starts the pool of the process on the first page that needs it, and a new one after it failed", async () => {
    const { reads } = await files(BODY_POOL_MINIMUM);
    expect(processBodyReading.minimum).toBe(BODY_POOL_MINIMUM);
    expect(summary(await readBodies(reads))).toEqual(summary(readBodiesHere(reads)));
    const first = processBodyReading.pool();
    expect(processBodyReading.pool()).toBe(first);
    // Stopped workers fail the next read: it reads here, and the pool after it is a new one.
    await first.close();
    expect(summary(await readBodies(reads))).toEqual(summary(readBodiesHere(reads)));
    const second = processBodyReading.pool();
    expect(second).not.toBe(first);
    expect(await second.read(reads.slice(0, 1))).toEqual(readBodiesHere(reads.slice(0, 1)));
  });
});

describe("openBodyPool", () => {
  it("ignores an answer that belongs to no call and starts at least one worker", async () => {
    const stray = `import { parentPort } from "node:worker_threads";
parentPort.on("message", (job) => { parentPort.postMessage({ id: -1, raws: [] }); parentPort.postMessage({ id: job.id, raws: [] }); });`;
    const pool = opened(openBodyPool(0, script(stray)));
    expect(pool.size).toBe(1);
    expect(await pool.read([["/nowhere", "a.md", "0"]])).toEqual([]);
  });

  it("answers reads that overlap on one worker each with its own files", async () => {
    const { reads } = await files(6);
    const pool = opened(openBodyPool(1));
    const [first, second] = await Promise.all([pool.read(reads.slice(0, 3)), pool.read(reads.slice(3))]);
    expect(summary([...first, ...second])).toEqual(summary(readBodiesHere(reads)));
  });

  it("rejects every read once a worker failed", async () => {
    const pool = opened(openBodyPool(1, script("throw new Error('broken worker')")));
    await expect(pool.read([])).rejects.toThrow("broken worker");
    await expect(pool.read([])).rejects.toThrow("broken worker");
  });
});

describe("bodyWorkers", () => {
  it("is one per core minus one, from one to three", () => {
    expect(bodyWorkers(16)).toBe(3);
    expect(bodyWorkers(4)).toBe(3);
    expect(bodyWorkers(2)).toBe(1);
    expect(bodyWorkers(1)).toBe(1);
    expect(bodyWorkers()).toBe(Math.min(3, Math.max(1, availableParallelism() - 1)));
  });
});

describe("serveBodies", () => {
  it("does nothing without a port or in a thread that is no body worker", async () => {
    expect(() => {
      serveBodies(null, BODY_WORKER);
    }).not.toThrow();
    const { port1, port2 } = new MessageChannel();
    serveBodies(port1, { some: "other pool's data" });
    expect(port1.listenerCount("message")).toBe(0);
    port1.close();
    port2.close();
    // The entry of a worker, loaded in a Vitest fork (no parent port, other data): it serves nothing.
    await expect(import("./body-worker.js")).resolves.toBeDefined();
  });

  it("answers each job with the results of its reads", async () => {
    const { reads } = await files(3);
    const { port1, port2 } = new MessageChannel();
    onTestFinished(() => {
      port1.close();
      port2.close();
    });
    serveBodies(port1, BODY_WORKER);
    const answer = new Promise<BodyAnswer>((resolve) => {
      port2.once("message", resolve);
    });
    const job: BodyJob = { id: 7, reads };
    port2.postMessage(job);
    const { id, raws } = await answer;
    expect(id).toBe(7);
    // The bytes come as a `Uint8Array` (a `Buffer` does not survive a clone): what they make is the same.
    expect(summary(raws.map(([raw, sha256]) => bodyOf(raw, { sha256 })))).toEqual(
      summary(readBodiesHere(reads)),
    );
  });
});
