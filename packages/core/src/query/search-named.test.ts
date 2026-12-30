// Elements a query names (SR-068 AK6, AK7, `search-names.ts`): by a whole title, synonym or translation,
// also with letters appended, and by the start or the number of an identifier; on fixtures/SR-220/designations
// (German titles, English terms, identifiers `REQ-3`) with elements of each test added.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../catalog.js";
import { invoke } from "../runtime/invoke.js";
import { Workspace } from "../runtime/workspace.js";
import type { SearchElementsOptions, SearchIndex } from "./search-index.js";
import { rankedHits, searchElements } from "./search-index.js";
import { searchIndex } from "./search-state.js";

type Output = CommandOutput<"element.search">;
type Files = Readonly<Record<string, string>>;

const ID = "22022000-0000-4000-8000-0000000000";
const METAMODEL = "metamodel/model.yaml";

const open = async (
  files: Files,
  fixture: string | undefined = "SR-220/designations",
): Promise<Workspace> => {
  const made = await createFixtureWorkspace({ ...(fixture === "" ? {} : { fixture }), files });
  onTestFinished(() => made.cleanup());
  const workspace = new Workspace(fixture === "" ? made.path("system") : made.root);
  onTestFinished(() => workspace.close());
  return workspace;
};

/** The fixture's metamodel with each `from` replaced by its `to`, every time it stands there. */
const metamodelWith = async (...changes: readonly (readonly [string, string])[]): Promise<string> => {
  const file = path.join(import.meta.dirname, "../../../../fixtures/SR-220/designations", METAMODEL);
  return changes.reduce(
    (text, [from, to]) => {
      expect(text).toContain(from);
      return text.replaceAll(from, to);
    },
    await fs.readFile(file, "utf8"),
  );
};

/** An element file of `type` with the frontmatter lines `lines` and the text `text`. */
const element = (type: string, tail: string, lines: readonly string[], text = ""): string =>
  ["---", `id: ${ID}${tail}`, `type: ${type}`, ...lines, "---", "", text, ""].join("\n");

/** Files of glossary terms: per UUID tail their lines, approved unless a line gives a status. */
const terms = (all: Readonly<Record<string, readonly string[]>>): Files =>
  Object.fromEntries(
    Object.entries(all).map(([tail, lines]) => [
      `terms/GT-0000000000${tail}.md`,
      element("glossary-term", tail, [
        ...(lines.some((line) => line.startsWith("status:")) ? [] : ["status: approved"]),
        ...lines,
      ]),
    ]),
  );

/** Files of draft system requirements: per UUID tail their lines and text. */
const requirements = (all: Readonly<Record<string, readonly [readonly string[], string?]>>): Files =>
  Object.fromEntries(
    Object.entries(all).map(([tail, [lines, text]]) => [
      `requirements/SR-0000000000${tail}.md`,
      element("system-requirement", tail, ["status: draft", ...lines], text),
    ]),
  );

/** The ranked hits of `query`: `tail id` for an ID match, `tail rank` for a named one (`NameMatch.rank`), else `tail`. */
const ranked = (index: SearchIndex, query: string, options: SearchElementsOptions = {}): string[] =>
  rankedHits(index, query, options).map(({ element: { id }, ids, named: match }) =>
    [id.slice(-2), ...(ids > 0 ? ["id"] : match === undefined ? [] : [String(match.rank)])].join(" "),
  );

/** Only the named hits of `ranked`. */
const named = (index: SearchIndex, query: string, options: SearchElementsOptions = {}): string[] =>
  ranked(index, query, options).filter((hit) => / \d$/u.test(hit));

const search = async (
  workspace: Workspace,
  query: string,
  more: Record<string, unknown> = {},
): Promise<Output> => (await invoke("element.search", { query, ...more }, { workspace })) as Output;

const hitOf = (out: Output, tail: string): Output["hits"][number] | undefined =>
  out.hits.find((hit) => hit.id === `${ID}${tail}`);

const listed = async (workspace: Workspace, input: Record<string, unknown>): Promise<string[]> =>
  ((await invoke("element.list", input, { workspace })) as CommandOutput<"element.list">).elements
    ?.map((one) => one.id.slice(-2))
    .sort() ?? [];

describe("an element named by its designation (SR-068 AK6)", () => {
  it("[SR-068/AK-pj35] puts the title before a synonym or translation, both before the same with letters appended, and all before better scored hits", async () => {
    const index = await searchIndex(
      await open({
        ...terms({
          a1: ["title: Kurzes", "english-term: Bericht"],
          a2: ["title: Bericht"],
          a3: ["title: Langes", "synonyms: [Anderes, Berichts]"],
          a4: ["title: Berichts"],
        }),
        ...requirements({ b1: [["title: Berichts und Berichts", "notes: Berichts"], "Berichts, Berichts."] }),
      }),
    );
    expect(ranked(index, "Berichts")).toEqual(["a4 2", "a3 3", "a2 4", "a1 5", "b1"]);
    const scores = new Map(rankedHits(index, "Berichts").map((h) => [h.element.id.slice(-2), h.score]));
    expect(scores.get("b1")).toBeGreaterThan(Number(scores.get("a2")));
    // A page is the start of the whole list.
    const first = searchElements(index, "Berichts", { limit: 2 }).hits.map((h) => h.element.id.slice(-2));
    expect(first).toEqual(["a4", "a3"]);
    // An element with several matching designations is one hit, by the best of them.
    const several = await searchIndex(
      await open(
        terms({
          a1: ["title: Bericht", "synonyms: [Berichts]"],
          a2: ["title: Berichts", "synonyms: [Bericht]"],
        }),
      ),
    );
    expect(ranked(several, "Berichts")).toEqual(["a2 2", "a1 3"]);
    // Any case, and inside a query with quotes no name.
    expect(named(index, "BERICHTS")).toEqual(["a4 2", "a3 3", "a2 4", "a1 5"]);
    expect(named(index, '"Berichts"')).toEqual([]);
    expect(named(index, 'Berichts"')).toEqual([]);
  });

  it("[SR-068/AK-pj35] compares whole designations word by word, with up to two letters appended to each word of the query", async () => {
    const index = await searchIndex(
      await open(
        terms({
          a1: ["title: Tag"],
          a2: ["title: Ist-Wert"],
          a3: ["title: Was ist neu?"],
          a4: ["title: Element zu Element"],
          a5: ["title: Tag der Woche"],
          a6: ["title: (Ampel)", "synonyms: ['--', 'Rot, Gelb']"],
        }),
      ),
    );
    expect(named(index, "Tags")).toEqual(["a1 4"]);
    expect(named(index, "Tages")).toEqual(["a1 4"]);
    expect(named(index, "Tagesx")).toEqual([]);
    // Letters only, only appended, and never the whole word.
    expect(named(index, "Tag1")).toEqual([]);
    expect(named(index, "Ta")).toEqual([]);
    expect(named(index, "x")).toEqual([]);
    expect(named(index, "ist wert")).toEqual(["a2 2"]);
    expect(named(index, "Ist-Werts")).toEqual(["a2 4"]);
    // The words together are the designation: not one of them, not in another order.
    expect(named(index, "Wert")).toEqual([]);
    expect(named(index, "Wert Ist")).toEqual([]);
    expect(named(index, "Tages der Wochen")).toEqual(["a5 4"]);
    // Punctuation at an end, a repeated word, a synonym of two words, one without a word.
    expect(named(index, "was ist neu")).toEqual(["a3 2"]);
    expect(named(index, "Ampel")).toEqual(["a6 2"]);
    expect(named(index, "Element zu Element")).toEqual(["a4 2"]);
    expect(named(index, "rot gelbes")).toEqual(["a6 5"]);
    expect(named(index, "--")).toEqual([]);
  });

  it("[SR-068/AK-pj35] leaves out an element with an invalid status, and counts the title without the meanings of other designations", async () => {
    const files = terms({
      a1: ["title: Tag", "status: obsolete"],
      a2: ["title: Datum", "synonyms: [Tag]"],
      a3: ["title: Tag"],
    });
    expect(named(await searchIndex(await open(files)), "Tages")).toEqual(["a3 4", "a2 5"]);
    const plain = await metamodelWith(["meaning: synonyms }", "}"], [", meaning: translation }", " }"]);
    const workspace = await open({ ...files, [METAMODEL]: plain });
    expect(named(await searchIndex(workspace), "Tages")).toEqual(["a3 4"]);
  });

  it("[SR-068/AK-pj35] finds a designation only in a chosen field (SR-216)", async () => {
    const index = await searchIndex(
      await open(terms({ a1: ["title: Tag"], a2: ["title: Datum", "synonyms: [Tag]", "english-term: Day"] })),
    );
    expect(ranked(index, "Tages", { fields: ["title"] })).toEqual(["a1 4"]);
    expect(ranked(index, "Tages", { fields: ["properties"] })).toEqual(["a2 5"]);
    expect(ranked(index, "Tages", { propertyKeys: ["synonyms"] })).toEqual(["a2 5"]);
    expect(ranked(index, "Tages", { propertyKeys: ["english-term"] })).toEqual([]);
    expect(ranked(index, "Tages", { fields: ["text", "id"] })).toEqual([]);
  });

  it("[SR-068/AK-pj35] finds a synonym whose property has the name of a fixed field", async () => {
    const model = await metamodelWith(
      ["synonyms, english-term", "text, english-term"],
      ["key: synonyms", "key: text"],
    );
    const files = { ...terms({ a1: ["title: Datum", "text: [Tag]"] }), [METAMODEL]: model };
    expect(ranked(await searchIndex(await open(files)), "Tages")).toEqual(["a1 5"]);
  });

  it("[SR-068/AK-pj35] shows where the designation stands: marked whole in the title, or in the snippet of its property (SR-174)", async () => {
    const workspace = await open(
      terms({
        a1: ["title: Tag"],
        a2: ["title: Datum", "synonyms: [Zeit, Tag]"],
        a3: ["title: Tag der Woche", "synonyms: [Tag]"],
      }),
    );
    const one = await search(workspace, "Tages");
    expect(hitOf(one, "a1")).toMatchObject({
      fields: ["title"],
      terms: ["tag"],
      titleMarks: [{ start: 0, end: 3 }],
    });
    expect(hitOf(one, "a1")?.snippet).toBeUndefined();
    expect(hitOf(one, "a1")?.score).toBeGreaterThan(0);
    expect(hitOf(one, "a2")).toMatchObject({
      fields: ["properties"],
      terms: ["tag"],
      snippet: { property: "synonyms", text: "Tag", marks: [{ start: 0, end: 3 }] },
    });
    // Several words are one mark, as another designation is (SR-220 AK3).
    const more = hitOf(await search(workspace, "Tages der Wochen"), "a3");
    expect(more).toMatchObject({ fields: ["title"], terms: [], titleMarks: [{ start: 0, end: 13 }] });
    // Without letters appended the words themselves are found, each marked.
    const exact = hitOf(await search(workspace, "Tag der Woche"), "a3");
    expect(exact?.titleMarks).toHaveLength(3);
  });

  it("[SR-068/AK-pj35] stays behind the ID matches of a query", async () => {
    const files = {
      ...terms({ a1: ["title: Paket REQ-3"] }),
      ...requirements({ b1: [["title: Paket REQ-3x"]] }),
    };
    // c3 holds the identifier REQ-3 and, through "Package", the word "Paket".
    expect(ranked(await searchIndex(await open(files)), "Paket REQ-3").slice(0, 2)).toEqual([
      "c3 id",
      "a1 2",
    ]);
  });
});

describe("an element named by the start or number of its identifier (SR-068 AK7)", () => {
  const NUMBERED = requirements({
    b1: [["title: Eins", "identifier: SR-2510"]],
    b2: [["title: Zwei", "identifier: SR-251"]],
    b3: [["title: Drei", "identifier: SR-25"]],
    b4: [["title: Vier", "identifier: SR-125"]],
    b5: [["title: SR-25"]],
    b6: [["title: Sechs"], "Siehe SR-25 und SR-251."],
  });

  it("[SR-068/AK-mw1w] finds identifiers the query begins, in any case, after the ID match and before all others, by number", async () => {
    const index = await searchIndex(await open(NUMBERED));
    for (const query of ["SR-25", "sr-25", " SR-25 "]) {
      expect(ranked(index, query)).toEqual(["b3 id", "b2 1", "b1 1", "b5 2", "b6"]);
    }
    // Without a digit, with white space inside or in quotes it begins none.
    for (const query of ["SR-", "SR 25", '"SR-25"', '"SR-25']) {
      expect(named(index, query).filter((hit) => hit.endsWith(" 1"))).toEqual([]);
    }
  });

  it("[SR-068/AK-mw1w] finds the identifier whose digits at the end are the number typed", async () => {
    const index = await searchIndex(
      await open(
        requirements({
          b1: [["title: Eins", "identifier: SR-8"]],
          b2: [["title: Zwei", "identifier: SR-008"]],
          b3: [["title: Drei", "identifier: N-08"]],
          b4: [["title: Vier", "identifier: SR-18"]],
          b5: [["title: Sechs", "identifier: SR-108"]],
          b6: [["title: Sieben", "identifier: 8a"]],
          b7: [["title: Acht", "identifier: App"]],
          b8: [["title: Neun", "identifier: SR-000"]],
          b9: [["title: Zehn", "identifier: '012'"]],
          c1: [["title: Elf", "identifier: SR-08"]],
        }),
      ),
    );
    // `8a` begins with it; equal numbers by the text of the identifier (SR-075 AK1).
    expect(ranked(index, "8")).toEqual(["b6 1", "b3 1", "b2 1", "c1 1", "b1 1"]);
    expect(ranked(index, "008")).toEqual(["b3 1", "b2 1", "c1 1", "b1 1"]);
    expect(named(index, "0")).toEqual(["b9 1", "b8 1"]);
    expect(named(index, "000")).toEqual(["b8 1"]);
    expect(named(index, "12")).toEqual(["b9 1"]);
    expect(named(index, "9")).toEqual([]);
  });

  it("[SR-068/AK-mw1w] orders identifiers without regard to their Unicode form (SR-075 AK1), one identifier in both forms by the workspace", async () => {
    const index = await searchIndex(
      await open(
        requirements({
          b1: [["title: Eins", "identifier: \u00e4-8"]],
          b2: [["title: Zwei", "identifier: \u00e1-8"]],
          b3: [["title: Drei", "identifier: a\u0308-8"]],
        }),
      ),
    );
    expect(ranked(index, "8")).toEqual(["b2 1", "b1 1", "b3 1"]);
  });

  it("[SR-068/AK-mw1w] counts an element with an invalid status, orders by the number, and has no hit without the meaning identifier", async () => {
    const files = {
      ...requirements({
        b1: [["title: Eins", "identifier: SR-10"]],
        b2: [["title: Zwei", "identifier: SR-9"]],
      }),
      "requirements/SR-0000000000b3.md": element("system-requirement", "b3", [
        "status: obsolete",
        "title: Drei",
        "identifier: SR-11",
      ]),
      "requirements/SR-0000000000b4.md": element("system-requirement", "b4", [
        "status: draft",
        "title: Vier",
        "identifier: SR-100",
      ]),
    };
    expect(named(await searchIndex(await open(files)), "SR-1")).toEqual(["b1 1", "b3 1", "b4 1"]);
    expect(ranked(await searchIndex(await open(files)), "011")).toEqual(["b3 1"]);
    const plain = await metamodelWith([", meaning: identifier }", " }"]);
    expect(named(await searchIndex(await open({ ...files, [METAMODEL]: plain })), "SR-1")).toEqual([]);
  });

  it("[SR-068/AK-mw1w] is a match in an ID: only when the IDs are searched, without a snippet", async () => {
    const workspace = await open(NUMBERED);
    const index = await searchIndex(workspace);
    expect(ranked(index, "SR-25", { fields: ["id"] })).toEqual(["b3 id", "b2 1", "b1 1"]);
    expect(named(index, "SR-25", { fields: ["title", "text", "properties"] })).toEqual(["b5 2"]);
    expect(named(index, "SR-25", { propertyKeys: ["identifier"] })).toEqual([]);
    const only = hitOf(await search(workspace, "0251"), "b2");
    expect(only).toMatchObject({ fields: ["id"], terms: [], score: 0 });
    expect(only?.snippet).toBeUndefined();
    expect(only?.titleMarks).toBeUndefined();
    // Its words found in the identifier too give no snippet either (SR-216 AK5).
    const both = hitOf(await search(workspace, "SR-25"), "b2");
    expect(both?.fields).toEqual(["properties", "id"]);
    expect(both?.snippet).toBeUndefined();
  });

  it("[SR-068/AK-mw1w] finds them in every repository in one order, and only within the selection", async () => {
    const numbered = (tail: string, identifier: string): string =>
      element("system-requirement", tail, [
        "status: draft",
        `title: Nummer ${tail}`,
        `identifier: ${identifier}`,
      ]);
    const workspace = await open(
      {
        "system/reqseq-workspace.yaml": [
          "reqseq-workspace: 1",
          "name: Two",
          "repositories:",
          "  - { name: system, url: git@example.com:system.git, main: true }",
          "  - { name: platform, url: git@example.com:platform.git, path: ../platform }",
          "metamodel: { repository: system, path: metamodel }",
          "",
        ].join("\n"),
        [`system/${METAMODEL}`]: await metamodelWith(),
        "system/requirements/SR-0000000000b1.md": numbered("b1", "SR-080"),
        "system/requirements/SR-0000000000b2.md": numbered("b2", "SR-8"),
        "platform/requirements/SR-0000000000b3.md": numbered("b3", "N-8"),
        "platform/requirements/SR-0000000000b4.md": numbered("b4", "SR-8"),
      },
      "",
    );
    const index = await searchIndex(workspace);
    // One identifier twice: store order. "08" begins a word of SR-080, but not its identifier.
    expect(ranked(index, "08")).toEqual(["b3 1", "b2 1", "b4 1", "b1"]);
    const within = index.store.elements.filter((one) => one.repository === "platform");
    expect(ranked(index, "08", { within })).toEqual(["b3 1", "b4 1"]);
    expect(
      searchElements(index, "08", { offset: 1, limit: 1 }).hits.map((h) => h.element.id.slice(-2)),
    ).toEqual(["b2"]);
  });
});

describe("named elements in the groups and filters of the search", () => {
  it("[SR-068/AK-mw1w] counts a named element as found itself: before a hit of every word, though its words stand only in a type or status name or in another designation (SR-068 AK5, SR-220 AK2)", async () => {
    // "Tages" begins the type name of the terms, and is a synonym of "Kalender", which b2 holds.
    const late = await searchIndex(
      await open({
        ...terms({ a1: ["title: Tag"], a2: ["title: Woche"] }),
        ...requirements({ b1: [["title: Eins"], "Des Tages."] }),
        [METAMODEL]: await metamodelWith(["name: Glossary Term", "name: Tagesordnung"]),
      }),
    );
    const flagged = rankedHits(late, "Tages").map((h) => `${h.element.id.slice(-2)}${h.late ? " late" : ""}`);
    expect(flagged.slice(0, 3)).toEqual(["a1", "b1", "a2 late"]);
    const other = await searchIndex(
      await open({
        ...terms({ a1: ["title: Kalender", "synonyms: [Tages]"] }),
        ...requirements({ b1: [["title: Eins"], "Des Tages."], b2: [["title: Tag"], "Im Kalender."] }),
      }),
    );
    expect(ranked(other, "Tages")).toEqual(["a1 3", "b2 4", "b1"]);
    expect(rankedHits(other, "Tages").map((hit) => hit.other)).toEqual([false, false, false]);
    // A digit: "8" stands in the status name of every draft.
    const digit = await searchIndex(
      await open({
        ...requirements({ b1: [["title: Eins"], "Es sind 8."], b2: [["title: Zwei", "identifier: SR-008"]] }),
        [METAMODEL]: await metamodelWith(["name: Draft,", "name: Draft 8,"]),
      }),
    );
    expect(ranked(digit, "8").slice(0, 2)).toEqual(["b2 1", "b1"]);
  });

  it("[SR-216/AK-wf2k] finds a named element only in the chosen fields, and every other word rule stays", async () => {
    const workspace = await open({
      ...terms({ a1: ["title: Tag"] }),
      ...requirements({ b1: [["title: Eins", "identifier: SR-250"]] }),
    });
    const tails = async (query: string, fields: readonly string[]): Promise<string[]> =>
      (await search(workspace, query, { fields })).hits.map((hit) => hit.id.slice(-2));
    expect(await tails("Tages", ["title"])).toEqual(["a1"]);
    expect(await tails("Tages", ["text", "properties", "id"])).toEqual([]);
    expect(await tails("SR-25", ["id"])).toEqual(["b1"]);
    expect(await tails("SR-25", ["title", "text"])).toEqual([]);
  });

  const FILTERED = {
    ...terms({ a1: ["title: Tag"] }),
    ...requirements({ b1: [["title: Eins", "identifier: SR-008"]], b2: [["title: Zwei"], "Es sind 8."] }),
  };

  it("[SR-220/AK-dt3r] selects named elements with the condition text, in a filter, a saved filter and a perspective, as the search finds them", async () => {
    const workspace = await open(FILTERED);
    for (const [text, tails] of [
      ["Tages", ["a1"]],
      ["8", ["b1", "b2"]],
    ] as const) {
      expect((await search(workspace, text)).hits.map((hit) => hit.id.slice(-2)).sort()).toEqual(tails);
      expect(await listed(workspace, { selection: { where: { text } } })).toEqual(tails);
      await invoke("filter.save", { name: `f ${text}`, where: { text } }, { workspace });
      expect(await listed(workspace, { selection: { filter: `f ${text}` } })).toEqual(tails);
      await invoke("perspective.save", { name: `p ${text}`, where: { text } }, { workspace });
      expect(await listed(workspace, { perspective: `p ${text}` })).toEqual(tails);
      const facets = await invoke("element.facets", { search: { query: text } }, { workspace });
      expect((facets as CommandOutput<"element.facets">).total).toBe(tails.length);
    }
  });

  it("[SR-124/AK-mch4] narrows a list by a named element as the search finds it", async () => {
    const workspace = await open(FILTERED);
    const within = (type: string, text: string): Promise<string[]> =>
      listed(workspace, { selection: { where: { all: [{ type: [type] }, { text }] } } });
    expect(await within("glossary-term", "Tages")).toEqual(["a1"]);
    expect(await within("system-requirement", "Tages")).toEqual([]);
    expect(await within("system-requirement", "SR-00")).toEqual(["b1"]);
  });
});
