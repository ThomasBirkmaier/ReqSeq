// Cross-access scenarios of baseline.create, in addition to the default one (cross-access.test.ts).
import fs from "node:fs/promises";
import path from "node:path";
import type { BaselineCreateOutput } from "@reqseq/core";
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";
import { EXPORT } from "../../fixtures.js";

/** The text of the baseline file `name` in the core's copy. */
const coreFile = (results: Readonly<Record<string, Result>>, name: string): string | undefined =>
  Object.entries(results["core"]?.files ?? {}).find(([file]) => file.endsWith(`baselines/${name}.yaml`))?.[1];

/** The core output of a scenario. */
const coreOutput = (results: Readonly<Record<string, Result>>): BaselineCreateOutput =>
  (results["core"]?.outcome as { output: BaselineCreateOutput }).output;

scenariosOf("baseline.create", [
  {
    name: "without a selection, a baseline file of every element of the workspace in no view (SR-050 AK10)",
    fixture: EXPORT,
    root: "system",
    input: { name: "Whole" },
    tag: "[SR-050/AK-d0qv]",
    expect: "output",
    check: (results) => {
      expect(coreOutput(results).baseline.elements).toBe(9);
      expect(coreFile(results, "Whole")).toContain("\nselection: {}\nrepositories:\n");
    },
  },
  {
    name: "with selection null, the same as without one (SR-050 AK10)",
    fixture: EXPORT,
    root: "system",
    input: { name: "Whole", selection: null },
    tag: "[SR-050/AK-d0qv]",
    expect: "output",
    check: (results) => {
      expect(coreOutput(results).baseline.elements).toBe(9);
      expect(coreFile(results, "Whole")).toContain("\nselection: {}\nrepositories:\n");
    },
  },
  {
    name: "without a selection and a repository not here, the elements that are here and an incomplete output (SR-050 AK11)",
    fixture: EXPORT,
    root: "system",
    input: { name: "Here" },
    prepare: async (copy) => {
      await fs.rm(path.join(copy.top, "sensor"), { recursive: true, force: true });
    },
    tag: "[SR-050/AK-bmvv]",
    expect: "output",
    check: (results) => {
      const out = coreOutput(results);
      expect([out.incomplete, out.baseline.elements]).toEqual([true, 8]);
    },
  },
  {
    name: "a baseline file of a package with the commit and the elements (SR-050 AK1)",
    fixture: EXPORT,
    root: "system",
    input: { name: "Release 2", selection: { package: "PKG-0000d1" } },
    tag: "[SR-050/AK-cvrg]",
    expect: "output",
  },
  {
    name: "a name a baseline has, nothing written (SR-050 AK6)",
    fixture: EXPORT,
    root: "system",
    input: { name: "release 1", selection: { package: "PKG-0000d1" } },
    tag: "[SR-050/AK-g01t]",
    expect: "error",
  },
  {
    name: "a baseline as the selection, refused naming selection.baseline (SR-050 AK9)",
    fixture: EXPORT,
    root: "system",
    input: { name: "Release 2", selection: { baseline: "Release 1" } },
    tag: "[SR-050/AK-b59n]",
    expect: "error",
  },
  {
    name: "a command output as the selection, refused naming selection.output (SR-050 AK9)",
    fixture: EXPORT,
    root: "system",
    input: {
      name: "Release 2",
      selection: { output: { command: "element.list", input: { selection: { package: "PKG-0000d1" } } } },
    },
    tag: "[SR-050/AK-b59n]",
    expect: "error",
  },
]);
