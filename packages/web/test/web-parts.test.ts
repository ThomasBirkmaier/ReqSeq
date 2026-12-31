// The parts of the UI tests in CI (job `web-tests` of ci.yml) together run every project of the Playwright
// configuration once, and the job `web` waits for the JUnit file of each part.
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { parse } from "yaml";
import config from "./playwright.config.js";

interface Part {
  readonly part: string;
  readonly tests: string;
  readonly browsers: string;
}

const file = path.join(import.meta.dirname, "..", "..", "..", ".github", "workflows", "ci.yml");
const { jobs } = parse(readFileSync(file, "utf8")) as {
  jobs: {
    "web-tests": { strategy: { matrix: { include: Part[] } } };
    web: { steps: { env?: { PARTS?: string } }[] };
  };
};
const parts = jobs["web-tests"].strategy.matrix.include;

/** Each project with the shard of it that a part runs, `1/1` for all of it. */
const runs = parts.flatMap(({ part, tests, browsers }) => {
  const shard = /--shard=(\S+)/.exec(tests)?.[1] ?? "1/1";
  return [...tests.matchAll(/--project=(\S+)/g)].map(([, project = ""]) => ({
    part,
    project,
    shard,
    browsers,
  }));
});

test("every project runs once, in one part or in all shards of it", () => {
  const names = (config.projects ?? []).map(({ name }) => name ?? "");
  expect([...new Set(runs.map(({ project }) => project))].sort()).toEqual([...names].sort());
  for (const name of names) {
    const shards = runs.filter(({ project }) => project === name).map(({ shard }) => shard);
    expect(shards.sort(), name).toEqual(shards.map((_, i) => `${String(i + 1)}/${String(shards.length)}`));
  }
});

test("a sharded part runs one project, so its shards split that project alone", () => {
  for (const { part, shard } of runs.filter((run) => run.shard !== "1/1")) {
    expect(runs.filter((run) => run.part === part).map((run) => run.shard)).toEqual([shard]);
  }
  expect(parts.length).toBeGreaterThan(1);
});

test("a part has the browsers its projects run in", () => {
  for (const { project, browsers } of runs) {
    expect(browsers.split(" "), project).toContain(/-(firefox|webkit)$/.exec(project)?.[1] ?? "chromium");
  }
});

test("the collecting job waits for the file of every part", () => {
  const [collected = ""] = jobs.web.steps.flatMap(({ env }) => env?.PARTS ?? []);
  expect(collected.split("\n")).toEqual(parts.map(({ part }) => part));
});
