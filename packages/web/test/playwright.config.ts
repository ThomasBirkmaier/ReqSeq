// UI tests of the web UI (ADR-0020, Tests): Playwright drives Chromium against the UI server, which the fixtures
// start in each worker on a generated workspace (start-ui.ts). The contract tests (`contract-*.spec.ts`, SR-248,
// SR-078 AK3 and SR-080 AK4) also run in Firefox and WebKit, on the Orbit Lab workspace, and so do the tests of the
// Markdown editor (`markdown-editor*.spec.ts`), without a workspace. Build first (`pnpm build`: the pages, and
// the CLI and the test kit the contract tests start), then `pnpm --filter @reqseq/web test:ui`.
import { defineConfig, devices } from "@playwright/test";
import type { Options } from "./fixtures.js";

const CONTRACT = /contract-[^/\\]+\.spec\.ts$/;
const EDITOR = /markdown-editor[^/\\]*\.spec\.ts$/;
const GUIDE = /guide-[^/\\]+\.spec\.ts$/;
const BROWSERS = {
  chromium: "Desktop Chrome",
  firefox: "Desktop Firefox",
  webkit: "Desktop Safari",
} as const;

export default defineConfig<Options>({
  testDir: import.meta.dirname,
  testMatch: "**/*.spec.ts",
  outputDir: "../../../test-results/web",
  fullyParallel: false,
  forbidOnly: process.env["CI"] !== undefined,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["junit", { outputFile: "../../../test-results/junit-web.xml" }]],
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  // Every page runs on each workspace; the tests of the page's foundation and build on the spec copy only.
  projects: [
    { name: "spec", use: { kind: "spec" }, testIgnore: [CONTRACT, EDITOR, GUIDE] },
    // The pictures of the guide and the README animation, on fixtures of their own (ADR-0017): light, without
    // motion, in one time zone and locale, so that a run on the same system writes the same pixels.
    {
      name: "guide",
      testMatch: GUIDE,
      use: {
        viewport: { width: 1280, height: 720 },
        colorScheme: "light",
        reducedMotion: "reduce",
        timezoneId: "UTC",
        locale: "en-US",
      },
    },
    {
      name: "orbit",
      use: { kind: "orbit" },
      testMatch:
        /(overview|element|routes|changes|evidence|trace|writing|writing-changes|writing-new|writing-properties|lists|packages)\.spec\.ts$/,
    },
    {
      name: "no-identifier",
      use: { kind: "no-identifier" },
      testMatch:
        /(overview|element|routes|changes|evidence|trace|writing|writing-changes|writing-new|writing-properties|lists|packages)\.spec\.ts$/,
    },
    // The Markdown editor on a page of its own (ADR-0022): what it holds is the browser's work as much as its own.
    ...Object.entries(BROWSERS).map(([browser, device]) => ({
      name: `editor-${browser}`,
      testMatch: EDITOR,
      use: { ...devices[device], viewport: { width: 1440, height: 900 } },
    })),
    ...Object.entries(BROWSERS).map(([browser, device]) => ({
      name: `contract-${browser}`,
      testMatch: CONTRACT,
      use: { ...devices[device], viewport: { width: 1440, height: 900 }, kind: "orbit" as const },
    })),
  ],
});
