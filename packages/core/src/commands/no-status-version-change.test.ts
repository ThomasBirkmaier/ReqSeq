// SR-175 AK10 (ADR-0002 rule 6, ADR-0004): only element.setStatus and element.supersede write or
// remove a status version. Every other implemented command runs its scenarios of
// scenarios.test-helper.ts on the fixture of no-status-change.test.ts, whose element files each hold a
// `status-version` line; afterwards every file has the line it had, and no new file has one.
import fs from "node:fs";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import { createCommandRuntime } from "../runtime/invoke.js";
import { Workspace } from "../runtime/workspace.js";
import { commands } from "./index.js";
import {
  FILES,
  GIT_COMMANDS,
  SCENARIOS,
  VARIANT_FILE,
  WIND,
  isolateOsCache,
} from "./scenarios.test-helper.js";

const runtime = createCommandRuntime({ commands });

/** The element files of the fixture: those of SR-001/two-elements and those FILES adds. */
const BASE_FILES = ["requirements/SR-1d2e3f4a5b6c.md", "requirements/SR-6328cee88fb3.md"];
const ELEMENT_FILES = [
  ...BASE_FILES,
  "requirements/SR-444455556666.md",
  "needs/N-aaaaaaaaaaaa.md",
  "needs/N-bbbbbbbbbbbb.md",
  VARIANT_FILE,
];

/** `text` with a status version after its status line. */
const withStatusVersion = (text: string): string =>
  text.replace(/^(status:.*)$/m, "$1\nstatus-version: n2:1111111111111111");

const baseFile = (file: string): string =>
  fs.readFileSync(new URL(`../../../../fixtures/SR-001/two-elements/${file}`, import.meta.url), "utf8");

/** FILES, and the files of SR-001/two-elements, each element file with a status version. */
const files = (): Record<string, string> => {
  const out: Record<string, string> = { ...FILES };
  for (const file of BASE_FILES) {
    out[file] = baseFile(file);
  }
  for (const file of ELEMENT_FILES) {
    out[file] = withStatusVersion(out[file] ?? "");
  }
  return out;
};

/** The `status-version` line of every Markdown file below `root` (null without), except Git's own. */
const statusVersionLines = (root: string): Record<string, string | null> => {
  const out: Record<string, string | null> = {};
  const found = fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter((file) => !file.split("/").includes(".git"))
    .sort();
  for (const file of found) {
    out[file] = /^status-version:.*$/m.exec(fs.readFileSync(path.join(root, file), "utf8"))?.[0] ?? null;
  }
  return out;
};

const open = async (git: boolean): Promise<{ fixture: FixtureWorkspace; workspace: Workspace }> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-001/two-elements",
    files: files(),
    ...(git ? { git: true } : {}),
  });
  const workspace = new Workspace(fixture.root);
  onTestFinished(async () => {
    await workspace.close();
    await fixture.cleanup();
  });
  return { fixture, workspace };
};

isolateOsCache();

describe("no status version change by other commands (SR-175 AK10)", () => {
  for (const [name, scenarios] of Object.entries(SCENARIOS)) {
    it(`[SR-175/AK-bjpy] ${name} keeps every status version and adds none`, async () => {
      const { fixture, workspace } = await open(GIT_COMMANDS.has(name));
      const before = statusVersionLines(fixture.root);
      expect(ELEMENT_FILES.map((file) => before[file])).toEqual(
        ELEMENT_FILES.map(() => "status-version: n2:1111111111111111"),
      );
      if (name === "baseline.compare" || name === "baseline.get") {
        await runtime.invoke("baseline.create", { name: "Base", selection: { ids: [WIND] } }, { workspace });
      }
      for (const input of scenarios) {
        await runtime.invoke(name, input, { workspace }).catch(() => undefined);
      }
      const after = statusVersionLines(fixture.root);
      for (const [file, line] of Object.entries(after)) {
        expect([file, line]).toEqual([file, before[file] ?? null]);
      }
    });
  }
});
