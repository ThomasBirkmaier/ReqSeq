import { describe, expect, it } from "vitest";
import type { FileValues, OwnItem, OwnValues } from "./values.js";
import { TEXT, TITLE, changesOf, itemsOf, noteId, updateFields } from "./values.js";

const FILE: FileValues = {
  texts: { [TITLE]: "Title", [TEXT]: "Text.\n", [noteId("why")]: "Because." },
  lists: {
    criteria: [
      { text: "One", key: "aaaa" },
      { text: "Two", key: "bbbb", validity: { "only-in": ["v1"] } },
      { text: "Three" },
    ],
    signs: [{ text: "Red" }, { text: "Blue" }],
  },
};
const kept = (field: string): OwnItem[] =>
  (FILE.lists[field] ?? []).map(({ key, validity }, at) => ({
    at,
    key,
    validity,
    text: undefined,
    isGone: false,
  }));
const fresh = (text: string): OwnItem => ({ at: undefined, text, isGone: false });
const own = (over: Partial<OwnValues>): OwnValues => ({
  texts: over.texts ?? {},
  lists: { criteria: kept("criteria"), signs: kept("signs"), ...over.lists },
});
const update = (over: Partial<OwnValues>) => updateFields(FILE, own(over), "criteria");

describe("what saving sends", () => {
  it("is nothing without a change, also for a text written back to what it was", () => {
    expect(update({})).toEqual({});
    expect(update({ texts: { [TITLE]: "Title" } })).toEqual({});
    expect(changesOf(FILE, own({ texts: { [TITLE]: "Title" } }))).toEqual([]);
  });

  it("is each text that changed, and an emptied note is taken out", () => {
    expect(update({ texts: { [TITLE]: "New", [TEXT]: undefined } })).toEqual({ title: "New" });
    expect(update({ texts: { [TEXT]: "", [noteId("why")]: "So." } })).toEqual({
      text: "",
      set: { why: "So." },
    });
    expect(update({ texts: { [noteId("why")]: " \n" } })).toEqual({ unset: ["why"] });
  });

  it("names only the entries whose text changed", () => {
    const [one, two, three] = kept("criteria") as [OwnItem, OwnItem, OwnItem];
    expect(update({ lists: { criteria: [one, { ...two, text: "Too" }, three] } })).toEqual({
      setItems: { criteria: { "2": "Too" } },
    });
  });

  it("is the whole list once its entries change: by key, without one with where it applies", () => {
    const [one, two, three] = kept("criteria") as [OwnItem, OwnItem, OwnItem];
    const next = { ...fresh("New"), validity: { "not-in": ["v2"] } };
    expect(update({ lists: { criteria: [two, next, one, three] } })).toEqual({
      set: {
        criteria: [
          { key: "bbbb", text: "Two" },
          { text: "New", "not-in": ["v2"] },
          { key: "aaaa", text: "One" },
          { text: "Three" },
        ],
      },
    });
    const [red, blue] = kept("signs") as [OwnItem, OwnItem];
    expect(update({ lists: { signs: [{ ...red, isGone: true }, blue] } })).toEqual({
      set: { signs: ["Blue"] },
    });
  });

  it("leaves out what is empty, and a list without entries", () => {
    expect(update({ lists: { signs: [...kept("signs"), fresh(" ")] } })).toEqual({});
    expect(update({ lists: { signs: kept("signs").map((x) => ({ ...x, text: "" })) } })).toEqual({
      unset: ["signs"],
    });
  });
});

describe("the changes the bar names", () => {
  it("number an entry as the page does, and one that goes away as the file does, with its key", () => {
    const [one, two, three] = kept("criteria") as [OwnItem, OwnItem, OwnItem];
    expect(
      changesOf(
        FILE,
        own({
          texts: { [TITLE]: "New" },
          lists: { criteria: [fresh("Zero"), { ...three, text: "3" }, one, { ...two, isGone: true }] },
        }),
      ),
    ).toEqual([
      { field: TITLE },
      { field: "criteria", what: "new", number: 1 },
      { field: "criteria", what: "changed", number: 2 },
      { field: "criteria", what: "moved" },
      { field: "criteria", what: "gone", number: 2, key: "bbbb" },
    ]);
  });
});

describe("the entries of a list as element.get gives them", () => {
  it("have a text, the key and where they apply", () => {
    expect(
      itemsOf([
        "Plain",
        {
          key: "aaaa",
          text: "One",
          "only-in": [
            { id: "v1", version: "n2:1" },
            { id: "v2", repository: "lib" },
          ],
        },
        { text: "Two", "only-in": [], "not-in": [] },
        { key: 1 },
      ]),
    ).toEqual([
      { text: "Plain" },
      { text: "One", key: "aaaa", validity: { "only-in": ["v1", { id: "v2", repository: "lib" }] } },
      { text: "Two" },
      { text: "" },
    ]);
    expect(itemsOf(undefined)).toEqual([]);
  });

  it("are one where the file holds a value that is no list, which is then written as a whole", () => {
    expect([itemsOf("Alone"), itemsOf({ key: "aaaa", text: "One" }), itemsOf("")]).toEqual([
      [{ text: "Alone" }],
      [{ text: "One", key: "aaaa" }],
      [],
    ]);
    const file: FileValues = { texts: {}, lists: { signs: [{ text: "Red" }] }, singles: ["signs"] };
    const red = { at: 0, text: "Dark red", isGone: false };
    expect(updateFields(file, { texts: {}, lists: { signs: [red] } }, "criteria")).toEqual({
      set: { signs: ["Dark red"] },
    });
  });
});
