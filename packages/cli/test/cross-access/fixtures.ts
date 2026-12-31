// Fixtures and helpers that scenarios of more than one command use, and what they are built from
// (cross-access.test.ts). A fixture or helper that only one command uses lives in that command's module
// under scenarios/, and so does the setup of its template (`templateSetup`).
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { FixtureOptions } from "@reqseq/testkit";
import type { Copy, Result } from "./scenario.js";

/** What element.create and element.update give, as far as the checks of their SR-064 scenarios read it. */
export interface Written {
  readonly element: { readonly properties: Readonly<Record<string, unknown>> };
  readonly files: readonly string[];
  readonly problems: readonly {
    readonly code: string;
    readonly severity: string;
    readonly message: string;
  }[];
}
/** The key a message of element.missing-required names: "Required property Title (title) of type …". */
export const requiredKey = (message: string): string | undefined =>
  /^Required property .+? \(([a-z-]+)\) of type /.exec(message)?.[1];

/**
 * The criterion keys the tool gives (4 characters, SR-204 AK1), random per call: in a file
 * (`- key: k7f3`) and in an output (`"key":"k7f3"`). The fixtures write their own keys with 5
 * characters, so these stay compared.
 */
export const NEW_CRITERION_KEYS: readonly RegExp[] = [
  /(?<=- key: )[a-z][a-z0-9]{3}(?=\\n)/g,
  /(?<="key":")[a-z][a-z0-9]{3}(?=","text")/g,
];

export const ONE_REPOSITORY: FixtureOptions = { fixture: "SR-004/one-repository", git: true };
/**
 * SR-004/one-repository with a small model in place of the standard model: note alone has the
 * property remark and the status noted, and an element of hazard holds both, so their definitions
 * stay when note loses them (SR-237 AK5, SR-238 AK5, SR-240 AK3). The system requirement of the
 * fixture is of a type this model does not have.
 */
export const KEPT_DEFINITIONS: FixtureOptions = {
  ...ONE_REPOSITORY,
  files: {
    "metamodel/standard-model.yaml": [
      "reqseq-metamodel: 1",
      "types:",
      "  - { key: hazard, name: Hazard, prefix: HZ, properties: [title], required: [title], statuses: [draft] }",
      "  - { key: note, name: Note, prefix: NO, properties: [title, remark], statuses: [draft, noted] }",
      "properties:",
      "  - { key: title, name: Title, kind: text, meaning: title }",
      "  - { key: remark, name: Remark, kind: text }",
      "statuses:",
      "  - { key: draft, name: Draft, initial: true }",
      "  - { key: noted, name: Noted }",
      "",
    ].join("\n"),
    "elements/HZ-000000000001.md": [
      "---",
      "id: 0b7c6e1a-1111-4222-8333-000000000001",
      "type: hazard",
      "status: noted",
      "title: Stray note",
      "remark: kept",
      "---",
      "",
    ].join("\n"),
  },
};

/** KEPT_DEFINITIONS with an element file whose YAML header cannot be read (SR-008 AK1). */
export const UNREADABLE_ELEMENT: FixtureOptions = {
  ...KEPT_DEFINITIONS,
  files: { ...KEPT_DEFINITIONS.files, "elements/NO-broken.md": "---\nid: [\n---\n" },
};
/** SR-004/one-repository with the delivery and the saved mapping of fixtures/SR-053/delivery (SR-053). */
export const DELIVERY: FixtureOptions = {
  ...ONE_REPOSITORY,
  files: {
    "in/lieferung.reqif": readFileSync(
      new URL("../../../../fixtures/SR-053/delivery/lieferung.reqif", import.meta.url),
      "utf8",
    ),
    "reqif/kunde-a.yaml": readFileSync(
      new URL("../../../../fixtures/SR-053/delivery/kunde-a.yaml", import.meta.url),
      "utf8",
    ),
  },
};
/** DELIVERY with a mapping of the requirements and their name only, which leaves entries unmapped (SR-055). */
export const PARTIAL_MAPPING = [
  "reqseq-reqif-mapping: 1",
  "source: { name: Kunde A }",
  "types: [{ source: Customer Requirement, type: system-requirement }]",
  "attributes: [{ source: ReqIF.Name, property: title }]",
  "",
].join("\n");
export const PARTIAL_DELIVERY: FixtureOptions = {
  ...DELIVERY,
  files: { ...DELIVERY.files, "reqif/kunde-a.yaml": PARTIAL_MAPPING },
};
/**
 * SR-004/one-repository with the file of another tool of fixtures/SR-168/datatypes, an attribute of each
 * datatype and enumerations with values, and a mapping of its type only, which leaves every attribute
 * unmapped (SR-168).
 */
export const DATATYPES: FixtureOptions = {
  ...ONE_REPOSITORY,
  files: {
    "in/export.reqif": readFileSync(
      new URL("../../../../fixtures/SR-168/datatypes/export.reqif", import.meta.url),
      "utf8",
    ),
    "reqif/other.yaml": [
      "reqseq-reqif-mapping: 1",
      "source: { name: Other }",
      "types: [{ source: Requirement, type: system-requirement }]",
      "",
    ].join("\n"),
  },
};
/**
 * SR-004/one-repository with the file of another tool of fixtures/SR-169/omit-others and its mapping
 * with `omit-others: true`, which names one type, two attributes and one relation type of it, and
 * one relation type the file does not have (SR-169).
 */
export const OMIT_OTHERS: FixtureOptions = {
  ...ONE_REPOSITORY,
  files: {
    "in/export.reqif": readFileSync(
      new URL("../../../../fixtures/SR-169/omit-others/export.reqif", import.meta.url),
      "utf8",
    ),
    "reqif/doors.yaml": `${readFileSync(
      new URL("../../../../fixtures/SR-169/omit-others/doors.yaml", import.meta.url),
      "utf8",
    )}  - { source: satisfied, omit: true }\n`,
  },
};
/**
 * SR-004/one-repository with the file of another tool of fixtures/SR-167/titles, headings in
 * ReqIF.ChapterName and requirements in ReqIF.Name within one type, and its mapping, which names both
 * for the title, ReqIF.ChapterName first (SR-167).
 */
export const TITLES: FixtureOptions = {
  ...ONE_REPOSITORY,
  files: {
    "in/sample2.reqif": readFileSync(
      new URL("../../../../fixtures/SR-167/titles/sample2.reqif", import.meta.url),
      "utf8",
    ),
    "reqif/strictdoc.yaml": readFileSync(
      new URL("../../../../fixtures/SR-167/titles/strictdoc.yaml", import.meta.url),
      "utf8",
    ),
  },
};
/** The fixture files of fixtures/SR-056 under `name`. */
const sr056 = (name: string): string =>
  readFileSync(new URL(`../../../../fixtures/SR-056/${name}`, import.meta.url), "utf8");
/** The UUID of REQ-n of delivery 1 as fixtures/SR-056/imported holds it. */
export const imported = (n: number): string => `6adc0560-0000-4000-8000-00000000000${String(n)}`;
/**
 * SR-004/one-repository after delivery 1 of fixtures/SR-056 was imported (fixtures/SR-056/imported,
 * REQ-3 changed locally since), with delivery 2 and the mapping: REQ-1 changed, REQ-3 a conflict,
 * REQ-4 dropped, REQ-5 new (SR-056).
 */
export const REPEATED: FixtureOptions = {
  ...ONE_REPOSITORY,
  files: {
    "in/2.reqif": sr056("delivery/lieferung-2.reqif"),
    "reqif/kunde-a.yaml": sr056("delivery/kunde-a.yaml"),
    ...Object.fromEntries(
      [1, 2, 3, 4].map((n) => [
        `Kunde-A/SR-00000000000${String(n)}.md`,
        sr056(`imported/Kunde-A/SR-00000000000${String(n)}.md`),
      ]),
    ),
  },
};
/**
 * DELIVERY after a first import of its two requirements (REQ-1 and REQ-2 of fixtures/SR-056/imported,
 * with fixed UUIDs, so every access compares the same files), so a command takes the same source again
 * (SR-054 AK2).
 */
export const FIRST_IMPORT: FixtureOptions = {
  ...DELIVERY,
  files: {
    ...DELIVERY.files,
    ...Object.fromEntries(
      [1, 2].map((n) => [
        `Kunde-A/SR-00000000000${String(n)}.md`,
        sr056(`imported/Kunde-A/SR-00000000000${String(n)}.md`),
      ]),
    ),
  },
};
export const REPEAT = { file: "in/2.reqif", mapping: "reqif/kunde-a.yaml", delivery: "Lastenheft 2026-12" };
/** The output of the core access. */
export const coreOutput = (results: Readonly<Record<string, Result>>): unknown =>
  (results["core"]?.outcome as { output: unknown }).output;
/** Needs, requirements, a decision and a package that point at each other (SR-024). */
export const AFFECTED: FixtureOptions = { fixture: "SR-024/affected", git: true };
/** Needs, system and component requirements and a variant (SR-022). */
export const CHAIN: FixtureOptions = { fixture: "SR-022/chain", git: true };
/** CHAIN with a system requirement based only on a decision, so without a parent, and a component requirement below it (SR-022 AK5, AK6). */
export const ORPHANED_CHAIN: FixtureOptions = {
  ...CHAIN,
  files: {
    "decisions/D-00000000e001.md":
      "---\nid: 5c0e1d2a-0022-4022-8022-00000000e001\ntype: decision\nstatus: draft\ntitle: Knots\n---\n",
    "requirements/SR-00000000b004.md":
      "---\nid: 5c0e1d2a-0022-4022-8022-00000000b004\ntype: system-requirement\nstatus: draft\ntitle: Show knots\n" +
      "based-on:\n  - { id: 5c0e1d2a-0022-4022-8022-00000000e001, version: n1:0000000000000000 }\n---\n",
    "components/CR-00000000c003.md":
      "---\nid: 5c0e1d2a-0022-4022-8022-00000000c003\ntype: component-requirement\nstatus: draft\ntitle: Convert to knots\n" +
      "derives-from:\n  - { id: 5c0e1d2a-0022-4022-8022-00000000b004, version: n1:0000000000000000 }\n---\n",
  },
};
/** Needs, requirements, variants and packages to filter (SR-069). */
export const FILTER: FixtureOptions = { fixture: "SR-069/filter", git: true };
/** SR-069/filter with saved filters, one written by hand with short IDs and comments, one faulty (SR-070). */
export const SAVED: FixtureOptions = {
  fixture: "SR-069/filter",
  files: {
    "filters/sensor-drafts.yaml":
      "# Drafts of the sensor package\nreqseq-filter: 1\nname: Sensor drafts\nwhere:\n  all:\n" +
      "    - { package: PKG-0000d1 }   # Sensors\n    - { status: [draft] }\nsort: [{ by: title, order: desc }]\n",
    "filters/mountain.yaml":
      "reqseq-filter: 1\nname: Mountain\nview: VAR-0000c2\nwhere: { type: [system-requirement] }\n",
    "filters/broken.yaml": "reqseq-filter: 1\nname: Broken\nwhere: { nope: 1 }\n",
  },
  git: true,
};
/** SAVED with hand-written perspectives, one of them faulty (SR-213). */
export const PERSPECTIVES: FixtureOptions = {
  ...SAVED,
  files: {
    ...SAVED.files,
    "perspectives/sensor-drafts.yaml":
      "# Drafts of the sensor package\nreqseq-perspective: 1\nname: Sensor drafts\ndescription: By status\n" +
      "filter: Sensor drafts\nwhere: { all: [] }   # the filter selects\ngroup: status\n",
    "perspectives/broken.yaml": "reqseq-perspective: 1\nname: Broken\nview: core\nwhere: { all: [] }\n",
  },
};
/** A metamodel in which the type Variant has a validity; B's validity names A by hand, C relates to A (SR-039). */
export const NESTED: FixtureOptions = { fixture: "SR-039/nested", git: true };
export const NESTED_A = "39039039-0000-4000-8000-0000000000a1";
/** Open hints of every kind of stage 2, among them outdated relations (SR-026). */
export const HINTS: FixtureOptions = { fixture: "SR-026/hints", git: true };

/**
 * SR-001/two-elements with Git: "Show wind speed" approved with a status version of other content (SR-175 AK4), and
 * with a relation to "Show gusts" that stores another version of it (SR-025), next to the fixture's outdated one.
 */
export const STATUS_CHANGED: FixtureOptions = {
  fixture: "SR-001/two-elements",
  git: true,
  files: {
    "requirements/SR-6328cee88fb3.md":
      "---\nid: e8df96ea-a168-4d90-8d65-6328cee88fb3\ntype: system-requirement\nstatus: approved\ntitle: Show wind speed\n" +
      "derives-from: [{ id: 3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c, version: n1:0000000000000000, title: Show gusts }]\n" +
      "status-version: n2:0123456789abcdef\n---\n\nThe station shows the current wind speed.\n",
  },
};

/** SR-0000b8 of IN_CRITERIA with `status`: only a criterion that references a need, in an outdated version. */
const gustsRequirement = (status: string): string =>
  `---\nid: 26a0b000-0000-4000-8000-0000000000b8\ntype: system-requirement\nstatus: ${status}\ntitle: Show gusts\nrequirement-type: functional\n` +
  "acceptance-criteria:\n  - Given a gust, then [the other need](reqseq:26a0b000-0000-4000-8000-0000000000a2?version=n1:1111111111111111) is shown.\n---\n\nGusts.\n";

/**
 * HINTS with the standard model as shipped, which marks the acceptance criteria and the rationale as
 * Markdown, and links in acceptance criteria (SR-127, ThomasBirkmaier/ReqSeq-archive#444): SR-0000b1 holds one to a changed need
 * next to its relations, SR-0000b8 is only a criterion that references a need.
 */
export const IN_CRITERIA: FixtureOptions = {
  ...HINTS,
  files: {
    "metamodel/standard-model.yaml": readFileSync(
      new URL("../../../../schemas/examples/metamodel/standard-model.yaml", import.meta.url),
      "utf8",
    ),
    "requirements/SR-0000000000b1.md": readFileSync(
      new URL("../../../../fixtures/SR-026/hints/requirements/SR-0000000000b1.md", import.meta.url),
      "utf8",
    ).replace(
      "then the station shows it.",
      "then [the need](reqseq:26a0b000-0000-4000-8000-0000000000a1?version=n1:0000000000000000) shows it.",
    ),
    "requirements/SR-0000000000b8.md": gustsRequirement("draft"),
  },
};

/** IN_CRITERIA with SR-0000b8 obsolete (D-044): its outdated reference is no hint (SR-025 AK5), the one of SR-0000b1 is. */
export const OBSOLETE_SOURCE: FixtureOptions = {
  ...IN_CRITERIA,
  files: {
    ...IN_CRITERIA.files,
    "requirements/SR-0000000000b8.md": gustsRequirement("obsolete"),
  },
};

/** Spec IDs in a property with the meaning identifier (ThomasBirkmaier/ReqSeq-archive#305). */
export const IDENTIFIERS: FixtureOptions = { fixture: "enabler-305/identifiers", git: true };
export const MISSING_TARGETS: FixtureOptions = {
  fixture: "SR-089/missing-targets",
  git: ["system", "sensor"],
};
/** A workspace file that lists a second repository, `vault`, which is not on this machine (SR-006). */
export const WITH_VAULT =
  "reqseq-workspace: 1\nname: Weather station\nrepositories:\n" +
  '  - { name: system, url: "ssh://example.com/system.git", main: true }\n' +
  '  - { name: vault, url: "ssh://example.com/vault.git", path: ../vault }\n' +
  "metamodel: { repository: system, path: metamodel }\n";

/**
 * The requirement of SR-004/one-repository with an evidence location: one Markdown record and one
 * enriched JUnit file of SR-e88fb3 (ThomasBirkmaier/ReqSeq-archive#535). The stage 4 commands use it for their scenarios; the
 * records are read once SR-028 and SR-093 add their readers.
 */
export const EVIDENCE: FixtureOptions = { fixture: "enabler-535/evidence", git: true };
/** Requirements valid for the variants Pro and Basic, with records of the core and of Pro (SR-031, SR-047). */
export const STATUS: FixtureOptions = { fixture: "SR-031/status", git: true };
/** Requirements with acceptance criteria and Markdown records that name them: open 2 of 3, verified, outdated, failed, none (SR-031, D-072). */
export const CRITERIA: FixtureOptions = { fixture: "SR-031/criteria", git: true };

/** Requirements marked emergent, with and without own records, and their children (SR-035). */
export const EMERGENT: FixtureOptions = { fixture: "SR-035/emergent", git: true };
/** The example of SR-043: variant A (VAR-0000c1) replaces K1 by A1, excludes K2 and adds A2. */
export const VARIANT_VIEWS: FixtureOptions = { fixture: "SR-043/example", git: true };

/** A baseline R1 of Coast (VAR-0000c1) on fixtures/SR-103/since-baseline, then K1 (SR-0000a1) changed (SR-103). */
export const SINCE_BASELINE: FixtureOptions = {
  fixture: "SR-103/since-baseline",
  git: true,
  files: {
    "baselines/R1.yaml":
      "reqseq-baseline: 1\nname: R1\ndate: 2026-11-02T10:00:00Z\nselection:\n" +
      "  view: { id: 10310310-0000-4000-8000-0000000000c1, title: Coast }\nrepositories:\n" +
      `  - { name: system, commit: ${"a".repeat(40)} }\nelements:\n` +
      ["a1:c44c2a59a7eba159", "a2:b817003944c5d6fb", "b1:4a65c37394420816", "c1:878bca1d9503aac6"]
        .map(
          (e) => `  - { id: 10310310-0000-4000-8000-0000000000${e.slice(0, 2)}, version: n1${e.slice(2)} }\n`,
        )
        .join(""),
    "requirements/SR-0000000000a1.md":
      "---\nid: 10310310-0000-4000-8000-0000000000a1\ntype: system-requirement\nstatus: draft\ntitle: Wind speed every minute\n" +
      "requirement-type: functional\nacceptance-criteria:\n  - Given the station runs, when a minute passes, then it reports the wind speed.\n" +
      "---\n\nThe station reports the wind speed every 30 seconds.\n",
  },
};

/** The workspace file of the example of SR-043 with the evidence location `evidence`. */
const EXAMPLE_WORKSPACE =
  "reqseq-workspace: 1\nname: Weather station\nrepositories:\n" +
  '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }\n' +
  "metamodel: { repository: system, path: metamodel }\nevidence:\n  - { repository: system, path: evidence }\n";

/** A verification record of the example's `tail` with `result`, for `variant` when given (SR-047). */
const exampleRecord = (tail: string, result: string, variant?: string): string =>
  `---\nreqseq-record: 1\nkind: verification\nelement: 43043043-0000-4000-8000-0000000000${tail}\n` +
  `version: n1:67ebd0624004c969\nmethod: test\n${variant === undefined ? "" : `variant: 43043043-0000-4000-8000-0000000000${variant}\n`}` +
  `item: build-47\nresult: ${result}\ndate: 2026-11-01T10:00:00Z\n---\n`;

/** The example of SR-043 with an evidence location: K2, excluded in A, passed in the core and failed in B; K1 with a record for A, which replaces it (SR-047). */
export const VARIANT_EVIDENCE: FixtureOptions = {
  fixture: "SR-043/example",
  files: {
    "reqseq-workspace.yaml": EXAMPLE_WORKSPACE,
    "evidence/k2-core.md": exampleRecord("a2", "passed"),
    "evidence/k2-b.md": exampleRecord("a2", "failed", "c2"),
    "evidence/k1-a.md": exampleRecord("a1", "passed", "c1"),
  },
  git: true,
};

/** The example of SR-043 with variant C obsolete, an invalid status, and K3 passed for C (SR-047 AK6). */
export const VARIANT_INVALID: FixtureOptions = {
  fixture: "SR-043/example",
  files: {
    "reqseq-workspace.yaml": EXAMPLE_WORKSPACE,
    "variants/VAR-0000000000c3.md":
      "---\nid: 43043043-0000-4000-8000-0000000000c3\ntype: variant\nstatus: obsolete\ntitle: Desert\n---\n",
    "evidence/k3-c.md": exampleRecord("a3", "passed", "c3"),
  },
  git: true,
};

/** Requirements with every verification status, an indirect one, obsolete ones and three packages (SR-037). */
export const DEGREE: FixtureOptions = { fixture: "SR-037/degree", git: true };

/** Requirements with test cases from JUnit, an inspection record, an indirect and an obsolete one (SR-126). */
export const MATRIX_EVIDENCE: FixtureOptions = { fixture: "SR-126/matrix", git: true };

/** Two repositories with Markdown and JUnit records, variants, a package, a saved filter and baselines (SR-061). */
export const EXPORT: FixtureOptions = { fixture: "SR-061/export", git: ["system", "sensor"] };

/** The files of the `relation.target-superseded` hints in one access's output (SR-072 AK2). */
export const supersededHintFiles = (result: Result): (string | undefined)[] =>
  ((result.outcome as { output?: { problems?: { code: string; file?: string }[] } }).output?.problems ?? [])
    .filter((p) => p.code === "relation.target-superseded")
    .map((p) => p.file);

/** The files one access changed (see `Result.changed`): only the source for a write, none for a refused one. */
export const changedFiles = (result: Result | undefined): readonly string[] => result?.changed ?? [];

/** Pins ReqSeq 0.0.1 in the workspace file of `root`, once (SR-255): another ReqSeq version than the running one. */
export const pinOther = async (root: string): Promise<void> => {
  const file = path.join(root, "reqseq-workspace.yaml");
  const text = await fs.readFile(file, "utf8");
  if (!text.includes("reqseq-version:")) {
    await fs.writeFile(file, `${text}${text.endsWith("\n") ? "" : "\n"}reqseq-version: 0.0.1\n`);
  }
};

/** `text` with `from` replaced by `to`; throws when `from` is not in it, so a fixture edit cannot go stale. */
export const replaceOnce = (text: string, from: string | RegExp, to: string): string => {
  const replaced = text.replace(from, to);
  if (replaced === text) {
    throw new Error(`Nothing to replace: ${String(from)}`);
  }
  return replaced;
};

/**
 * Glossary terms with synonyms and an English term (the meanings synonyms and translation), one of
 * them obsolete (an invalid status), and requirements that use the terms (SR-220); with a saved
 * filter and a perspective that search for `package`.
 */
export const DESIGNATIONS: FixtureOptions = {
  fixture: "SR-220/designations",
  files: {
    "filters/parcels.yaml": "reqseq-filter: 1\nname: Parcels\nwhere: { text: package }\n",
    "perspectives/parcels.yaml": "reqseq-perspective: 1\nname: Parcels\nwhere: { text: package }\n",
  },
};

/** DESIGNATIONS with one more requirement, whose identifier `REQ-30` begins with that of another (SR-068 AK7). */
export const NAMED: FixtureOptions = {
  fixture: "SR-220/designations",
  files: {
    "requirements/SR-0000000000e1.md":
      "---\nid: 22022000-0000-4000-8000-0000000000e1\ntype: system-requirement\nstatus: draft\ntitle: Ordner\nidentifier: REQ-30\n---\n\nPakets Pakets.\n",
  },
};

/** DESIGNATIONS without the meanings synonyms and translation in its metamodel (SR-220 AK5). */
export const NO_DESIGNATIONS: FixtureOptions = {
  fixture: "SR-220/designations",
  files: {
    "metamodel/model.yaml": readFileSync(
      new URL("../../../../fixtures/SR-220/designations/metamodel/model.yaml", import.meta.url),
      "utf8",
    )
      .replace(", meaning: synonyms }", " }")
      .replace(", meaning: translation }", " }"),
  },
};

/** Acceptance criteria with their own validity over two variants, with records for both (SR-261, SR-031 AK15, AK16). */
export const CRITERION_VIEWS: FixtureOptions = { fixture: "SR-261/views", git: true };

/**
 * CRITERION_VIEWS with SR-0000d3's one record, passed for Coast, naming its AK1 (kfiv), which does not hold
 * in Coast: there it counts for no criterion (SR-031 AK14), and SR-0000d1 has no record (SR-036 AK7, SR-120 AK2).
 */
export const CRITERION_OUT_OF_VIEW_ONLY: FixtureOptions = {
  ...CRITERION_VIEWS,
  files: {
    "evidence/2026-12-01-SR-0000d3-VAR-0000a1-test.md":
      "---\nreqseq-record: 1\nkind: verification\nelement: 26126126-0000-4000-8000-0000000000d3\n" +
      "version: n2:8c368863281d1a2b\nmethod: test\nvariant: 26126126-0000-4000-8000-0000000000a1\n" +
      "item: build-261\nresult: passed\ndate: 2026-12-01T10:00:00Z\ncriteria: [kfiv]\n---\n",
  },
};

/**
 * CRITERION_OUT_OF_VIEW_ONLY with a failed record without variant for SR-0000d1 naming only its AK2 (ktwo),
 * which holds only in Coast: in the core it counts for no criterion (SR-031 AK14). So in Coast SR-0000d3 has
 * evidence and SR-0000d1 none, and in the core SR-0000d1 has evidence and SR-0000d3 none (SR-069 AK6, SR-022 AK7).
 */
export const CRITERION_OUT_OF_VIEW_CORE: FixtureOptions = {
  ...CRITERION_OUT_OF_VIEW_ONLY,
  files: {
    ...CRITERION_OUT_OF_VIEW_ONLY.files,
    "evidence/2026-12-01-SR-0000d1-test.md":
      "---\nreqseq-record: 1\nkind: verification\nelement: 26126126-0000-4000-8000-0000000000d1\n" +
      "version: n2:d34c9e129eb2c7e0\nmethod: test\nitem: build-261\nresult: failed\n" +
      "date: 2026-12-01T10:00:00Z\ncriteria: [ktwo]\n---\n",
  },
};

/** The UUID of variant `n` (a1 Coast, b2 Mountain) of CRITERION_VIEWS. */
export const CRITERION_VARIANT = (tail: "a1" | "b2"): string => `26126126-0000-4000-8000-0000000000${tail}`;

/**
 * In a CRITERION_VIEWS copy: the baseline „Views 1“ of SR-0000d1 at HEAD, dated after its record, then a commit
 * in which AK2 (ktwo) holds `not-in` Coast instead of `only-in` Coast, and AK3 (kthr) names Mountain with another
 * stored title and version, a duplicate and its repository written out; with fixed author and dates, so every copy
 * gets the same commits; once (SR-094 AK8, SR-051 AK8).
 */
export const criterionValidityChanged = async ({ root }: Copy): Promise<void> => {
  const date = "2026-12-03T10:00:00Z";
  const git = (args: readonly string[]): Promise<{ stdout: string }> =>
    promisify(execFile)("git", args, {
      cwd: root,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
    });
  const file = path.join(root, "baselines", "Views-1.yaml");
  if (
    await fs.stat(file).then(
      () => true,
      () => false,
    )
  ) {
    return;
  }
  const head = (await git(["rev-parse", "HEAD"])).stdout.trim();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    "reqseq-baseline: 1\nname: Views 1\ndate: 2026-12-02T10:00:00Z\nrepositories:\n" +
      `  - { name: system, commit: ${head} }\nelements:\n` +
      "  - { id: 26126126-0000-4000-8000-0000000000d1, version: n2:d34c9e129eb2c7e0 }\n",
  );
  const d1 = path.join(root, "requirements", "SR-0000000000d1.md");
  const mountain = CRITERION_VARIANT("b2");
  await fs.writeFile(
    d1,
    (await fs.readFile(d1, "utf8"))
      .replace("    only-in:\n", "    not-in:\n")
      .replace(
        `      - { id: ${mountain}, version: n2:22b0303ec030d854, title: Mountain }`,
        `      - { id: ${mountain}, version: n2:0000000000000000, title: Mountains, repository: system }\n` +
          `      - { id: ${mountain} }`,
      ),
  );
  await git(["add", "-A"]);
  await git(["commit", "-qm", "change"]);
};

/** A requirement of CRITERION_CHECKS with `lines` after its type. */
const checkedRequirement = (tail: string, title: string, lines: readonly string[]): string =>
  [
    "---",
    `id: 26126126-0000-4000-8000-0000000000${tail}`,
    "type: system-requirement",
    "status: draft",
    `title: ${title}`,
    "requirement-type: functional",
    ...lines,
    "---",
    "",
  ].join("\n");

/** An entry of a criterion validity of CRITERION_CHECKS on the variant `tail` with `version`. */
const checkedEntry = (tail: string, version = "n2:22b0303ec030d854"): string =>
  `{ id: 26126126-0000-4000-8000-0000000000${tail}, version: ${version}, title: Coast }`;

/**
 * CRITERION_VIEWS with checked criterion validities (SR-261 AK4 to AK6): SR-0000e1 has one on a
 * missing variant and one with both kinds (AK4); SR-0000e2, valid in Coast, has a criterion only in
 * Mountain, which holds in no view, so no criterion holds in Coast (AK6); SR-0000e3 has a criterion
 * not in Coast with an outdated version of Coast (AK5).
 */
export const CRITERION_CHECKS: FixtureOptions = {
  ...CRITERION_VIEWS,
  files: {
    "requirements/SR-0000000000e1.md": checkedRequirement("e1", "Show the rain", [
      "acceptance-criteria:",
      "  - key: kone",
      "    text: Given rain, then it shows.",
      `    only-in: [${checkedEntry("e9")}]`,
      "  - key: ktwo",
      "    text: Given hail, then it shows.",
      `    only-in: [${checkedEntry("a1")}]`,
      `    not-in: [${checkedEntry("b2")}]`,
    ]),
    "requirements/SR-0000000000e2.md": checkedRequirement("e2", "Show the frost", [
      `validity: [${checkedEntry("a1")}]`,
      "acceptance-criteria:",
      "  - key: kthr",
      "    text: Given frost, then it shows.",
      `    only-in: [${checkedEntry("b2")}]`,
    ]),
    "requirements/SR-0000000000e3.md": checkedRequirement("e3", "Show the mist", [
      "acceptance-criteria:",
      "  - key: kfou",
      "    text: Given mist, then it shows.",
      `    not-in: [${checkedEntry("a1", "n2:0000000000000000")}]`,
    ]),
  },
};
