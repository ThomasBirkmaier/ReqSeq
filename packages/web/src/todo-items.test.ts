import type { MetamodelGetOutput, Problem } from "@reqseq/core";
import { beforeEach, describe, expect, it } from "vitest";
import { store } from "./store.js";
import type { Item } from "./todo-items.js";
import { hasMore, itemsOf, wordsOf } from "./todo-items.js";

const problem = (code: Problem["code"], more: Partial<Problem> = {}): Problem => ({
  code,
  severity: "warning",
  message: `The message of ${code}`,
  ...more,
});
const link = (targetId: string, key = "derives-from"): Problem =>
  problem("relation.outdated", { targetId, key, targetTitle: targetId });

const only = (...problems: Problem[]): Item => {
  const [item, ...more] = itemsOf(problems);
  if (item === undefined || more.length > 0) {
    throw new Error(`${String(problems.length)} problems are not one item`);
  }
  return item;
};

beforeEach(() => {
  store.mm = {
    types: [
      { key: "system-requirement", name: "System Requirement", meaning: "requirement" },
      { key: "need", name: "Need" },
    ],
    relations: [
      { key: "derives-from", name: "derives from", meaning: "derivation" },
      { key: "see", name: "see also" },
    ],
    properties: [
      { key: "requirement-type", name: "Requirement Type", kind: "choice" },
      { key: "acceptance-criteria", name: "Acceptance Criteria", kind: "text" },
    ],
    statuses: [
      { key: "approved", name: "Approved" },
      { key: "reviewed", name: "Reviewed" },
    ],
  } as unknown as MetamodelGetOutput;
  store.byId = new Map([
    ["n1", { id: "n1", type: "need", title: "Find a bike" }],
    ["n2", { id: "n2", type: "need", title: "No waiting" }],
  ]) as unknown as typeof store.byId;
});

describe("itemsOf", () => {
  it("orders what there is to do so that settling one thing does not undo another", () => {
    const codes = itemsOf([
      problem("evidence.outdated"),
      problem("element.changed-since-status"),
      link("n1"),
      problem("element.missing-required", { key: "requirement-type" }),
      problem("relation.missing-target", { severity: "error" }),
    ]).map(({ code }) => code);
    expect(codes).toEqual([
      "relation.missing-target",
      "element.missing-required",
      "relation.outdated",
      "element.changed-since-status",
      "evidence.outdated",
    ]);
  });

  it("has one item for each linked element that changed, whatever links to it", () => {
    const items = itemsOf([link("n1"), link("n2"), link("n1", "see")]);
    expect(items.map(({ problems }) => problems.length)).toEqual([2, 1]);
    expect(new Set(items.map(({ key }) => key)).size).toBe(2);
  });

  it("has nothing for an element without problems", () => {
    expect(itemsOf([])).toEqual([]);
    expect(itemsOf()).toEqual([]);
  });
});

describe("wordsOf", () => {
  const sr = "system-requirement";

  it("says how the element hangs together with one that changed", () => {
    expect(wordsOf(only(link("n1")), sr, "approved")).toEqual({
      title: "The need has changed",
      what: "This requirement derives from it.",
    });
    expect(wordsOf(only(link("n1"), link("n1", "see")), "need", "approved").what).toBe(
      "This need derives from it and links to it as “see also”.",
    );
    expect(wordsOf(only(link("gone")), sr, "approved").title).toBe("The element has changed");
  });

  it("names the values that are missing", () => {
    const code = "element.missing-required";
    const item = only(
      problem(code, { key: "requirement-type" }),
      problem(code, { key: "acceptance-criteria" }),
    );
    expect(wordsOf(item, sr, "draft")).toEqual({
      title: "Not filled in yet: Requirement type and Acceptance criteria",
      what: "This requirement needs them to be complete.",
    });
  });

  it("says how many criteria have no key and where they get one", () => {
    const item = only(problem("element.criterion-key-missing", { count: 2 }));
    expect(wordsOf(item, sr, "draft")).toEqual({
      title: "2 criteria have no key yet",
      what: "A test names a criterion by its key. Edit, then choose Give keys.",
    });
  });

  it("speaks of approving only for a status of that name", () => {
    const item = only(problem("element.changed-since-status"));
    expect(wordsOf(item, sr, "approved")).toEqual({
      title: "It has changed since it was approved",
      what: "Read it. If it is right as it is now, approve it again.",
    });
    expect(wordsOf(item, sr, "reviewed").title).toBe("It has changed since it was set to Reviewed");
  });

  it("names the relation that leads to a missing element, and shows the message for its ID", () => {
    const item = only(problem("relation.missing-target", { key: "see", severity: "error" }));
    expect(wordsOf(item, sr, "approved").title).toBe(
      "“see also” leads to an element that is not there any more",
    );
    expect(hasMore(item)).toBe(true);
    expect(hasMore(only(problem("element.changed-since-status")))).toBe(false);
  });

  it("keeps the message of ReqSeq where it has no words of its own", () => {
    expect(wordsOf(only(problem("trace.cycle")), sr, "approved")).toEqual({
      title: "The message of trace.cycle",
    });
  });
});
