// Cross-access scenarios of reqif.import, in addition to the default one (cross-access.test.ts).
import { readFileSync } from "node:fs";
import type { FixtureOptions } from "@reqseq/testkit";
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";
import {
  DATATYPES,
  DELIVERY,
  FIRST_IMPORT,
  NEW_CRITERION_KEYS,
  OMIT_OTHERS,
  PARTIAL_DELIVERY,
  PARTIAL_MAPPING,
  REPEAT,
  REPEATED,
  TITLES,
  coreOutput,
  imported,
} from "../../fixtures.js";

/** The metamodel of SR-004/one-repository as the fixture holds it (SR-054 AK3). */
const STANDARD_MODEL = readFileSync(
  new URL("../../../../../../fixtures/SR-004/one-repository/metamodel/standard-model.yaml", import.meta.url),
  "utf8",
);
/** The saved mapping of DELIVERY without its entry for the source type Heading (SR-054 AK3). */
const WITHOUT_HEADING = [
  "reqseq-reqif-mapping: 1",
  "source: { name: Kunde A }",
  "types: [{ source: Customer Requirement, type: system-requirement }]",
  "attributes:",
  "  - { source: ReqIF.Name, property: title }",
  "  - { source: ReqIF.Text, property: text }",
  "  - { source: Priority, property: requirement-type, values: { High: functional, Low: quality } }",
  "  - { source: Internal Comment, omit: true }",
  "relations: [{ source: satisfies, kind: derives-from }]",
  "",
].join("\n");
/**
 * DELIVERY with a RELATION-GROUP of REL-1, which the import does not take over (SR-053 AK2, #941):
 * with it the delivery holds every kind of loss of SR-053 AK2 the fixture can show.
 */
const GROUPED: FixtureOptions = {
  ...DELIVERY,
  files: {
    ...DELIVERY.files,
    "in/lieferung.reqif": String(DELIVERY.files?.["in/lieferung.reqif"])
      .replace("</SPEC-TYPES>", '<RELATION-GROUP-TYPE IDENTIFIER="gt-links" LONG-NAME="Links"/></SPEC-TYPES>')
      .replace(
        "</REQ-IF-CONTENT>",
        [
          '<SPEC-RELATION-GROUPS><RELATION-GROUP IDENTIFIER="rg-1">',
          "<SPEC-RELATIONS><SPEC-RELATION-REF>REL-1</SPEC-RELATION-REF></SPEC-RELATIONS>",
          "<SOURCE-SPECIFICATION><SPECIFICATION-REF>SPEC-1</SPECIFICATION-REF></SOURCE-SPECIFICATION>",
          "<TARGET-SPECIFICATION><SPECIFICATION-REF>SPEC-1</SPECIFICATION-REF></TARGET-SPECIFICATION>",
          "<TYPE><RELATION-GROUP-TYPE-REF>gt-links</RELATION-GROUP-TYPE-REF></TYPE>",
          "</RELATION-GROUP></SPEC-RELATION-GROUPS></REQ-IF-CONTENT>",
        ].join(""),
      ),
  },
};
/** A workspace with the standard model only, and an export of SR-052/package in folder in (SR-052). */
const ROUND_TRIP: FixtureOptions = { fixture: "SR-052/empty", git: true };
/**
 * SR-052/empty with the meaning acceptance-criteria in its model, which the SR-052 fixtures lack, to
 * import in/criteria.reqif: an export of SR-052/package with criteria that hold only in or not in
 * variants, without the variant Inland (SR-052 AK4).
 */
const CRITERIA: FixtureOptions = {
  ...ROUND_TRIP,
  files: {
    "metamodel/standard-model.yaml": readFileSync(
      new URL("../../../../../../fixtures/SR-052/empty/metamodel/standard-model.yaml", import.meta.url),
      "utf8",
    ).replace(
      "  - key: acceptance-criteria\n",
      "  - key: acceptance-criteria\n    meaning: acceptance-criteria\n",
    ),
  },
};
/** CRITERIA with a decision and a requirement whose texts refer to each other (SR-052 AK3). */
const REFERENCES: FixtureOptions = {
  ...CRITERIA,
  files: {
    ...CRITERIA.files,
    "in/references.reqif": (
      [
        ["We use a cup anemometer", "0000000052a4"],
        ["The station warns of storms", "0000000052e1"],
      ] as const
    ).reduce(
      (text, [sentence, end]) => {
        const target = `reqseq:52052052-0000-4000-8000-${end}?version=n2:0000000000000001`;
        return text
          .replace(
            `<xhtml:p>${sentence}.`,
            `<xhtml:p>${sentence}, see <xhtml:a href="${target}">there</xhtml:a>.`,
          )
          .replace(`THE-VALUE="${sentence}.`, `THE-VALUE="${sentence}, see [there](${target}).`);
      },
      readFileSync(
        new URL("../../../../../../fixtures/SR-052/empty/in/criteria.reqif", import.meta.url),
        "utf8",
      ),
    ),
  },
};
/** The variant Inland, which that export does not hold. */
const INLAND = "52052052-0000-4000-8000-0000000052c2";
/** The written file of the requirement Warn of storms in `result`. */
const warning = (result: Result): string =>
  Object.values(result.files).find((text) => text.includes("title: Warn of storms")) ?? "";

/** Every access left the files of delivery 1 as they were. */
const unchangedRepeat = (results: Readonly<Record<string, Result>>): void => {
  for (const result of Object.values(results)) {
    for (const n of [1, 2, 3, 4]) {
      const file = `Kunde-A/SR-00000000000${String(n)}.md`;
      expect(result.files[file]).toBe(REPEATED.files?.[file]);
    }
    expect(Object.keys(result.files).filter((f) => f.startsWith("Kunde-A/"))).toHaveLength(4);
  }
};

/** A refused import leaves every file as it was and writes no element file (SR-055 AK3). */
const unchangedDelivery =
  (mapping: string) =>
  (results: Readonly<Record<string, Result>>): void => {
    for (const result of Object.values(results)) {
      expect(Object.keys(result.files).filter((file) => file.startsWith("Kunde-A/"))).toEqual([]);
      expect(result.files["reqif/kunde-a.yaml"]).toBe(mapping);
      expect(result.files["in/lieferung.reqif"]).toBe(DELIVERY.files?.["in/lieferung.reqif"]);
    }
  };

scenariosOf("reqif.import", [
  {
    tag: "[SR-052/AK-n04g]",
    name: "a file of ReqSeq without a mapping: one to one, its mapping saved",
    fixture: ROUND_TRIP,
    input: { file: "in/all.reqif", delivery: "round trip" },
    expect: "output",
    newElement: true,
  },
  {
    tag: "[SR-052/AK-ys33]",
    name: "a file of ReqSeq with criteria that hold only in or not in variants: entries rewritten or kept",
    fixture: CRITERIA,
    input: { file: "in/criteria.reqif", delivery: "criteria" },
    expect: "output",
    newElement: true,
    masks: NEW_CRITERION_KEYS,
    check: (results) => {
      for (const result of Object.values(results)) {
        const file = warning(result);
        // The entry on the exported variant Coast names the imported one; the one on Inland stays.
        expect(file).not.toContain("52052052-0000-4000-8000-0000000052c1");
        // Each new element is masked as <idN>; the one titled Coast is the imported variant.
        const coast = /^id: (<id\d+>)$/m.exec(
          Object.values(result.files).find((text) => text.includes("type: variant")) ?? "",
        )?.[1];
        expect(coast).toBeDefined();
        expect(file).toContain(
          `    only-in:\n      - { id: ${String(coast)}, version: <version>, title: Coast }\n`,
        );
        expect(file).toContain(`    not-in:\n      - { id: ${INLAND}, version: <version> }\n`);
      }
    },
  },
  {
    tag: "[SR-052/AK-n04g]",
    name: "a file of ReqSeq with two texts that refer to each other: each names the imported element with its version",
    fixture: REFERENCES,
    input: { file: "in/references.reqif", delivery: "references" },
    expect: "output",
    newElement: true,
    masks: NEW_CRITERION_KEYS,
    check: (results) => {
      expect(coreOutput(results)).toMatchObject({ problems: [] });
      for (const result of Object.values(results)) {
        const texts = Object.values(result.files);
        const decision = texts.find((text) => text.includes("title: Measure with an anemometer")) ?? "";
        const idOf = (text: string): string => String(/^id: (<id\d+>)$/m.exec(text)?.[1]);
        expect(decision).toContain(`see [there](reqseq:${idOf(warning(result))}?version=<version>)`);
        expect(warning(result)).toContain(`see [there](reqseq:${idOf(decision)}?version=<version>)`);
      }
    },
  },
  {
    tag: "[SR-053/AK-y54s]",
    name: "a delivery through its saved mapping: new element files in a folder named after the source",
    fixture: DELIVERY,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml", delivery: "Lastenheft 2026-11" },
    expect: "output",
    newElement: true,
  },
  {
    tag: "[SR-169/AK-dwbp]",
    name: "a delivery through a mapping with omit-others: the named type imported, the rest lost, a warning for an entry that names nothing",
    fixture: OMIT_OTHERS,
    input: { file: "in/export.reqif", mapping: "reqif/doors.yaml", delivery: "1" },
    expect: "output",
    newElement: true,
    check: (results) => {
      const out = coreOutput(results) as {
        created: readonly { identifier: string }[];
        losses: readonly unknown[];
        problems: readonly { code: string }[];
      };
      expect([
        out.created.map((c) => c.identifier),
        out.losses.length,
        out.problems.map((p) => p.code),
      ]).toEqual([["REQ-1", "REQ-2"], 9, ["reqif.mapping-entry-unused"]]);
    },
  },
  {
    tag: "[SR-053/AK-gkxw]",
    name: "a delivery with content that is not taken over without loss lists each loss with its element and reason",
    fixture: GROUPED,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml", delivery: "Lastenheft 2026-11" },
    expect: "output",
    newElement: true,
    check: (results) => {
      const out = coreOutput(results) as {
        created: readonly { identifier: string; id: string }[];
        losses: readonly { identifier: string; id?: string }[];
      };
      const id = (identifier: string): string | undefined =>
        out.created.find((c) => c.identifier === identifier)?.id;
      expect(out.created.map((c) => c.identifier)).toEqual(["REQ-1", "REQ-2"]);
      expect(out.losses).toEqual([
        {
          identifier: "REQ-1",
          kind: "spec-object",
          id: id("REQ-1"),
          code: "omitted-attribute",
          reason: "the mapping omits its attribute Internal Comment",
        },
        {
          identifier: "HEAD-1",
          kind: "spec-object",
          code: "omitted-type",
          reason: "the mapping omits its type Heading",
        },
        {
          identifier: "REL-2",
          kind: "spec-relation",
          id: id("REQ-1"),
          code: "relation-end-not-imported",
          reason: "its target HEAD-1 is not imported",
        },
        {
          identifier: "SPEC-1",
          kind: "specification",
          code: "hierarchy",
          reason: "the SPEC-HIERARCHY of Lastenheft (order and nesting) is not imported",
        },
        {
          identifier: "REL-1",
          kind: "spec-relation",
          id: id("REQ-2"),
          code: "relation-group",
          reason: "its RELATION-GROUP rg-1 (type Links) is not imported",
        },
      ]);
    },
  },
  {
    tag: "[SR-056/AK-wx64]",
    name: "a repeated delivery with a conflict and no choice is refused with reqif.conflict naming it",
    fixture: REPEATED,
    input: REPEAT,
    expect: "error",
    check: (results) => {
      const { error } = results["core"]?.outcome as {
        error: { code: string; details?: { conflicts?: unknown } };
      };
      expect([error.code, error.details?.conflicts]).toEqual([
        "reqif.conflict",
        [{ identifier: "REQ-3", id: imported(3) }],
      ]);
    },
  },
  {
    tag: "[SR-055/AK-ttn9]",
    name: "a repeated delivery refused for a conflict changes no file",
    fixture: REPEATED,
    input: REPEAT,
    expect: "error",
    check: unchangedRepeat,
  },
  {
    tag: "[SR-056/AK-c7b8]",
    name: "a repeated delivery with take updates the elements of the source in place and creates only the new one",
    fixture: REPEATED,
    input: { ...REPEAT, take: ["REQ-3"] },
    expect: "output",
    newElement: true,
    check: (results) => {
      const out = coreOutput(results) as {
        created: { identifier: string }[];
        updated: unknown;
        kept: unknown;
      };
      expect(out.created.map((c) => c.identifier)).toEqual(["REQ-5"]);
      expect(out.updated).toEqual(
        [1, 2, 3].map((n) => ({ identifier: `REQ-${String(n)}`, id: imported(n) })),
      );
      expect(out.kept).toEqual([]);
      for (const result of Object.values(results)) {
        expect(Object.keys(result.files).filter((f) => f.startsWith("Kunde-A/"))).toHaveLength(5);
        expect(result.files["Kunde-A/SR-000000000003.md"]).toContain("for 30 days.");
      }
    },
  },
  {
    tag: "[SR-056/AK-sdgt]",
    name: "a repeated delivery lists the dropped requirement and leaves its file as it was",
    fixture: REPEATED,
    input: { ...REPEAT, keep: ["REQ-3"] },
    expect: "output",
    newElement: true,
    check: (results) => {
      const out = coreOutput(results) as { dropped: unknown; kept: unknown };
      expect([out.dropped, out.kept]).toEqual([
        [{ identifier: "REQ-4", id: imported(4) }],
        [{ identifier: "REQ-3", id: imported(3) }],
      ]);
      for (const result of Object.values(results)) {
        // Versions are placeholders here (newElement); the rest of the file is as it was.
        const placeholder = (text: unknown): string =>
          String(text).replace(/n[12]:[0-9a-f]{16}/g, "<version>");
        expect(result.files["Kunde-A/SR-000000000004.md"]).toBe(
          placeholder(REPEATED.files?.["Kunde-A/SR-000000000004.md"]),
        );
        expect(result.files["Kunde-A/SR-000000000003.md"]).toContain("for a year.");
      }
    },
  },
  {
    tag: "[SR-055/AK-ttn9]",
    name: "a file that is no ReqIF is refused (reqif.invalid), changing no file",
    fixture: DELIVERY,
    input: { file: "reqif/kunde-a.yaml", mapping: "reqif/kunde-a.yaml", delivery: "x" },
    expect: "error",
    check: unchangedDelivery(String(DELIVERY.files?.["reqif/kunde-a.yaml"])),
  },
  {
    tag: "[SR-055/AK-st6d]",
    name: "a mapping that leaves entries unmapped is refused with reqif.unmapped and the list of reqif.analyze",
    fixture: PARTIAL_DELIVERY,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml", delivery: "1" },
    expect: "error",
    check: (results) => {
      const error = (
        results["core"]?.outcome as { error?: { code: string; details?: { unmapped?: unknown } } }
      ).error;
      expect(error?.code).toBe("reqif.unmapped");
      expect(error?.details?.unmapped).toEqual([
        {
          kind: "attribute",
          source: "ReqIF.Text",
          sourceType: "Customer Requirement",
          datatype: "xhtml",
          multiValued: false,
        },
        {
          kind: "attribute",
          source: "Priority",
          sourceType: "Customer Requirement",
          datatype: "enumeration",
          multiValued: false,
          values: ["High", "Low"],
        },
        {
          kind: "attribute",
          source: "Internal Comment",
          sourceType: "Customer Requirement",
          datatype: "string",
          multiValued: false,
        },
        { kind: "type", source: "Heading" },
        {
          kind: "attribute",
          source: "Heading Text",
          sourceType: "Heading",
          datatype: "string",
          multiValued: false,
        },
        { kind: "relation", source: "satisfies" },
      ]);
    },
  },
  {
    tag: "[SR-168/AK-ctj8]",
    name: "a mapping of a type only is refused with reqif.unmapped, each attribute with its datatype and values",
    fixture: DATATYPES,
    input: { file: "in/export.reqif", mapping: "reqif/other.yaml", delivery: "1" },
    expect: "error",
    check: (results) => {
      const error = (
        results["core"]?.outcome as { error?: { code: string; details?: { unmapped?: readonly object[] } } }
      ).error;
      expect(error?.code).toBe("reqif.unmapped");
      expect(error?.details?.unmapped).toContainEqual({
        kind: "attribute",
        source: "Priority",
        sourceType: "Requirement",
        datatype: "enumeration",
        multiValued: false,
        values: ["1", "2", "3", "4"],
      });
    },
  },
  {
    tag: "[SR-053/AK-fkgr]",
    name: "a mapping with two text attributes takes the text from the first one with a value, the other as a loss",
    fixture: {
      ...TITLES,
      files: {
        ...TITLES.files,
        "reqif/strictdoc.yaml": String(TITLES.files?.["reqif/strictdoc.yaml"]).replaceAll(
          "property: title",
          "property: text",
        ),
      },
    },
    input: { file: "in/sample2.reqif", mapping: "reqif/strictdoc.yaml", delivery: "Lieferung 1" },
    expect: "output",
    newElement: true,
    check: (results) => {
      const out = coreOutput(results) as {
        files: readonly string[];
        losses: readonly { identifier: string; code: string }[];
      };
      expect(out.losses.map((l) => [l.identifier, l.code])).toEqual([
        ["REQ-1", "unused-attribute"],
        ["REQ-2", "unused-attribute"],
        ["REQ-2", "unused-attribute"],
        ["REQ-3", "unused-attribute"],
      ]);
      for (const { files } of Object.values(results)) {
        const texts = out.files
          .filter((file) => file.endsWith(".md"))
          .map((file) => String(files[file]).split("\n---\n")[1]?.trim());
        expect(texts).toEqual([
          "Wind",
          "Measure the wind",
          "Display",
          "Store the wind",
          "Values are kept for a year.",
          "Old values are removed.",
        ]);
      }
    },
  },
  {
    tag: "[SR-167/AK-g34p]",
    name: "a mapping with two title attributes takes the title from the first one with a value, the other as a loss",
    fixture: TITLES,
    input: { file: "in/sample2.reqif", mapping: "reqif/strictdoc.yaml", delivery: "Lieferung 1" },
    expect: "output",
    newElement: true,
    check: (results) => {
      const out = coreOutput(results) as {
        files: readonly string[];
        losses: readonly { identifier: string; code: string }[];
      };
      expect(out.losses.map((l) => [l.identifier, l.code])).toEqual([["REQ-2", "unused-title-attribute"]]);
      for (const { files } of Object.values(results)) {
        const titles = out.files
          .filter((file) => file.endsWith(".md"))
          .map((file) => /^title: (.*)$/m.exec(String(files[file]))?.[1]);
        expect(titles).toEqual([
          "Wind",
          "Measure the wind",
          "Display",
          "Store the wind",
          "Retention",
          "REQ-5",
        ]);
      }
    },
  },
  {
    tag: "[SR-055/AK-ttn9]",
    name: "a refusal with reqif.unmapped changes no file",
    fixture: PARTIAL_DELIVERY,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml", delivery: "1" },
    expect: "error",
    check: unchangedDelivery(PARTIAL_MAPPING),
  },
  {
    tag: "[SR-055/AK-mp8w]",
    name: "after every entry is mapped or omitted in the mapping file, the import runs",
    fixture: DELIVERY,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml", delivery: "1" },
    expect: "output",
    newElement: true,
  },
  {
    tag: "[SR-054/AK-vy8n]",
    name: "the same source again through the saved mapping the command names, without a question on types and attributes",
    fixture: FIRST_IMPORT,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml", delivery: "Lastenheft 2026-12" },
    expect: "output",
    check: (results) => {
      const output = (coreOutput(results) as { updated: readonly { identifier: string }[] }).updated;
      expect(output.map((u) => u.identifier)).toEqual(["REQ-1", "REQ-2"]);
      for (const { files } of Object.values(results)) {
        // The mapping is used as saved; the import only adds the source model (SR-158).
        const mapping = String(files["reqif/kunde-a.yaml"]);
        const saved = String(DELIVERY.files?.["reqif/kunde-a.yaml"]);
        expect(mapping.startsWith(saved)).toBe(true);
        expect(mapping.slice(saved.length)).toMatch(/^source-model:\n/);
        // Its attributes: the title from ReqIF.Name, Priority High as requirement-type functional,
        // Internal Comment omitted; its type: Customer Requirement as system-requirement.
        const first = files["Kunde-A/SR-000000000001.md"];
        expect(first).toContain("type: system-requirement");
        expect(first).toContain("title: Measure the wind");
        expect(first).toContain("requirement-type: functional");
        expect(first).toContain("delivery: Lastenheft 2026-12");
        expect(first).not.toContain("check with team");
        expect(Object.keys(files).filter((f) => f.startsWith("Kunde-A/"))).toHaveLength(2);
      }
    },
  },
  {
    tag: "[SR-054/AK-q7hs]",
    name: "reading the types and attributes of the source leaves the own metamodel as it was",
    fixture: DELIVERY,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml", delivery: "Lastenheft 2026-11" },
    expect: "output",
    newElement: true,
    check: (results) => {
      for (const { files } of Object.values(results)) {
        expect(Object.keys(files).filter((f) => f.startsWith("metamodel/"))).toEqual([
          "metamodel/standard-model.yaml",
        ]);
        expect(files["metamodel/standard-model.yaml"]).toBe(STANDARD_MODEL);
      }
    },
  },
  {
    tag: "[SR-054/AK-q7hs]",
    name: "a source type the mapping does not name is refused (reqif.unmapped), the own metamodel unchanged",
    fixture: { ...DELIVERY, files: { ...DELIVERY.files, "reqif/kunde-a.yaml": WITHOUT_HEADING } },
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml", delivery: "Lastenheft 2026-11" },
    expect: "error",
    check: (results) => {
      for (const { outcome, files } of Object.values(results)) {
        expect(JSON.stringify(outcome)).toContain("reqif.unmapped");
        expect(files["metamodel/standard-model.yaml"]).toBe(STANDARD_MODEL);
      }
    },
  },
]);
