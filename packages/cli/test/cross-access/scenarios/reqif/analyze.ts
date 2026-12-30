// Cross-access scenarios of reqif.analyze, in addition to the default one (cross-access.test.ts).
import { expect } from "vitest";
import { scenariosOf } from "../../scenario.js";
import {
  DATATYPES,
  DELIVERY,
  OMIT_OTHERS,
  PARTIAL_DELIVERY,
  REPEAT,
  REPEATED,
  coreOutput,
  imported,
} from "../../fixtures.js";

/** The element of REQ-3, which both sides change. */
const LOCAL = "Kunde-A/SR-000000000003.md";

scenariosOf("reqif.analyze", [
  {
    tag: "[SR-055/AK-st6d]",
    name: "a delivery without mapping: every type and relation type with its attributes is unmapped",
    fixture: DELIVERY,
    input: { file: "in/lieferung.reqif" },
    expect: "output",
  },
  {
    tag: "[SR-055/AK-st6d]",
    name: "a delivery through a mapping that leaves entries unmapped: the list before any write",
    fixture: PARTIAL_DELIVERY,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml" },
    expect: "output",
  },
  {
    tag: "[SR-168/AK-ctj8]",
    name: "a file of another tool without mapping: each unmapped attribute with its datatype, MULTI-VALUED and enumeration values",
    fixture: DATATYPES,
    input: { file: "in/export.reqif" },
    expect: "output",
  },
  {
    tag: "[SR-168/AK-ctj8]",
    name: "a file of another tool through a mapping of its type only: the same attribute entries",
    fixture: DATATYPES,
    input: { file: "in/export.reqif", mapping: "reqif/other.yaml" },
    expect: "output",
    check: (results) => {
      const out = coreOutput(results) as { unmapped: readonly { source: string; values?: unknown }[] };
      expect(out.unmapped.find((u) => u.source === "State")?.values).toEqual([
        "Open",
        "ev-nameless",
        "ev-done-1",
        "ev-done-2",
      ]);
    },
  },
  {
    tag: "[SR-169/AK-dwbp]",
    name: "a mapping with omit-others: nothing unmapped, the losses of what it does not name, a warning for an entry that names nothing",
    fixture: OMIT_OTHERS,
    input: { file: "in/export.reqif", mapping: "reqif/doors.yaml" },
    expect: "output",
    check: (results) => {
      const out = coreOutput(results) as {
        unmapped: unknown;
        losses: readonly unknown[];
        problems: readonly { code: string }[];
      };
      expect([out.unmapped, out.losses.length, out.problems.map((p) => p.code)]).toEqual([
        [],
        9,
        ["reqif.mapping-entry-unused"],
      ]);
    },
  },
  {
    name: "a delivery through its saved mapping: the objects the import would create and its losses",
    fixture: DELIVERY,
    input: { file: "in/lieferung.reqif", mapping: "reqif/kunde-a.yaml" },
    expect: "output",
  },
  {
    name: "a file that is no ReqIF is refused (reqif.invalid)",
    fixture: DELIVERY,
    input: { file: "reqif/kunde-a.yaml" },
    expect: "error",
  },
  {
    tag: "[SR-056/AK-nvm9]",
    name: "a repeated delivery: new, changed and dropped requirements and the conflicts, separately",
    fixture: REPEATED,
    input: { file: REPEAT.file, mapping: REPEAT.mapping },
    expect: "output",
    check: (results) => {
      const out = coreOutput(results) as {
        new: unknown;
        changed: unknown;
        dropped: unknown;
        conflicts: unknown;
      };
      expect([out.new, out.changed, out.dropped, out.conflicts]).toEqual([
        [{ identifier: "REQ-5" }],
        [
          { identifier: "REQ-1", id: imported(1) },
          { identifier: "REQ-3", id: imported(3) },
        ],
        [{ identifier: "REQ-4", id: imported(4) }],
        [{ identifier: "REQ-3", id: imported(3) }],
      ]);
    },
  },
  {
    tag: "[SR-056/AK-zdr1]",
    name: "a conflict without a choice warns of the title taking the delivery would replace",
    fixture: {
      ...REPEATED,
      files: {
        ...REPEATED.files,
        [LOCAL]: String(REPEATED.files?.[LOCAL])
          .replace("title: Store the wind", "title: Local title")
          .replace("for a year", "for two years"),
      },
    },
    input: { file: REPEAT.file, mapping: REPEAT.mapping },
    expect: "output",
    check: (results) => {
      expect(coreOutput(results)).toMatchObject({
        conflicts: [{ identifier: "REQ-3" }],
        problems: [
          {
            code: "reqif.replaces-local",
            message: `REQ-3: if the delivery is taken, it writes title into ${LOCAL}, which holds other values there`,
          },
        ],
      });
    },
  },
]);
