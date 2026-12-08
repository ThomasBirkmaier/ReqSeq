import { describe, expect, it } from "vitest";
import { untilWatching } from "./index.js";

describe("untilWatching", () => {
  it("repeats the probe until the watcher has seen one", async () => {
    const attempts: number[] = [];
    await untilWatching({
      probe: (attempt) => {
        attempts.push(attempt);
        return Promise.resolve();
      },
      seen: () => Promise.resolve(attempts.length >= 3),
      intervalMs: 20,
    });
    expect(attempts).toEqual([1, 2, 3]);
  });

  it("gives up after the timeout and names the probes, the time and the slowest probe and check", async () => {
    const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
    const error = await untilWatching({
      probe: () => wait(30),
      seen: () => wait(20).then(() => false),
      timeoutMs: 200,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    const match =
      /^the watcher saw no probe change in time: (\d+) probes in (\d+) ms, the slowest probe took (\d+) ms, the slowest check (\d+) ms$/.exec(
        (error as Error).message,
      );
    const [probes, waited, probe, check] = (match ?? []).slice(1).map(Number);
    expect(probes).toBeGreaterThanOrEqual(1);
    expect(waited).toBeGreaterThanOrEqual(200);
    expect(probe).toBeGreaterThanOrEqual(25);
    expect(check).toBeGreaterThanOrEqual(15);
  });

  it("starts the watcher anew once, halfway, and goes on probing with the new one", async () => {
    const attempts: number[] = [];
    let restarts = 0;
    let restartedAt = 0;
    let restartedAfterMs = 0;
    const start = performance.now();
    await untilWatching({
      probe: (attempt) => {
        attempts.push(attempt);
        return Promise.resolve();
      },
      // Only the new watcher sees a probe, and only the second one after the restart.
      seen: () => Promise.resolve(restarts === 1 && attempts.length >= restartedAt + 2),
      restart: () => {
        restarts += 1;
        restartedAt = attempts.length;
        restartedAfterMs = performance.now() - start;
        return Promise.resolve();
      },
      intervalMs: 20,
      timeoutMs: 2000,
    });
    expect(restarts).toBe(1);
    expect(restartedAfterMs).toBeGreaterThanOrEqual(1000);
    expect(attempts.length).toBe(restartedAt + 2);
  });

  it("names the restart in the error when the new watcher sees no probe either", async () => {
    let restarts = 0;
    const error = await untilWatching({
      probe: () => Promise.resolve(),
      seen: () => Promise.resolve(false),
      restart: () => {
        restarts += 1;
        return Promise.resolve();
      },
      intervalMs: 20,
      timeoutMs: 1000,
    }).catch((caught: unknown) => caught);
    expect(restarts).toBe(1);
    expect((error as Error).message).toMatch(/, the watcher started anew after (\d+) ms$/);
    const [after] =
      /after (\d+) ms$/
        .exec((error as Error).message)
        ?.slice(1)
        .map(Number) ?? [];
    expect(after).toBeGreaterThanOrEqual(500);
  });
});
