import { describe, expect, it } from "vitest";
import { mergeItems } from "./merge.js";
import type { FileItem, OwnItem } from "./values.js";

const file = (...keys: string[]): FileItem[] => keys.map((key) => ({ key, text: key }));
const own = (...ats: (number | undefined)[]): OwnItem[] =>
  ats.map((at) => ({ at, text: at === undefined ? "new" : undefined, isGone: false }));
/** The merged list by what each entry is: a key of the new file, or the position on the page of one it lacks. */
const shown = (before: FileItem[], mine: OwnItem[], next: FileItem[]): string[] =>
  mergeItems(before, mine, next).map(({ own: from, at }) =>
    at === undefined ? `own ${String(from)}` : (next[at]?.key ?? next[at]?.text ?? ""),
  );

describe("a list whose file changed outside", () => {
  it("is the new list where nothing was changed on the page", () => {
    expect(shown(file("a", "b", "c"), own(0, 1, 2), file("c", "x", "a"))).toEqual(["c", "x", "a"]);
  });

  it("keeps a new entry after the one it followed", () => {
    expect(shown(file("a", "b"), own(0, undefined, 1), file("x", "a", "b"))).toEqual([
      "x",
      "a",
      "own 1",
      "b",
    ]);
    expect(shown(file("a"), own(undefined, 0), file("a", "b"))).toEqual(["own 0", "a", "b"]);
  });

  it("keeps the order of the person when they moved something, and adds what the file brought", () => {
    expect(shown(file("a", "b", "c"), own(2, 0, 1), file("a", "b", "x", "c"))).toEqual(["c", "a", "b", "x"]);
  });

  it("keeps a changed entry the file has no more, and drops one nobody changed or that went away", () => {
    const [a, b, c] = own(0, 1, 2) as [OwnItem, OwnItem, OwnItem];
    const changed = [a, { ...b, text: "mine" }, { ...c, text: "mine", isGone: true }];
    expect(shown(file("a", "b", "c"), changed, file())).toEqual(["own 1"]);
  });

  it("keeps an entry the file has no more when the person changed where it applies", () => {
    const [a, b] = own(0, 1) as [OwnItem, OwnItem];
    const mine = [a, { ...b, validity: { "only-in": ["v1"] } }];
    expect(shown(file("a", "b"), mine, file("a"))).toEqual(["a", "own 1"]);
  });

  it("finds an entry without a key by its text, each once", () => {
    const plain = (...texts: string[]): FileItem[] => texts.map((text) => ({ text }));
    expect(mergeItems(plain("a", "a"), own(0, 1), plain("b", "a", "a"))).toEqual([
      { own: undefined, at: 0 },
      { own: 0, at: 1 },
      { own: 1, at: 2 },
    ]);
  });
});
