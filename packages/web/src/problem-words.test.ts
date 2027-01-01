import type { MetamodelGetOutput, Problem } from "@reqseq/core";
import { beforeEach, describe, expect, it } from "vitest";
import { isUsual, isWrittenIn, plainWords } from "./problem-words.js";
import { store } from "./store.js";

const problem = (code: Problem["code"], more: Partial<Problem> = {}): Problem => ({
  code,
  severity: "warning",
  message: "The message of ReqSeq",
  ...more,
});

beforeEach(() => {
  store.mm = {
    types: [],
    relations: [],
    properties: [
      { key: "requirement-type", name: "Requirement Type", kind: "choice" },
      { key: "acceptance-criteria", name: "Acceptance Criteria", kind: "text" },
    ],
    statuses: [{ key: "approved", name: "Approved" }],
  } as unknown as MetamodelGetOutput;
});

describe("plainWords", () => {
  it("names the values that are missing in one sentence, as the page names them", () => {
    const code = "element.missing-required";
    expect(plainWords(code, [problem(code, { key: "requirement-type" })])).toBe(
      "Not filled in yet: Requirement type.",
    );
    expect(
      plainWords(code, [
        problem(code, { key: "requirement-type" }),
        problem(code, { key: "acceptance-criteria" }),
      ]),
    ).toBe("Not filled in yet: Requirement type and Acceptance criteria.");
  });

  it("names the status an element changed after, where the page knows it", () => {
    const code = "element.changed-since-status";
    expect(plainWords(code, [problem(code)], "approved")).toMatch(/^Changed since it was set to Approved\./);
    expect(plainWords(code, [problem(code)])).toMatch(/^Changed since its status was set\./);
  });

  it("has no words for a kind whose message shows, or for a missing value without its key", () => {
    expect(plainWords("relation.missing-target", [problem("relation.missing-target")])).toBeUndefined();
    expect(plainWords("element.missing-required", [problem("element.missing-required")])).toBeUndefined();
  });
});

it("knows what is written in on the page of the element, and what asks for nothing", () => {
  expect(isWrittenIn(problem("trace.no-parent"))).toBe(true);
  expect(isWrittenIn(problem("evidence.outdated"))).toBe(false);
  expect(isUsual(problem("baseline.repository-commit-differs"))).toBe(true);
  expect(isUsual(problem("baseline.invalid"))).toBe(false);
});
