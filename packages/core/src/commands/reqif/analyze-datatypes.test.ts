// The datatype, MULTI-VALUED and enumeration values of each unmapped attribute (SR-168) on
// SR-004/one-repository with fixtures/SR-168/datatypes/export.reqif: one attribute of each datatype,
// enumerations with and without LONG-NAMEs, one without values and two whose datatype the file does
// not define.
import { readFileSync } from "node:fs";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

type Analysis = CommandOutput<"reqif.analyze">;
type Unmapped = Analysis["unmapped"][number];
type Imported = CommandOutput<"reqif.import">;

const EXPORT = readFileSync(
  new URL("../../../../../fixtures/SR-168/datatypes/export.reqif", import.meta.url),
  "utf8",
);
const FILE = "in/export.reqif";

/** The attributes of type Requirement as the list names them. */
const ATTRIBUTES = (
  [
    ["ReqIF.Name", "string"],
    ["ReqIF.Text", "xhtml"],
    ["Effort", "integer"],
    ["Weight", "real"],
    ["Due", "date"],
    ["Safety", "boolean"],
  ] as const
).map(([source, datatype]): Unmapped => ({
  kind: "attribute",
  source,
  sourceType: "Requirement",
  datatype,
  // MULTI-VALUED as the file has it, for any datatype: Weight, a REAL, has MULTI-VALUED="true".
  multiValued: source === "Weight",
}));
const ENUMERATIONS: readonly Unmapped[] = [
  {
    kind: "attribute",
    source: "Priority",
    sourceType: "Requirement",
    datatype: "enumeration",
    multiValued: false,
    values: ["1", "2", "3", "4"],
  },
  // Without LONG-NAME, and a LONG-NAME two values share: by IDENTIFIER.
  {
    kind: "attribute",
    source: "State",
    sourceType: "Requirement",
    datatype: "enumeration",
    multiValued: true,
    values: ["Open", "ev-nameless", "ev-done-1", "ev-done-2"],
  },
  // No values; MULTI-VALUED left out.
  {
    kind: "attribute",
    source: "Tags",
    sourceType: "Requirement",
    datatype: "enumeration",
    multiValued: false,
    values: [],
  },
  // A datatype the file does not define: the kind of the ATTRIBUTE-DEFINITION, no values.
  {
    kind: "attribute",
    source: "Legacy",
    sourceType: "Requirement",
    datatype: "enumeration",
    multiValued: true,
    values: [],
  },
  { kind: "attribute", source: "ad-old", sourceType: "Requirement", datatype: "date", multiValued: false },
];
/** The list without mapping; the attributes of relation and specification types are not listed. */
const UNMAPPED: readonly Unmapped[] = [
  { kind: "type", source: "Requirement" },
  ...ATTRIBUTES,
  ...ENUMERATIONS,
  { kind: "relation", source: "trace" },
];

const open = async (files: Readonly<Record<string, string>> = {}): Promise<Workspace> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-004/one-repository",
    files: { [FILE]: EXPORT, ...files },
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return workspace;
};

const analyze = async (workspace: Workspace, input: Record<string, unknown>): Promise<Analysis> =>
  (await invoke("reqif.analyze", input, { workspace })) as Analysis;

const refusal = async (workspace: Workspace, input: Record<string, unknown>): Promise<CommandError> => {
  try {
    await invoke("reqif.import", input, { workspace });
  } catch (error) {
    if (error instanceof CommandError) {
      return error;
    }
    throw error;
  }
  throw new Error("reqif.import did not fail");
};

/** A mapping of the type only: every attribute and the relation type stay unmapped. */
const TYPE_ONLY = [
  "reqseq-reqif-mapping: 1",
  "source: { name: Other }",
  "types: [{ source: Requirement, type: system-requirement }]",
  "",
].join("\n");

/** Where the mapping of AK3 puts each enumeration attribute, and the choice each value goes to. */
const CHOICES: Readonly<Record<string, { readonly property: string; readonly choice: string }>> = {
  Priority: { property: "requirement-type", choice: "functional" },
  State: { property: "verification-method", choice: "test" },
};

/** The mapping that completes each entry of `unmapped` (SR-055 AK2), from the entry alone. */
const completed = (unmapped: readonly Unmapped[]): Record<string, unknown> => {
  const attribute = (u: Unmapped): Record<string, unknown> => {
    const own = { "source-type": u.sourceType, source: u.source };
    const target = CHOICES[u.source];
    if (target !== undefined) {
      const values = Object.fromEntries((u.values ?? []).map((v) => [v, target.choice]));
      return { ...own, property: target.property, values };
    }
    return u.source === "ReqIF.Name"
      ? { ...own, property: "title" }
      : u.source === "ReqIF.Text"
        ? { ...own, property: "text" }
        : { ...own, omit: true };
  };
  return {
    "reqseq-reqif-mapping": 1,
    source: { name: "Other" },
    types: unmapped
      .filter((u) => u.kind === "type")
      .map((u) => ({ source: u.source, type: "system-requirement" })),
    attributes: unmapped.filter((u) => u.kind === "attribute").map(attribute),
    relations: unmapped.filter((u) => u.kind === "relation").map((u) => ({ source: u.source, omit: true })),
  };
};

describe("datatype and values of each unmapped attribute (SR-168)", () => {
  it("[SR-168/AK-ddx9] reqif.analyze and the refused reqif.import name the datatype and MULTI-VALUED of each unmapped attribute, by the ATTRIBUTE-DEFINITION where the file does not define the datatype", async () => {
    const workspace = await open({ "reqif/other.yaml": TYPE_ONLY });
    const analysis = await analyze(workspace, { file: FILE });
    expect(analysis.unmapped).toEqual(UNMAPPED);
    // The same attributes through a mapping of their type, and in the refusal of the import.
    const mapped = await analyze(workspace, { file: FILE, mapping: "reqif/other.yaml" });
    expect(mapped.unmapped).toEqual([...ATTRIBUTES, ...ENUMERATIONS, { kind: "relation", source: "trace" }]);
    const error = await refusal(workspace, { file: FILE, mapping: "reqif/other.yaml", delivery: "1" });
    expect(error.code).toBe("reqif.unmapped");
    expect(error.details?.["unmapped"]).toEqual(mapped.unmapped);
  });

  it("[SR-168/AK-nrgx] an unmapped ENUMERATION attribute names every value in file order, by LONG-NAME or IDENTIFIER, before a property is chosen; none for an enumeration without values or an undefined datatype", async () => {
    const workspace = await open();
    const byName = new Map((await analyze(workspace, { file: FILE })).unmapped.map((u) => [u.source, u]));
    expect(byName.get("Priority")?.values).toEqual(["1", "2", "3", "4"]);
    expect(byName.get("State")?.values).toEqual(["Open", "ev-nameless", "ev-done-1", "ev-done-2"]);
    expect(byName.get("Tags")?.values).toEqual([]);
    expect(byName.get("Legacy")?.values).toEqual([]);
    // No other datatype has values, and no type or relation type has a datatype.
    expect(byName.get("ReqIF.Name")).not.toHaveProperty("values");
    expect(byName.get("Requirement")).toEqual({ kind: "type", source: "Requirement" });
    expect(byName.get("trace")).toEqual({ kind: "relation", source: "trace" });
  });

  it("[SR-168/AK-mskq] a mapping that completes each entry of the list, the values of the attributes mapped to a property with fixed values included, is not refused with reqif.unmapped", async () => {
    const workspace = await open();
    const { unmapped } = await analyze(workspace, { file: FILE });
    await invoke(
      "reqif.saveMapping",
      { file: "reqif/other.yaml", mapping: completed(unmapped) },
      { workspace },
    );
    expect((await analyze(workspace, { file: FILE, mapping: "reqif/other.yaml" })).unmapped).toEqual([]);
    const out = (await invoke(
      "reqif.import",
      { file: FILE, mapping: "reqif/other.yaml", delivery: "1" },
      { workspace },
    )) as Imported;
    expect(out.created.map((c) => c.identifier)).toEqual(["REQ-1"]);
    const created = (await invoke(
      "element.get",
      { ref: out.created[0]?.id },
      { workspace },
    )) as CommandOutput<"element.get">;
    // The values by LONG-NAME and by IDENTIFIER both went to their choice.
    expect(created.element.properties).toMatchObject({
      "requirement-type": "functional",
      "verification-method": "test",
    });
  });
});
