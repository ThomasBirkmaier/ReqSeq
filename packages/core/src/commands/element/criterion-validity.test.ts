// The own validity of an acceptance criterion (SR-261, D-020, D-012; ADR-0004): set by element.create
// and element.update, kept through every other write, refused in a wrong form, and given by
// element.get. The variants are named by UUID, short ID or `{ id }`; the file holds one entry per
// variant like the validity (`{ id, version, title }`).
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

const A = "26126126-0000-4000-8000-00000000aa01";
const B = "26126126-0000-4000-8000-00000000bb02";
const C = "26126126-0000-4000-8000-00000000cc03";
const WIND = "e8df96ea-a168-4d90-8d65-6328cee88fb3";
const REQ = { id: "26126126-0000-4000-8000-0000000000a1", file: "requirements/SR-0000000000a1.md" };
const CHECK = { id: "26126126-0000-4000-8000-0000000000b1", file: "checks/CK-0000000000b1.md" };

const variant = (id: string, title: string): string =>
  ["---", `id: ${id}`, "type: variant", "status: draft", `title: ${title}`, "---", ""].join("\n");

/** A version as the file stores it; the value depends on the variant's file. */
const V = /n2:[0-9a-f]{16}/u;

const REQ_FILE = [
  "---",
  `id: ${REQ.id}`,
  "type: system-requirement",
  "status: draft",
  "title: Criteria with validity",
  "requirement-type: functional",
  "acceptance-criteria:",
  "  - key: kall",
  "    text: Given any variant, then it holds.",
  "  - key: konl",
  "    text: Given the coast, then it holds there.",
  "    only-in:",
  `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
  "  - key: knot",
  "    text: 'Given no mountain, then it holds.'",
  "    not-in:",
  `      - { id: ${B}, version: n2:2222222222222222, title: Mountain }`,
  "---",
  "",
].join("\n");

const open = async (
  files: Record<string, string> = {},
): Promise<{ readonly workspace: Workspace; readonly path: (f: string) => string }> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-001/two-elements",
    files: {
      "metamodel/test.yaml": [
        "reqseq-metamodel: 1",
        "types:",
        "  - { key: check, name: Check, prefix: CK, properties: [title, acceptance-criteria] }",
        "",
      ].join("\n"),
      "variants/VAR-00000000aa01.md": variant(A, "Coast"),
      "variants/VAR-00000000bb02.md": variant(B, "Mountain"),
      "variants/VAR-00000000cc03.md": variant(C, "Desert"),
      [REQ.file]: REQ_FILE,
      [CHECK.file]: [
        "---",
        `id: ${CHECK.id}`,
        "type: check",
        "title: A check",
        "acceptance-criteria:",
        "  - key: kchk",
        "    text: Given a check, then it holds.",
        "---",
        "",
      ].join("\n"),
      ...files,
    },
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { workspace, path: (f) => fixture.path(f) };
};

type Opened = Awaited<ReturnType<typeof open>>;

const read = (opened: Opened, file = REQ.file): Promise<string> => fs.readFile(opened.path(file), "utf8");

const hashOf = async (opened: Opened, file = REQ.file): Promise<string> =>
  createHash("sha256")
    .update(await fs.readFile(opened.path(file)))
    .digest("hex");

const update = async (
  opened: Opened,
  input: Record<string, unknown>,
): Promise<CommandOutput<"element.update">> =>
  (await invoke(
    "element.update",
    { ref: REQ.id, ...input },
    { workspace: opened.workspace },
  )) as CommandOutput<"element.update">;

const updateItems = async (
  opened: Opened,
  items: Record<string, unknown>,
): Promise<CommandOutput<"element.update">> =>
  update(opened, { setItems: { "acceptance-criteria": items }, expectedFileSha256: await hashOf(opened) });

const refusal = async (run: () => Promise<unknown>): Promise<CommandError> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof CommandError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected a refusal");
};

/** The lines of the acceptance criteria of a file, without the key line, versions masked. */
const criteria = (text: string): string[] => {
  const lines = text.split("\n");
  const from = lines.indexOf("acceptance-criteria:") + 1;
  const to = lines.findIndex((line, i) => i >= from && !line.startsWith(" "));
  // The versions the fixture stores (a digit 16 times) stay, so a kept entry shows.
  return lines.slice(from, to).map((line) => line.replace(/n2:(?!(\d)\1{15})[0-9a-f]{16}/u, "n2:<v>"));
};

const get = async (opened: Opened, ref = REQ.id): Promise<CommandOutput<"element.get">> =>
  (await invoke("element.get", { ref }, { workspace: opened.workspace })) as CommandOutput<"element.get">;

describe("criterion validity: set and given (SR-261 AK1)", () => {
  it("[SR-261/AK-gjxq] element.create stores only-in by short ID and UUID under the criterion key, one entry per variant", async () => {
    const opened = await open();
    const out = (await invoke(
      "element.create",
      {
        type: "system-requirement",
        title: "New with validity",
        folder: "requirements",
        properties: {
          "requirement-type": "functional",
          "acceptance-criteria": [
            "Given any variant, then it holds.",
            // The same variant twice is stored once, as a relation-valued property stores it.
            { key: "kone", text: "Given the coast, then it holds.", "only-in": ["VAR-00aa01", { id: C }, A] },
          ],
        },
      },
      { workspace: opened.workspace },
    )) as CommandOutput<"element.create">;
    const [file] = out.files;
    const lines = criteria(await read(opened, String(file)));
    expect(lines.slice(2)).toEqual([
      "  - key: kone",
      "    text: Given the coast, then it holds.",
      "    only-in:",
      `      - { id: ${A}, version: n2:<v>, title: Coast }`,
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
    const shown = await get(opened, out.element.id);
    expect(shown.criterionReferences?.criteria[1]?.validity).toEqual({
      kind: "only-in",
      variants: [
        { id: A, version: expect.stringMatching(V) as unknown, title: "Coast" },
        { id: C, version: expect.stringMatching(V) as unknown, title: "Desert" },
      ],
    });
    expect(shown.criterionReferences?.criteria[0]).not.toHaveProperty("validity");
  });

  it("[SR-261/AK-gjxq] element.update set stores not-in by { id } and element.get gives each criterion with its validity", async () => {
    const opened = await open();
    await update(opened, {
      set: {
        "acceptance-criteria": [
          { key: "kall", text: "Given any variant, then it holds.", "not-in": [{ id: "VAR-00cc03" }] },
        ],
      },
    });
    expect(criteria(await read(opened))).toEqual([
      "  - key: kall",
      "    text: Given any variant, then it holds.",
      "    not-in:",
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
    const shown = await get(opened);
    expect(shown.criterionReferences?.criteria.map((c) => c.validity?.kind)).toEqual(["not-in"]);
  });

  it("[SR-261/AK-gjxq] element.get gives the stored validity of each criterion", async () => {
    const opened = await open();
    const shown = await get(opened);
    expect(shown.criterionReferences?.criteria.map((c) => [c.key, c.validity])).toEqual([
      ["kall", undefined],
      ["konl", { kind: "only-in", variants: [{ id: A, version: "n2:1111111111111111", title: "Coast" }] }],
      ["knot", { kind: "not-in", variants: [{ id: B, version: "n2:2222222222222222", title: "Mountain" }] }],
    ]);
  });

  it("[SR-261/AK-gjxq] element.bulkUpdate sets no validity: the input is refused and nothing is written", async () => {
    const opened = await open();
    const before = await read(opened);
    const error = await refusal(() =>
      invoke(
        "element.bulkUpdate",
        {
          selection: { ids: [REQ.id] },
          property: "acceptance-criteria",
          operation: "set",
          value: [{ text: "Given it, then it holds.", "only-in": [A] }],
          confirm: true,
        },
        { workspace: opened.workspace },
      ),
    );
    expect(error.code).toBe("input.invalid");
    expect(await read(opened)).toBe(before);
  });
});

describe("criterion validity: kept on other writes (SR-261 AK3)", () => {
  it("[SR-261/AK-kg2g] a text changed by number keeps the validity lines byte for byte", async () => {
    const opened = await open();
    await updateItems(opened, { "2": "Given the coast, then it still holds there." });
    const text = await read(opened);
    expect(text).toBe(
      REQ_FILE.replace(
        "Given the coast, then it holds there.",
        "Given the coast, then it still holds there.",
      ),
    );
  });

  it("[SR-261/AK-kg2g] the criteria set as a whole keep the validity by key and by text", async () => {
    const opened = await open();
    await update(opened, {
      set: {
        "acceptance-criteria": [
          // Moved, matched by its text (SR-204 AK4).
          "Given no mountain, then it holds.",
          // Changed, with its key (SR-204 AK5).
          { key: "konl", text: "Given the coast, then it changed." },
          "Given any variant, then it holds.",
        ],
      },
    });
    expect(criteria(await read(opened))).toEqual([
      "  - key: knot",
      "    text: Given no mountain, then it holds.",
      "    not-in:",
      `      - { id: ${B}, version: n2:2222222222222222, title: Mountain }`,
      "  - key: konl",
      "    text: Given the coast, then it changed.",
      "    only-in:",
      `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
      "  - key: kall",
      "    text: Given any variant, then it holds.",
    ]);
  });

  it("[SR-261/AK-kg2g] element.bulkUpdate set and add keep the validity of the criteria that keep their key", async () => {
    const opened = await open();
    const bulk = (operation: string, value: unknown): Promise<unknown> =>
      invoke(
        "element.bulkUpdate",
        {
          selection: { ids: [REQ.id] },
          property: "acceptance-criteria",
          operation,
          value,
          confirm: true,
        },
        { workspace: opened.workspace },
      );
    await bulk("set", [
      { key: "kall", text: "Given any variant, then it holds." },
      { key: "konl", text: "Given the coast, then it holds there now." },
      "Given no mountain, then it holds.",
    ]);
    await bulk("add", ["Given a new one, then it holds."]);
    const lines = criteria(await read(opened));
    expect(lines.slice(0, 10)).toEqual([
      "  - key: kall",
      "    text: Given any variant, then it holds.",
      "  - key: konl",
      "    text: Given the coast, then it holds there now.",
      "    only-in:",
      `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
      "  - key: knot",
      "    text: 'Given no mountain, then it holds.'",
      "    not-in:",
      `      - { id: ${B}, version: n2:2222222222222222, title: Mountain }`,
    ]);
  });

  it("[SR-261/AK-kg2g] a criterion without a usable key keeps its validity on another write and gets a key", async () => {
    const opened = await open({
      [REQ.file]: [
        "---",
        `id: ${REQ.id}`,
        "type: system-requirement",
        "status: draft",
        "title: Criteria with validity",
        "acceptance-criteria:",
        "  - Given any variant, then it holds.",
        "  - text: Given the coast, then it holds there.",
        "    only-in:",
        `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
        "  - key: Bad-Key",
        "    text: Given no mountain, then it holds.",
        "    not-in:",
        `      - { id: ${B}, version: n2:2222222222222222, title: Mountain }`,
        "---",
        "",
      ].join("\n"),
    });
    await updateItems(opened, { "1": "Given any variant, then it still holds." });
    const lines = criteria(await read(opened)).map((line) =>
      line.replace(/key: [a-z0-9]{4}$/u, "key: <new>"),
    );
    expect(lines).toEqual([
      "  - key: <new>",
      "    text: Given any variant, then it still holds.",
      "  - key: <new>",
      "    text: Given the coast, then it holds there.",
      "    only-in:",
      `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
      "  - key: <new>",
      "    text: Given no mountain, then it holds.",
      "    not-in:",
      `      - { id: ${B}, version: n2:2222222222222222, title: Mountain }`,
    ]);
    // The list set as a whole by its texts keeps them too.
    const again = await open({
      [REQ.file]: [
        "---",
        `id: ${REQ.id}`,
        "type: system-requirement",
        "status: draft",
        "title: Criteria with validity",
        "acceptance-criteria:",
        "  - text: Given the coast, then it holds there.",
        "    only-in:",
        `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
        "---",
        "",
      ].join("\n"),
    });
    await update(again, {
      set: {
        "acceptance-criteria": ["Given a new one, then it holds.", "Given the coast, then it holds there."],
      },
    });
    expect(criteria(await read(again)).slice(2)).toEqual([
      expect.stringMatching(/^ {2}- key: [a-z0-9]{4}$/u),
      "    text: Given the coast, then it holds there.",
      "    only-in:",
      `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
    ]);
  });

  it("[SR-261/AK-kg2g] a write of another property leaves the criteria lines as they are", async () => {
    const opened = await open();
    await update(opened, { set: { "requirement-type": "quality" } });
    expect(await read(opened)).toBe(
      REQ_FILE.replace("requirement-type: functional", "requirement-type: quality"),
    );
  });
});

describe("criterion validity: refused in a wrong form (SR-261 AK7, D-012)", () => {
  const refused = async (
    input: Record<string, unknown>,
    reason: string | undefined,
    code = "input.invalid",
    file = REQ.file,
  ): Promise<CommandError> => {
    const opened = await open();
    const before = await read(opened, file);
    const error = await refusal(() =>
      invoke("element.update", { expectedFileSha256: undefined, ...input }, { workspace: opened.workspace }),
    );
    expect(error.code).toBe(code);
    if (reason !== undefined) {
      expect(error.details).toMatchObject({ reason });
    }
    expect(await read(opened, file)).toBe(before);
    return error;
  };

  it("[SR-261/AK-jxh2] refuses only-in and not-in together, each with a list, and writes nothing", async () => {
    const error = await refused(
      {
        ref: REQ.id,
        set: { "acceptance-criteria": [{ key: "kall", text: "x", "only-in": [A], "not-in": [B] }] },
      },
      "criterion-validity-both",
    );
    expect(error.message).toContain("never both");
    expect(error.details).toMatchObject({ key: "acceptance-criteria", position: 1, criterionKey: "kall" });
  });

  it("[SR-261/AK-jxh2] refuses an empty list and writes nothing", async () => {
    await refused(
      { ref: REQ.id, set: { "acceptance-criteria": [{ text: "x", "not-in": [] }] } },
      "criterion-validity-empty",
    );
  });

  it("[SR-261/AK-jxh2] refuses an entry that names no variant, an unknown one, or one of several, and writes nothing", async () => {
    const notVariant = await refused(
      { ref: REQ.id, set: { "acceptance-criteria": [{ text: "x", "only-in": [WIND] }] } },
      "criterion-validity-not-a-variant",
    );
    expect(notVariant.message).toContain("is no variant");
    const unknown = await refused(
      { ref: REQ.id, set: { "acceptance-criteria": [{ text: "x", "only-in": ["VAR-ffff99"] }] } },
      undefined,
      "ref.unknown",
    );
    expect(unknown.message).toContain("only-in");
    // By number, too.
    const opened = await open();
    const error = await refusal(async () => updateItems(opened, { "1": { "only-in": [WIND] } }));
    expect(error.details).toMatchObject({ reason: "criterion-validity-not-a-variant", position: 1 });
    expect(await read(opened)).toBe(REQ_FILE);
  });

  it("[SR-261/AK-jxh2] refuses a UUID that names no element, naming the criterion", async () => {
    const error = await refused(
      {
        ref: REQ.id,
        set: { "acceptance-criteria": [{ text: "x", "only-in": ["26126126-0000-4000-8000-00000000dd04"] }] },
      },
      undefined,
      "ref.unknown",
    );
    expect(error.message).toContain("acceptance-criteria item 1 only-in");
    expect(error.details).toMatchObject({ key: "acceptance-criteria" });
  });

  it("keeps a stored entry without version whose variant is gone when the list names it again", async () => {
    const gone = "26126126-0000-4000-8000-00000000dd04";
    const opened = await open({
      [REQ.file]: REQ_FILE.replace(
        `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
        `      - { id: ${gone}, title: Gone }`,
      ),
    });
    await update(opened, {
      set: {
        "acceptance-criteria": [
          "Given any variant, then it holds.",
          { key: "konl", text: "Given the coast, then it holds there.", "only-in": [gone, C] },
          "Given no mountain, then it holds.",
        ],
      },
    });
    expect(criteria(await read(opened)).slice(2, 7)).toEqual([
      "  - key: konl",
      "    text: Given the coast, then it holds there.",
      "    only-in:",
      `      - { id: ${gone}, title: Gone }`,
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
  });

  it("[SR-261/AK-jxh2] refuses a validity on an element whose type has no property with the meaning validity", async () => {
    await refused(
      { ref: CHECK.id, set: { "acceptance-criteria": [{ text: "x", "only-in": [A] }] } },
      "criterion-validity-no-validity-property",
      "input.invalid",
      CHECK.file,
    );
  });

  it("refuses only-in and not-in outside the acceptance criteria", async () => {
    await refused({ ref: REQ.id, set: { explanation: [{ text: "x", "only-in": [A] }] } }, "not-a-criterion");
  });

  it("refuses a new criterion by number without its text", async () => {
    const opened = await open();
    const error = await refusal(async () => updateItems(opened, { "4": { "only-in": [A] } }));
    expect(error.details).toMatchObject({ reason: "criterion-text-missing", position: 4 });
    expect(await read(opened)).toBe(REQ_FILE);
  });

  it("[SR-261/AK-jxh2] a stored entry of a variant in a repository missing here stays as it is on another change (SR-006 AK3)", async () => {
    const fixture = await createFixtureWorkspace({ fixture: "SR-005/cross-repository" });
    onTestFinished(() => fixture.cleanup());
    const file = fixture.path("system/requirements/SR-1a3c5e7b9d0f.md");
    const coastal = "2b8d4f6a-0c1e-4a3b-9c5d-7e9f1a3b5c7d";
    const entry = `      - { id: ${coastal}, version: n1:3333333333333333, repository: platform }`;
    const stored = (await fs.readFile(file, "utf8")).replace(
      "  - Given a gust, when it is measured, then the display shows it in red.\n",
      [
        "  - key: kred",
        "    text: Given a gust, when it is measured, then the display shows it in red.",
        "    only-in:",
        entry,
        "",
      ].join("\n"),
    );
    await fs.writeFile(file, stored);
    await fs.rm(fixture.path("platform-checkout"), { recursive: true });
    const workspace = new Workspace(fixture.path("system"));
    onTestFinished(() => workspace.close());
    const ref = "8f1e3d5c-7b9a-4c2e-a4f6-1a3c5e7b9d0f";
    // Another property, the text by number, and the whole list naming the entry again by UUID.
    await invoke("element.update", { ref, set: { "requirement-type": "quality" } }, { workspace });
    const hash = createHash("sha256")
      .update(await fs.readFile(file))
      .digest("hex");
    await invoke(
      "element.update",
      {
        ref,
        setItems: { "acceptance-criteria": { "1": "Given a gust, then the display shows it in red." } },
        expectedFileSha256: hash,
      },
      { workspace },
    );
    await invoke(
      "element.update",
      {
        ref,
        set: {
          "acceptance-criteria": [
            {
              key: "kred",
              text: "Given a gust, then the display shows it in red.",
              "only-in": [{ id: coastal, repository: "platform" }],
            },
          ],
        },
      },
      { workspace },
    );
    const text = await fs.readFile(file, "utf8");
    expect(text).toContain(
      ["    text: Given a gust, then the display shows it in red.", "    only-in:", entry].join("\n"),
    );
  });
});

describe("criterion validity: set, switched and removed explicitly (SR-261 AK8)", () => {
  it("[SR-261/AK-bwhk] setItems sets a validity by number without the text", async () => {
    const opened = await open();
    await updateItems(opened, { "1": { "not-in": ["VAR-00cc03"] } });
    expect(criteria(await read(opened)).slice(0, 4)).toEqual([
      "  - key: kall",
      "    text: Given any variant, then it holds.",
      "    not-in:",
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
  });

  it("[SR-261/AK-bwhk] a list of the other kind replaces the validity; the text stays", async () => {
    const opened = await open();
    await updateItems(opened, { "3": { "only-in": [A, C] } });
    expect(criteria(await read(opened)).slice(-5)).toEqual([
      "  - key: knot",
      "    text: 'Given no mountain, then it holds.'",
      "    only-in:",
      `      - { id: ${A}, version: n2:<v>, title: Coast }`,
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
  });

  it("[SR-261/AK-bwhk] a variant the criterion stores already keeps its stored entry when the kind switches", async () => {
    const opened = await open();
    await updateItems(opened, { "3": { "only-in": [B], "not-in": null } });
    expect(criteria(await read(opened)).slice(-4)).toEqual([
      "  - key: knot",
      "    text: 'Given no mountain, then it holds.'",
      "    only-in:",
      `      - { id: ${B}, version: n2:2222222222222222, title: Mountain }`,
    ]);
  });

  it("[SR-261/AK-bwhk] only-in or not-in without a value removes the validity; the text stays", async () => {
    const opened = await open();
    await updateItems(opened, { "2": { "only-in": null } });
    await update(opened, {
      set: {
        "acceptance-criteria": [
          "Given any variant, then it holds.",
          "Given the coast, then it holds there.",
          { text: "Given no mountain, then it holds.", "not-in": null, "only-in": null },
        ],
      },
    });
    expect(criteria(await read(opened))).toEqual([
      "  - key: kall",
      "    text: Given any variant, then it holds.",
      "  - key: konl",
      "    text: Given the coast, then it holds there.",
      "  - key: knot",
      // A changed item of a list set as a whole is written anew (ADR-0007), so plain.
      "    text: Given no mountain, then it holds.",
    ]);
  });

  it("[SR-261/AK-bwhk] setItems changes the text and the validity of a criterion together", async () => {
    const opened = await open();
    await updateItems(opened, { "2": { text: "Given the desert, then it holds.", "only-in": [C] } });
    expect(criteria(await read(opened)).slice(2, 6)).toEqual([
      "  - key: konl",
      "    text: Given the desert, then it holds.",
      "    only-in:",
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
  });
});

describe("criterion validity: around the write", () => {
  it("refreshes the stored title of an entry when the file is written, like the validity's", async () => {
    const opened = await open({
      [REQ.file]: REQ_FILE.replace("title: Coast }", "title: Old }"),
    });
    await update(opened, { set: { "requirement-type": "quality" } });
    expect(await read(opened)).toBe(
      REQ_FILE.replace("requirement-type: functional", "requirement-type: quality"),
    );
  });

  it("keeps a validity of another form as stored when the file is written", async () => {
    const lines = [
      "---",
      `id: ${REQ.id}`,
      "type: system-requirement",
      "status: draft",
      "title: Criteria with validity",
      "requirement-type: functional",
      "acceptance-criteria:",
      "  - key: kemp",
      "    text: An empty list.",
      "    not-in: []",
      "  - key: kstr",
      "    text: An entry that is no mapping.",
      "    only-in: [Coast]",
      "  - key: knol",
      "    text: No list.",
      "    only-in: Coast",
      "---",
      "",
    ];
    const opened = await open({ [REQ.file]: lines.join("\n") });
    await update(opened, { set: { "requirement-type": "quality" } });
    expect(await read(opened)).toBe(lines.join("\n").replace("functional", "quality"));
    await updateItems(opened, { "1": "An empty list, changed.", "3": { "not-in": [C] } });
    expect(criteria(await read(opened))).toEqual([
      "  - key: kemp",
      "    text: An empty list, changed.",
      "    not-in: []",
      "  - key: kstr",
      "    text: An entry that is no mapping.",
      "    only-in: [Coast]",
      "  - key: knol",
      "    text: No list.",
      "    not-in:",
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
  });

  it("sets a validity by number on a criterion stored as plain text, which gets a key", async () => {
    const opened = await open({
      [REQ.file]: [
        "---",
        `id: ${REQ.id}`,
        "type: system-requirement",
        "status: draft",
        "title: Criteria with validity",
        "acceptance-criteria:",
        "  - Given the coast, then it holds there.",
        "---",
        "",
      ].join("\n"),
    });
    await updateItems(opened, { "1": { "only-in": [A] } });
    expect(criteria(await read(opened))).toEqual([
      expect.stringMatching(/^ {2}- key: [a-z][a-z0-9]{3}$/u),
      "    text: Given the coast, then it holds there.",
      "    only-in:",
      `      - { id: ${A}, version: n2:<v>, title: Coast }`,
    ]);
  });

  it("element.get gives no validity for one of another form", async () => {
    const opened = await open({
      [REQ.file]: [
        "---",
        `id: ${REQ.id}`,
        "type: system-requirement",
        "status: draft",
        "title: Criteria with validity",
        "acceptance-criteria:",
        "  - key: kbth",
        "    text: Both kinds.",
        `    only-in: [{ id: ${A}, version: n2:1111111111111111 }]`,
        `    not-in: [{ id: ${B}, version: n2:1111111111111111 }]`,
        "  - key: kemp",
        "    text: An empty list.",
        "    not-in: []",
        "  - key: kstr",
        "    text: An entry that is no mapping.",
        "    only-in: [Coast]",
        "  - key: knol",
        "    text: No list.",
        "    only-in: Coast",
        "---",
        "",
      ].join("\n"),
    });
    const shown = await get(opened);
    expect(shown.criterionReferences?.criteria.map((c) => c.validity)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("counts a criterion without key that holds a validity as missing a key, and element.assignCriterionKeys gives it one", async () => {
    const opened = await open({
      [REQ.file]: [
        "---",
        `id: ${REQ.id}`,
        "type: system-requirement",
        "status: draft",
        "title: Criteria with validity",
        "acceptance-criteria:",
        "  - text: Given the coast, then it holds there.",
        "    only-in:",
        `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
        "---",
        "",
      ].join("\n"),
    });
    const shown = await get(opened);
    expect(shown.element.problems?.find((p) => p.code === "element.criterion-key-missing")).toMatchObject({
      count: 1,
    });
    await invoke(
      "element.assignCriterionKeys",
      { selection: { ids: [REQ.id] } },
      { workspace: opened.workspace },
    );
    expect(criteria(await read(opened))).toEqual([
      expect.stringMatching(/^ {2}- key: [a-z0-9]{4}$/u),
      "    text: Given the coast, then it holds there.",
      "    only-in:",
      `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
    ]);
  });
});

describe("criterion validity: a mapping by number names or keeps it (SR-261 AK3, AK8)", () => {
  it("[SR-261/AK-bwhk] a list of not-in replaces a stored only-in by number", async () => {
    const opened = await open();
    await updateItems(opened, { "2": { "not-in": [C] } });
    expect(criteria(await read(opened)).slice(2, 6)).toEqual([
      "  - key: konl",
      "    text: Given the coast, then it holds there.",
      "    not-in:",
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
  });

  it("[SR-261/AK-bwhk] null of the other kind by number removes a stored validity", async () => {
    const opened = await open();
    await updateItems(opened, { "3": { "only-in": null } });
    expect(criteria(await read(opened)).slice(-2)).toEqual([
      "  - key: knot",
      "    text: 'Given no mountain, then it holds.'",
    ]);
  });

  const handWritten: readonly (readonly [string, readonly string[]])[] = [
    ["both kinds", ["    only-in:", `      - { id: ${A} }`, "    not-in:", `      - { id: ${B} }`]],
    ["a mapping in place of a list", ["    only-in:", `      id: ${A}`]],
    ["a scalar in place of a list", ["    only-in: VAR-00000000aa01"]],
    ["an entry that names no element", ["    only-in:", "      - { name: broken }"]],
  ];

  for (const [form, validity] of handWritten) {
    const file = [
      "---",
      `id: ${REQ.id}`,
      "type: system-requirement",
      "status: draft",
      "title: Criteria with validity",
      "acceptance-criteria:",
      "  - key: kone",
      "    text: One.",
      ...validity,
      "---",
      "",
    ].join("\n");

    it(`[SR-261/AK-kg2g] a text by number keeps a validity of another form byte for byte: ${form}`, async () => {
      const opened = await open({ [REQ.file]: file });
      await updateItems(opened, { "1": "One, new." });
      expect(await read(opened)).toBe(file.replace("text: One.", "text: One, new."));
    });

    it(`[SR-261/AK-kg2g] a mapping with a text alone keeps a validity of another form: ${form}`, async () => {
      const opened = await open({ [REQ.file]: file });
      await updateItems(opened, { "1": { text: "One, new." } });
      expect(await read(opened)).toBe(file.replace("text: One.", "text: One, new."));
    });
  }

  it("[SR-261/AK-kg2g] a text by number in place of a block scalar keeps the validity lines", async () => {
    const lines = (text: readonly string[]): string =>
      [
        "---",
        `id: ${REQ.id}`,
        "type: system-requirement",
        "status: draft",
        "title: Criteria with validity",
        "acceptance-criteria:",
        "  - key: kone",
        ...text,
        "    only-in: VAR-00000000aa01",
        "---",
        "",
      ].join("\n");
    const opened = await open({ [REQ.file]: lines(["    text: |", "      One,", "      two."]) });
    await updateItems(opened, { "1": "One, new." });
    expect(await read(opened)).toBe(lines(["    text: One, new."]));
  });

  it("[SR-261/AK-bwhk] a validity set by number replaces both stored kinds", async () => {
    const opened = await open({
      [REQ.file]: [
        "---",
        `id: ${REQ.id}`,
        "type: system-requirement",
        "status: draft",
        "title: Criteria with validity",
        "acceptance-criteria:",
        "  - key: kone",
        "    text: One.",
        "    only-in:",
        `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
        "    not-in:",
        `      - { id: ${B}, version: n2:2222222222222222, title: Mountain }`,
        "---",
        "",
      ].join("\n"),
    });
    await updateItems(opened, { "1": { "not-in": [B] } });
    expect(criteria(await read(opened))).toEqual([
      "  - key: kone",
      "    text: One.",
      "    not-in:",
      `      - { id: ${B}, version: n2:2222222222222222, title: Mountain }`,
    ]);
  });

  it("set keeps the stored entry of a criterion without key matched by its text (D-042)", async () => {
    const opened = await open({
      [REQ.file]: [
        "---",
        `id: ${REQ.id}`,
        "type: system-requirement",
        "status: draft",
        "title: Criteria with validity",
        "acceptance-criteria:",
        "  - text: Given the coast, then it holds there.",
        "    only-in:",
        `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
        "---",
        "",
      ].join("\n"),
    });
    await update(opened, {
      set: {
        "acceptance-criteria": [{ text: "Given the coast, then it holds there.", "only-in": [A, C] }],
      },
    });
    expect(criteria(await read(opened)).slice(1)).toEqual([
      "    text: Given the coast, then it holds there.",
      "    only-in:",
      `      - { id: ${A}, version: n2:1111111111111111, title: Coast }`,
      `      - { id: ${C}, version: n2:<v>, title: Desert }`,
    ]);
  });

  it("keeps a validity of another form when the criteria are set in another order", async () => {
    const file = [
      "---",
      `id: ${REQ.id}`,
      "type: system-requirement",
      "status: draft",
      "title: Criteria with validity",
      "acceptance-criteria:",
      "  - key: kone",
      "    text: One.",
      "    only-in:",
      `      id: ${A}`,
      "  - key: ktwo",
      "    text: Two.",
      "    only-in: VAR-00000000aa01",
      "---",
      "",
    ].join("\n");
    const opened = await open({ [REQ.file]: file });
    await update(opened, { set: { "acceptance-criteria": ["Two.", "One."] } });
    expect(criteria(await read(opened))).toEqual([
      "  - key: ktwo",
      "    text: Two.",
      "    only-in: VAR-00000000aa01",
      "  - key: kone",
      "    text: One.",
      "    only-in:",
      `      id: ${A}`,
    ]);
  });
});
