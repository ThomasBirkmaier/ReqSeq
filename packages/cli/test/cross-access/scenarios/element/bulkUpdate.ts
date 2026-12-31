// Cross-access scenarios of element.bulkUpdate, in addition to the default one (cross-access.test.ts).
import { expect } from "vitest";
import { scenariosOf } from "../../scenario.js";
import { FILTER, NESTED, NESTED_A, changedFiles } from "../../fixtures.js";

/** The plan of the preview of `topic remove` on SR-0000b1 and SR-0000b2 of FILTER (#158). */
const PLAN = "p1:f77058b6376ff78f9f9febef65e53aa6f03c87562777d572ddb121ac6840c29c";

/** A reference with the outdated version that the text of SR-6e1f05 in SR-021/targets stores (SR-021 AK2). */
const MOVED = "See [the wind](reqseq:0c8a3e5f-2d1b-4f6e-8a9c-7b3d5e1f2a4c?version=n1:1111111111111111).";

scenariosOf("element.bulkUpdate", [
  {
    name: "a reference set in a Markdown property keeps the version it has in the text (SR-021 AK2)",
    fixture: { fixture: "SR-021/targets", git: ["system", "sensor"] },
    root: "system",
    input: {
      selection: { ids: ["SR-6e1f05"] },
      property: "rationale",
      operation: "set",
      value: MOVED,
      confirm: true,
    },
    tag: "[SR-021/AK-xd28]",
    expect: "output",
    check: (results) => {
      expect(results["core"]?.files["system/requirements/SR-3d8b2c6e1f05.md"]).toContain(
        `\nrationale: ${MOVED}\n`,
      );
    },
  },
  {
    name: "a number given as text is refused, nothing is written (#614)",
    tag: "[SR-085/AK-jx8c]",
    fixture: FILTER,
    input: { selection: {}, property: "priority", operation: "set", value: "3", confirm: true },
    expect: "error",
  },
  {
    name: "a package reference that names no element is refused, nothing is written (#287)",
    fixture: FILTER,
    input: { selection: {}, property: "packages", operation: "add", value: "PKG-999999", confirm: true },
    expect: "error",
  },
  {
    name: "an origin property is refused: only reqif.import writes it",
    fixture: FILTER,
    input: { selection: {}, property: "delivery", operation: "set", value: "1", confirm: true },
    tag: "[SR-057/AK-kvbv]",
    expect: "error",
  },
  {
    name: "a variant is not given validity entries: the preview names it, the confirmation is refused",
    fixture: NESTED,
    input: {
      selection: { ids: ["VAR-0000c3"] },
      property: "validity",
      operation: "add",
      value: { id: NESTED_A },
    },
    tag: "[SR-039/AK-nvfq]",
    expect: "output",
  },
  {
    name: "a confirmation that would give a variant validity entries is refused (variant.nested)",
    fixture: NESTED,
    input: {
      selection: { ids: ["VAR-0000c3"] },
      property: "validity",
      operation: "add",
      value: { id: NESTED_A },
      confirm: true,
    },
    tag: "[SR-039/AK-nvfq]",
    expect: "error",
  },
  {
    name: "a preview: the number of affected elements and the skipped ones, nothing written (SR-071 AK2, AK3)",
    fixture: FILTER,
    input: { selection: {}, property: "priority", operation: "set", value: 4 },
    expect: "output",
  },
  {
    name: "add a package to a selection, confirmed with the count of the preview (SR-071 AK1, AK2)",
    fixture: FILTER,
    input: {
      selection: { where: { type: ["system-requirement"] } },
      property: "packages",
      operation: "add",
      value: { id: "69069069-0000-4000-8000-0000000000d2" },
      confirm: true,
      expected: 5,
    },
    expect: "output",
  },
  {
    name: "remove a property from elements named by short ID",
    fixture: FILTER,
    input: {
      selection: { ids: ["SR-0000b1", "SR-0000b2"] },
      property: "topic",
      operation: "remove",
      confirm: true,
    },
    expect: "output",
  },
  {
    // The plan is the preview's in every access and every copy of the fixture: it holds no path (#158).
    name: "a confirmation with the plan of the preview writes",
    fixture: FILTER,
    input: {
      selection: { ids: ["SR-0000b1", "SR-0000b2"] },
      property: "topic",
      operation: "remove",
      confirm: true,
      plan: PLAN,
    },
    expect: "output",
  },
  {
    name: "a confirmation with the plan of another change is refused, nothing is written (#158)",
    fixture: FILTER,
    input: {
      selection: { ids: ["SR-0000b1", "SR-0000b2"] },
      property: "topic",
      operation: "set",
      value: "Rain",
      confirm: true,
      plan: PLAN,
    },
    expect: "error",
  },
  {
    name: "a confirmation whose count no longer holds (a choice by its display name)",
    fixture: FILTER,
    input: {
      selection: { ids: ["SR-0000b1"] },
      property: "verification-method",
      operation: "set",
      value: "Analysis",
      confirm: true,
      expected: 3,
    },
    expect: "error",
  },
  {
    name: "the status is never a bulk change (D-030), nothing is written",
    tag: "[SR-071/AK-f00k]",
    fixture: FILTER,
    input: { selection: {}, property: "status", operation: "set", value: "approved", confirm: true },
    expect: "error",
    check: (results) => {
      expect((results["core"]?.outcome as { error: { code: string } }).error.code).toBe("input.invalid");
      expect(changedFiles(results["core"])).toEqual([]);
    },
  },
]);
