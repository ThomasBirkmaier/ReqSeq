// Cross-access scenarios of element.get, in addition to the default one (cross-access.test.ts).
import fs from "node:fs/promises";
import path from "node:path";
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";
import {
  CRITERIA,
  CRITERION_VARIANT,
  CRITERION_VIEWS,
  HINTS,
  IDENTIFIERS,
  IN_CRITERIA,
  MISSING_TARGETS,
  VARIANT_VIEWS,
} from "../../fixtures.js";

/** SR-254: the codes of the warnings on the version date in the element of the core output. */
const dateWarnings = (results: Readonly<Record<string, Result>>): string[] =>
  (
    (results["core"]?.outcome as { output: { element: { problems?: { code: string }[] } } }).output.element
      .problems ?? []
  )
    .map((p) => p.code)
    .filter((code) => code.startsWith("version."));

scenariosOf("element.get", [
  {
    tag: "[SR-175/AK-tr74]",
    name: "the status version of an element, as its file holds it",
    fixture: { fixture: "SR-004/one-repository" },
    prepare: async (copy) => {
      const file = path.join(copy.root, "requirements/SR-6328cee88fb3.md");
      const text = await fs.readFile(file, "utf8");
      if (!text.includes("status-version:")) {
        await fs.writeFile(file, text.replace(/^(status:.*)$/m, "$1\nstatus-version: n2:0123456789abcdef"));
      }
    },
    input: { ref: "SR-e88fb3" },
    expect: "output",
    check: (results) => {
      const { output } = results["core"]?.outcome as { output: { element: { statusVersion?: string } } };
      expect(output.element.statusVersion).toBe("n2:0123456789abcdef");
    },
  },
  {
    tag: "[SR-254/AK-j540]",
    name: "the version date without Git, with the warning that Git cannot read the repository",
    fixture: { fixture: "SR-004/one-repository" },
    input: { ref: "SR-e88fb3", versionDate: true },
    expect: "output",
    check: (results) => {
      expect(dateWarnings(results)).toEqual(["version.date-unavailable"]);
    },
  },
  {
    tag: "[SR-254/AK-j82g]",
    name: "the version date of a changed element, with the warning that it is not committed",
    input: { ref: "SR-e88fb3", versionDate: true },
    prepare: async (copy) => {
      const file = path.join(copy.root, "requirements/SR-6328cee88fb3.md");
      const text = await fs.readFile(file, "utf8");
      if (!text.includes("Not committed.")) {
        await fs.writeFile(file, `${text}Not committed.\n`);
      }
    },
    expect: "output",
    check: (results) => {
      expect(dateWarnings(results)).toEqual(["version.uncommitted"]);
    },
  },
  {
    tag: "[SR-205/AK-npsp]",
    name: "element.get gives each criterion its number, key, text and the reference for a test name",
    fixture: CRITERIA,
    input: { ref: "SR-0000e3" },
    expect: "output",
    check: (results) => {
      const { criterionReferences } = (
        results["core"]?.outcome as { output: { criterionReferences: { criteria: unknown[] } } }
      ).output;
      expect(criterionReferences.criteria[2]).toEqual({
        criterion: 3,
        key: "kfro",
        text: "Given frost, then a mark shows.",
        reference: "[SR-0000e3/AK-kfro]",
        views: ["core"],
      });
    },
  },
  {
    tag: "[SR-046/AK-msfv]",
    name: "element.get names A as replacing and B as excluding variant",
    fixture: {
      ...VARIANT_VIEWS,
      files: {
        "variants/VAR-0000000000c2.md":
          "---\nid: 43043043-0000-4000-8000-0000000000c2\ntype: variant\nstatus: draft\ntitle: Mountain\n" +
          "excludes: [{ id: 43043043-0000-4000-8000-0000000000a1 }]\n---\n",
      },
    },
    input: { ref: "SR-0000a1" },
    expect: "output",
    check: (results) => {
      const { element } = (results["core"]?.outcome as { output: { element: Record<string, unknown> } })
        .output;
      const P = "43043043-0000-4000-8000-0000000000";
      expect([element["replacedBy"], element["excludedBy"]]).toEqual([
        [{ variant: `${P}c1`, replacement: `${P}b1` }],
        [`${P}c2`],
      ]);
    },
  },
  {
    name: "an element with a reference in an acceptance criterion: its outdated hint (SR-127)",
    fixture: IN_CRITERIA,
    input: { ref: "SR-0000b1" },
    expect: "output",
  },
  { name: "one element by short ID", input: { ref: "SR-e88fb3" }, expect: "output" },
  {
    name: "one element by a short ID in lower case (ThomasBirkmaier/ReqSeq-archive#309)",
    input: { ref: "sr-E88FB3" },
    expect: "output",
  },
  {
    name: "a reference that names no element: no identifier SR-036 here (ThomasBirkmaier/ReqSeq-archive#305)",
    input: { ref: "SR-036" },
    expect: "error",
  },
  {
    name: "a malformed reference: spaces at its end (ThomasBirkmaier/ReqSeq-archive#309)",
    input: { ref: "SR-e88fb3 " },
    expect: "error",
  },
  {
    name: "one element by its identifier, in any case, with the identifiers it names (ThomasBirkmaier/ReqSeq-archive#305)",
    fixture: IDENTIFIERS,
    input: { ref: "sr-036" },
    expect: "output",
  },
  {
    name: "a short ID of one element that is the identifier of another is ambiguous (ThomasBirkmaier/ReqSeq-archive#305)",
    fixture: {
      ...IDENTIFIERS,
      files: {
        "decisions/D-0000000c0048.md":
          "---\nid: 30500000-0000-4000-8000-0000000c0048\ntype: decision\nstatus: draft\ntitle: Clash\nspec-id: SR-0b0037\n---\n",
      },
    },
    input: { ref: "SR-0b0037" },
    expect: "error",
  },
  {
    name: "an element with an outdated relation and reference, with dates (SR-026 AK3)",
    fixture: HINTS,
    input: { ref: "SR-0000b1", versionDate: true },
    expect: "output",
  },
  {
    name: "the outdated relation and reference of an element dated, not the element itself",
    fixture: HINTS,
    input: { ref: "SR-0000b1", hintDates: true },
    expect: "output",
  },
  {
    name: "one element with its version date (D-013)",
    input: { ref: "SR-e88fb3", versionDate: true },
    expect: "output",
  },
  {
    name: "superseded element with its successor (SR-072 AK3)",
    fixture: {
      fixture: "SR-072/supersede",
      git: true,
      files: {
        "needs/N-a1b2c3d4e5f6.md":
          "---\nid: 7a1e0c2b-4d3f-4a5b-8c6d-a1b2c3d4e5f6\ntype: need\nstatus: obsolete\ntitle: See the wind\n---\n",
        "needs/N-b2c3d4e5f6a7.md":
          "---\nid: 7a1e0c2b-4d3f-4a5b-8c6d-b2c3d4e5f6a7\ntype: need\nstatus: draft\ntitle: See wind and gusts\nsupersedes:\n  - { id: 7a1e0c2b-4d3f-4a5b-8c6d-a1b2c3d4e5f6, version: n1:1111111111111111, title: See the wind }\n---\n",
      },
    },
    input: { ref: "N-d4e5f6" },
    expect: "output",
  },
  {
    name: "unknown type, read-only (SR-016 AK3)",
    fixture: { fixture: "SR-016/unknown", git: true },
    input: { ref: "2c9e4b71-6d58-4f03-a1e7-0f6a7b8c9d0e" },
    expect: "output",
  },
  {
    name: "relations across repositories, one missing (SR-005, SR-006)",
    fixture: MISSING_TARGETS,
    root: "system",
    input: { ref: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d" },
    expect: "output",
  },
  { name: "unknown reference", input: { ref: "SR-ffffff" }, expect: "error" },
  { name: "view of a variant (stage 5)", input: { ref: "SR-e88fb3", view: "core" }, expect: "error" },
  {
    name: "one copy of a UUID two files share, by repository and file (SR-088, ThomasBirkmaier/ReqSeq-archive#255)",
    fixture: { fixture: "SR-088/copied-file", git: true },
    root: "system",
    input: {
      ref: "948a10f1-05c3-4212-bd19-00606ccf2661",
      repository: "system",
      file: "copies/N-00606ccf2661.md",
    },
    expect: "output",
  },
  {
    name: "a file that holds none of the elements ref names (ThomasBirkmaier/ReqSeq-archive#255)",
    fixture: { fixture: "SR-088/copied-file", git: true },
    root: "system",
    input: { ref: "948a10f1-05c3-4212-bd19-00606ccf2661", file: "needs/N-00606ccf2661.md" },
    expect: "error",
  },
  {
    tag: "[SR-261/AK-j5mf]",
    name: "each acceptance criterion with the views it holds in by its own validity",
    fixture: CRITERION_VIEWS,
    input: { ref: "SR-0000d1" },
    expect: "output",
    check: (results) => {
      const { output } = results["core"]?.outcome as {
        output: { criterionReferences: { criteria: { views: string[] }[] } };
      };
      const coast = CRITERION_VARIANT("a1");
      const mountain = CRITERION_VARIANT("b2");
      expect(output.criterionReferences.criteria.map((c) => c.views)).toEqual([
        ["core", coast, mountain],
        [coast],
        ["core", coast],
      ]);
    },
  },
]);
