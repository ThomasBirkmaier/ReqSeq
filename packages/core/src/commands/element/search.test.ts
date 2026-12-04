// element.search (SR-068) on fixtures/SR-069/filter (see list.test.ts for its elements) and on
// fixtures/enabler-305/identifiers (spec IDs in the property spec-id, meaning identifier, ThomasBirkmaier/ReqSeq-archive#305):
// - SR b1 "Measure wind speed" (approved, topic Wind), b2 "Measure every second" (draft, valid for
//   V1 Coastal), b3 "Survive icing" (valid for V2 Mountain), b4 "Show a dial" (obsolete, unknown
//   property owner: Dana), b5 "Send data to the cloud" (source: Supplier A); SWR f1, f2; needs N1
//   "See the wind", N2 "Warn of storms".
// The search index itself (words, fuzzy and prefix, IDs, carries) is tested in
// query/search-index.test.ts; here the command: selection, fields, page and output.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureOptions } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { warmSearchIndex } from "../../query/search-state.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { readFirst } from "../../runtime/read-first.test-helper.js";
import type { FullList } from "../list.test-helper.js";

type Output = CommandOutput<"element.search">;

const P = "69069069-0000-4000-8000-0000000000";
const [N1, N2, B1, B2, B3, B4, B5, F1, F2] = ["a1", "a2", "b1", "b2", "b3", "b4", "b5", "f1", "f2"].map(
  (tail) => `${P}${tail}`,
) as [string, string, string, string, string, string, string, string, string];

const FILTER: FixtureOptions = { fixture: "SR-069/filter" };
const IDENTIFIERS: FixtureOptions = { fixture: "enabler-305/identifiers" };
const SR036 = "30500000-0000-4000-8000-0000000b0036";
const SR037 = "30500000-0000-4000-8000-0000000b0037";
const CLASH = "30500000-0000-4000-8000-0000000c0048";

const open = async (options: FixtureOptions = FILTER): Promise<Workspace> => {
  const fixture = await createFixtureWorkspace(options);
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return workspace;
};

const search = async (workspace: Workspace, input: Record<string, unknown>): Promise<Output> =>
  (await invoke("element.search", input, { workspace })) as Output;

/** The UUIDs of the hits of `query`, best first. */
const hits = async (
  workspace: Workspace,
  query: string,
  extra: Record<string, unknown> = {},
): Promise<string[]> => (await search(workspace, { query, ...extra, limit: 500 })).hits.map((hit) => hit.id);

describe("element.search (SR-068)", () => {
  it("[SR-068/AK-fxhq] finds an element by a word that occurs only in one of its properties", async () => {
    const ws = await open();
    // `source` of b5, the unknown property `owner` of b4 (SR-016), a choice by its name.
    const supplier = await search(ws, { query: "supplier" });
    expect(supplier).toEqual({
      answer: "Found 1 hit for the query supplier.",
      hits: [
        {
          id: B5,
          repository: "system",
          shortId: "SR-0000b5",
          type: "system-requirement",
          status: "approved",
          title: "Send data to the cloud",
          score: expect.any(Number) as number,
          fields: ["properties"],
          terms: ["supplier"],
          // SR-174: where it was found.
          snippet: {
            field: "properties",
            property: "source",
            propertyName: "Source",
            text: "Supplier A",
            marks: [{ start: 0, end: 8 }],
          },
        },
      ],
      total: 1,
      incomplete: false,
    });
    // "data" in the title of b5 is one edit from "dana" (AK2), with a lower score.
    expect(await hits(ws, "Dana")).toEqual([B4, B5]);
    expect(await hits(ws, "interface")).toEqual([B5]);
    // Type and status are found by their names too (ThomasBirkmaier/ReqSeq-archive#80).
    expect(await hits(ws, "obsolete")).toEqual([B4]);
    expect(await hits(ws, "Software Requirement")).toEqual([F1, F2]);
  });

  it("finds no element by the value of its status version (SR-175, ADR-0004)", async () => {
    const hex = "5e5e5e5e5e5e5e5e";
    const ws = await open({
      ...FILTER,
      files: {
        "requirements/SR-0000000000c1.md": `---\nid: ${P}c1\ntype: system-requirement\nstatus: approved\ntitle: Recorded\nstatus-version: n2:${hex}\n---\n`,
        "requirements/SR-0000000000c2.md": `---\nid: ${P}c2\ntype: system-requirement\nstatus: approved\ntitle: Noted\nnote: n2:${hex}\n---\n`,
      },
    });
    // The same value in an unknown property is found (SR-016), not the status version.
    expect(await hits(ws, hex)).toEqual([`${P}c2`]);
    expect(await hits(ws, `n2:${hex}`)).toEqual([`${P}c2`]);
  });

  it("[SR-068/AK-fxhq] finds an element by its short ID only, in any case, also by a longer tail", async () => {
    const ws = await open();
    const out = await search(ws, { query: "sr-0000B3" });
    expect(out.hits.map((hit) => [hit.id, hit.shortId, hit.fields, hit.terms, hit.score])).toEqual([
      [B3, "SR-0000b3", ["id"], [], 0],
    ]);
    expect(await hits(ws, "SR-0000000000b3")).toEqual([B3]);
    expect(await hits(ws, "N-0000a2")).toEqual([N2]);
  });

  it("[SR-068/AK-fxhq] finds an element by its identifier only (a spec ID, ThomasBirkmaier/ReqSeq-archive#305), first, in any case", async () => {
    const ws = await open(IDENTIFIERS);
    const out = await search(ws, { query: "sr-036" });
    expect(out.hits.map((hit) => [hit.id, hit.shortId, hit.identifier, hit.fields])).toEqual([
      [SR036, "SR-0b0036", "SR-036", ["properties", "id"]],
    ]);
    // Its words are words of a property too: an ID match comes first.
    expect(await hits(ws, "SR-036 SR-037")).toEqual([]);
    expect(await hits(ws, "037")).toEqual([SR037]);
  });

  it("[SR-068/AK-fxhq] finds every element with an identifier: types may share one (ThomasBirkmaier/ReqSeq-archive#305)", async () => {
    const ws = await open({
      ...IDENTIFIERS,
      files: {
        "decisions/D-0000000c0036.md":
          "---\nid: 30500000-0000-4000-8000-0000000c0036\ntype: decision\nstatus: draft\ntitle: Shared\nspec-id: SR-036\n---\n",
        // Without an identifier: no ID match.
        "decisions/D-0000000c0049.md":
          "---\nid: 30500000-0000-4000-8000-0000000c0049\ntype: decision\nstatus: draft\ntitle: No spec ID for SR-036\n---\n",
      },
    });
    const out = await search(ws, { query: "SR-036" });
    expect(out.hits.map((hit) => [hit.shortId, hit.fields])).toEqual([
      ["D-0c0036", ["properties", "id"]],
      ["SR-0b0036", ["properties", "id"]],
      // Its words in a title: found as words, after the ID matches.
      ["D-0c0049", ["title"]],
    ]);
  });

  it("[SR-068/AK-fxhq] finds both the element with a short ID and the one with it as identifier (ThomasBirkmaier/ReqSeq-archive#305)", async () => {
    const ws = await open({
      ...IDENTIFIERS,
      files: {
        "decisions/D-0000000c0048.md":
          "---\nid: 30500000-0000-4000-8000-0000000c0048\ntype: decision\nstatus: draft\ntitle: Clash\nspec-id: SR-0b0037\n---\n",
      },
    });
    const out = await search(ws, { query: "SR-0B0037" });
    expect(out.hits.map((hit) => [hit.id, hit.fields])).toEqual([
      [CLASH, ["properties", "id"]],
      [SR037, ["id"]],
    ]);
  });

  it("[SR-068/AK-jxr3] finds the elements despite a typo or another case", async () => {
    const ws = await open();
    // One edit in a word of 4 to 7 letters, two from 8 (ADR-0008).
    expect(await hits(ws, "Mesure")).toEqual([B1, B2]);
    expect(await hits(ws, "SUPLIER")).toEqual([B5]);
    expect(await hits(ws, "dAnA")).toEqual([B4, B5]);
    expect(await hits(ws, "survve ICNG")).toEqual([B3]);
    // In any case the same hits, scores and order.
    expect(await search(ws, { query: "WIND" })).toEqual({
      ...(await search(ws, { query: "wind" })),
      answer: "Found 2 hits for the query WIND.",
    });
    expect(await hits(ws, "wind")).toEqual([B1, N1]);
  });

  it("[SR-068/AK-bvx3] searches only within an active view", async () => {
    const ws = await open();
    // b2 is valid for V1 only; b1 has no validity and applies everywhere (SR-040).
    expect(await hits(ws, "measure", { selection: { view: "VAR-0000c1" } })).toEqual([B1, B2]);
    expect(await hits(ws, "measure", { selection: { view: "VAR-0000c2" } })).toEqual([B1]);
    expect(await hits(ws, "measure", { selection: { view: "core" } })).toEqual([B1]);
    // Also an ID outside the view is no hit; N1, whose text names it, is in the view.
    expect(await hits(ws, "SR-0000b2")).toEqual([B2, N1]);
    expect(await hits(ws, "SR-0000b2", { selection: { view: "VAR-0000c2" } })).toEqual([N1]);
  });

  it("[SR-068/AK-bvx3] searches only within an active filter, package or list of elements", async () => {
    const ws = await open();
    expect(await hits(ws, "measure", { selection: { where: { status: ["draft"] } } })).toEqual([B2]);
    expect(await hits(ws, "measure", { selection: { package: "PKG-0000d2" } })).toEqual([B2]);
    expect(await hits(ws, "measure", { selection: { ids: ["SR-0000b2", "N-0000a1"] } })).toEqual([B2]);
    const filtered = await search(ws, { query: "wind", selection: { where: { type: ["need"] } } });
    expect([filtered.hits.map((hit) => hit.id), filtered.total]).toEqual([[N1], 1]);
    // A view and a filter at once: both hold.
    expect(
      await hits(ws, "measure", { selection: { view: "VAR-0000c2", where: { status: ["draft"] } } }),
    ).toEqual([]);
  });

  it("[SR-068/AK-bvx3] the condition text selects in element.list what element.search finds", async () => {
    const ws = await open();
    const listed = async (where: unknown): Promise<string[]> => {
      const out = (await invoke("element.list", { selection: { where } }, { workspace: ws })) as FullList;
      return out.elements.map((element) => element.id);
    };
    // In workspace order, as every list.
    expect(await listed({ text: "Mesure" })).toEqual([B1, B2]);
    expect(await listed({ text: "Mesure" })).toEqual((await hits(ws, "Mesure")).sort());
    expect(await listed({ all: [{ text: "wind" }, { not: { type: ["need"] } }] })).toEqual([B1]);
    expect(await listed({ any: [{ text: "sr-0000b4" }, { text: "storms" }] })).toEqual([N2, B4]);
    // Whose parent mentions the wind: children of b1 and of N1.
    expect(
      await listed({
        relation: { meaning: "derivation", direction: "up", to: { text: "wind" } },
        exists: true,
      }),
    ).toEqual([B1, B2, B3, F1]);
    // A query without a word matches nothing.
    expect(await listed({ text: " " })).toEqual([]);
    expect(await listed({ not: { text: "" } })).toHaveLength(14);
  });

  it("[SR-068/AK-bvx3] searches only within a saved filter, by name, with its view and its own text condition (SR-070)", async () => {
    const ws = await open({
      ...FILTER,
      files: {
        "filters/drafts.yaml": "reqseq-filter: 1\nname: Drafts\nwhere: { status: [draft] }\n",
        "filters/mountain.yaml": "reqseq-filter: 1\nname: Mountain\nview: VAR-0000c2\nwhere: { all: [] }\n",
        "filters/windy.yaml": "reqseq-filter: 1\nname: Windy\nwhere: { text: wind }\n",
      },
    });
    expect(await hits(ws, "measure", { selection: { filter: "drafts" } })).toEqual([B2]);
    expect(await hits(ws, "measure", { selection: { filter: "Mountain" } })).toEqual([B1]);
    // A filter that is itself a full-text condition, searched again within.
    expect(await hits(ws, "measure", { selection: { filter: "Windy" } })).toEqual([B1]);
    expect(await hits(ws, "see", { selection: { filter: "Windy" } })).toEqual([N1]);
    expect(await hits(ws, "storms", { selection: { filter: "Windy" } })).toEqual([]);
    // A saved filter and another part of the selection: both hold.
    expect(await hits(ws, "wind", { selection: { filter: "Windy", where: { type: ["need"] } } })).toEqual([
      N1,
    ]);
  });

  it("(search scope) a search in the title and the IDs only finds a short ID and a title word, not a text word", async () => {
    const ws = await open();
    expect(await hits(ws, "supplier", { fields: ["title", "id"] })).toEqual([]);
    expect(await hits(ws, "SR-0000b5", { fields: ["title", "id"] })).toEqual([B5]);
    expect(await hits(ws, "cloud", { fields: ["title", "id"] })).toEqual([B5]);
    expect(await hits(ws, "derives", { fields: ["text"] })).toEqual([F1, F2, B5, B1, B3, B2]);
    expect(await hits(ws, "derives", { fields: ["title"] })).toEqual([]);
  });

  it("[SR-216/AK-r9jg] searches the title, the text, the IDs, all properties or single properties, a choice by the names of its values", async () => {
    const ws = await open();
    expect(await hits(ws, "measure", { fields: ["title"] })).toEqual([B1, B2]);
    expect(await hits(ws, "derives", { fields: ["text"] })).toEqual([F1, F2, B5, B1, B3, B2]);
    expect(await hits(ws, "SR-0000b5", { fields: ["id"] })).toEqual([B5]);
    // All properties: also the status name and a key the metamodel does not know (SR-016).
    expect(await hits(ws, "dana", { fields: ["properties"] })).toEqual([B4]);
    expect(await hits(ws, "obsolete", { fields: ["properties"] })).toEqual([B4]);
    // A single property, a choice by the name and the key of its value, and two of them.
    expect(await hits(ws, "dial", { fields: ["acceptance-criteria"] })).toEqual([B4]);
    expect(await hits(ws, "dial", { fields: ["topic"] })).toEqual([]);
    expect(await hits(ws, "Interface", { fields: ["requirement-type"] })).toEqual([B5]);
    expect(await hits(ws, "supplier", { fields: ["source", "topic"] })).toEqual([B5]);
    expect(await hits(ws, "supplier", { fields: ["topic"] })).toEqual([]);
    // All properties and a single one: as all properties.
    expect(await search(ws, { query: "dana", fields: ["properties", "topic"] })).toEqual(
      await search(ws, { query: "dana", fields: ["properties"] }),
    );
  });

  it("[SR-216/AK-hpd4] searches every field without fields, as with the four fixed fields", async () => {
    const ws = await open();
    for (const query of ["wind", "supplier", "SR-0000b5 cloud", "dial obsolete", "derives"]) {
      const all = await search(ws, { query, limit: 500 });
      expect(all.total).toBeGreaterThan(0);
      expect(all).toEqual(
        await search(ws, { query, limit: 500, fields: ["title", "text", "properties", "id"] }),
      );
    }
  });

  it("[SR-216/AK-r9jg] refuses a key that holds relations, type, status, the title's key and a key the metamodel does not know, naming it", async () => {
    const refused = async (workspace: Workspace, fields: readonly string[]): Promise<CommandError> => {
      const error = await search(workspace, { query: "wind", fields }).catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(CommandError);
      expect((error as CommandError).code).toBe("input.invalid");
      expect((error as CommandError).details?.["fields"]).toEqual(["fields"]);
      return error as CommandError;
    };
    const ws = await open();
    // A property of kind relation, a relation kind, an unknown key (also beside `properties`).
    expect((await refused(ws, ["validity"])).message).toContain('"validity" holds relations');
    expect((await refused(ws, ["title", "derives-from"])).message).toContain(
      '"derives-from" holds relations',
    );
    expect((await refused(ws, ["owner"])).message).toContain('"owner" is not a property of the metamodel');
    expect((await refused(ws, ["properties", "topik"])).message).toContain('"topik"');
    expect((await refused(ws, ["type"])).message).toContain('"type" is searched with "properties"');
    expect((await refused(ws, ["status"])).message).toContain('"status"');
    // The title's key when it is not `title` (SR-216 AK2); a property named like a fixed field
    // is found through `properties` only, the fixed name means the fixed field.
    const named = await open({
      fixture: "SR-174/snippets",
      files: {
        "metamodel/model.yaml": [
          "reqseq-metamodel: 1",
          "types:",
          "  - { key: system-requirement, name: System Requirement, prefix: SR, properties: [name, text] }",
          "properties:",
          "  - { key: name, name: Name, kind: text, meaning: title }",
          "  - { key: text, name: Text note, kind: text }",
          "relations: []",
          "statuses:",
          "  - { key: draft, name: Draft, initial: true }",
          "  - { key: approved, name: Approved }",
          "",
        ].join("\n"),
        "requirements/SR-0000000000b9.md":
          "---\nid: 17400000-0000-4000-8000-0000000000b9\ntype: system-requirement\nstatus: draft\nname: Named\ntext: hidden note\n---\n\nBody.\n",
      },
    });
    expect((await refused(named, ["name"])).message).toContain('"name" is the title; choose "title"');
    expect(await hits(named, "hidden", { fields: ["text"] })).toEqual([]);
    expect(await hits(named, "hidden", { fields: ["properties"] })).toEqual([
      "17400000-0000-4000-8000-0000000000b9",
    ]);
    expect(await hits(named, "named", { fields: ["title"] })).toEqual([
      "17400000-0000-4000-8000-0000000000b9",
    ]);
  });

  it("gives one page of the hits, the best first, with the total of all", async () => {
    const ws = await open();
    const all = await search(ws, { query: "approved" });
    expect(all.total).toBe(7);
    expect(all.hits).toHaveLength(7);
    const page = await search(ws, { query: "approved", offset: 2, limit: 3 });
    expect(page).toEqual({
      answer: "Found 3 of 7 hits for the query approved.",
      hits: all.hits.slice(2, 5),
      total: 7,
      incomplete: false,
    });
    // Hits are sorted by score, equal ones in workspace order.
    const scores = all.hits.map((hit) => hit.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    // Rounded to 6 significant digits, so every access gives and orders the same (SR-080).
    expect(scores.map((score) => Number(score.toPrecision(6)))).toEqual(scores);
    // The default page has 50 hits at most.
    expect((await search(ws, { query: "derives" })).hits).toHaveLength(6);
  });

  it("finds nothing for a query without a word", async () => {
    const ws = await open();
    expect(await search(ws, { query: "" })).toEqual({
      answer: "Found 0 hits for an empty query.",
      hits: [],
      total: 0,
      incomplete: false,
    });
    expect(await search(ws, { query: " -- " })).toEqual({
      answer: "Found 0 hits for the query --.",
      hits: [],
      total: 0,
      incomplete: false,
    });
  });

  it("gives an empty title to an element without one, and no status when it has none", async () => {
    const ws = await open({
      ...FILTER,
      files: {
        "needs/N-0000000000a3.md":
          "---\nid: 69069069-0000-4000-8000-0000000000a3\ntype: need\ntopic: Untitled\n---\n",
      },
    });
    const out = await search(ws, { query: "untitled" });
    expect(out.hits.map((hit) => [hit.shortId, hit.title, hit.status])).toEqual([
      ["N-0000a3", "", undefined],
    ]);
  });

  it("gives empty titles without a property with the meaning title, and finds the title as a property (SR-013 AK3)", async () => {
    const model = await fs.readFile(
      new URL("../../../../../fixtures/enabler-305/identifiers/metamodel/model.yaml", import.meta.url),
      "utf8",
    );
    const ws = await open({
      ...IDENTIFIERS,
      files: { "metamodel/model.yaml": model.replace(", meaning: title }", " }") },
    });
    const out = await search(ws, { query: "accept identifiers" });
    expect(out.hits.map((hit) => [hit.id, hit.title, hit.fields])).toEqual([
      [SR036, "", ["text", "properties"]],
    ]);
  });

  it("finds what a save changed: the index is carried over the write", async () => {
    const ws = await open();
    expect(await hits(ws, "anemometer")).toEqual([]);
    await invoke(
      "element.update",
      await readFirst({ ref: "SR-0000b2", text: "With an anemometer.\n" }, { workspace: ws }),
      { workspace: ws },
    );
    expect(await hits(ws, "anemometer")).toEqual([B2]);
    expect(await hits(ws, "anemometer", { selection: { where: { status: ["draft"] } } })).toEqual([B2]);
  });

  it("gives a server the same page: it reads the files of the page before describing it (#2581)", async () => {
    const plain = await open();
    const server = await open();
    warmSearchIndex(server, 0);
    for (const input of [
      { query: "wind" },
      { query: "wind", group: "package" },
      { query: '"wind speed"' },
      { query: "supplier" },
      { query: "SR-0000b1" },
    ]) {
      expect(await search(server, input), JSON.stringify(input)).toEqual(await search(plain, input));
    }
    // A file changed since the index read it gives what a changed file gives, also in a server.
    await fs.appendFile(path.join(server.root, "requirements/SR-0000000000b1.md"), "\nMore wind.\n");
    await fs.appendFile(path.join(plain.root, "requirements/SR-0000000000b1.md"), "\nMore wind.\n");
    expect(await search(server, { query: "wind" })).toEqual(await search(plain, { query: "wind" }));
  });

  it("is incomplete while the workspace file lists a repository that is not on this machine (SR-006 AK2)", async () => {
    const ws = await open({
      ...FILTER,
      files: {
        "reqseq-workspace.yaml":
          "reqseq-workspace: 1\nname: Weather station\nrepositories:\n" +
          '  - { name: system, url: "ssh://example.com/system.git", main: true }\n' +
          '  - { name: vault, url: "ssh://example.com/vault.git", path: ../vault }\n' +
          "metamodel: { repository: system, path: metamodel }\n",
      },
    });
    const out = await search(ws, { query: "storms" });
    expect([out.hits.map((hit) => hit.id), out.incomplete]).toEqual([[N2], true]);
  });

  it("refuses a selection by an unknown baseline, naming the field", async () => {
    const ws = await open();
    const error = await search(ws, { query: "wind", selection: { baseline: "v1" } }).catch(
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(CommandError);
    expect((error as CommandError).details?.["fields"]).toEqual(["selection.baseline"]);
  });
});
