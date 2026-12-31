import { describe, expect, it } from "vitest";
import { hashOf, parseHash } from "./router.js";
import { addElementPage, leadingBack, ownParams, startOf, wayBack } from "./way-back.js";

const LIST = "/l/type/requirement?status=draft&sort=title";
const N = hashOf("e", "N-1");

describe("the way back", () => {
  it("names the list an element was opened from", () => {
    const href = leadingBack(N, LIST);
    expect(href).toBe(`${N}?from=${encodeURIComponent(LIST)}`);
    expect(wayBack(parseHash(href))).toBe(LIST);
    expect(startOf(wayBack(parseHash(href)))).toBe(LIST);
  });

  it("keeps the list behind the element another one was opened from, however many follow", () => {
    let href = leadingBack(hashOf("e", "SR 1/2"), LIST);
    const lengths = new Set<number>();
    for (const id of ["N-1", "N-2", "N-3", "N-4"]) {
      const way = parseHash(href).hash;
      href = leadingBack(hashOf("e", id), way);
      lengths.add(href.length);
      // Back leads to the element before, which leads back to the list.
      const back = parseHash(wayBack(parseHash(href)) ?? "");
      expect(back.parts).toEqual(parseHash(way).parts);
      expect(startOf(wayBack(back))).toBe(LIST);
    }
    // Only the first one differs, whose ID before is longer.
    expect(lengths.size).toBe(2);
  });

  it("keeps the parameters of the page before", () => {
    addElementPage("graph");
    const way = parseHash(leadingBack("#/graph/SR-1?superseded=hide", LIST)).hash;
    const back = parseHash(wayBack(parseHash(leadingBack(N, way))) ?? "");
    expect(back.parts).toEqual(["graph", "SR-1"]);
    expect(ownParams(back)).toEqual({ superseded: "hide" });
    expect(wayBack(back)).toBe(LIST);
  });

  it("begins at an element that was opened without a list", () => {
    const first = parseHash(leadingBack(N, "/e/SR-1")).hash;
    expect(first).toBe("/e/N-1?from=%2Fe%2FSR-1");
    const second = parseHash(leadingBack(hashOf("e", "SR-2"), first)).hash;
    expect(second).toBe("/e/SR-2?from=%2Fe%2FN-1&list=%2Fe%2FSR-1");
    expect(wayBack(parseHash(second))).toBe(first);
    expect(startOf(first)).toBe("/e/SR-1");
    expect(startOf(null)).toBeNull();
  });

  it("adds to the parameters of a link, and nothing without a way", () => {
    expect(leadingBack("#/new?type=need", "/l/all")).toBe("#/new?type=need&from=%2Fl%2Fall");
    expect(leadingBack(N, null)).toBe(N);
    expect(wayBack(parseHash(N))).toBeNull();
  });
});
