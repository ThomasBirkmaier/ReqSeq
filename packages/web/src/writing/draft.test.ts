import { describe, expect, it } from "vitest";
import { NOTHING_LEFT, createInput, isSameDraft, refusalOf } from "./draft.js";

describe("createInput", () => {
  const written = {
    title: "Offline",
    text: "Runs.",
    set: { priority: "must" },
    addRelations: { "derives-from": ["n"] },
  };

  it("asks for the next ID, after a prefix where one is typed", () => {
    expect(createInput({ type: "sr", identifier: {} }, written, "spec-id")).toEqual({
      type: "sr",
      title: "Offline",
      text: "Runs.",
      properties: { priority: "must" },
      relations: { "derives-from": ["n"] },
      nextIdentifier: true,
    });
    expect(createInput({ type: "sr", identifier: { prefix: "X-" } }, {}, "spec-id")).toEqual({
      type: "sr",
      title: "",
      properties: {},
      nextIdentifier: true,
      identifierPrefix: "X-",
    });
  });

  it("gives an own ID, none for an empty one, and asks for none where the type has none", () => {
    const of = (own: string): unknown => createInput({ type: "sr", identifier: { own } }, {}, "spec-id");
    expect(of("X-7")).toEqual({ type: "sr", title: "", properties: { "spec-id": "X-7" } });
    expect(of("")).toEqual({ type: "sr", title: "", properties: {} });
    expect(createInput({ type: "term", identifier: {} }, { text: "  " }, undefined)).toEqual({
      type: "term",
      title: "",
      properties: {},
    });
  });
});

describe("refusalOf", () => {
  const error = (reason: string, more = {}, message = ""): unknown => ({
    message,
    details: { reason, ...more },
  });

  it("names the prefixes to choose from, that there is none yet, and the fault of one", () => {
    expect(refusalOf(error("several-prefixes", { prefixes: ["A-", "B-"] }), "Need")?.prefixes).toEqual([
      "A-",
      "B-",
    ]);
    expect(refusalOf(error("several-prefixes"), "Need")?.prefixes).toEqual([]);
    expect(refusalOf(error("no-identifiers"), "System requirement")?.words).toBe(
      "No system requirement has an ID with a number yet. Type a prefix or the ID.",
    );
    const message = 'identifierPrefix: the identifier prefix "A1" ends with a digit';
    expect(refusalOf(error("invalid-prefix", {}, message), "Need")?.words).toBe(
      'The prefix "A1" ends with a digit.',
    );
  });

  it("leaves every other error alone", () => {
    expect(refusalOf(error("other"), "Need")).toBeUndefined();
    expect(refusalOf(undefined, "Need")).toBeUndefined();
  });
});

describe("isSameDraft", () => {
  it("compares the type and the identifier", () => {
    const draft = { type: "sr", identifier: { own: "X" }, left: NOTHING_LEFT };
    expect(isSameDraft(draft, { ...draft })).toBe(true);
    expect(isSameDraft(draft, { ...draft, type: "need" })).toBe(false);
    expect(isSameDraft(draft, { ...draft, identifier: {} })).toBe(false);
    expect(isSameDraft(draft, undefined)).toBe(false);
    expect(isSameDraft(undefined, undefined)).toBe(true);
  });
});
