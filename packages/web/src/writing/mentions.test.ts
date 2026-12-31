import { describe, expect, it } from "vitest";
import type { Mentioned } from "./mentions.js";
import { alone, linkLabel, meaningsOf, placesOf, unlinkedWords } from "./mentions.js";

const element = (id: string): Mentioned => ({
  id,
  repository: "r",
  shortId: id,
  type: "glossary-term",
  title: id,
  foundBy: ["title"],
});
const at = (number: number, words: string, ...ids: string[]): Parameters<typeof placesOf>[0][number] => ({
  field: "texts",
  number,
  start: 0,
  end: words.length,
  words,
  elements: ids.map(element),
});

describe("placesOf", () => {
  it("marks the first place of each element, and a choice as a place of its own", () => {
    const found = placesOf(
      [at(1, "Tool", "a"), at(1, "Run", "b", "c"), at(2, "Tools", "a"), at(2, "Run", "b", "c")],
      new Map(),
    );
    expect(found.map(({ text, words, isFirst }) => [text, words, isFirst])).toEqual([
      [0, "Tool", true],
      [0, "Run", true],
      [1, "Tools", false],
      [1, "Run", false],
    ]);
  });

  it("takes a choice as made where the words name more elements than are left without a link", () => {
    const meanings = new Map([["Run", 2]]);
    expect(placesOf([at(1, "Run", "b", "c")], meanings)).toHaveLength(1);
    expect(placesOf([at(1, "Run", "c")], meanings)).toEqual([]);
    expect(placesOf([at(1, "Tool", "a")], meanings)).toHaveLength(1);
  });

  it("asks what words mean alone, and lets nobody link what gives no answer", () => {
    expect(alone("1. a_b [x]")).toBe("· 1. a\\_b \\[x\\]");
    const meanings = meaningsOf(
      ["Run", "Tool", "x"],
      [at(1, "Run", "b", "c"), at(2, "Tool", "a"), at(3, "y", "d")],
    );
    expect([...meanings]).toEqual([
      ["Run", 2],
      ["Tool", 1],
      ["x", Infinity],
    ]);
    expect(placesOf([at(1, "x", "d")], meanings)).toEqual([]);
  });

  it("leaves out what is not in the texts", () => {
    expect(placesOf([{ ...at(1, "Tool", "a"), field: "text" }], new Map())).toEqual([]);
  });
});

describe("the words of the bar", () => {
  it("name three places and count the others", () => {
    expect(unlinkedWords([])).toBe("");
    expect(unlinkedWords(["a", "b", "c"])).toBe("Not linked yet: a, b, c.");
    expect(unlinkedWords(["a", "b", "c", "d", "e"])).toBe("Not linked yet: a, b, c and 2 more.");
  });

  it("say what the button links", () => {
    expect(linkLabel(1, 1)).toBe("Link it");
    expect(linkLabel(3, 3)).toBe("Link all 3");
    expect(linkLabel(2, 3)).toBe("Link 2 of 3");
  });
});
