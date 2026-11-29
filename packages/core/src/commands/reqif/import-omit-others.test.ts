// A mapping that leaves out what it does not name (`omit-others: true`, SR-169) on
// SR-004/one-repository with fixtures/SR-169/omit-others: export.reqif has more types, attributes
// and relation types than doors.yaml names; doors-explicit.yaml names each of them with `omit: true`.
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

type Analysis = CommandOutput<"reqif.analyze">;
type Imported = CommandOutput<"reqif.import">;

const fixtureFile = (name: string): string =>
  readFileSync(new URL(`../../../../../fixtures/SR-169/omit-others/${name}`, import.meta.url), "utf8");

const FILE = "in/export.reqif";
const MAPPING = "reqif/doors.yaml";
const EXPLICIT = "reqif/explicit.yaml";
const DOORS = fixtureFile("doors.yaml");

const open = async (
  files: Readonly<Record<string, string>> = {},
): Promise<{ fixture: FixtureWorkspace; workspace: Workspace }> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-004/one-repository",
    files: {
      [FILE]: fixtureFile("export.reqif"),
      [MAPPING]: DOORS,
      [EXPLICIT]: fixtureFile("doors-explicit.yaml"),
      ...files,
    },
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { fixture, workspace };
};

const analyze = async (workspace: Workspace, mapping: string): Promise<Analysis> =>
  (await invoke("reqif.analyze", { file: FILE, mapping }, { workspace })) as Analysis;

const importWith = async (workspace: Workspace, mapping: string): Promise<Imported> =>
  (await invoke("reqif.import", { file: FILE, mapping, delivery: "1" }, { workspace })) as Imported;

const refusal = async (workspace: Workspace, mapping: string): Promise<CommandError> => {
  try {
    await importWith(workspace, mapping);
  } catch (error) {
    if (error instanceof CommandError) {
      return error;
    }
    throw error;
  }
  throw new Error("reqif.import did not fail");
};

/** The losses without the UUIDs, which differ from one import to the next. */
const withoutIds = (losses: Imported["losses"]): unknown[] => losses.map(({ id: _id, ...loss }) => loss);

/** DOORS without `omit-others`. */
const WITHOUT = DOORS.replace("omit-others: true\n", "");

const unusedCodes = (problems: Analysis["problems"]): unknown[] =>
  (problems ?? []).filter((p) => p.code === "reqif.mapping-entry-unused");

describe("a mapping that leaves out what it does not name (SR-169)", () => {
  it("[SR-169/AK-q6qs] lists no type, relation type or attribute it does not name as unmapped, and the import is not refused", async () => {
    const { fixture, workspace } = await open();
    const analysis = await analyze(workspace, MAPPING);
    expect(analysis.unmapped).toEqual([]);
    expect(analysis.new).toEqual([{ identifier: "REQ-1" }, { identifier: "REQ-2" }]);
    // An entry that omits names its attribute too: no other attribute of Heading or of the type is needed.
    await fs.writeFile(
      fixture.path(MAPPING),
      DOORS.replace("attributes:", "  - { source: Heading, omit: true }\nattributes:").replace(
        "relations:",
        "  - { source: Comment, source-type: Requirement, omit: true }\nrelations:",
      ),
    );
    const out = await importWith(workspace, MAPPING);
    expect(out.created.map((c) => c.identifier)).toEqual(["REQ-1", "REQ-2"]);
    expect(out.problems).toEqual([]);
  });

  it("[SR-169/AK-q6qs] saves omit-others with reqif.saveMapping and keeps it in the file", async () => {
    const { fixture, workspace } = await open();
    const mapping = {
      ...(parse(DOORS) as Record<string, unknown>),
      source: { name: "DOORS" },
    };
    await invoke("reqif.saveMapping", { file: "reqif/saved.yaml", mapping }, { workspace });
    const saved = parse(await fs.readFile(fixture.path("reqif/saved.yaml"), "utf8")) as Record<
      string,
      unknown
    >;
    expect(saved["omit-others"]).toBe(true);
    // In the schema's order, after target and before types.
    expect(Object.keys(saved)).toEqual([
      "reqseq-reqif-mapping",
      "source",
      "omit-others",
      "types",
      "attributes",
      "relations",
    ]);
    expect((await analyze(workspace, "reqif/saved.yaml")).unmapped).toEqual([]);
  });

  it("[SR-169/AK-wvfy] reports in analysis and import the same losses as a mapping that omits each of them with omit: true, a DEFAULT-VALUE included and nothing for an attribute without values", async () => {
    const { workspace } = await open();
    const others = await analyze(workspace, MAPPING);
    const explicit = await analyze(workspace, EXPLICIT);
    expect(others.losses).toEqual(explicit.losses);
    expect(others.losses).toEqual([
      {
        identifier: "REQ-1",
        kind: "spec-object",
        code: "omitted-attribute",
        reason: "the mapping omits its attribute Priority",
      },
      {
        identifier: "REQ-1",
        kind: "spec-object",
        code: "omitted-attribute",
        reason: "the mapping omits its attribute Comment",
      },
      // Owner has only its DEFAULT-VALUE, so each object loses it; Unused has no value and no loss.
      {
        identifier: "REQ-1",
        kind: "spec-object",
        code: "omitted-attribute",
        reason: "the mapping omits its attribute Owner",
      },
      {
        identifier: "REQ-2",
        kind: "spec-object",
        code: "omitted-attribute",
        reason: "the mapping omits its attribute Priority",
      },
      {
        identifier: "REQ-2",
        kind: "spec-object",
        code: "omitted-attribute",
        reason: "the mapping omits its attribute ad-raw",
      },
      {
        identifier: "REQ-2",
        kind: "spec-object",
        code: "omitted-attribute",
        reason: "the mapping omits its attribute Owner",
      },
      {
        identifier: "HEAD-1",
        kind: "spec-object",
        code: "omitted-type",
        reason: "the mapping omits its type Heading",
      },
      {
        identifier: "X-1",
        kind: "spec-object",
        code: "omitted-type",
        reason: "the mapping omits its type ot-nameless",
      },
      {
        identifier: "REL-2",
        kind: "spec-relation",
        code: "omitted-type",
        reason: "the mapping omits its type rt-link",
      },
    ]);
    // The import reports them as well, each on the element it concerns.
    const imported = await importWith(workspace, MAPPING);
    expect(withoutIds(imported.losses)).toEqual(others.losses);
    const second = await open();
    expect(withoutIds((await importWith(second.workspace, EXPLICIT)).losses)).toEqual(others.losses);
  });

  it("[SR-169/AK-wvfy] imports no element when no entry under types names a type of the delivery, each object a loss", async () => {
    const { fixture, workspace } = await open({
      [MAPPING]: DOORS.replace("source: Requirement,", "source: Requirements,"),
    });
    const analysis = await analyze(workspace, MAPPING);
    expect([analysis.unmapped, analysis.new]).toEqual([[], []]);
    expect(analysis.losses.filter((l) => l.code === "omitted-type").map((l) => l.identifier)).toEqual([
      "REQ-1",
      "REQ-2",
      "HEAD-1",
      "X-1",
      // REL-1 is of a mapped relation type: its loss is that its ends are not imported.
      "REL-2",
    ]);
    const out = await importWith(workspace, MAPPING);
    expect([out.created, out.files]).toEqual([[], []]);
    expect(unusedCodes(out.problems)).toHaveLength(1);
    // A mapping without any entry leaves out everything, and has no entry to warn of.
    await fs.writeFile(
      fixture.path(MAPPING),
      "reqseq-reqif-mapping: 1\nsource: { name: DOORS }\nomit-others: true\n",
    );
    const bare = await analyze(workspace, MAPPING);
    expect([bare.unmapped, bare.new, bare.problems]).toEqual([[], [], undefined]);
    expect(bare.losses).toHaveLength(analysis.losses.length);
  });

  it("[SR-169/AK-k6n7] still lists an enumeration value of a mapped attribute that the mapping neither maps nor omits", async () => {
    const mapping = DOORS.replace(
      "relations:",
      "  - { source: Priority, property: requirement-type, values: { High: functional } }\nrelations:",
    );
    const { workspace } = await open({ [MAPPING]: mapping });
    const analysis = await analyze(workspace, MAPPING);
    expect(analysis.unmapped).toEqual([
      { kind: "value", source: "Low", sourceType: "Requirement", attribute: "Priority" },
    ]);
    const error = await refusal(workspace, MAPPING);
    expect([error.code, error.details?.["unmapped"]]).toEqual(["reqif.unmapped", analysis.unmapped]);
  });

  it("[SR-169/AK-hvj3] a mapping without omit-others lists every type, attribute and relation type it does not name", async () => {
    const { workspace } = await open({ [MAPPING]: WITHOUT });
    const analysis = await analyze(workspace, MAPPING);
    expect(analysis.unmapped.map((u) => `${u.kind} ${u.source}`)).toEqual([
      "attribute Priority",
      "attribute Comment",
      "attribute Owner",
      "attribute Unused",
      "attribute ad-raw",
      "type Heading",
      "attribute Heading Text",
      "type ot-nameless",
      "relation rt-link",
    ]);
    const error = await refusal(workspace, MAPPING);
    expect([error.code, error.details?.["unmapped"]]).toEqual(["reqif.unmapped", analysis.unmapped]);
  });

  it("[SR-169/AK-n9d1] warns in analysis and import of each entry under types, relations or attributes that names nothing in the delivery", async () => {
    const mapping = DOORS.replace(
      "attributes:",
      [
        "  - { source: Heding, omit: true }",
        // An entry under types names a SPEC-OBJECT-TYPE, not a relation type.
        "  - { source: satisfies, omit: true }",
        "attributes:",
        // Owner is an attribute of Requirement, not of Heading; Heading Text names one without source-type.
        "  - { source: Owner, source-type: Heading, omit: true }",
        "  - { source: Heading Text, omit: true }",
        "  - { source: ReqIF.Name, source-type: Requirements, omit: true }",
        "  - { source: Nmae, omit: true }",
      ].join("\n"),
    ).replace("relations:", "relations:\n  - { source: satisfied, omit: true }");
    const { workspace } = await open({ [MAPPING]: mapping });
    const warnings = [
      "mapping.types[1] (Heding) names no SPEC-OBJECT-TYPE of the delivery; check its name, or remove it",
      "mapping.types[2] (satisfies) names no SPEC-OBJECT-TYPE of the delivery; check its name, or remove it",
      "mapping.relations[0] (satisfied) names no SPEC-RELATION-TYPE of the delivery; check its name, or remove it",
      "mapping.attributes[0] (Owner of Heading) names no attribute of a SPEC-OBJECT-TYPE of the delivery; check its name, or remove it",
      "mapping.attributes[2] (ReqIF.Name of Requirements) names no attribute of a SPEC-OBJECT-TYPE of the delivery; check its name, or remove it",
      "mapping.attributes[3] (Nmae) names no attribute of a SPEC-OBJECT-TYPE of the delivery; check its name, or remove it",
    ].map((message) => ({ code: "reqif.mapping-entry-unused", severity: "warning", message }));
    const analysis = await analyze(workspace, MAPPING);
    expect(analysis.problems).toEqual(warnings);
    const out = await importWith(workspace, MAPPING);
    expect(out.problems).toEqual(warnings);
  });

  it("[SR-169/AK-n9d1] warns next to the unmapped values of the analysis too, and not for a mapping without omit-others", async () => {
    // A misspelt relation type, as the last entry under relations.
    const typo = "  - { source: satisfied, omit: true }";
    const valued = `${DOORS}${typo}\n`.replace(
      "relations:",
      "  - { source: Priority, property: requirement-type, values: { High: functional } }\nrelations:",
    );
    const { workspace } = await open({ [MAPPING]: valued, "reqif/without.yaml": `${WITHOUT}${typo}\n` });
    const analysis = await analyze(workspace, MAPPING);
    expect(analysis.unmapped).toHaveLength(1);
    expect(unusedCodes(analysis.problems)).toHaveLength(1);
    // SR-169 AK4: without omit-others the entries the delivery lacks are listed, and nothing warns.
    const without = await analyze(workspace, "reqif/without.yaml");
    expect(without.unmapped.length).toBeGreaterThan(1);
    expect(unusedCodes(without.problems)).toEqual([]);
  });
});
