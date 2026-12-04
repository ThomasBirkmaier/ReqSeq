// Cross-access scenarios of baseline.get, in addition to the default one (cross-access.test.ts).
import type { BaselineGetOutput } from "@reqseq/core";
import type { FixtureOptions } from "@reqseq/testkit";
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";
import {
  CRITERIA,
  CRITERION_VARIANT,
  CRITERION_VIEWS,
  EXPORT,
  criterionValidityChanged,
} from "../../fixtures.js";

/** SR-094: the core output of a baseline.get scenario, its entries by the last two characters of their UUID. */
const baselineEntries = (
  results: Readonly<Record<string, Result>>,
): Readonly<Record<string, BaselineGetOutput["elements"][number]>> =>
  Object.fromEntries(
    (results["core"]?.outcome as { output: BaselineGetOutput }).output.elements.map((e) => [
      e.id.slice(-2),
      e,
    ]),
  );
/** SR-094: the rows of an entry as `view status`, the view by the last two characters of a variant's UUID. */
const baselineRows = (entry: BaselineGetOutput["elements"][number] | undefined): string[] | undefined =>
  entry?.verification?.map((r) => `${r.view === "core" ? "core" : r.view.slice(-2)} ${r.status}`);
const SR094: FixtureOptions = { fixture: "SR-094/baseline", git: true };

scenariosOf("baseline.get", [
  {
    name: "a baseline with the version and its date of each element (SR-051 AK1)",
    fixture: EXPORT,
    root: "system",
    input: { baseline: "release-1" },
    tag: "[SR-051/AK-n6cm]",
    expect: "output",
  },
  {
    name: "the versions without date of the page, counted with the reason, once for the repository (SR-254 AK3)",
    fixture: EXPORT,
    root: "system",
    input: { baseline: "release-1" },
    tag: "[SR-254/AK-j82g]",
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: BaselineGetOutput }).output;
      expect(problems?.filter((p) => p.code.startsWith("version.")).map((p) => p.message)).toEqual([
        "Git cannot give the version date of 2 elements of repository system: no commit holds the version, or a Git call failed or did not answer in time",
      ]);
    },
  },
  {
    name: "no warning on the dates of a repository whose versions all have one, beside one that has none (SR-254 AK4)",
    fixture: {
      ...EXPORT,
      files: {
        "system/baselines/sensor.yaml":
          "reqseq-baseline: 1\nname: Sensor\ndate: 2026-11-02T13:00:00Z\nrepositories:\n" +
          "  - { name: system, commit: 61aa061aa061aa061aa061aa061aa061aa061aa0 }\nelements:\n" +
          "  - { id: 61061061-0000-4000-8000-0000000000a1, version: n1:9d97d0ccf9b75591 }\n" +
          "  - { id: 61061061-0000-4000-8000-0000000000e1, version: n1:3333333333333333, repository: sensor }\n",
      },
    },
    root: "system",
    input: { baseline: "Sensor" },
    tag: "[SR-254/AK-mnrr]",
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: BaselineGetOutput }).output;
      expect(
        problems?.filter((p) => p.code.startsWith("version.")).map((p) => [p.code, p.repository]),
      ).toEqual([["version.date-unknown", "sensor"]]);
    },
  },
  {
    name: "a warning for a repository at another commit than the baseline names (#668)",
    fixture: EXPORT,
    root: "system",
    input: { baseline: "release-1", withEvidence: true, limit: 1 },
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: BaselineGetOutput }).output;
      expect([problems?.[0]?.code, problems?.[0]?.repository]).toEqual([
        "baseline.repository-commit-differs",
        "system",
      ]);
      expect(problems?.[0]?.message).toContain("the baseline names 61aa061");
    },
  },
  {
    name: "the later records of a baseline name their criteria with number, key and text (SR-205 AK2)",
    fixture: {
      ...CRITERIA,
      files: {
        "baselines/release-1.yaml":
          "reqseq-baseline: 1\nname: Release 1\ndate: 2026-11-01T12:00:00Z\nrepositories:\n" +
          "  - { name: system, commit: 31a031a031a031a031a031a031a031a031a031a0 }\nelements:\n" +
          "  - { id: 31313131-0000-4000-8000-3131310000e3, version: n2:de10890cdf8c6167 }\n",
      },
    },
    input: { baseline: "Release 1", withEvidence: true },
    tag: "[SR-205/AK-m2vv]",
    expect: "output",
    check: (results) => {
      expect(baselineEntries(results)["e3"]?.verification?.[0]?.later?.map((r) => r.criterionNames)).toEqual([
        [
          { criterion: 1, key: "kred", text: "Given a reading, then it shows." },
          { criterion: 2, key: "kdas", text: "Given no reading, then a dash shows." },
        ],
      ]);
    },
  },
  {
    name: "a baseline counts the acceptance criteria its records verify, as evidence.status (SR-031 AK5, SR-094)",
    fixture: {
      ...CRITERIA,
      files: {
        "baselines/criteria-1.yaml":
          "reqseq-baseline: 1\nname: Criteria 1\ndate: 2026-11-04T10:00:00Z\nrepositories:\n" +
          "  - { name: system, commit: 31a031a031a031a031a031a031a031a031a031a0 }\nelements:\n" +
          "  - { id: 31313131-0000-4000-8000-3131310000e1, version: n2:1875398a745affa9 }\n",
      },
    },
    input: { baseline: "Criteria 1", withEvidence: true },
    tag: "[SR-031/AK-yscc]",
    expect: "output",
    check: (results) => {
      expect(baselineEntries(results)["e1"]?.verification).toEqual([
        {
          view: "core",
          status: "open",
          criteria: {
            verified: 2,
            total: 3,
            notVerified: [{ criterion: 3, text: "Given a gust, then the peak shows." }],
          },
        },
      ]);
    },
  },
  {
    name: "the evidence status of each requirement at its baseline version (SR-094 AK1)",
    fixture: SR094,
    input: { baseline: "Release 1", withEvidence: true },
    tag: "[SR-094/AK-wm63]",
    expect: "output",
    check: (results) => {
      const e = baselineEntries(results);
      expect(Object.keys(e)).toEqual(["a1", "a2", "b1", "b2", "b3", "b5", "b6", "b7"]);
      expect(baselineRows(e["b1"])).toEqual(["core verified", "c1 verified", "c2 open"]);
    },
  },
  {
    name: "records dated after the baseline do not count and are named (SR-094 AK2)",
    fixture: SR094,
    input: { baseline: "Release 1", withEvidence: true, offset: 2, limit: 2 },
    tag: "[SR-094/AK-vpcs]",
    expect: "output",
    check: (results) => {
      const e = baselineEntries(results);
      expect(e["b1"]?.verification?.map((r) => [r.status, r.later?.map((l) => l.date)])).toEqual([
        ["verified", ["2026-11-02T15:00:00Z"]],
        ["verified", ["2026-11-02T16:00:00Z"]],
        ["open", undefined],
      ]);
      expect(e["b2"]?.verification?.[0]?.later?.map((l) => l.date)).toEqual(["2026-11-03T09:00:00Z"]);
    },
  },
  {
    name: "outdated with records of older versions only, else open (SR-094 AK3)",
    fixture: SR094,
    input: { baseline: "Release 1", withEvidence: true, offset: 3, limit: 2 },
    tag: "[SR-094/AK-chwr]",
    expect: "output",
    check: (results) => {
      const e = baselineEntries(results);
      expect(baselineRows(e["b2"])?.[0]).toBe("core outdated");
      expect(baselineRows(e["b3"])?.[0]).toBe("core open");
    },
  },
  {
    name: "without a variant in the selection a row for the core and every variant it applies in (SR-094 AK4)",
    fixture: SR094,
    input: { baseline: "Release 1", withEvidence: true, offset: 3 },
    tag: "[SR-094/AK-xt47]",
    expect: "output",
    check: (results) => {
      const e = baselineEntries(results);
      expect(baselineRows(e["b2"])).toEqual(["core outdated", "c1 open"]);
      expect(baselineRows(e["b3"])).toEqual(["core open", "c1 open"]);
      expect(baselineRows(e["b7"])).toEqual(["c2 verified"]);
    },
  },
  {
    name: "with a variant in the selection only that variant's row (SR-094 AK5)",
    fixture: SR094,
    input: { baseline: "Alpine 1", withEvidence: true },
    tag: "[SR-094/AK-g0b5]",
    expect: "output",
    check: (results) => {
      const e = baselineEntries(results);
      expect([baselineRows(e["b1"]), baselineRows(e["b4"])]).toEqual([["c1 verified"], ["c1 verified"]]);
    },
  },
  {
    name: "no indirect verification in a baseline (SR-094 AK6)",
    fixture: SR094,
    input: { baseline: "Release 1", withEvidence: true, offset: 5, limit: 2 },
    tag: "[SR-094/AK-t5wy]",
    expect: "output",
    check: (results) => {
      const e = baselineEntries(results);
      expect([baselineRows(e["b5"])?.[0], baselineRows(e["b6"])?.[0]]).toEqual([
        "core open",
        "core verified",
      ]);
    },
  },
  {
    name: "the validation status at the baseline version, without view (SR-094 AK7)",
    fixture: SR094,
    input: { baseline: "Release 1", withEvidence: true, limit: 3 },
    tag: "[SR-094/AK-gdxy]",
    expect: "output",
    check: (results) => {
      const e = baselineEntries(results);
      expect([e["a1"]?.validation, e["a1"]?.validationLater?.map((l) => l.date)]).toEqual([
        "validated",
        ["2026-11-02T15:00:00Z"],
      ]);
      expect([e["a2"]?.validation, e["b1"]?.validation]).toEqual(["open", undefined]);
    },
  },
  {
    name: "status and share per view count the criteria by their validity in the baseline's version (SR-094 AK8)",
    fixture: CRITERION_VIEWS,
    input: { baseline: "Views 1", withEvidence: true },
    tag: "[SR-094/AK-d34z]",
    expect: "output",
    prepare: criterionValidityChanged,
    check: (results) => {
      const d1 = baselineEntries(results)["d1"];
      // Then AK2 held only in Coast; now it holds in the core and Mountain too.
      expect(
        d1?.verification?.map((r) => [
          r.view === "core" ? "core" : r.view === CRITERION_VARIANT("a1") ? "coast" : "mountain",
          r.status,
          r.criteria?.verified,
          r.criteria?.total,
        ]),
      ).toEqual([
        ["core", "open", 0, 2],
        ["coast", "open", 0, 3],
        ["mountain", "verified", 1, 1],
      ]);
      expect(d1?.criteriaUnknown).toBeUndefined();
    },
  },
  {
    name: "a version Git does not have: each criterion counts wherever the requirement holds, and the output says so (SR-094 AK8)",
    fixture: {
      ...CRITERION_VIEWS,
      files: {
        "baselines/views-0.yaml":
          "reqseq-baseline: 1\nname: Views 0\ndate: 2026-12-02T10:00:00Z\nrepositories:\n" +
          "  - { name: system, commit: 26a026a026a026a026a026a026a026a026a026a0 }\nelements:\n" +
          "  - { id: 26126126-0000-4000-8000-0000000000d1, version: n2:0000000000000000 }\n",
      },
    },
    input: { baseline: "Views 0", withEvidence: true },
    tag: "[SR-094/AK-d34z]",
    expect: "output",
    check: (results) => {
      const d1 = baselineEntries(results)["d1"];
      expect(d1?.criteriaUnknown).toBe(true);
      expect(d1?.verification?.length).toBe(3);
      expect(d1?.verification?.some((r) => r.criteria !== undefined)).toBe(false);
      const { output } = results["core"]?.outcome as { output: { answer: string } };
      expect(output.answer).toContain(
        "the acceptance criteria of 1 entry on this page cannot be read from the Git history, so each counts in every view its requirement applies in (criteriaUnknown)",
      );
    },
  },
]);
