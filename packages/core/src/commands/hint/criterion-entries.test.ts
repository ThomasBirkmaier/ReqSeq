// The entries of the own validities of acceptance criteria as hints and affected elements see them
// (SR-261 AK5): variants A (Coast), B (Mountain) and O (Old, obsolete). R1 has no validity; its
// criteria kone and ktwo hold only in A, kthr not in B, each entry with an older version of its
// variant. R2's criterion holds only in A and references A in its block-scalar text, both with an
// older version. R3's criterion holds not in O and names a variant of `vault` with a title.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandName, CommandOutput, Problem } from "../../catalog.js";
import { applyStoreChange, updateElements } from "../../model/index.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { workspaceLayoutState } from "../../workspace/index.js";

const P = "26126126-0000-4000-8000-0000000005";
const A = `${P}a1`;
const B = `${P}b2`;
const O = `${P}c3`;
const R1 = `${P}d1`;
const R2 = `${P}d2`;
const R3 = `${P}d3`;
const FAR = `${P}f7`;
const OLD = "n2:0000000000000000";
const NAME: Readonly<Record<string, string>> = {
  [A]: "A",
  [B]: "B",
  [O]: "O",
  [R1]: "R1",
  [R2]: "R2",
  [R3]: "R3",
};

const entry = (id: string, title: string, more = ""): string =>
  `{ id: ${id}, version: ${OLD}, title: ${title}${more} }`;

const variant = (id: string, title: string, status = "draft"): string =>
  ["---", `id: ${id}`, "type: variant", `status: ${status}`, `title: ${title}`, "---", ""].join("\n");

const requirement = (id: string, title: string, lines: readonly string[]): string =>
  [
    "---",
    `id: ${id}`,
    "type: system-requirement",
    "status: draft",
    `title: ${title}`,
    "requirement-type: functional",
    ...lines,
    "---",
    "",
  ].join("\n");

const R2_FILE = "requirements/SR-0000000005d2.md";

const FILES: Readonly<Record<string, string>> = {
  "reqseq-workspace.yaml": [
    "reqseq-workspace: 1",
    "name: Weather station",
    "repositories:",
    '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }',
    '  - { name: vault, url: "git@git.example.com:ws/vault.git" }',
    "metamodel: { repository: system, path: metamodel }",
    "",
  ].join("\n"),
  "variants/VAR-0000000005a1.md": variant(A, "Coast"),
  "variants/VAR-0000000005b2.md": variant(B, "Mountain"),
  "variants/VAR-0000000005c3.md": variant(O, "Old", "obsolete"),
  "requirements/SR-0000000005d1.md": requirement(R1, "Show the wind", [
    "acceptance-criteria:",
    "  - key: kone",
    "    text: Given wind, then it shows.",
    "    only-in:",
    `      - ${entry(A, "Coast")}`,
    "  - key: ktwo",
    "    text: Given the coast, then waves show.",
    "    only-in:",
    `      - ${entry(A, "Coast")}`,
    "  - key: kthr",
    "    text: Given low ground, then fog shows.",
    "    not-in:",
    `      - ${entry(B, "Mountain")}`,
  ]),
  [R2_FILE]: requirement(R2, "Show the waves", [
    "acceptance-criteria:",
    "  - key: kfou",
    "    text: |",
    `      Given [the coast](reqseq:${A}?version=${OLD}), then waves show.`,
    "    only-in:",
    `      - ${entry(A, "Coast")}`,
  ]),
  "requirements/SR-0000000005d3.md": requirement(R3, "Show the dust", [
    "acceptance-criteria:",
    "  - key: kfiv",
    "    text: Given dust, then it shows.",
    "    not-in:",
    `      - ${entry(O, "Old")}`,
    `      - ${entry(FAR, "Far", ", repository: vault")}`,
  ]),
};

const open = async (files: Readonly<Record<string, string>> = {}) => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-001/two-elements",
    files: { ...FILES, ...files },
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { workspace, root: fixture.root };
};

const run = async <N extends CommandName>(
  workspace: Workspace,
  name: N,
  input: Record<string, unknown>,
): Promise<CommandOutput<N>> => (await invoke(name, input, { workspace })) as CommandOutput<N>;

const OUTDATED = "relation.outdated";

/** An outdated hint by source, target, key, criteria and line. */
const outdatedOf = (problems: readonly Problem[]) =>
  problems
    .filter((p) => p.code === OUTDATED && NAME[p.elementId ?? ""] !== undefined)
    .map((p) => [
      NAME[p.elementId ?? ""],
      NAME[p.targetId ?? ""],
      p.key,
      p.criteria?.map((c) => c.key),
      p.line,
    ]);

const versionOf = async (workspace: Workspace, ref: string): Promise<string> =>
  String((await run(workspace, "element.get", { ref })).element.version);

/** R3's criterion as the problems at it name it, with its validity (SR-205 AK5). */
const KFIV = {
  criterion: 1,
  key: "kfiv",
  text: "Given dust, then it shows.",
  validity: {
    kind: "not-in",
    variants: [
      { id: O, version: OLD, title: "Old" },
      { id: FAR, version: OLD, title: "Far", repository: "vault" },
    ],
  },
};

/** The open outdated hints of R1 and R2's criterion entries and R2's text. */
const EXPECTED_OUTDATED = [
  ["R1", "A", "acceptance-criteria", ["kone", "ktwo"], 11],
  ["R1", "B", "acceptance-criteria", ["kthr"], 19],
  ["R2", "A", "acceptance-criteria", ["kfou"], 12],
  ["R2", "A", "acceptance-criteria", undefined, 10],
  ["R3", "O", "acceptance-criteria", ["kfiv"], 11],
];

describe("entries of criterion validities as hints and affected elements (SR-261 AK5)", () => {
  it("[SR-261/AK-f11z] counts an entry like one of the validity: affected, outdated, confirmable, superseded", async () => {
    const { workspace, root } = await open();
    // trace.affected of the variant names the requirements whose criteria name it.
    const affected = await run(workspace, "trace.affected", { ref: A });
    expect(affected.affected.map((a) => NAME[a.id]).sort()).toEqual(["R1", "R2"]);
    // An outdated entry is a hint, once per target and version, naming every criterion that holds it.
    const listed = await run(workspace, "hint.list", { kind: [OUTDATED] });
    expect(outdatedOf(listed.hints)).toEqual(EXPECTED_OUTDATED);
    const first = listed.hints.find((p) => p.elementId === R1 && p.targetId === A);
    if (first === undefined) {
      throw new Error("R1 has no outdated hint on A");
    }
    expect(first.message).toMatch(
      /^The validities of AK1 \(kone\), AK2 \(ktwo\) of System Requirement SR-\w+ points to an older version of Variant VAR-\w+/,
    );
    expect(outdatedOf((await run(workspace, "workspace.check", {})).problems)).toEqual(EXPECTED_OUTDATED);
    expect(outdatedOf((await run(workspace, "hint.list", { ref: R1 })).hints)).toEqual(
      EXPECTED_OUTDATED.slice(0, 2),
    );
    expect(outdatedOf((await run(workspace, "element.get", { ref: R1 })).element.problems ?? [])).toEqual(
      EXPECTED_OUTDATED.slice(0, 2),
    );
    // Each hint names its criteria with their validity (SR-205 AK5).
    expect(first.criteria?.map((c) => c.validity?.kind)).toEqual(["only-in", "only-in"]);
    // A superseded variant in a criterion's validity is the hint of SR-040 AK3, at the criterion.
    const check = await run(workspace, "workspace.check", {});
    expect(
      check.problems
        .filter(
          (p) => p.code === "variant.superseded-in-validity" || p.code === "relation.cross-repository-title",
        )
        .map((p) => [p.code, NAME[p.elementId ?? ""], p.key, p.criteria, p.line]),
    ).toEqual([
      ["variant.superseded-in-validity", "R3", "acceptance-criteria", [KFIV], 11],
      // A title stored across a repository boundary (SR-005 AK4).
      ["relation.cross-repository-title", "R3", "acceptance-criteria", [KFIV], 12],
    ]);
    // Confirming by ID writes the version of every entry the hint stands for, and nothing else.
    const a = await versionOf(workspace, A);
    const before = await fs.readFile(path.join(root, "requirements/SR-0000000005d1.md"), "utf8");
    const confirmed = await run(workspace, "hint.confirm", { hintIds: [first.hintId] });
    expect(confirmed.confirmed).toEqual([first.hintId]);
    const after = await fs.readFile(path.join(root, "requirements/SR-0000000005d1.md"), "utf8");
    expect(after).toBe(before.replaceAll(entry(A, "Coast"), entry(A, "Coast").replace(OLD, a)));
    expect(outdatedOf((await run(workspace, "hint.list", { kind: [OUTDATED] })).hints)).toEqual(
      EXPECTED_OUTDATED.slice(1),
    );
  });

  it("[SR-261/AK-f11z] confirms entries by ref, target and all, also beside a block-scalar text", async () => {
    const { workspace, root } = await open();
    const a = await versionOf(workspace, A);
    // By ref: R2's entry and the reference in its block-scalar text, in one item.
    expect((await run(workspace, "hint.confirm", { ref: R2 })).confirmed).toHaveLength(2);
    const r2 = await fs.readFile(path.join(root, R2_FILE), "utf8");
    expect(r2).toContain(`reqseq:${A}?version=${a}`);
    expect(r2).toContain(`only-in:\n      - { id: ${A}, version: ${a}, title: Coast }`);
    expect(r2).not.toContain(OLD);
    // By target: only the entries that name B.
    expect((await run(workspace, "hint.confirm", { target: B })).confirmed).toHaveLength(1);
    expect(outdatedOf((await run(workspace, "hint.list", { kind: [OUTDATED] })).hints)).toEqual([
      EXPECTED_OUTDATED[0],
      EXPECTED_OUTDATED[4],
    ]);
    // All, with the number expected.
    expect(
      (await run(workspace, "hint.confirm", { all: true, kind: [OUTDATED], expected: 3 })).confirmed,
    ).toHaveLength(3);
    expect(outdatedOf((await run(workspace, "hint.list", { kind: [OUTDATED] })).hints)).toEqual([]);
  });

  it("[SR-261/AK-f11z] shows an entry nowhere as a relation of the requirement", async () => {
    const { workspace } = await open();
    const ids = (value: unknown): string[] => [
      ...new Set(
        [...JSON.stringify(value).matchAll(/26126126-0000-4000-8000-0000000005\w\w/g)].map(
          ([id]) => NAME[id] ?? id,
        ),
      ),
    ];
    // Not among the relations of the requirement or the incoming ones of the variant.
    const r1 = (await run(workspace, "element.get", { ref: R1 })).element;
    expect(ids(r1.relations)).toEqual([]);
    expect(r1.properties["validity"]).toBeUndefined();
    const coast = (await run(workspace, "element.get", { ref: A })).element;
    expect(ids(coast.relations)).toEqual([]);
    // No edge in the graph, chain or matrix, and no outdated mark.
    const graph = await run(workspace, "trace.graph", { ref: B, allLevels: true });
    expect(graph.edges).toEqual([]);
    const chain = await run(workspace, "trace.chain", { ref: R1, direction: "both" });
    expect(chain.edges).toEqual([]);
    const matrix = await run(workspace, "trace.matrix", { selection: { ids: [R1, R2] } });
    expect(ids(matrix.rows)).toEqual(["R1", "R2"]);
    // The export lists the entry at the criterion only.
    const exported = await run(workspace, "data.export", { selection: { ids: [R1] } });
    expect(JSON.stringify(exported)).not.toContain('"outdated":true');
    const { elements } = exported;
    expect(elements).toHaveLength(1);
    expect(ids(elements.map((e) => e.relations))).toEqual([]);
  });

  it("carries the hint over a change of the variant", async () => {
    const { workspace, root } = await open();
    await run(workspace, "hint.confirm", { all: true, kind: [OUTDATED], expected: 6 });
    expect(outdatedOf((await run(workspace, "hint.list", { kind: [OUTDATED] })).hints)).toEqual([]);
    await fs.writeFile(
      path.join(root, "variants/VAR-0000000005b2.md"),
      `${variant(B, "Mountain")}\nFor high ground.\n`,
    );
    const layout = await workspace.get(workspaceLayoutState);
    await applyStoreChange(workspace, (store) =>
      updateElements(store, layout, new Map([["system", { paths: ["variants/VAR-0000000005b2.md"] }]])),
    );
    expect(outdatedOf((await run(workspace, "hint.list", { kind: [OUTDATED] })).hints)).toEqual([
      ["R1", "B", "acceptance-criteria", ["kthr"], 19],
    ]);
  });

  it("names the repository an entry names, and a criterion without key by its number", async () => {
    const R4 = `${P}d4`;
    const { workspace } = await open({
      "requirements/SR-0000000005d4.md": requirement(R4, "Show the rain", [
        "acceptance-criteria:",
        "  - text: Given rain, then it shows.",
        "    not-in:",
        `      - ${entry(O, "Old")}`,
        "  - key: ksev",
        "    text: Given hail, then it shows.",
        "    only-in:",
        `      - { id: ${B}, version: ${OLD}, repository: system }`,
        // A in a repository that is not on this machine: another element than A here.
        `      - { id: ${A}, version: ${OLD}, repository: vault }`,
      ]),
    });
    const own = (problems: readonly Problem[]) => problems.filter((p) => p.elementId === R4);
    const check = own((await run(workspace, "workspace.check", {})).problems);
    expect(check.find((p) => p.code === OUTDATED && p.targetId === B)).toMatchObject({
      targetId: B,
      place: { in: "criterion", repository: "system" },
      criteria: [{ criterion: 2, key: "ksev" }],
    });
    expect(check.find((p) => p.code === "variant.superseded-in-validity")?.criteria).toEqual([
      {
        criterion: 1,
        text: "Given rain, then it shows.",
        validity: { kind: "not-in", variants: [{ id: O, version: OLD, title: "Old" }] },
      },
    ]);
    expect((await run(workspace, "trace.affected", { ref: A })).affected.map((a) => a.id)).not.toContain(R4);
    expect((await run(workspace, "trace.affected", { ref: B })).affected.map((a) => a.id)).toContain(R4);
    // A save of B that changes its version counts the requirements whose criteria name it.
    const { fileSha256 } = await run(workspace, "element.get", { ref: B });
    const updated = await run(workspace, "element.update", {
      ref: B,
      expectedFileSha256: fileSha256,
      text: "For high ground.",
    });
    expect(updated.affectedElements.map((a) => a.id).sort()).toEqual([R1, R4].sort());
  });
});
