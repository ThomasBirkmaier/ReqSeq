import { describe, expect, it } from "vitest";
import { besideOf, moved, numbersOf } from "./order.js";
import { changedWords, goneWords } from "./words.js";

const names = { field: (f: string) => f, entry: (_: string, n: number) => `Criterion ${String(n)}` };

describe("the words of the bar", () => {
  it("name each change, and beyond four the number of the rest", () => {
    const list = { field: "Checks" };
    expect(changedWords([], names)).toBe("");
    expect(
      changedWords(
        [{ field: "Title" }, { ...list, what: "new", number: 2 }, { ...list, what: "moved" }],
        names,
      ),
    ).toBe("Title, Criterion 2 (new) and Order of checks");
    const many = [1, 2, 3, 4, 5, 6].map((number) => ({ ...list, what: "changed" as const, number }));
    expect(changedWords(many, names)).toBe("Criterion 1, Criterion 2, Criterion 3, Criterion 4 and 2 more");
  });

  it("name what goes away by its number and key in the file", () => {
    const gone = { field: "Checks", what: "gone" as const };
    expect(goneWords([{ field: "Title" }], names)).toBe("");
    expect(goneWords([{ ...gone, number: 3, key: "vr1n" }], names)).toBe(
      "Criterion 3 of the file (vr1n) goes away when you save.",
    );
    expect(
      goneWords(
        [
          { ...gone, number: 1 },
          { ...gone, number: 2, key: "aaaa" },
        ],
        names,
      ),
    ).toBe("Criterion 1 of the file and Criterion 2 of the file (aaaa) go away when you save.");
  });
});

describe("entries that went away", () => {
  const entries = [{}, { gone: "removed" }, {}, { gone: "joined" }];
  it("have no number and are passed over", () => {
    expect(numbersOf(entries)).toEqual([1, undefined, 2, undefined]);
    expect(besideOf(entries, 0, 1)).toBe(2);
    expect(besideOf(entries, 2, -1)).toBe(0);
    expect(besideOf(entries, 2, 1)).toBeUndefined();
  });
  it("an entry moves in front of another or to the end", () => {
    expect(moved(["a", "b", "c"], 0, 2)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moved(["a", "b", "c"], 0, 3)).toEqual(["b", "c", "a"]);
  });
});
