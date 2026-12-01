import { describe, expect, it } from "vitest";
import type { NotesMetamodel } from "./notes.js";
import { noteKeys } from "./notes.js";

const metamodel: NotesMetamodel = {
  types: [
    { key: "base", properties: ["title", "why"] },
    { key: "req", properties: ["title", "why", "how", "list", "plain", "crit", "undefined-key"] },
  ],
  properties: [
    { key: "title", kind: "text", meaning: "title" },
    { key: "why", kind: "text", markdown: true },
    { key: "how", kind: "text", markdown: true, many: false },
    { key: "list", kind: "text", markdown: true, many: true },
    { key: "plain", kind: "text" },
    { key: "crit", kind: "text", markdown: true, many: true, meaning: "acceptance-criteria" },
  ],
};

describe("noteKeys", () => {
  it("gives the single Markdown text properties of a type without a meaning, in the type's order", () => {
    expect(noteKeys(metamodel, "req")).toEqual(["why", "how"]);
    expect(noteKeys(metamodel, "base")).toEqual(["why"]);
  });

  it("gives none for a type the metamodel does not know", () => {
    expect(noteKeys(metamodel, "memo")).toEqual([]);
    expect(noteKeys(metamodel, undefined)).toEqual([]);
  });
});
