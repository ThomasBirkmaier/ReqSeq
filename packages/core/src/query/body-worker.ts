// Entry of a worker thread that reads the files of a page of search hits (`body-pool.ts`): serves
// `serveBodies` on the port to the thread that started it (`openBodyPool`). Loaded anywhere else, it
// serves nothing: `serveBodies` checks that `workerData` marks a body worker.
import { parentPort, workerData } from "node:worker_threads";
import { serveBodies } from "./body-pool.js";

serveBodies(parentPort, workerData);
