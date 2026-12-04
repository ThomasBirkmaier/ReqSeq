// Cross-access scenarios of baseline.compare, in addition to the default one (cross-access.test.ts).
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { expect } from "vitest";
import type { Copy } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";
import { CRITERION_VARIANT, CRITERION_VIEWS, EXPORT, criterionValidityChanged } from "../../fixtures.js";

const execFileAsync = promisify(execFile);

/**
 * In `system` of an EXPORT copy: the baseline „Release 2“ of SR-0000b1 at HEAD, then a commit that
 * changes the criterion of SR-0000b1, with fixed author and dates, so every copy gets the same commits;
 * once (SR-051 AK4, AK5).
 */
const changedSinceBaseline = async ({ root }: Copy): Promise<void> => {
  const date = "2026-11-03T10:00:00Z";
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
  };
  const git = (args: readonly string[]): Promise<{ stdout: string }> =>
    execFileAsync("git", args, {
      cwd: root,
      env: { ...env, GIT_COMMITTER_EMAIL: "t@example.com", GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
  const file = path.join(root, "baselines", "Release-2.yaml");
  if (
    await fs.stat(file).then(
      () => true,
      () => false,
    )
  ) {
    return;
  }
  const head = (await git(["rev-parse", "HEAD"])).stdout.trim();
  await fs.writeFile(
    file,
    "reqseq-baseline: 1\nname: Release 2\ndate: 2026-11-02T13:00:00Z\nrepositories:\n" +
      `  - { name: system, commit: ${head} }\nelements:\n` +
      "  - { id: 61061061-0000-4000-8000-0000000000b1, version: n1:697a2ad17ed49170 }\n",
  );
  const b1 = path.join(root, "requirements", "SR-0000000000b1.md");
  await fs.writeFile(
    b1,
    (await fs.readFile(b1, "utf8")).replace("shows the speed.", "shows the speed in knots."),
  );
  await git(["commit", "-qam", "change"]);
};

// The date of the baseline is checked to lie within each call and then masked (`withoutDate`).
scenariosOf("baseline.compare", [
  {
    name: "the two commits and the Git command for a changed element (SR-051 AK4)",
    fixture: EXPORT,
    root: "system",
    input: { baseline: "Release 2", ref: "SR-0000b1" },
    tag: "[SR-051/AK-dcx7]",
    expect: "output",
    prepare: changedSinceBaseline,
  },
  {
    name: "the old and new wording of the changed criterion (SR-051 AK5)",
    fixture: EXPORT,
    root: "system",
    input: { baseline: "Release 2", ref: "61061061-0000-4000-8000-0000000000b1" },
    tag: "[SR-051/AK-v9hv]",
    expect: "output",
    prepare: changedSinceBaseline,
  },
  {
    name: "a baseline whose commit is not here (SR-051 AK6)",
    fixture: EXPORT,
    root: "system",
    input: { baseline: "release-1", ref: "SR-0000b1" },
    tag: "[SR-051/AK-w2b9]",
    expect: "error",
  },
  {
    // By UUID: the short ID of an element no file holds is not known.
    name: "an element whose file is missing in the local copy (SR-051 AK7)",
    fixture: EXPORT,
    root: "system",
    input: { baseline: "Release 2", ref: "61061061-0000-4000-8000-0000000000b1" },
    tag: "[SR-051/AK-x9z6]",
    expect: "error",
    check: (results) => {
      for (const result of Object.values(results)) {
        const { error } = result.outcome as { error: { code: string; details: Record<string, unknown> } };
        expect([error.code, error.details["reason"]]).toEqual(["element.not-found", "missing"]);
      }
    },
    prepare: async (copy) => {
      await changedSinceBaseline(copy);
      await fs.rm(path.join(copy.root, "requirements", "SR-0000000000b1.md"), { force: true });
    },
  },
  {
    name: "a criterion whose validity changed with its old and new validity; another stored title, version, repository or a duplicate is none (SR-051 AK8)",
    fixture: CRITERION_VIEWS,
    input: { baseline: "Views 1", ref: "SR-0000d1" },
    tag: "[SR-051/AK-kstp]",
    expect: "output",
    prepare: criterionValidityChanged,
    check: (results) => {
      const { output } = results["core"]?.outcome as {
        output: { difference: { criteria: Record<string, unknown>[] } };
      };
      const coast = { id: CRITERION_VARIANT("a1"), version: "n2:22b0303ec030d854", title: "Coast" };
      expect(output.difference.criteria).toEqual([
        {
          key: "ktwo",
          numberBefore: 2,
          numberAfter: 2,
          before: "Given the coast, then waves show.",
          after: "Given the coast, then waves show.",
          validityBefore: { kind: "only-in", variants: [coast] },
          validityAfter: { kind: "not-in", variants: [coast] },
          validityChanged: true,
        },
      ]);
    },
  },
]);
