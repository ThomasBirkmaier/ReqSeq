import { describe, expect, it } from "vitest";
import { comparedItems, inWords, readable } from "./compare.js";
import type { OwnItem } from "./values.js";

const own = (at: number | undefined, text?: string, isGone = false): OwnItem => ({ at, text, isGone });

describe("the entries side by side", () => {
  const file = [{ text: "one" }, { text: "two" }, { text: "three" }];
  it("have the numbers of the page, and those that go away none", () => {
    const items = [own(0), own(undefined, "new"), own(undefined, " "), own(1, undefined, true), own(2, "3")];
    expect(comparedItems(file, items, false)).toEqual([
      { number: 1, was: undefined, at: 0, before: "one", after: "one" },
      { number: 2, was: undefined, at: undefined, before: undefined, after: "new" },
      { number: undefined, was: undefined, at: 1, before: "two", after: undefined },
      { number: 3, was: undefined, at: 2, before: "three", after: "3" },
    ]);
  });
  it("name the old number only when something was moved", () => {
    expect(comparedItems(file, [own(1), own(0), own(2)], true).map(({ was }) => was)).toEqual([
      2,
      1,
      undefined,
    ]);
  });
});

describe("references in the difference", () => {
  const name = (target: string): string =>
    ({ "reqseq:a?version=1": "A-1", "reqseq:b": "B-1" })[target] ?? target;
  it("show as their words where both texts have them, else with their target", () => {
    expect(
      readable(
        "The [tool](reqseq:a?version=1) is",
        "The [tool](reqseq:a?version=1) shows [it](reqseq:b)",
        name,
      ),
    ).toEqual(["The tool is", "The tool shows [it](B-1)"]);
    expect(readable("a [tool](reqseq:b)", "a [machine](reqseq:b)", name)).toEqual([
      "a [tool](B-1)",
      "a [machine](B-1)",
    ]);
    expect(inWords("The [tool](reqseq:b), [here](https://x.y)")).toBe("The tool, [here](https://x.y)");
  });
  it("stay as they are where only their version differs", () => {
    const texts = ["[x](reqseq:a?version=1)", "[x](reqseq:a?version=2)"] as const;
    expect(readable(...texts, () => "A-1")).toEqual(texts);
  });
});
