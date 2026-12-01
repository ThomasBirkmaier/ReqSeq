// The `lstat`s of a start through the model cache in worker threads (#2581, ADR-0008 "Model cache"):
// at 50,000 files the blocking `lstat` of every listed file takes about 0.1 s on Linux, several
// times that on Windows, and the main thread waits for it after parsing `model.json`. Light workers
// (this module imports only Node's own modules, so a worker starts in a few milliseconds, unlike a
// read worker that loads the YAML parser) `lstat` chunks of files while the main thread parses the
// cache, and answer with the numbers the cache compares, in a transferred `BigInt64Array`. Each
// worker stats one chunk at a time with blocking calls, in the order of the chunk. A start below
// `STAT_POOL_MINIMUM` files, or a pool that fails, `lstat`s in the main thread.
import { lstatSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";

/** `workerData` of a stat worker; `serveStats` serves only a thread started with it. */
export const STAT_WORKER = "reqseq-stat-worker";

/** The numbers per file: what it is (`STAT_*`), size, modification time (ns), inode, change time (ns). */
export const STAT_SLOTS = 5;

/** Kind of a file: none (not there, or `lstat` failed). */
export const STAT_NONE = 0n;
/** Kind of a file: a regular file. */
export const STAT_FILE = 1n;
/** Kind of a file: anything else (a folder, a link). */
export const STAT_OTHER = 2n;

/** Files per message: few messages, and the work stays spread when one chunk is slow. */
export const STAT_CHUNK = 2_000;

/** Fewer files than this are `lstat`ed in the main thread: starting workers would cost more than they save. */
export const STAT_POOL_MINIMUM = 5_000;

/** One message to a worker: files of one folder, tagged so that the answer finds its chunk. */
export interface StatJob {
  readonly id: number;
  readonly folder: string;
  readonly files: readonly string[];
}

/** The answer to job `id`: `STAT_SLOTS` numbers per file of the job, in its order. */
export interface StatAnswer {
  readonly id: number;
  readonly stats: BigInt64Array;
}

/** The side of a message port a worker serves on (`parentPort` in a worker thread). */
export interface StatPort {
  on(event: "message", listener: (job: StatJob) => void): unknown;
  postMessage(answer: StatAnswer, transfer: ArrayBuffer[]): void;
}

/** What `lstat` with `bigint` gives for `files` of `folder`, `STAT_SLOTS` numbers per file. */
export const statFiles = (folder: string, files: readonly string[]): BigInt64Array => {
  const stats = new BigInt64Array(files.length * STAT_SLOTS);
  files.forEach((file, at) => {
    let stat;
    try {
      stat = lstatSync(path.join(folder, file), { bigint: true, throwIfNoEntry: false });
    } catch {
      stat = undefined;
    }
    if (stat !== undefined) {
      stats.set(
        [stat.isFile() ? STAT_FILE : STAT_OTHER, stat.size, stat.mtimeNs, stat.ino, stat.ctimeNs],
        at * STAT_SLOTS,
      );
    }
  });
  return stats;
};

/**
 * Answers each job on `port` with the `lstat`s of its files, in a thread started by `statInWorkers`
 * (`workerData` is `STAT_WORKER`). Anywhere else (no port, or another thread's data) it does nothing.
 */
export const serveStats = (port: StatPort | null, workerData: unknown): void => {
  if (port === null || workerData !== STAT_WORKER) {
    return;
  }
  port.on("message", ({ id, folder, files }) => {
    const stats = statFiles(folder, files);
    port.postMessage({ id, stats }, [stats.buffer as ArrayBuffer]);
  });
};

/** The worker threads of a stat: one per core minus one, at most 3, as the body pool (`bodyWorkers`). */
export const statWorkers = (cores: number = availableParallelism()): number =>
  Math.min(3, Math.max(1, cores - 1));

/** The files of one folder to `lstat`. */
export interface StatRequest {
  readonly folder: string;
  readonly files: readonly string[];
}

const STAT_WORKER_ENTRY = new URL("./stat-worker.js", import.meta.url);

/**
 * The `lstat`s of the files of each of `requests` (`statFiles`), one array per request, from `size`
 * worker threads (at least one) running `entry`, each sent its share of the chunks of `STAT_CHUNK`
 * files at once (round robin). The workers are stopped once every chunk is answered, or at the first failure, which
 * rejects. While it waits, the workers keep the process alive.
 */
export const statInWorkers = async (
  requests: readonly StatRequest[],
  size: number = statWorkers(),
  entry: URL = STAT_WORKER_ENTRY,
): Promise<BigInt64Array[]> => {
  const results = requests.map(({ files }) => new BigInt64Array(files.length * STAT_SLOTS));
  const jobs: { readonly job: StatJob; readonly into: BigInt64Array; readonly at: number }[] = [];
  requests.forEach(({ folder, files }, request) => {
    for (let at = 0; at < files.length; at += STAT_CHUNK) {
      const job = { id: jobs.length, folder, files: files.slice(at, at + STAT_CHUNK) };
      jobs.push({ job, into: results[request] as BigInt64Array, at: at * STAT_SLOTS });
    }
  });
  const workers: Worker[] = [];
  try {
    // Created one by one inside `try`, so that one that cannot start stops those started before it.
    for (let at = 0; at < Math.max(1, size); at += 1) {
      workers.push(new Worker(entry, { workerData: STAT_WORKER }));
    }
    // Every chunk is sent at once, round robin: the workers go on while this thread is busy (parsing
    // the cache) and handles no answer.
    await Promise.all(
      workers.map(
        (worker, at) =>
          new Promise<void>((resolve, reject) => {
            const mine = jobs.filter((_, id) => id % workers.length === at);
            const pending = new Set(mine.map(({ job }) => job.id));
            worker.on("message", ({ id, stats }: StatAnswer) => {
              const answered = jobs[id];
              if (answered !== undefined && pending.delete(id)) {
                answered.into.set(stats, answered.at);
              }
              if (pending.size === 0) {
                resolve();
              }
            });
            worker.on("error", reject);
            worker.on("exit", (code) => {
              reject(new Error(`A stat worker stopped with exit code ${String(code)}`));
            });
            if (pending.size === 0) {
              resolve();
            }
            for (const { job } of mine) {
              worker.postMessage(job);
            }
          }),
      ),
    );
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
  return results;
};
