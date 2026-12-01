// The files of a page of search hits read again in worker threads (#2581, ADR-0008 "Search"): a page of
// up to 500 hits reads up to 500 files for their snippets (SR-174), and on a Windows runner the reads
// one after the other took 33 to 69 ms of a page of 174 to 180 ms, against about 18 ms on Linux. A server (`isServer`) sends them to a few worker threads in one batch per worker; each
// worker reads the bytes as `readElementBodySync` does (`readRawSync`: lstat, a regular file, its folder
// inside the repository, the read) and answers with them in the order of the batch; the thread that
// asked makes the same `BodyReadResult` of them (`bodyOf`: the SHA-256 against the record's snapshot,
// the text, or the file parsed again). A parsed file holds functions, which no message can carry. Not with `fs.promises`: an
// asynchronous read costs the main thread about 85 to 100 µs per file in callbacks, which eats the
// gain (`files/read.ts`, ADR-0008 "Model cache"). The pool is started once per process, on the first
// page that needs it, and its threads keep the process alive only while they read. A page below `BODY_POOL_MINIMUM` files, every one-shot process and a pool that
// failed read in this thread; the result is the same either way.
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { BodyReadResult, RawFile } from "../files/index.js";
import { bodyOf, readElementBodySync, readRawSync } from "../files/index.js";

/**
 * `workerData` of a body worker. `serveBodies` serves only a thread started with it, so the module
 * loaded in any other thread never answers on a port not its own.
 */
export const BODY_WORKER = "reqseq-body-worker";

/** One file to read again: the folder of its repository, its path there, the SHA-256 its record was read with. */
export type BodyRead = readonly [root: string, file: string, sha256: string];

/** One message to a worker: the files of one batch, tagged so that the answer finds its call. */
export interface BodyJob {
  readonly id: number;
  readonly reads: readonly BodyRead[];
}

/** The answer to job `id`: the bytes of each file and the SHA-256 it was read with, in the order of the job. */
export interface BodyAnswer {
  readonly id: number;
  readonly raws: readonly (readonly [raw: RawFile, sha256: string])[];
}

/** The side of a message port a worker serves on (`parentPort` in a worker thread). */
export interface BodyPort {
  on(event: "message", listener: (job: BodyJob) => void): unknown;
  postMessage(answer: BodyAnswer): void;
}

/** Reads `reads` in this thread, one after the other: what the pool gives for them. */
export const readBodiesHere = (reads: readonly BodyRead[]): BodyReadResult[] =>
  reads.map(([root, file, sha256]) => readElementBodySync(root, file, { sha256 }));

/**
 * Answers each job on `port` with the results of its reads, in a thread started by `openBodyPool`
 * (`workerData` is `BODY_WORKER`). Anywhere else (no port, or another thread's data) it does nothing.
 */
export const serveBodies = (port: BodyPort | null, workerData: unknown): void => {
  if (port === null || workerData !== BODY_WORKER) {
    return;
  }
  port.on("message", ({ id, reads }) => {
    port.postMessage({
      id,
      raws: reads.map(([root, file, sha256]) => [readRawSync(root, file), sha256] as const),
    });
  });
};

/** The worker threads of the pool: one per core minus one, at most 3 (measured on 4 cores, #2581). */
export const bodyWorkers = (cores: number = availableParallelism()): number =>
  Math.min(3, Math.max(1, cores - 1));

/** The worker threads that read pages of files; `close` when done. */
export interface BodyPool {
  /** The number of worker threads. */
  readonly size: number;
  /**
   * What reading each of `reads` gives, in their order, from one batch per worker (contiguous slices). With
   * `signal` aborted before the batches are sent or after they are answered, the call rejects with its
   * reason. A worker that fails or stops rejects the call and every later one. Calls may overlap.
   */
  read(reads: readonly BodyRead[], signal?: AbortSignal): Promise<BodyReadResult[]>;
  /** Stops every worker at once (`terminate`). */
  close(): Promise<void>;
}

const BODY_WORKER_ENTRY = new URL("./body-worker.js", import.meta.url);

interface Slot {
  readonly worker: Worker;
  /** Calls waiting for their answer, by job id. */
  readonly pending: Map<number, { resolve: (answer: BodyAnswer) => void; reject: (error: Error) => void }>;
  /** Why the worker cannot answer any more. */
  failure: Error | undefined;
}

const fail = (slot: Slot, error: Error): void => {
  slot.failure ??= error;
  for (const { reject } of slot.pending.values()) {
    reject(slot.failure);
  }
  slot.pending.clear();
};

const spawn = (entry: URL): Slot => {
  const worker = new Worker(entry, { workerData: BODY_WORKER });
  const slot: Slot = { worker, pending: new Map(), failure: undefined };
  worker.on("message", (answer: BodyAnswer) => {
    slot.pending.get(answer.id)?.resolve(answer);
    slot.pending.delete(answer.id);
  });
  worker.on("error", (error) => {
    fail(slot, error);
  });
  worker.on("exit", (code) => {
    fail(slot, new Error(`A body worker stopped with exit code ${String(code)}`));
  });
  // Only a call that waits for an answer keeps the process alive (`call`). After the listeners: a
  // `message` listener refs the worker's port again.
  worker.unref();
  return slot;
};

/** Sends one job to a worker and waits for its answer; the worker keeps the process alive meanwhile. */
const call = async (slot: Slot, job: BodyJob): Promise<BodyAnswer> => {
  if (slot.failure !== undefined) {
    throw slot.failure;
  }
  slot.worker.ref();
  try {
    return await new Promise<BodyAnswer>((resolve, reject) => {
      slot.pending.set(job.id, { resolve, reject });
      slot.worker.postMessage(job);
    });
  } finally {
    if (slot.pending.size === 0) {
      slot.worker.unref();
    }
  }
};

/** Starts `size` worker threads (at least one) running `entry` (default: `body-worker.js`). */
export const openBodyPool = (size: number, entry: URL = BODY_WORKER_ENTRY): BodyPool => {
  const slots: Slot[] = [];
  const close = async (): Promise<void> => {
    await Promise.all(slots.map((slot) => slot.worker.terminate()));
  };
  try {
    for (let at = 0; at < Math.max(1, size); at += 1) {
      slots.push(spawn(entry));
    }
  } catch (error) {
    // A worker that cannot be created: the ones started before it are stopped.
    void close();
    throw error;
  }
  let jobs = 0;
  return {
    size: slots.length,
    read: async (reads, signal) => {
      signal?.throwIfAborted();
      const per = Math.ceil(reads.length / slots.length);
      const answers = await Promise.all(
        slots.map((slot, at) => {
          jobs += 1;
          return call(slot, { id: jobs, reads: reads.slice(at * per, (at + 1) * per) });
        }),
      );
      signal?.throwIfAborted();
      return answers.flatMap((answer) => answer.raws.map(([raw, sha256]) => bodyOf(raw, { sha256 })));
    },
    close,
  };
};

/** Fewer files than this are read in the calling thread: the batches would cost more than they save. */
export const BODY_POOL_MINIMUM = 64;

let shared: BodyPool | undefined;

/** The pool of this process, started on the first page that needs it. */
const processPool = (): BodyPool => (shared ??= openBodyPool(bodyWorkers()));

/** What `readBodies` reads with: the pool and the least number of files it is used for. */
export interface BodyReading {
  readonly pool: () => BodyPool;
  readonly minimum: number;
}

/** The pool of this process; a pool that failed is closed, so the next call starts a new one. */
export const processBodyReading: BodyReading = { pool: processPool, minimum: BODY_POOL_MINIMUM };

/**
 * What reading each of `reads` gives, in their order (see the file comment): through the pool of
 * `reading` from `reading.minimum` files on, else in this thread. A pool that fails (a worker that
 * cannot start or stops) is dropped and the files are read in this thread; an aborted `signal` rejects.
 */
export const readBodies = async (
  reads: readonly BodyRead[],
  signal?: AbortSignal,
  reading: BodyReading = processBodyReading,
): Promise<BodyReadResult[]> => {
  if (reads.length < reading.minimum) {
    return readBodiesHere(reads);
  }
  let pool: BodyPool | undefined;
  try {
    pool = reading.pool();
    return await pool.read(reads, signal);
  } catch {
    signal?.throwIfAborted();
    if (shared === pool) {
      shared = undefined;
    }
    void pool?.close();
    // The page is read here, with the same result.
    return readBodiesHere(reads);
  }
};
