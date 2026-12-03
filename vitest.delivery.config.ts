import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { isolation, shuffle } from "./scripts/test-support/isolation.mjs";

// ADR-0020, ADR-0011 (ThomasBirkmaier/ReqSeq-archive#324): the delivery tests install the built artifacts (REQSEQ_DELIVERY_DIR) and inspect
// and start them, the desktop shell included (packages/shell/test/delivery/). Only the release workflow runs them: `pnpm test:delivery`, on Linux inside a network
// namespace with loopback only, as a non-root user (the app starts only with its sandbox on).
// No coverage: the packaged processes are not measured; the unit tests carry the coverage thresholds (ADR-0016).
export default defineConfig({
  resolve: {
    alias: { "@reqseq/testkit": fileURLToPath(new URL("./packages/testkit/src/index.ts", import.meta.url)) },
  },
  test: {
    include: ["packages/*/test/delivery/**/*.test.ts"],
    // #2707: random order, no state left by an earlier test, and an assertion in every test (isolation.mjs).
    ...isolation,
    sequence: shuffle,
    setupFiles: ["./scripts/test-support/block-network.mjs"],
    // One delivery at a time: each test unpacks an artifact of about 300 MB and may start the app.
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    reporters: [
      "agent",
      // A second run names its own file (scripts/package/delivery-tests.sh), which joins this one.
      [
        "junit",
        {
          outputFile: process.env.REQSEQ_DELIVERY_JUNIT ?? "test-results/junit-delivery.xml",
          addFileAttribute: true,
        },
      ],
    ],
  },
});
