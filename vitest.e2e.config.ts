import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { isolation, shuffle } from "./scripts/test-support/isolation.mjs";

// ADR-0011: CLI end-to-end tests spawn the built binary (`pnpm build` first), so they run apart from
// the unit tests: `pnpm test:e2e`. On Linux CI the suite runs inside `unshare -rn` (own network
// namespace with only loopback up), on macOS and Windows without it.
// No coverage here: the spawned processes are not measured; the unit tests carry the coverage thresholds (ADR-0016).
export default defineConfig({
  resolve: {
    alias: { "@reqseq/testkit": fileURLToPath(new URL("./packages/testkit/src/index.ts", import.meta.url)) },
  },
  test: {
    include: ["packages/*/test/e2e/**/*.test.ts"],
    // #2707: random order, no state left by an earlier test, and an assertion in every test (isolation.mjs).
    ...isolation,
    sequence: shuffle,
    setupFiles: ["./scripts/test-support/block-network.mjs"],
    // One compile cache for all spawned CLIs, filled before the first file runs (#1448).
    globalSetup: ["./packages/cli/test/support/compile-cache.ts"],
    // REQSEQ_NAME_SLOW_RUNS: the runs of `reqseq()` (support/reqseq.ts) that take more than 10 s are named on stderr.
    env: { REQSEQ_VALIDATE_OUTPUT: "1", REQSEQ_NAME_SLOW_RUNS: "1" },
    // Each test spawns node a few times; slow CI machines need more than the default 5 s. On the hosted runners a
    // test that takes about 2 s stalled for more than 30 s now and then while the rest of its file ran 5 times slower
    // than usual (#2718 and #2907 on macOS, #2904 on Windows). 60 s on CI still ends a real hang. Hooks build
    // fixtures too, so they get the same bound. Tests and hooks with their own timeout keep it. Only CLI runs made
    // with `reqseq()` are named when slow, not the ones a test spawns itself or the git calls of a fixture.
    testTimeout: process.env.CI === "true" ? 60_000 : 30_000,
    hookTimeout: process.env.CI === "true" ? 60_000 : 30_000,
    // `agent` prints only failures and the summary: short logs for agents and CI (ThomasBirkmaier/ReqSeq-archive#392).
    reporters: ["agent", ["junit", { outputFile: "test-results/junit-e2e.xml", addFileAttribute: true }]],
  },
});
