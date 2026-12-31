import { describe, expect, it } from "vitest";
import { listAllows, relationsFrom } from "./allowed-relations.js";

const types = [
  { key: "need", ancestors: [] },
  { key: "requirement", ancestors: [] },
  { key: "system-requirement", ancestors: ["requirement"] },
];

describe("relationsFrom", () => {
  it("gives the kinds a type may have, each with the types of its targets, in the order of the metamodel", () => {
    const derives = { key: "derives-from", "source-types": ["requirement"], "target-types": ["need"] };
    const refines = { key: "refines", "target-types": ["requirement"] };
    const any = { key: "relates-to" };
    const relations = [any, derives, refines];
    expect(relationsFrom({ types, relations }, "system-requirement")).toEqual([
      { kind: any, targetTypes: ["need", "requirement", "system-requirement"] },
      { kind: derives, targetTypes: ["need"] },
      { kind: refines, targetTypes: ["requirement", "system-requirement"] },
    ]);
    expect(relationsFrom({ types, relations }, "need").map(({ kind }) => kind.key)).toEqual([
      "relates-to",
      "refines",
    ]);
  });

  it("leaves out a kind without a type for its target, and gives an unknown type none", () => {
    const relations = [{ key: "nowhere", "target-types": [] }];
    expect(relationsFrom({ types, relations }, "need")).toEqual([]);
    expect(relationsFrom({ types, relations: [{ key: "relates-to" }] }, "other")).toEqual([]);
  });
});

describe("listAllows", () => {
  it("takes an absent list for every type and an empty one for none", () => {
    const need = { key: "need", ancestors: [] };
    expect([listAllows(undefined, need), listAllows([], need), listAllows(["need"], need)]).toEqual([
      true,
      false,
      true,
    ]);
  });
});
