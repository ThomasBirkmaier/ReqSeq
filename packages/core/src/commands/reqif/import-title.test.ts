// The title from the first of several mapped attributes that has a value (SR-167), on
// SR-004/one-repository with fixtures/SR-167/titles: a file after the pattern of a StrictDoc export,
// headings in ReqIF.ChapterName and requirements in ReqIF.Name within one SPEC-OBJECT-TYPE.
import { readFileSync } from "node:fs";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

type Imported = CommandOutput<"reqif.import">;

const sample = (name: string): string =>
  readFileSync(new URL(`../../../../../fixtures/SR-167/titles/${name}`, import.meta.url), "utf8");
const FILE = sample("sample2.reqif");
const MAPPING = sample("strictdoc.yaml");

const INPUT = { file: "in/sample2.reqif", mapping: "reqif/strictdoc.yaml", delivery: "Lieferung 1" };

const open = async (mapping = MAPPING, file = FILE): Promise<Workspace> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-004/one-repository",
    files: { "in/sample2.reqif": file, "reqif/strictdoc.yaml": mapping },
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return workspace;
};

/** The mapping with `attributes` as given. */
const mapping = (...attributes: string[]): string =>
  [
    "reqseq-reqif-mapping: 1",
    "source: { name: StrictDoc }",
    "types: [{ source: Requirement, type: system-requirement }]",
    "attributes:",
    ...attributes.map((a) => `  - ${a}`),
    "",
  ].join("\n");

/** The import of the file and the title of each element by the IDENTIFIER of its SPEC-OBJECT. */
const titles = async (workspace: Workspace): Promise<{ out: Imported; titles: Record<string, string> }> => {
  const out = (await invoke("reqif.import", INPUT, { workspace })) as Imported;
  const entries: [string, string][] = [];
  for (const { identifier, id } of out.created) {
    const got = (await invoke("element.get", { ref: id }, { workspace })) as CommandOutput<"element.get">;
    entries.push([identifier, got.element.title]);
  }
  return { out, titles: Object.fromEntries(entries) };
};

describe("reqif.import: the title from several attributes (SR-167)", () => {
  it("[SR-167/AK-krcd] takes the title from the first title attribute with a value, in the order of the mapping file or the saved mapping", async () => {
    const { titles: got } = await titles(await open());
    expect([got["SEC-1"], got["REQ-1"]]).toEqual(["Wind", "Measure the wind"]);
    const workspace = await open(mapping("{ source: ReqIF.Text, property: text }"));
    await invoke(
      "reqif.saveMapping",
      {
        file: path.join(workspace.root, "reqif", "strictdoc.yaml"),
        mapping: {
          "reqseq-reqif-mapping": 1,
          source: { name: "StrictDoc" },
          types: [{ source: "Requirement", type: "system-requirement" }],
          attributes: [
            { source: "ReqIF.Name", property: "title" },
            { source: "ReqIF.ChapterName", property: "title" },
            { source: "ReqIF.Name", "source-type": "Requirement", property: "title" },
            { source: "ReqIF.Text", property: "text" },
          ],
        },
      },
      { workspace },
    );
    const { titles: saved } = await titles(workspace);
    // ReqIF.Name counts at its entry with source-type, the third, so REQ-2 gets its chapter name.
    expect([saved["SEC-1"], saved["REQ-1"], saved["REQ-2"]]).toEqual(["Wind", "Measure the wind", "Display"]);
  });

  it("[SR-167/AK-krcd] orders two attributes of one entry as their SPEC-OBJECT-TYPE does, the loss naming them by IDENTIFIER", async () => {
    // A second attribute named ReqIF.Name before ReqIF.ChapterName, with a value of REQ-2.
    const file = FILE.replace(
      '            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="ad-chapter"',
      '            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="ad-alias" LONG-NAME="ReqIF.Name"><TYPE><DATATYPE-DEFINITION-STRING-REF>dt-string</DATATYPE-DEFINITION-STRING-REF></TYPE></ATTRIBUTE-DEFINITION-STRING>\n            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="ad-chapter"',
    ).replace(
      '<ATTRIBUTE-VALUE-STRING THE-VALUE="Show the wind">',
      '<ATTRIBUTE-VALUE-STRING THE-VALUE="Alias"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>ad-alias</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING><ATTRIBUTE-VALUE-STRING THE-VALUE="Show the wind">',
    );
    const workspace = await open(
      mapping(
        "{ source: ReqIF.Name, property: title }",
        "{ source: ReqIF.Text, property: text }",
        "{ source: ReqIF.ChapterName, omit: true }",
      ),
      file,
    );
    const { out, titles: got } = await titles(workspace);
    expect(got["REQ-2"]).toBe("Alias");
    expect(out.losses.filter((l) => l.identifier === "REQ-2" && l.code === "unused-title-attribute")).toEqual(
      [expect.objectContaining({ reason: "ad-name has a value, but the title is taken from ad-alias" })],
    );
  });

  it("[SR-167/AK-ybgb] takes the first attribute with a value and reports each further one with a value as a loss", async () => {
    const { out, titles: got } = await titles(await open());
    const id = out.created.find((c) => c.identifier === "REQ-2")?.id;
    expect(got["REQ-2"]).toBe("Display");
    // A chapter name of white space only (no-break space, tab, space) has no value.
    expect(got["REQ-3"]).toBe("Store the wind");
    expect(out.losses).toEqual([
      {
        identifier: "REQ-2",
        kind: "spec-object",
        id,
        code: "unused-title-attribute",
        reason: "ReqIF.Name has a value, but the title is taken from ReqIF.ChapterName",
      },
    ]);
  });

  it("[SR-167/AK-krcd] [SR-167/AK-ybgb] follows the order of the mapping where the delivery has the attributes in another one", async () => {
    // The type and REQ-2 have ReqIF.ChapterName first.
    const { out, titles: got } = await titles(
      await open(
        mapping(
          "{ source: ReqIF.Name, property: title }",
          "{ source: ReqIF.ChapterName, property: title }",
          "{ source: ReqIF.Text, property: text }",
        ),
      ),
    );
    expect([got["SEC-1"], got["REQ-1"], got["REQ-2"]]).toEqual(["Wind", "Measure the wind", "Show the wind"]);
    expect(out.losses.map((l) => [l.identifier, l.code, l.reason])).toEqual([
      [
        "REQ-2",
        "unused-title-attribute",
        "ReqIF.ChapterName has a value, but the title is taken from ReqIF.Name",
      ],
    ]);
  });

  it("[SR-167/AK-ybgb] counts a DEFAULT-VALUE, and reports an unused XHTML attribute without the losses of its conversion", async () => {
    // ReqIF.ChapterName has a DEFAULT-VALUE; texts with an element a plain text cannot hold.
    const span = '<xhtml:span class="x">wind</xhtml:span>';
    const file = FILE.replace(
      'LONG-NAME="ReqIF.ChapterName"><TYPE><DATATYPE-DEFINITION-STRING-REF>dt-string</DATATYPE-DEFINITION-STRING-REF></TYPE>',
      'LONG-NAME="ReqIF.ChapterName"><TYPE><DATATYPE-DEFINITION-STRING-REF>dt-string</DATATYPE-DEFINITION-STRING-REF></TYPE><DEFAULT-VALUE><ATTRIBUTE-VALUE-STRING THE-VALUE="General"/></DEFAULT-VALUE>',
    )
      .replace("The station measures the wind speed.", `Measure the ${span}.`)
      .replace("Values are kept for a year.", '<xhtml:span class="x"> </xhtml:span>');
    const workspace = await open(
      mapping(
        "{ source: ReqIF.ChapterName, property: title }",
        "{ source: ReqIF.Text, property: title }",
        "{ source: ReqIF.Name, omit: true }",
      ),
      file,
    );
    const { out, titles: got } = await titles(workspace);
    expect([got["SEC-1"], got["REQ-1"], got["REQ-2"], got["REQ-4"]]).toEqual([
      "Wind",
      "General",
      "Display",
      "Retention",
    ]);
    const lost = (identifier: string): string[][] =>
      out.losses.filter((l) => l.identifier === identifier).map((l) => [l.code, l.reason]);
    expect(lost("REQ-1")).toEqual([
      ["omitted-attribute", "the mapping omits its attribute ReqIF.Name"],
      ["unused-title-attribute", "ReqIF.Text has a value, but the title is taken from ReqIF.ChapterName"],
    ]);
    // A title attribute without a value keeps the losses of its conversion (SR-053).
    expect(lost("REQ-4")).toEqual([
      ["omitted-attribute", "the mapping omits its attribute ReqIF.Name"],
      ["xhtml-element", "ReqIF.Text: XHTML span has no form in a plain text; its text is kept"],
    ]);
  });

  it("[SR-167/AK-vtns] gives an object without a value in any title attribute, also only one, the title it gets without one", async () => {
    const { titles: got } = await titles(await open());
    // No value: empty, a no-break space, and a line feed, an em space and a next line (U+0085).
    expect([got["REQ-4"], got["REQ-5"]]).toEqual(["Retention", "REQ-5"]);
    const text = "{ source: ReqIF.Text, property: text }";
    const { titles: without } = await titles(
      await open(
        mapping("{ source: ReqIF.ChapterName, omit: true }", "{ source: ReqIF.Name, omit: true }", text),
      ),
    );
    const { titles: one } = await titles(
      await open(
        mapping("{ source: ReqIF.Name, property: title }", "{ source: ReqIF.ChapterName, omit: true }", text),
      ),
    );
    expect([without["SEC-1"], without["REQ-4"], without["REQ-5"]]).toEqual(["SEC-1", "Retention", "REQ-5"]);
    expect([one["SEC-1"], one["REQ-4"], one["REQ-5"]]).toEqual(["SEC-1", "Retention", "REQ-5"]);
  });
});
