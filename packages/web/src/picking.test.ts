import { describe, expect, it } from "vitest";
import type { Metamodel } from "./meaning.js";
import { ANY_PLACEHOLDER, moreLine, placeholderOf, possibleTargets } from "./picking.js";

const type = (key: string, name: string): Metamodel["types"][number] => ({
  key,
  name,
  prefix: key.toUpperCase(),
  abstract: false,
  ancestors: [],
  properties: [],
  required: [],
  statuses: [],
});

const mm = {
  types: [type("need", "Need"), type("req", "Requirement"), type("test", "Test case"), type("risk", "Risk")],
} as unknown as Metamodel;

describe("placeholderOf", () => {
  it("names the one target type by its display name", () => {
    expect(placeholderOf(mm, ["need"])).toBe("Search Need by ID or words");
  });

  it("joins two or three target types with a comma and 'or'", () => {
    expect(placeholderOf(mm, ["need", "req"])).toBe("Search Need or Requirement by ID or words");
    expect(placeholderOf(mm, ["need", "req", "test"])).toBe(
      "Search Need, Requirement or Test case by ID or words",
    );
  });

  it("keeps the general text without target types, or with more than three", () => {
    expect(placeholderOf(mm, undefined)).toBe(ANY_PLACEHOLDER);
    expect(placeholderOf(mm, [])).toBe(ANY_PLACEHOLDER);
    expect(placeholderOf(mm, ["need", "req", "test", "risk"])).toBe(ANY_PLACEHOLDER);
    expect(ANY_PLACEHOLDER).toBe("Search by ID or words");
  });
});

describe("moreLine", () => {
  it("says how many more there are, and nothing when the list shows them all", () => {
    expect(moreLine(214)).toBe("214 more — search to narrow");
    expect(moreLine(0)).toBe("");
  });
});

describe("possibleTargets", () => {
  const page = ["a", "b", "c", "d"].map((id) => ({ id }));
  const types: Record<string, string> = { a: "need", b: "need", c: "need", d: "need", self: "req" };
  const typeOf = (id: string): string | undefined => types[id];

  it("leaves out the taken targets and keeps the order of the page", () => {
    const { targets, more } = possibleTargets(page, 4, ["b"], typeOf, ["need"], 8);
    expect(targets.map((t) => t.id)).toEqual(["a", "c", "d"]);
    expect(more).toBe(0);
  });

  it("counts the targets beyond the limit, without the taken ones of the target types", () => {
    // 10 needs: 2 shown, 1 taken on the page, 1 taken beyond it; the element itself is no need.
    const { targets, more } = possibleTargets(
      page,
      10,
      ["b", "z", "self"],
      (id) => (id === "z" ? "need" : typeOf(id)),
      ["need"],
      2,
    );
    expect(targets.map((t) => t.id)).toEqual(["a", "c"]);
    expect(more).toBe(6);
  });

  it("counts every taken target when every type is allowed, and never below zero", () => {
    expect(possibleTargets(page, 4, ["self", "gone"], typeOf, undefined, 8).more).toBe(0);
    expect(possibleTargets(page, 6, ["self"], typeOf, undefined, 3).more).toBe(2);
  });
});
