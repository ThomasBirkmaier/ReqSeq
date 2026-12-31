// Cross-access scenarios of element.list, in addition to the default one (cross-access.test.ts).
import { readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FixtureOptions } from "@reqseq/testkit";
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf, templateSetup } from "../../scenario.js";
import {
  CRITERION_OUT_OF_VIEW_CORE,
  DESIGNATIONS,
  NAMED,
  EMERGENT,
  EXPORT,
  FILTER,
  PERSPECTIVES,
  SAVED,
  VARIANT_VIEWS,
} from "../../fixtures.js";

/**
 * SR-069/filter with a topic shared by a single value and a list, so that a value of a list property selects
 * its element.
 */
const VALUES: FixtureOptions = {
  fixture: "SR-069/filter",
  git: true,
  files: {
    "requirements/SR-0000000000b6.md": `---\nid: 69069069-0000-4000-8000-0000000000b6\ntype: system-requirement\nstatus: draft\ntitle: Measure the rain\nrequirement-type: functional\nacceptance-criteria: [Given rain, then it holds.]\ntopic: Timing\n---\n`,
    "requirements/SR-0000000000b7.md": `---\nid: 69069069-0000-4000-8000-0000000000b7\ntype: system-requirement\nstatus: approved\ntitle: Measure the hail\nrequirement-type: functional\nacceptance-criteria: [Given hail, then it holds.]\ntopic: [Wind, Timing]\n---\n`,
  },
};
/** By type, then by ID (ThomasBirkmaier/ReqSeq-archive#418). */
const TYPE_AND_ID = [
  { by: "type", order: "asc" },
  { by: "identifier", order: "asc" },
];
/** Derivations with a diamond, choices, numbers and titles to sort by (SR-075). */
const SORT: FixtureOptions = { fixture: "SR-075/sort", git: true };
/** SORT where b2, then f1 changed in a commit each after the first (SR-075). */
const SORT_HISTORY: FixtureOptions = { fixture: "SR-075/sort", git: true };
templateSetup(SORT_HISTORY, async (ws) => {
  await fs.appendFile(ws.path("requirements/SR-0000000000b2.md"), "Changed second.\n");
  await ws.commit();
  await fs.appendFile(ws.path("requirements/SWR-0000000000f1.md"), "Changed third.\n");
  await ws.commit();
});
/** b4 of SORT changed and not committed (the same text on every call). */
const B4_CHANGED =
  "---\nid: 75075075-0000-4000-8000-0000000000b4\ntype: system-requirement\nstatus: draft\ntitle: Zero\n---\n\nb4: not committed.\n";
/** Packages P1 and P2; R1 in both, R2 in P1, R3 in none (SR-048, SR-049). */
const PACKAGES: FixtureOptions = { fixture: "SR-048/packages", git: true };
/** Identifiers in natural order, a lower-case one and elements without one (ThomasBirkmaier/ReqSeq-archive#418). */
const NATURAL: FixtureOptions = { fixture: "enabler-418/natural", git: true };

/**
 * Packages d2 "alarms" and d1 "Wind"; b1 in both, b2 in d1, b4 in d2, b3 only in a package not in the
 * workspace; a choice property `area` with a list, b2 writing the choice by its display name (SR-149).
 */
const GROUP: FixtureOptions = { fixture: "SR-149/group", git: true };
const GROUP_FOLDER = fileURLToPath(new URL("../../../../../../fixtures/SR-149/group/", import.meta.url));
/** The files of fixtures/SR-149/group by path with `/`, as the copies hold them. */
const groupFiles = (): Record<string, string> =>
  Object.fromEntries(
    readdirSync(GROUP_FOLDER, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = path.join(entry.parentPath, entry.name);
        return [path.relative(GROUP_FOLDER, file).split(path.sep).join("/"), readFileSync(file, "utf8")];
      }),
  );
/** A grouped list as far as the checks of the SR-149 scenarios read it. */
interface Grouped {
  readonly elements: readonly { readonly shortId: string }[];
  readonly groups: readonly {
    readonly value?: string | number | boolean;
    readonly notOfType?: true;
    readonly unavailable?: number;
    readonly count: number;
    readonly offset: number;
  }[];
  readonly rows: number;
  readonly total: number;
}
const grouped = (results: Readonly<Record<string, Result>>): Grouped =>
  (results["core"]?.outcome as { output: Grouped }).output;
/** The groups as `value: short IDs` lines, `-` for the group without a value, `other` for the elements whose type lacks the property. */
const groupLines = ({ elements, groups }: Grouped): string[] =>
  groups.map(
    ({ value, notOfType, count, offset }) =>
      `${notOfType === true ? "other" : value === undefined ? "-" : String(value)}: ${elements
        .slice(offset, offset + count)
        .map((e) => e.shortId)
        .join(" ")}`,
  );
const BY_TITLE = [{ by: "title", order: "asc" }];

/** PERSPECTIVES with a perspective by package over a filter with a view, one by topic, and two with filters that fail (SR-213). */
const PERSPECTIVE: FixtureOptions = {
  ...PERSPECTIVES,
  files: {
    ...PERSPECTIVES.files,
    "perspectives/by-package.yaml":
      "# Open and done work in the mountains\nreqseq-perspective: 1\nname: Requirements by package\nfilter: Mountain\n" +
      "where: { status: [draft, approved] }\ngroup: package\nsort: [{ by: title }]\n",
    "perspectives/by-topic.yaml":
      "reqseq-perspective: 1\nname: By topic\nwhere: { type: [system-requirement], subtypes: false }\ngroup: topic\n",
    "perspectives/gone.yaml": "reqseq-perspective: 1\nname: Gone\nfilter: Old ones\nwhere: { all: [] }\n",
    "perspectives/faulty-filter.yaml":
      "reqseq-perspective: 1\nname: Faulty filter\nfilter: Broken\nwhere: { all: [] }\n",
  },
};
/** The error of core in `results`. */
const coreError = (results: Readonly<Record<string, Result>>): { code: string; message: string } =>
  (results["core"]?.outcome as { error: { code: string; message: string } }).error;

scenariosOf("element.list", [
  {
    name: "a folder without a workspace file: workspace.not-found with the file, no element read",
    tag: "[SR-004/AK-gm6w]",
    fixture: {
      files: {
        "README.md": "no workspace\n",
        "needs/N-000000000001.md":
          "---\nid: 40040040-0000-4000-8000-000000000001\ntype: need\nstatus: draft\ntitle: Gusts\n---\n",
      },
      git: true,
    },
    input: {},
    expect: "error",
    check: (results) => {
      expect((results["core"]?.outcome as { error: unknown }).error).toMatchObject({
        code: "workspace.not-found",
        details: { file: "reqseq-workspace.yaml" },
      });
    },
  },
  {
    name: "a workspace file that cannot be read: file.faulty with the file and the reason, no element read",
    tag: "[SR-004/AK-gm6w]",
    fixture: {
      files: {
        "reqseq-workspace.yaml": "reqseq-workspace: 1\nname: [unclosed\n",
        "needs/N-000000000001.md":
          "---\nid: 40040040-0000-4000-8000-000000000001\ntype: need\nstatus: draft\ntitle: Gusts\n---\n",
      },
      git: true,
    },
    input: {},
    expect: "error",
    check: (results) => {
      const { error } = results["core"]?.outcome as { error: { code: string; message: string } };
      expect(error.code).toBe("file.faulty");
      expect(error.message).toMatch(/^reqseq-workspace\.yaml is faulty: Invalid YAML at line/);
    },
  },
  {
    name: "a selection by baseline: the elements it lists, as they are now (SR-101, #1353)",
    fixture: EXPORT,
    root: "system",
    input: { selection: { baseline: "Release 1" } },
    expect: "output",
    check: (results) => {
      const { elements } = (
        results["core"]?.outcome as { output: { elements: readonly { shortId: string }[] } }
      ).output;
      expect(elements.map((e) => e.shortId)).toEqual(["N-0000a1", "SR-0000b1", "SR-0000b3"]);
    },
  },
  {
    tag: "[SR-036/AK-zhys]",
    name: "a selection by a number of the coverage: the requirements without evidence",
    fixture: EXPORT,
    root: "system",
    input: {
      selection: {
        output: {
          command: "evidence.coverage",
          input: {},
          count: { field: "levels[].withoutEvidence", key: [{ type: "system-requirement" }] },
        },
      },
    },
    expect: "output",
    check: (results) => {
      const { elements } = (
        results["core"]?.outcome as { output: { elements: readonly { shortId: string }[] } }
      ).output;
      expect(elements.map((e) => e.shortId)).toEqual(["SR-0000e1"]);
    },
  },
  {
    name: "a selection by UUID and repository: the copy in that repository only, where ids would be ambiguous (#2024)",
    fixture: {
      ...EXPORT,
      files: {
        "system/requirements/SR-0000000000e1.md":
          "---\nid: 61061061-0000-4000-8000-0000000000e1\ntype: system-requirement\nstatus: draft\ntitle: Heat the anemometer\n---\n",
      },
    },
    root: "system",
    input: {
      selection: { inRepository: [{ id: "61061061-0000-4000-8000-0000000000E1", repository: "sensor" }] },
    },
    expect: "output",
    check: (results) => {
      const { elements } = (
        results["core"]?.outcome as {
          output: { elements: readonly { repository: string; file: string }[] };
        }
      ).output;
      expect(elements.map((e) => `${e.repository}:${e.file}`)).toEqual([
        "sensor:requirements/SR-0000000000e1.md",
      ]);
    },
  },
  {
    tag: "[SR-224/AK-v2bx]",
    name: "a selection by the output of a command: every element it affects, not only the page its input names",
    fixture: EXPORT,
    root: "system",
    input: {
      selection: { output: { command: "trace.affected", input: { ref: "N-0000a1", offset: 1, limit: 1 } } },
    },
    expect: "output",
    check: (results) => {
      const { elements } = (
        results["core"]?.outcome as { output: { elements: readonly { shortId: string }[] } }
      ).output;
      expect(elements.map((e) => e.shortId)).toEqual(["SR-0000b1", "SR-0000b2", "SR-0000b3", "SR-0000e1"]);
    },
  },
  {
    tag: "[SR-224/AK-h9kx]",
    name: "a selection by a number of a command's output: the elements a facet value counts",
    fixture: EXPORT,
    root: "system",
    input: {
      selection: {
        output: {
          command: "element.facets",
          input: {},
          count: {
            field: "properties[].values[].count",
            key: [{ key: "requirement-type" }, { value: "functional" }],
          },
        },
      },
    },
    expect: "output",
    check: (results) => {
      const { elements, total } = (
        results["core"]?.outcome as { output: { elements: readonly { shortId: string }[]; total: number } }
      ).output;
      expect([elements.map((e) => e.shortId).sort(), total]).toEqual([
        ["SR-0000b1", "SR-0000b3", "SR-0000b4"],
        3,
      ]);
    },
  },
  {
    tag: "[SR-224/AK-h9kx]",
    name: "a selection by a number of a command's output: the elements of every type a status counts",
    fixture: EXPORT,
    root: "system",
    input: {
      selection: {
        output: {
          command: "metamodel.get",
          input: {},
          count: { field: "uses.statuses[].count", key: [{ key: "draft" }] },
        },
      },
    },
    expect: "output",
    check: (results) => {
      const { elements, total } = (
        results["core"]?.outcome as { output: { elements: readonly { shortId: string }[]; total: number } }
      ).output;
      expect([elements.map((e) => e.shortId).sort(), total]).toEqual([
        [
          "N-0000a1",
          "PKG-0000d1",
          "SR-0000b1",
          "SR-0000b2",
          "SR-0000b3",
          "SR-0000e1",
          "VAR-0000c1",
          "VAR-0000c2",
        ],
        8,
      ]);
    },
  },
  {
    name: "a selection by the output of a command that lists no elements: refused, nothing run (#1873)",
    fixture: EXPORT,
    root: "system",
    input: { selection: { output: { command: "workspace.listFolder", input: { path: "/" } } } },
    expect: "error",
  },
  {
    name: "with the verification of the rows: status and progress ring as the graph's nodes (SR-137)",
    fixture: { fixture: "SR-136/graph", git: true },
    input: { withVerification: true },
    expect: "output",
  },
  {
    tag: "[SR-149/AK-yrzz]",
    name: "grouped by status: the statuses in metamodel order with their counts",
    fixture: GROUP,
    input: { group: "status", sort: BY_TITLE },
    expect: "output",
    check: (results) => {
      expect(groupLines(grouped(results))).toEqual([
        "draft: SR-0000b3 SR-0000b1",
        "approved: PKG-0000d2 N-0000a1 SR-0000b2 PKG-0000d1",
        "obsolete: SR-0000b4",
      ]);
    },
  },
  {
    tag: "[SR-149/AK-yrzz]",
    name: "grouped by a choice property: the choices in metamodel order, the elements whose type lacks the property last",
    fixture: GROUP,
    input: { group: "requirement-type", sort: BY_TITLE },
    expect: "output",
    check: (results) => {
      const output = grouped(results);
      expect(output.groups.map((g) => [g.value, g.notOfType, g.count])).toEqual([
        ["functional", undefined, 1],
        ["quality", undefined, 1],
        ["performance", undefined, 1],
        ["custom", undefined, 1],
        [undefined, true, 3],
      ]);
    },
  },
  {
    tag: "[SR-149/AK-yrzz]",
    name: "grouped by package: the group without a value holds the elements whose type has the property, a last group the others",
    fixture: {
      ...GROUP,
      files: {
        "needs/N-0000000000f3.md": `---\nid: 14914914-0000-4000-8000-0000000000f3\ntype: need\nstatus: draft\ntitle: Hear the wind\npackages:\n  - { id: 14914914-0000-4000-8000-0000000000d9 }\n---\n`,
        "requirements/SR-0000000000f4.md": `---\nid: 14914914-0000-4000-8000-0000000000f4\ntype: system-requirement\nstatus: draft\ntitle: Odd\nrequirement-type: functional\nacceptance-criteria: [Given x, then y.]\n---\n`,
      },
    },
    input: { group: "package", sort: BY_TITLE },
    expect: "output",
    check: (results) => {
      const output = grouped(results);
      expect(groupLines(output).slice(2)).toEqual([
        "-: SR-0000b3 SR-0000f4",
        "other: PKG-0000d2 N-0000f3 N-0000a1 PKG-0000d1",
      ]);
      expect(output.groups.slice(2).map((g) => g.unavailable)).toEqual([1, 1]);
    },
  },
  {
    tag: "[SR-149/AK-n7tv]",
    name: "grouped by package and by a list property: an element with several values in each of their groups",
    fixture: GROUP,
    input: { group: "package", sort: BY_TITLE },
    expect: "output",
    check: (results) => {
      const output = grouped(results);
      expect(groupLines(output)).toEqual([
        "PKG-0000d2: SR-0000b4 SR-0000b1",
        "PKG-0000d1: SR-0000b1 SR-0000b2",
        "-: SR-0000b3",
        "other: PKG-0000d2 N-0000a1 PKG-0000d1",
      ]);
      expect([output.rows, output.total]).toEqual([8, 7]);
    },
  },
  {
    tag: "[SR-149/AK-n7tv]",
    name: "grouped by a choice property with a list: SR-0000b1 in sensor and display",
    fixture: GROUP,
    input: { group: "area", sort: BY_TITLE },
    expect: "output",
    check: (results) => {
      expect(groupLines(grouped(results)).slice(0, 2)).toEqual([
        "sensor: SR-0000b1",
        "display: SR-0000b4 SR-0000b1 SR-0000b2",
      ]);
    },
  },
  {
    tag: "[SR-149/AK-yrzz]",
    name: "grouped by topic, a text property with shared values as element.facets offers it, the elements without a topic last",
    fixture: VALUES,
    input: {
      group: "topic",
      selection: { where: { type: ["system-requirement"], subtypes: false } },
      sort: BY_TITLE,
    },
    expect: "output",
    check: (results) => {
      expect(groupLines(grouped(results))).toEqual([
        "Timing: SR-0000b2 SR-0000b7 SR-0000b6",
        "Wind: SR-0000b7 SR-0000b1",
        "-: SR-0000b5 SR-0000b4 SR-0000b3",
      ]);
    },
  },
  ...["area", "type"].map((group) => ({
    tag: "[SR-149/AK-pd1k]",
    name: `regrouped by ${group} with the same filter and sort: the same elements, in the sort order in each group`,
    fixture: GROUP,
    input: {
      selection: { where: { type: ["system-requirement", "need"] } },
      sort: [
        { by: "status", order: "asc" },
        { by: "title", order: "desc" },
      ],
      group,
    },
    expect: "output" as const,
    check: (results: Readonly<Record<string, Result>>) => {
      // The order of the same list without grouping (cross-checked in core, group.test.ts).
      const plain = ["SR-0000b1", "SR-0000b3", "SR-0000b2", "N-0000a1", "SR-0000b4"];
      const { elements, groups } = grouped(results);
      const ids = elements.map((e) => e.shortId);
      expect(new Set(ids)).toEqual(new Set(plain));
      for (const { offset, count } of groups) {
        const members = ids.slice(offset, offset + count);
        expect(members).toEqual(plain.filter((id) => members.includes(id)));
      }
    },
  })),
  {
    tag: "[SR-149/AK-rdmd]",
    name: "grouping, with the texts and as trees per group, changes no file of the fixture",
    fixture: GROUP,
    input: { group: "package", sort: [{ by: "hierarchy", order: "asc" }], withText: true },
    expect: "output",
    check: (results) => {
      const fixture = groupFiles();
      for (const result of Object.values(results)) {
        const elementFiles = Object.keys(result.files).filter((file) => /\.(md|yaml)$/.test(file));
        expect(elementFiles.toSorted()).toEqual(Object.keys(fixture).toSorted());
        for (const [file, text] of Object.entries(fixture)) {
          expect(result.files[file]?.replaceAll("\r\n", "\n")).toBe(text.replaceAll("\r\n", "\n"));
        }
      }
    },
  },
  {
    tag: "[SR-041/AK-xqgg]",
    name: "the view of A lists A1 instead of K1",
    fixture: VARIANT_VIEWS,
    input: { selection: { view: "VAR-0000c1" } },
    expect: "output",
    check: (results) => {
      const output = (results["core"]?.outcome as { output: { elements: { shortId: string }[] } }).output;
      const shown = output.elements.map((e) => e.shortId);
      expect([shown.includes("SR-0000b1"), shown.includes("SR-0000a1")]).toEqual([true, false]);
    },
  },
  {
    tag: "[SR-043/AK-ymsc]",
    name: "the view of A holds K3, K4, A1 and A2 of the requirements",
    fixture: VARIANT_VIEWS,
    input: { selection: { view: "VAR-0000c1", where: { type: ["system-requirement"] } } },
    expect: "output",
    check: (results) => {
      const output = (results["core"]?.outcome as { output: { elements: { shortId: string }[] } }).output;
      expect(output.elements.map((e) => e.shortId)).toEqual([
        "SR-0000a3",
        "SR-0000a4",
        "SR-0000b1",
        "SR-0000b2",
      ]);
    },
  },
  ...[
    { view: "VAR-0000a1", left: "SR-0000d1", where: "in a variant" },
    { view: undefined, left: "SR-0000d3", where: "without a chosen variant (the core)" },
  ].map(({ view, left, where }) => ({
    tag: "[SR-069/AK-kss1]",
    name: `without evidence ${where} leaves out a requirement whose only record there counts for no criterion`,
    fixture: CRITERION_OUT_OF_VIEW_CORE,
    input: {
      selection: {
        ...(view === undefined ? {} : { view }),
        where: {
          all: [{ type: ["system-requirement"] }, { relation: { direction: "evidence" }, exists: false }],
        },
      },
    },
    expect: "output" as const,
    check: (results: Readonly<Record<string, Result>>) => {
      for (const [access, result] of Object.entries(results)) {
        const output = (result.outcome as { output: { elements: { shortId: string }[] } }).output;
        // The other requirement's one record in the view names only a criterion that does not hold there.
        expect([access, output.elements.map((e) => e.shortId)]).toEqual([access, [left]]);
      }
    },
  })),
  {
    tag: "[SR-069/AK-jw04]",
    name: "elements without a topic: unfilled only where the type has it",
    fixture: FILTER,
    input: {
      selection: {
        where: {
          any: [
            { property: "topic", op: "unfilled" },
            { property: "derives-from", op: "unfilled" },
          ],
        },
      },
      fields: ["type"],
      limit: 100,
    },
    expect: "output",
    check: (results) => {
      for (const result of Object.values(results)) {
        const output = (result.outcome as { output: { partial: { shortId: string }[] } }).output;
        // Needs and requirements (software requirements inherit the topic); no decision, package or
        // variant, which have no topic; a relation kind is no property and selects nothing.
        expect(output.partial.map((e) => e.shortId)).toEqual([
          "N-0000a1",
          "N-0000a2",
          "SR-0000b3",
          "SR-0000b4",
          "SR-0000b5",
          "SWR-0000f1",
          "SWR-0000f2",
        ]);
      }
    },
  },
  {
    tag: "[SR-124/AK-drkh]",
    name: "the elements element.facets counts without a topic in a list of mixed types (SR-224 AK4)",
    fixture: FILTER,
    input: {
      selection: {
        output: {
          command: "element.facets",
          input: {},
          count: { field: "properties[].missing", key: [{ key: "topic" }] },
        },
      },
      fields: ["type"],
      limit: 100,
    },
    expect: "output",
    check: (results) => {
      for (const result of Object.values(results)) {
        const output = (result.outcome as { output: { partial: { shortId: string }[] } }).output;
        expect(output.partial.map((e) => e.shortId)).toEqual([
          "N-0000a1",
          "N-0000a2",
          "SR-0000b3",
          "SR-0000b4",
          "SR-0000b5",
          "SWR-0000f1",
          "SWR-0000f2",
        ]);
      }
    },
  },
  {
    name: "requirements without child, combined, one page with text (SR-069 AK1 to AK3)",
    fixture: FILTER,
    input: {
      selection: {
        where: {
          all: [
            { type: ["system-requirement"] },
            { not: { status: ["obsolete"] } },
            { relation: { meaning: "derivation", direction: "down" }, exists: false },
          ],
        },
      },
      offset: 1,
      limit: 2,
      withText: true,
    },
    expect: "output",
  },
  {
    name: "a package, a filter on a property and a variant at once (SR-101 AK2)",
    fixture: FILTER,
    input: {
      selection: {
        package: "PKG-0000d1",
        view: "VAR-0000c1",
        where: {
          any: [{ property: "requirement-type", op: "eq", value: "Performance" }, { status: ["approved"] }],
        },
      },
    },
    expect: "output",
  },
  ...[
    { pkg: "PKG-0000d1", members: ["SR-0000b1", "SR-0000b2"] },
    { pkg: "PKG-0000d2", members: ["SR-0000b1"] },
  ].map(({ pkg, members }) => ({
    name: `a requirement in P1 and P2 appears in both: the elements of ${pkg}`,
    tag: "[SR-049/AK-sqcc]",
    fixture: PACKAGES,
    input: { selection: { package: pkg } },
    expect: "output" as const,
    check: (results: Readonly<Record<string, Result>>) => {
      const output = (results["core"]?.outcome as { output: { elements: { shortId: string }[] } }).output;
      expect(output.elements.map((e) => e.shortId)).toEqual(members);
    },
  })),
  {
    name: "the condition emergent (SR-035)",
    fixture: EMERGENT,
    input: { selection: { where: { all: [{ emergent: true }, { verification: ["open"] }] } } },
    expect: "output",
  },
  {
    name: "the elements with a topic, one item of a list included",
    fixture: VALUES,
    input: { selection: { where: { property: "topic", op: "eq", value: "Timing" } }, sort: TYPE_AND_ID },
    expect: "output",
  },
  {
    name: "the elements with a status as the condition property equals value",
    fixture: VALUES,
    input: { selection: { where: { property: "status", op: "eq", value: "approved" } }, sort: TYPE_AND_ID },
    expect: "output",
  },
  {
    name: "the elements with the same package as target",
    fixture: VALUES,
    input: {
      selection: { where: { property: "packages", op: "eq", value: "PKG-0000d1" } },
      sort: TYPE_AND_ID,
    },
    expect: "output",
  },
  {
    name: "short IDs in any case (SR-101 AK3)",
    fixture: FILTER,
    input: { selection: { ids: ["SR-0000b3", "sr-0000B1"] } },
    expect: "output",
  },
  {
    name: "sorted by a choice and then by a number descending, one page (SR-075 AK1)",
    fixture: SORT,
    input: { sort: [{ by: "requirement-type" }, { by: "priority", order: "desc" }], offset: 1, limit: 5 },
    expect: "output",
  },
  {
    name: "sorted by type and then by identifier, digit runs as numbers (SR-075 AK1)",
    fixture: NATURAL,
    input: { sort: [{ by: "type" }, { by: "identifier" }], limit: 100 },
    expect: "output",
  },
  {
    tag: "[SR-075/AK-c3cc]",
    name: "sorted by the verification status descending, then by short ID: verified and indirect first, elements without one last",
    fixture: { fixture: "SR-136/graph", git: true },
    input: { sort: [{ by: "verification", order: "desc" }, { by: "id" }], fields: ["status"], limit: 100 },
    expect: "output",
    check: (results) => {
      const { partial } = (
        results["core"]?.outcome as { output: { partial: readonly { shortId: string }[] } }
      ).output;
      const order = partial.map((e) => e.shortId);
      // Failed (b007) after outdated (b008) and open (b009); the need and the packages last.
      expect(order.indexOf("SR-00b008")).toBeLessThan(order.indexOf("SR-00b009"));
      expect(order.indexOf("SR-00b009")).toBeLessThan(order.indexOf("SR-00b007"));
      expect(order.slice(0, 2)).toEqual(["SR-00b001", "SR-00b002"]);
      // Indirect (b101) counts as verified, so it comes before outdated (b008).
      expect(order.indexOf("SR-00b101")).toBeLessThan(order.indexOf("SR-00b008"));
      expect(order.slice(-5)).toEqual(["N-00a001", "N-00a002", "PKG-00d001", "PKG-00d002", "PKG-00d003"]);
    },
  },
  {
    name: "the derivation tree with its places, siblings by title, one page (SR-075 AK2)",
    fixture: SORT,
    input: { sort: [{ by: "hierarchy" }, { by: "title" }], offset: 2, limit: 5 },
    expect: "output",
  },
  {
    name: "sorted by the time of the version, newest first: uncommitted content, then by commit (SR-075)",
    tag: "[SR-075/AK-qr2j]",
    fixture: SORT_HISTORY,
    prepare: async (copy) => {
      await fs.writeFile(path.join(copy.root, "requirements/SR-0000000000b4.md"), B4_CHANGED);
    },
    input: { sort: [{ by: "versionDate", order: "desc" }], fields: ["title"], limit: 100 },
    expect: "output",
    check: (results) => {
      for (const result of Object.values(results)) {
        const { partial } = (result.outcome as { output: { partial: { id: string }[] } }).output;
        expect(partial.map((e) => e.id.slice(-2))).toEqual([
          "b4",
          "f1",
          "b2",
          "a1",
          "a2",
          "b1",
          "b3",
          "f2",
          "f3",
        ]);
      }
    },
  },
  {
    name: "sorted by the time of the version without Git: every page names why the dates are missing (SR-075 AK5)",
    tag: "[SR-075/AK-qr2j]",
    fixture: { fixture: "SR-075/sort" },
    input: { sort: [{ by: "versionDate" }], limit: 3, offset: 3 },
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: { problems?: { code: string }[] } }).output;
      expect(problems?.map((p) => p.code)).toEqual(["version.date-unavailable"]);
    },
  },
  {
    name: "hierarchy after another sort key (SR-075)",
    fixture: SORT,
    input: { sort: [{ by: "title" }, { by: "hierarchy" }] },
    expect: "error",
  },
  {
    name: "a saved filter by name, in any case, with its sort (SR-070 AK3)",
    fixture: SAVED,
    input: { selection: { filter: "sensor DRAFTS" } },
    expect: "output",
  },
  {
    name: "a saved filter with its view, and another part of the selection (SR-070 AK3, SR-101 AK2)",
    fixture: SAVED,
    input: { selection: { filter: "Mountain", where: { status: ["approved"] } }, sort: [{ by: "id" }] },
    expect: "output",
  },
  {
    name: "a saved filter that is not there (SR-070)",
    fixture: SAVED,
    input: { selection: { filter: "Nope" } },
    expect: "error",
  },
  {
    name: "a saved filter in a faulty file (SR-070)",
    fixture: SAVED,
    input: { selection: { filter: "broken" } },
    expect: "error",
  },
  {
    name: "the condition text: what the full-text search finds, with a typo (SR-068)",
    fixture: FILTER,
    input: { selection: { where: { all: [{ text: "Mesure" }, { not: { type: ["need"] } }] } } },
    expect: "output",
  },
  {
    name: "only the fields asked for, in partial (#982)",
    fixture: FILTER,
    input: {
      selection: { where: { type: ["system-requirement"] } },
      fields: ["title", "status", "relations"],
    },
    expect: "output",
  },
  {
    name: "only the type of each element of a grouped tree, with its text (#982)",
    fixture: GROUP,
    input: { group: "status", sort: [{ by: "hierarchy", order: "asc" }], fields: ["type"], withText: true },
    expect: "output",
  },
  {
    tag: "[SR-213/AK-gcgz]",
    name: "a perspective by name: its filter with its view, its where, its grouping and its sort",
    fixture: PERSPECTIVE,
    input: { perspective: "requirements by package" },
    expect: "output",
    check: (results) => {
      expect(groupLines(grouped(results))).toEqual([
        "PKG-0000d1: SR-0000b1",
        "-: SWR-0000f1 SWR-0000f2 SR-0000b5 SR-0000b3",
      ]);
    },
  },
  {
    tag: "[SR-213/AK-ynyk]",
    name: "a perspective with a selection, a sort and a grouping of the input",
    fixture: PERSPECTIVE,
    input: {
      perspective: "Requirements by package",
      selection: { where: { status: ["draft"] } },
      group: "status",
      sort: [{ by: "title", order: "desc" }],
    },
    expect: "output",
    check: (results) => {
      expect(groupLines(grouped(results))).toEqual(["draft: SR-0000b3 SWR-0000f1"]);
    },
  },
  {
    tag: "[SR-213/AK-tj6p]",
    name: "a perspective whose saved filter does not exist: refused, naming perspective and filter",
    fixture: PERSPECTIVE,
    input: { perspective: "Gone" },
    expect: "error",
    check: (results) => {
      expect(coreError(results)).toMatchObject({
        code: "input.invalid",
        message:
          'Perspective "Gone" (perspectives/gone.yaml): perspective: its saved filter "Old ones" does not exist; "List saved filters" lists them',
      });
    },
  },
  {
    tag: "[SR-213/AK-tj6p]",
    name: "a perspective whose saved filter is in a faulty file: refused, naming perspective and filter",
    fixture: PERSPECTIVE,
    input: { perspective: "Faulty filter" },
    expect: "error",
    check: (results) => {
      expect(coreError(results).code).toBe("file.faulty");
      expect(coreError(results).message).toMatch(/^Perspective "Faulty filter" .*saved filter "Broken"/);
    },
  },
  {
    tag: "[SR-213/AK-zz87]",
    name: "a perspective grouped by a property whose values can no longer be chosen: no groups, and a warning",
    fixture: PERSPECTIVE,
    input: { perspective: "By topic" },
    expect: "output",
    check: (results) => {
      const { output } = results["core"]?.outcome as {
        output: { groups?: unknown; problems: readonly { code: string }[] };
      };
      expect(output.groups).toBeUndefined();
      expect(output.problems.map((p) => p.code)).toEqual(["perspective.group-unavailable"]);
    },
  },
  {
    name: "an unknown perspective: input.invalid at perspective",
    fixture: PERSPECTIVE,
    input: { perspective: "Open ones" },
    expect: "error",
  },
  {
    name: "a regular expression that is none",
    fixture: FILTER,
    input: { selection: { where: { property: "title", op: "matches", value: "(" } } },
    expect: "error",
  },
  ...[
    { name: "the condition text", input: { selection: { where: { text: "package" } } } },
    { name: "the condition text of a saved filter", input: { selection: { filter: "Parcels" } } },
    { name: "the condition text of a perspective", input: { perspective: "Parcels" } },
  ].map(({ name, input }) => ({
    tag: "[SR-220/AK-dt3r]",
    name: `${name} selects what element.search finds, through other designations too`,
    fixture: DESIGNATIONS,
    input,
    expect: "output" as const,
    check: (results: Readonly<Record<string, Result>>) => {
      const [first] = Object.values(results);
      const outcome = first?.outcome;
      const output = (outcome !== undefined && "output" in outcome ? outcome.output : {}) as {
        elements: { shortId: string }[];
      };
      expect(output.elements.map((element) => element.shortId).sort()).toEqual([
        "GT-0000d1",
        "SR-0000c1",
        "SR-0000c2",
        "SR-0000c3",
        "SR-0000c7",
        "SR-0000c8",
        "SR-0000c9",
      ]);
    },
  })),
  {
    tag: "[SR-220/AK-dt3r]",
    name: "the condition text finds an element by the number of its identifier, as element.search does (SR-068 AK7)",
    fixture: NAMED,
    input: { selection: { where: { text: "003" } } },
    expect: "output",
    check: (results) => {
      const [first] = Object.values(results);
      const outcome = first?.outcome;
      const output = (outcome !== undefined && "output" in outcome ? outcome.output : {}) as {
        elements: { shortId: string }[];
      };
      expect(output.elements.map((element) => element.shortId)).toEqual(["SR-0000c3"]);
    },
  },
  {
    tag: "[SR-222/AK-b63b]",
    name: "the condition text finds a criterion key and a criterion reference, a property condition only the criterion texts",
    fixture: { fixture: "SR-222/criteria" },
    input: {
      selection: {
        where: {
          all: [
            { text: "k7f3" },
            {
              any: [
                { text: "[SR-036/AK-k7f3]" },
                { property: "acceptance-criteria", op: "contains", value: "rain" },
              ],
            },
            { not: { property: "acceptance-criteria", op: "contains", value: "k7f3" } },
          ],
        },
      },
    },
    expect: "output",
    check: (results: Readonly<Record<string, Result>>) => {
      const [first] = Object.values(results);
      const outcome = first?.outcome;
      const output = (outcome !== undefined && "output" in outcome ? outcome.output : {}) as {
        elements: { shortId: string }[];
      };
      expect(output.elements.map((element) => element.shortId).sort()).toEqual(["SR-0000d1", "SR-0000d2"]);
    },
  },
]);
