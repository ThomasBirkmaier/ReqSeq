// Entry of a worker thread that `lstat`s the files of a start through the model cache
// (`stat-pool.ts`): serves `serveStats` on the port to the thread that started it (`statInWorkers`).
// Loaded anywhere else, it serves nothing: `serveStats` checks that `workerData` marks a stat worker.
import { parentPort, workerData } from "node:worker_threads";
import { serveStats } from "./stat-pool.js";

serveStats(parentPort, workerData);
