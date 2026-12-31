import type { ElementGetOutput } from "@reqseq/core";
import { describe, expect, it } from "vitest";
import type { Metamodel } from "../meaning.js";
import type { Properties } from "./properties.js";
import {
  comparedEntries,
  countOf,
  kindOf,
  mergeProperties,
  propertiesOf,
  propertyChanges,
  settled,
  targetIn,
  valueProps,
  withProperties,
} from "./properties.js";

const property = (key: string, kind: string, rest: object = {}): object => ({
  key,
  name: key,
  kind,
  ...rest,
});
const MM = {
  types: [
    {
      key: "thing",
      name: "Thing",
      properties: ["id", "name", "size", "sizes", "due", "tags", "home", "parts", "why", "from", "checks"],
      required: [],
    },
  ],
  properties: [
    property("id", "text", { meaning: "identifier" }),
    property("name", "text", { meaning: "title" }),
    property("size", "number"),
    property("sizes", "number", { many: true }),
    property("due", "date"),
    property("tags", "choice", { many: true, choices: [] }),
    property("home", "relation"),
    property("parts", "relation", { many: true }),
    property("why", "text", { markdown: true }),
    property("from", "text", { meaning: "source" }),
    property("checks", "text", { many: true, meaning: "acceptance-criteria" }),
  ],
} as unknown as Metamodel;

const got = {
  element: {
    type: "thing",
    properties: {
      id: "T-1",
      size: 3,
      tags: ["a", "b"],
      home: { id: "u1", repository: "lib", version: "n2:1" },
    },
    relations: [
      { kind: "needs", direction: "out", id: "r1" },
      { kind: "needs", direction: "in", id: "r2" },
      { kind: "home", direction: "out", id: "u1", property: true },
    ],
  },
} as unknown as ElementGetOutput;

const FILE = propertiesOf(MM, got, ["needs", "uses"]);
const own = (values: Properties["values"], relations: Properties["relations"] = {}): Properties => ({
  values: { ...FILE.values, ...values },
  relations: { ...FILE.relations, ...relations },
});

describe("the values and relations of an element", () => {
  it("are those that are neither a text of the page nor the origin of an import", () => {
    expect(valueProps(MM, "thing")).toEqual(["id", "size", "sizes", "due", "tags", "home", "parts"]);
    expect(FILE).toMatchObject({
      values: { id: ["T-1"], size: ["3"], sizes: [], due: [], tags: ["a", "b"], home: ["u1 lib"], parts: [] },
      relations: { needs: ["r1"], uses: [] },
    });
  });

  it("send only what changed, as the command takes it", () => {
    expect(withProperties({}, MM, FILE, FILE)).toEqual({});
    const changed = own(
      { size: ["4.5"], tags: [], parts: ["p1", "p2 lib"], home: ["u2"] },
      { needs: ["r3"], uses: ["r4"] },
    );
    expect(withProperties({ set: { why: "So." }, unset: ["x"] }, MM, FILE, changed)).toEqual({
      set: { why: "So.", size: 4.5, home: "u2", parts: ["p1", { id: "p2", repository: "lib" }] },
      unset: ["x", "tags"],
      addRelations: { needs: ["r3"], uses: ["r4"] },
      removeRelations: { needs: ["r1"] },
    });
    expect(propertyChanges(FILE, changed).map(({ field }) => kindOf(field) ?? field)).toEqual([
      "size",
      "tags",
      "home",
      "parts",
      "needs",
      "uses",
    ]);
  });

  it("send entries that do not fit back as the file has them, or do not touch them", () => {
    const odd = propertiesOf(
      MM,
      {
        element: {
          type: "thing",
          properties: {
            size: "heavy",
            sizes: [1, "heavy", null, 3],
            id: ["T-1", 2],
            why: ["One", "Two"],
            tags: ["a", "zz"],
          },
          relations: [],
        },
      } as unknown as ElementGetOutput,
      [],
    );
    expect(odd.values).toMatchObject({
      size: ["heavy"],
      sizes: ["1", "heavy", "null", "3"],
      id: ["T-1", "2"],
      why: ["One", "Two"],
    });
    const change = (values: Properties["values"]) =>
      withProperties({}, MM, odd, { ...odd, values: { ...odd.values, ...values } });
    expect(change({ sizes: ["7", "heavy", "null", "3"] })).toEqual({ setItems: { sizes: { "1": 7 } } });
    expect(change({ sizes: ["1", "heavy", "null"] })).toEqual({ set: { sizes: [1, "heavy", null] } });
    expect(change({ id: ["T-9", "2"] })).toEqual({ set: { id: ["T-9", 2] } });
    expect(change({ why: ["One", "2"] })).toEqual({ set: { why: ["One", "2"] } });
    expect(change({ size: ["4"] })).toEqual({ set: { size: 4 } });
  });

  it("are the same whatever the order of targets and choices, but not of texts", () => {
    const file = own({ tags: ["b", "a"], sizes: ["1", "2"] }, { needs: ["r1", "r2"] });
    const mine = own({ tags: ["a", "b"], sizes: ["2", "1"] }, { needs: ["r2", "r1"] });
    expect(propertyChanges(file, settled(MM, file, mine))).toEqual([{ field: "sizes" }]);
  });

  it("keep what the person set when the file changed outside, and take the rest", () => {
    const next: Properties = {
      values: { ...FILE.values, size: ["9"], due: ["2030-01-01"], tags: ["b", "c"] },
      relations: { needs: ["r1", "r5"], uses: [] },
    };
    const mine = own({ size: ["4"], tags: ["a", "b", "d"] }, { needs: ["r3"] });
    expect(mergeProperties(MM, FILE, mine, next)).toEqual({
      values: { ...FILE.values, size: ["4"], due: ["2030-01-01"], tags: ["b", "c", "d"] },
      relations: { needs: ["r5", "r3"], uses: [] },
    });
  });

  it("stand beside those of the file, the ones that go away in their place and the new ones last", () => {
    expect(comparedEntries(["a", "b"], ["a", "c"])).toEqual([
      { text: "a", kind: "same" },
      { text: "b", kind: "del" },
      { text: "c", kind: "ins" },
    ]);
    // Another order alone is a change too, and so is one of two that read the same.
    expect(comparedEntries(["1", "2"], ["2", "1"]).map(({ kind }) => kind)).toEqual([
      "del",
      "del",
      "ins",
      "ins",
    ]);
    expect(comparedEntries(["1", "1"], ["1"]).map(({ kind }) => kind)).toEqual(["del", "del", "ins"]);
    expect(comparedEntries(["1"], ["1"])).toEqual([{ text: "1", kind: "same" }]);
  });

  it("count as one change each, a relation kind as many as its targets that changed", () => {
    const mine = own({ size: ["4"] }, { needs: ["r3", "r4"], uses: ["u9"] });
    const file = { ...FILE, relations: { needs: ["r3", "r5"], uses: [] } };
    const changes = propertyChanges(file, mine);
    expect(changes).toHaveLength(3);
    expect(countOf([{ field: "title" }, ...changes], file, mine)).toBe(5);
  });

  it("read a target in another repository with that repository", () => {
    expect(targetIn("u1")).toEqual({ id: "u1" });
    expect(targetIn("u1 lib")).toEqual({ id: "u1", repository: "lib" });
  });
});
