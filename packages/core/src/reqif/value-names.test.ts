import { describe, expect, it } from "vitest";
import { identifiersOf, keyNames, valueName, valueNames } from "./value-names.js";

describe("valueNames and keyNames", () => {
  const values = [
    { identifier: "x", longName: "y" },
    { identifier: "y", longName: "x" },
    { identifier: "ev-empty", longName: "" },
    { identifier: "ev-none" },
    { identifier: "ev-done-1", longName: "Done" },
    { identifier: "ev-done-2", longName: "Done" },
    { identifier: "same", longName: "same" },
    { identifier: "ev-open", longName: "Open" },
  ];

  it("names each value by LONG-NAME unless it is missing, empty, shared or another value's IDENTIFIER", () => {
    expect(valueNames(values)).toEqual([
      "x",
      "y",
      "ev-empty",
      "ev-none",
      "ev-done-1",
      "ev-done-2",
      "same",
      "Open",
    ]);
    expect(new Set(valueNames(values)).size).toBe(values.length);
  });

  it("lets an IDENTIFIER name only its value, before any LONG-NAME, and another key each value with that LONG-NAME", () => {
    const identifiers = identifiersOf(values);
    expect(identifiersOf(values)).toBe(identifiers);
    const named = (key: string): string[] =>
      values.filter((v) => keyNames(identifiers, key, v.identifier, v.longName)).map((v) => v.identifier);
    for (const name of valueNames(values)) {
      expect(named(name)).toEqual([values[valueNames(values).indexOf(name)]?.identifier]);
    }
    expect(named("Done")).toEqual(["ev-done-1", "ev-done-2"]);
    expect(named("")).toEqual(["ev-empty"]);
    expect(named("unknown")).toEqual([]);
  });

  it("gives the list name of one value, and its IDENTIFIER for a value not among them", () => {
    expect(values.map((v) => valueName(values, v))).toEqual(valueNames(values));
    expect(valueName(values, { identifier: "other", longName: "Other" })).toBe("other");
  });
});
