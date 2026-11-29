import { describe, expect, it } from "vitest";
import type { Metamodel } from "./meaning.js";
import type { Choice, Mapping } from "./reqif-mapping.js";
import {
  OMIT,
  attributeId,
  attributeOptions,
  choiceOf,
  chosenIn,
  datatypeNote,
  emptyMapping,
  groupsOf,
  guess,
  hasChoices,
  mappedProperty,
  mappedType,
  relationOptions,
  typeOptions,
  valueId,
  valueOf,
  valueOptions,
  withChoices,
  withOmitOthers,
} from "./reqif-mapping.js";

const ORIGIN = ["source", "source-identifier", "import-date", "delivery", "import-version"];

const mm = {
  types: [
    {
      key: "base",
      name: "Base",
      prefix: "B",
      abstract: true,
      ancestors: [],
      properties: [],
      required: [],
      statuses: [],
    },
    {
      key: "loose",
      name: "Loose",
      prefix: "L",
      abstract: false,
      ancestors: [],
      properties: ["name"],
      required: [],
      statuses: [],
    },
    {
      key: "req",
      name: "System Requirement",
      prefix: "R",
      abstract: false,
      ancestors: [],
      properties: ["name", "kind", "rationale", "links", "ref", ...ORIGIN],
      required: [],
      statuses: [],
    },
  ],
  properties: [
    { key: "name", name: "Name", kind: "text", meaning: "title" },
    { key: "kind", name: "Requirement Type", kind: "choice", choices: [{ key: "func", name: "Functional" }] },
    { key: "rationale", name: "Rationale", kind: "text" },
    { key: "links", name: "Links", kind: "relation" },
    { key: "ref", name: "Ref", kind: "text", meaning: "identifier" },
    ...ORIGIN.map((key) => ({ key, name: key, kind: "text", meaning: key })),
  ],
  relations: [{ key: "refines", name: "Refines" }],
  statuses: [],
} as unknown as Metamodel;

const map = (entries: readonly (readonly [string, Choice])[]): Map<string, Choice> => new Map(entries);
const none = { types: map([]), attributes: map([]), relations: map([]), values: map([]) };

describe("the choices of a select", () => {
  it("stand for a key, leaving out, or no choice", () => {
    expect(choiceOf(valueOf("req"))).toEqual({ to: "req" });
    expect(choiceOf(OMIT)).toEqual({ omit: true });
    expect(choiceOf("")).toBeUndefined();
  });

  it("offer the concrete types that hold the origin, the relation kinds and the choices of a property", () => {
    expect(typeOptions(mm)).toEqual([{ key: "req", name: "System requirement" }]);
    expect(relationOptions(mm)).toEqual([{ key: "refines", name: "Refines" }]);
    expect(valueOptions(mm, "kind")).toEqual([{ key: "func", name: "Functional" }]);
    expect(valueOptions(mm, "nothing")).toEqual([]);
  });

  it("offer title, text and the properties the import does not write itself", () => {
    expect(attributeOptions(mm, "req").map((o) => o.key)).toEqual([
      "title",
      "text",
      "kind",
      "rationale",
      "ref",
    ]);
  });

  it("guess the option of the same name or key, ignoring case", () => {
    const options = attributeOptions(mm, "req");
    expect(guess(options, " requirement type ")?.key).toBe("kind");
    expect(guess(options, "RATIONALE")?.key).toBe("rationale");
    expect(guess(options, "Weight")).toBeUndefined();
  });
});

describe("groupsOf", () => {
  it("puts attributes under their type and values under their attribute", () => {
    expect(
      groupsOf([
        { kind: "type", source: "Item" },
        { kind: "attribute", source: "Name", sourceType: "Item", datatype: "string", multiValued: false },
        { kind: "relation", source: "trace" },
        {
          kind: "attribute",
          source: "Label",
          sourceType: "Memo",
          datatype: "enumeration",
          multiValued: true,
          values: ["A", "B"],
        },
        { kind: "value", source: "Low", sourceType: "Item", attribute: "Level" },
        { kind: "value", source: "High", sourceType: "Item", attribute: "Level" },
        { kind: "attribute", source: "Loose" },
        { kind: "value", source: "Odd" },
      ]),
    ).toEqual({
      types: [
        {
          source: "Item",
          unmapped: true,
          attributes: [{ source: "Name", datatype: "string", multiValued: false }],
        },
        {
          source: "Memo",
          unmapped: false,
          attributes: [{ source: "Label", datatype: "enumeration", multiValued: true, values: ["A", "B"] }],
        },
        { source: "", unmapped: false, attributes: [{ source: "Loose", multiValued: false }] },
      ],
      relations: ["trace"],
      values: [
        { sourceType: "Item", attribute: "Level", values: ["Low", "High"] },
        { sourceType: "", attribute: "", values: ["Odd"] },
      ],
    });
  });
});

describe("the datatype of an attribute", () => {
  it("names the datatype and whether it can have several values, and which properties take the values of an enumeration", () => {
    expect(datatypeNote({ datatype: "enumeration", multiValued: true })).toBe("ENUMERATION, several values");
    expect(datatypeNote({ datatype: "string", multiValued: false })).toBe("STRING, one value");
    expect(datatypeNote({ multiValued: false })).toBeUndefined();
    expect(hasChoices(mm, "kind")).toBe(true);
    expect(hasChoices(mm, "rationale")).toBe(false);
    expect(hasChoices(mm, "title")).toBe(false);
    expect(hasChoices(mm, undefined)).toBe(false);
  });
});

describe("withChoices", () => {
  it("writes an entry per choice and none for the attributes of a type left out", () => {
    const mapping = withChoices(emptyMapping("old"), "Tool", {
      types: map([
        ["Item", { to: "req" }],
        ["Skip", { omit: true }],
      ]),
      attributes: map([
        [attributeId("Item", "Name"), { to: "title" }],
        [attributeId("Item", "Note"), { omit: true }],
        [attributeId("Skip", "Label"), { to: "text" }],
        [attributeId("", "Loose"), { to: "text" }],
      ]),
      relations: map([
        ["trace", { to: "refines" }],
        ["skip", { omit: true }],
      ]),
      values: map([]),
    });
    expect(mapping).toEqual({
      "reqseq-reqif-mapping": 1,
      source: { name: "Tool" },
      types: [
        { source: "Item", type: "req" },
        { source: "Skip", omit: true },
      ],
      attributes: [
        { "source-type": "Item", source: "Name", property: "title" },
        { "source-type": "Item", source: "Note", omit: true },
        { source: "Loose", property: "text" },
      ],
      relations: [
        { source: "trace", kind: "refines" },
        { source: "skip", omit: true },
      ],
    });
    expect(mappedType(mapping, "Item")).toBe("req");
    expect(mappedType(mapping, "Skip")).toBeUndefined();
    expect(mappedProperty(mapping, "Item", "Name")).toBe("title");
    expect(mappedProperty(mapping, "", "Loose")).toBe("text");
    expect(mappedProperty(mapping, "Item", "Loose")).toBeUndefined();
  });

  it("writes an attribute and the choices of its values in the same step", () => {
    const mapping = withChoices(emptyMapping("Tool"), "Tool", {
      ...none,
      types: map([["Item", { to: "req" }]]),
      attributes: map([[attributeId("Item", "Level"), { to: "kind" }]]),
      values: map([
        [valueId("Item", "Level", "Low"), { to: "func" }],
        [valueId("Item", "Level", "v-2"), { omit: true }],
      ]),
    });
    expect(mapping.attributes).toEqual([
      {
        "source-type": "Item",
        source: "Level",
        property: "kind",
        values: { Low: "func" },
        "omit-values": ["v-2"],
      },
    ]);
  });

  it("keeps the entries without a choice, replaces those with one and adds the values", () => {
    const before: Mapping = {
      "reqseq-reqif-mapping": 1,
      source: { name: "Tool", "tool-id": "T" },
      types: [{ source: "Item", type: "req" }],
      attributes: [
        {
          "source-type": "Item",
          source: "Level",
          property: "kind",
          values: { Mid: "func" },
          "omit-values": ["Old"],
        },
        { "source-type": "Item", source: "Name", property: "title" },
        { source: "Gone", omit: true },
      ],
    };
    const after = withChoices(before, "Tool", {
      ...none,
      types: map([["Item", { to: "req" }]]),
      attributes: map([[attributeId("Item", "Name"), { to: "rationale" }]]),
      values: map([
        [valueId("Item", "Level", "Low"), { to: "func" }],
        [valueId("Item", "Level", "Mid"), { omit: true }],
        [valueId("Item", "Level", "Old"), { to: "func" }],
        [valueId("Item", "Gone", "X"), { omit: true }],
      ]),
    });
    expect(after).toEqual({
      "reqseq-reqif-mapping": 1,
      source: { name: "Tool", "tool-id": "T" },
      types: [{ source: "Item", type: "req" }],
      attributes: [
        {
          "source-type": "Item",
          source: "Level",
          property: "kind",
          values: { Low: "func", Old: "func" },
          "omit-values": ["Mid"],
        },
        { "source-type": "Item", source: "Name", property: "rationale" },
        { source: "Gone", omit: true },
      ],
    });
  });

  it("writes only the source when nothing is chosen", () => {
    expect(withChoices(emptyMapping("Tool"), "Tool", none)).toEqual(emptyMapping("Tool"));
  });
});

describe("chosenIn", () => {
  it("reads what a mapping says for each part, and nothing without a mapping", () => {
    const mapping: Mapping = {
      "reqseq-reqif-mapping": 1,
      source: { name: "Tool" },
      types: [
        { source: "Item", type: "req" },
        { source: "Skip", omit: true },
      ],
      attributes: [
        {
          "source-type": "Item",
          source: "Level",
          property: "kind",
          values: { Low: "func" },
          "omit-values": ["Old"],
        },
        { "source-type": "Item", source: "Note", omit: true },
      ],
      relations: [{ source: "trace", kind: "refines" }],
    };
    const chosen = chosenIn(mapping);
    expect(chosen.type("Item")).toEqual({ to: "req" });
    expect(chosen.type("Skip")).toEqual({ omit: true });
    expect(chosen.type("Other")).toBeUndefined();
    expect(chosen.attribute("Item", "Level")).toEqual({ to: "kind" });
    expect(chosen.attribute("Item", "Note")).toEqual({ omit: true });
    expect(chosen.attribute("", "Note")).toBeUndefined();
    expect(chosen.relation("trace")).toEqual({ to: "refines" });
    expect(chosen.relation("skip")).toBeUndefined();
    expect(chosen.value("Item", "Level", "Low")).toEqual({ to: "func" });
    expect(chosen.value("Item", "Level", "Old")).toEqual({ omit: true });
    expect(chosen.value("Item", "Level", "High")).toBeUndefined();
    expect(chosenIn(undefined).type("Item")).toBeUndefined();
  });

  it("sets omit-others when everything not named is left out, and removes it otherwise", () => {
    const mapping: Mapping = { ...emptyMapping("Tool"), types: [{ source: "Item", type: "req" }] };
    const on = withOmitOthers(mapping, true);
    expect(on).toEqual({ ...mapping, "omit-others": true });
    expect(withOmitOthers(on, false)).toEqual(mapping);
    expect(withOmitOthers(mapping, false)).toEqual(mapping);
  });
});
