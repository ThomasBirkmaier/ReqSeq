// The text and the properties from the first of several mapped attributes that has a value (SR-053
// AK4), on SR-004/one-repository: a type whose attributes H, B, D and E go to the targets a mapping names.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

type Imported = CommandOutput<"reqif.import">;
type Values = Readonly<Partial<Record<"H" | "B" | "D" | "E", string>>>;

/** H and B are XHTML, D is a STRING with a DEFAULT-VALUE where `standard` gives one, E an ENUMERATION. */
const KINDS = { H: "XHTML", B: "XHTML", D: "STRING", E: "ENUMERATION" } as const;

const valueOf = (name: keyof typeof KINDS, value: string): string => {
  const kind = KINDS[name];
  const definition = `<DEFINITION><ATTRIBUTE-DEFINITION-${kind}-REF>a-${name}</ATTRIBUTE-DEFINITION-${kind}-REF></DEFINITION>`;
  if (kind === "XHTML") {
    return `<ATTRIBUTE-VALUE-XHTML>${definition}<THE-VALUE><xhtml:div>${value}</xhtml:div></THE-VALUE></ATTRIBUTE-VALUE-XHTML>`;
  }
  return kind === "ENUMERATION"
    ? `<ATTRIBUTE-VALUE-ENUMERATION>${definition}<VALUES>${value === "" ? "" : `<ENUM-VALUE-REF>${value}</ENUM-VALUE-REF>`}</VALUES></ATTRIBUTE-VALUE-ENUMERATION>`
    : `<ATTRIBUTE-VALUE-${kind} THE-VALUE="${value}">${definition}</ATTRIBUTE-VALUE-${kind}>`;
};

/** A delivery with one SPEC-OBJECT per entry of `objects`, its values in the order given. */
const delivery = (objects: Readonly<Record<string, Values>>, standard?: string): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<REQ-IF xmlns="http://www.omg.org/spec/ReqIF/20110401/reqif.xsd" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    '<THE-HEADER><REQ-IF-HEADER IDENTIFIER="h"/></THE-HEADER><CORE-CONTENT><REQ-IF-CONTENT><DATATYPES>',
    '<DATATYPE-DEFINITION-XHTML IDENTIFIER="dt-XHTML"/><DATATYPE-DEFINITION-STRING IDENTIFIER="dt-STRING"/>',
    '<DATATYPE-DEFINITION-ENUMERATION IDENTIFIER="dt-ENUMERATION"><SPECIFIED-VALUES><ENUM-VALUE IDENTIFIER="High"><PROPERTIES><EMBEDDED-VALUE KEY="0" OTHER-CONTENT=""/></PROPERTIES></ENUM-VALUE></SPECIFIED-VALUES></DATATYPE-DEFINITION-ENUMERATION>',
    '</DATATYPES><SPEC-TYPES><SPEC-OBJECT-TYPE IDENTIFIER="ot" LONG-NAME="Requirement"><SPEC-ATTRIBUTES>',
    ...Object.entries(KINDS).map(
      ([name, kind]) =>
        `<ATTRIBUTE-DEFINITION-${kind} IDENTIFIER="a-${name}" LONG-NAME="${name}"><TYPE><DATATYPE-DEFINITION-${kind}-REF>dt-${kind}</DATATYPE-DEFINITION-${kind}-REF></TYPE>${
          name === "D" && standard !== undefined
            ? `<DEFAULT-VALUE><ATTRIBUTE-VALUE-STRING THE-VALUE="${standard}"/></DEFAULT-VALUE>`
            : ""
        }</ATTRIBUTE-DEFINITION-${kind}>`,
    ),
    "</SPEC-ATTRIBUTES></SPEC-OBJECT-TYPE></SPEC-TYPES><SPEC-OBJECTS>",
    ...Object.entries(objects).map(
      ([id, values]) =>
        `<SPEC-OBJECT IDENTIFIER="${id}"><VALUES>${Object.entries(values)
          .map(([name, value]) => valueOf(name as keyof typeof KINDS, value))
          .join("")}</VALUES><TYPE><SPEC-OBJECT-TYPE-REF>ot</SPEC-OBJECT-TYPE-REF></TYPE></SPEC-OBJECT>`,
    ),
    "</SPEC-OBJECTS></REQ-IF-CONTENT></CORE-CONTENT></REQ-IF>",
  ].join("\n");

/** A mapping of the attributes to `targets`, in their order; the others are omitted. */
const mapping = (...targets: readonly (readonly [keyof typeof KINDS, string])[]): string =>
  [
    "reqseq-reqif-mapping: 1",
    "source: { name: Kunde A }",
    "omit-others: true",
    "types: [{ source: Requirement, type: system-requirement }]",
    "attributes:",
    ...targets.map(([source, target]) => `  - { source: ${source}, property: ${target} }`),
    "",
  ].join("\n");

const IMPORT = { file: "in/a.reqif", mapping: "reqif/a.yaml", delivery: "1" };

const open = async (file: string, map: string, files: Readonly<Record<string, string>> = {}) => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-004/one-repository",
    files: { "in/a.reqif": file, "reqif/a.yaml": map, ...files },
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { fixture, workspace };
};

const run = async (workspace: Workspace): Promise<Imported> =>
  (await invoke("reqif.import", IMPORT, { workspace })) as Imported;

const elementOf = async (workspace: Workspace, out: Imported, identifier: string) => {
  const ref = out.created.find((c) => c.identifier === identifier)?.id ?? "";
  return ((await invoke("element.get", { ref }, { workspace })) as CommandOutput<"element.get">).element;
};

/** The losses but the omitted attributes, as IDENTIFIER, code and reason. */
const lossesOf = (out: Pick<Imported, "losses">): string[][] =>
  out.losses.filter((l) => l.code !== "omitted-attribute").map((l) => [l.identifier, l.code, l.reason]);

const unused = (identifier: string, further: string, target: string, taken: string): string[] => [
  identifier,
  "unused-attribute",
  `${further} has a value, but ${target} is taken from ${taken}`,
];

describe("reqif.import: the text and a property from several attributes (SR-053 AK4)", () => {
  it("[SR-053/AK-fkgr] takes the text from the first attribute with a value in the order of the mapping, and lists each further one with a value in the analysis and the import", async () => {
    const { workspace } = await open(
      delivery({
        both: { H: "Heading", B: "Body" },
        "second-empty": { H: "Heading", B: " &#160;" },
        "first-empty": { B: "", H: "Heading" },
        none: { H: "&#8195;", B: "" },
        same: { H: "Same", B: "Same" },
      }),
      mapping(["B", "text"], ["H", "text"]),
    );
    const analysis = (await invoke(
      "reqif.analyze",
      { file: IMPORT.file, mapping: IMPORT.mapping },
      { workspace },
    )) as CommandOutput<"reqif.analyze">;
    const expected = [unused("both", "H", "the text", "B"), unused("same", "H", "the text", "B")];
    expect(lossesOf(analysis)).toEqual(expected);
    const out = await run(workspace);
    expect(lossesOf(out)).toEqual(expected);
    const texts = await Promise.all(
      out.created.map(
        async ({ identifier }) => (await elementOf(workspace, out, identifier)).text?.trim() ?? "",
      ),
    );
    expect(texts).toEqual(["Body", "Heading", "Heading", "", "Same"]);
  });

  it("[SR-053/AK-fkgr] takes a property from the first attribute with a value, also a DEFAULT-VALUE", async () => {
    const { workspace } = await open(
      delivery(
        {
          "default-first": { H: "Reason" },
          "own-empty": { D: "", H: "Reason" },
        },
        "Standard",
      ),
      mapping(["D", "rationale"], ["H", "rationale"]),
    );
    const out = await run(workspace);
    expect(lossesOf(out)).toEqual([unused("default-first", "H", "rationale", "D")]);
    const rationale = async (id: string): Promise<unknown> =>
      (await elementOf(workspace, out, id)).properties["rationale"];
    expect([await rationale("default-first"), await rationale("own-empty")]).toEqual(["Standard", "Reason"]);
  });

  it("[SR-053/AK-fkgr] takes the acceptance criteria from one attribute only, the first with an item", async () => {
    const { workspace } = await open(
      delivery({ first: { E: "High", H: "Works" }, second: { E: "", H: "Works" }, none: { E: "", H: "" } }),
      mapping(["E", "acceptance-criteria"], ["H", "acceptance-criteria"]),
    );
    const out = await run(workspace);
    expect(lossesOf(out)).toEqual([unused("first", "H", "acceptance-criteria", "E")]);
    const criteria = async (id: string): Promise<unknown> =>
      (await elementOf(workspace, out, id)).properties["acceptance-criteria"];
    expect([await criteria("first"), await criteria("second")]).toEqual([
      [expect.objectContaining({ text: "High" })],
      [expect.objectContaining({ text: "Works" })],
    ]);
    expect(await criteria("none")).toBeUndefined();
  });

  it("[SR-053/AK-fkgr] leaves out the image and the conversion losses of a further attribute, and counts an image as a value", async () => {
    const image = (name: string): string =>
      `<xhtml:object data="${name}.png" type="image/png"></xhtml:object><xhtml:span style="color:red">${name === "rose" ? "" : "x"}</xhtml:span>`;
    const { fixture, workspace } = await open(
      delivery({ picture: { H: image("gust"), B: image("rose") } }),
      mapping(["B", "text"], ["H", "text"]),
      { "in/rose.png": "rose", "in/gust.png": "gust" },
    );
    const out = await run(workspace);
    expect(lossesOf(out).filter(([, , reason]) => reason?.startsWith("H") === true)).toEqual([
      unused("picture", "H", "the text", "B"),
    ]);
    const copies = out.files.filter((file) => file.endsWith(".png")).map((file) => path.posix.basename(file));
    expect(copies).toEqual(["rose.png"]);
    const element = await elementOf(workspace, out, "picture");
    expect(element.text).toContain("rose.png");
    // The image left out does not count to the import version (D-057).
    const file = await fs.readFile(fixture.path(out.files.find((f) => f.endsWith(".md")) ?? ""), "utf8");
    expect(file).toContain(`import-version: ${element.version ?? ""}`);
  });

  it("[SR-053/AK-fkgr] takes no XHTML without text for a value, whatever Markdown its elements give", async () => {
    const blank = {
      heading: "<xhtml:h1/>",
      list: "<xhtml:ul><xhtml:li/></xhtml:ul>",
      table: "<xhtml:table><xhtml:tr><xhtml:td>&#160;</xhtml:td></xhtml:tr></xhtml:table>",
      breaks: "<xhtml:p>&#160;<xhtml:br/>&#160;</xhtml:p>",
      rule: "<xhtml:hr/>",
    };
    const { workspace } = await open(
      delivery(Object.fromEntries(Object.entries(blank).map(([id, B]) => [id, { B, H: "Heading" }]))),
      mapping(["B", "text"], ["H", "text"]),
    );
    const out = await run(workspace);
    expect(lossesOf(out).filter(([, code]) => code === "unused-attribute")).toEqual([]);
    for (const id of Object.keys(blank)) {
      expect([id, (await elementOf(workspace, out, id)).text?.trim()]).toEqual([id, "Heading"]);
    }
  });

  it("[SR-053/AK-fkgr] takes an image that is not copied for no value and still reports it, but keeps its name when no other attribute goes there", async () => {
    const lost = '<xhtml:object data="gone.png" type="image/png">Plan</xhtml:object>';
    const file = delivery({ picture: { B: lost, H: "Heading" } });
    const missing = ["picture", "image-missing", "B: the image gone.png is not next to the ReqIF file"];
    for (const [targets, text] of [
      [
        [
          ["B", "text"],
          ["H", "text"],
        ],
        "Heading",
      ],
      [
        [
          ["H", "text"],
          ["B", "text"],
        ],
        "Heading",
      ],
      [[["B", "text"]], "Plan"],
    ] as const) {
      const { workspace } = await open(file, mapping(...targets));
      const out = await run(workspace);
      expect(lossesOf(out)).toEqual([missing]);
      expect((await elementOf(workspace, out, "picture")).text?.trim()).toBe(text);
    }
  });

  it("[SR-053/AK-fkgr] an element imported with the last value counts as changed once, as a conflict when it was edited", async () => {
    const file = delivery({ kept: { H: "Heading", B: "Body" }, edited: { H: "Heading", B: "Body" } });
    // What the import wrote when the last attribute won: the text of B.
    const { fixture, workspace } = await open(file, mapping(["B", "text"]));
    const before = await run(workspace);
    await fs.writeFile(fixture.path("reqif/a.yaml"), mapping(["H", "text"], ["B", "text"]));
    const ref = before.created.find((c) => c.identifier === "edited")?.id ?? "";
    const got = (await invoke("element.get", { ref }, { workspace })) as CommandOutput<"element.get">;
    await invoke(
      "element.update",
      { ref, text: "Edited", expectedFileSha256: got.fileSha256 },
      { workspace },
    );
    const analyze = async () =>
      (await invoke(
        "reqif.analyze",
        { file: IMPORT.file, mapping: IMPORT.mapping },
        { workspace },
      )) as CommandOutput<"reqif.analyze">;
    const analysis = await analyze();
    expect(analysis.changed.map((o) => o.identifier)).toEqual(["kept", "edited"]);
    expect(analysis.conflicts.map((o) => o.identifier)).toEqual(["edited"]);
    await invoke("reqif.import", { ...IMPORT, take: ["edited"] }, { workspace });
    expect((await analyze()).changed).toEqual([]);
  });
});
