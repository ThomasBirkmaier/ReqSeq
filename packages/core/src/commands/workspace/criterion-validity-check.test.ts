// The check of the own validities of acceptance criteria (SR-261 AK4): faulty validities are errors
// at the file and the criterion, a missing variant is a missing target, one in a repository that is
// not on this machine no error, and until fixed the criterion holds wherever the requirement holds.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandName, CommandOutput, Problem } from "../../catalog.js";
import { applyStoreChange, updateElements } from "../../model/index.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { workspaceLayoutState } from "../../workspace/index.js";

const P = "26126126-0000-4000-8000-0000000000";
const A = `${P}a1`;
const B = `${P}b2`;
const R = `${P}d1`;
const OTHER = `${P}d2`;
const NOTE = `${P}d3`;
const GONE = `${P}e9`;
const VAULT = `${P}f7`;
const LETTER: Readonly<Record<string, string>> = { core: "core", [A]: "A", [B]: "B" };

const entry = (id: string, title: string, more = ""): string =>
  `{ id: ${id}, version: n2:0000000000000000, title: ${title}${more} }`;

const variant = (id: string, title: string): string =>
  ["---", `id: ${id}`, "type: variant", "status: draft", `title: ${title}`, "---", ""].join("\n");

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

/** Criteria of R, one per case, in this order. */
const CRITERIA = [
  ["  - key: kone", "    text: Fine.", "    only-in:", `      - ${entry(A, "Coast")}`],
  ["  - key: ktwo", "    text: Empty.", "    only-in: []"],
  [
    "  - key: kthr",
    "    text: Both.",
    `    only-in: [${entry(A, "Coast")}]`,
    `    not-in: [${entry(B, "Mountain")}]`,
  ],
  ["  - text: Gone without key.", `    only-in: [${entry(GONE, "Gone")}]`],
  ["  - key: kfou", "    text: No variant.", `    not-in: [${entry(OTHER, "Other")}]`],
  ["  - key: kfiv", "    text: No mapping.", "    only-in: [VAR-0000a1]"],
  ["  - key: ksev", "    text: Vault.", `    only-in: [${entry(VAULT, "Far", ", repository: vault")}]`],
  ["  - key: keig", "    text: No list.", "    not-in: 5"],
  [
    "  - key: knin",
    "    text: Repository no text.",
    `    only-in: [${entry(A, "Coast", ", repository: 7")}]`,
  ],
].flatMap((lines) => lines);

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
  "variants/VAR-0000000000a1.md": variant(A, "Coast"),
  "variants/VAR-0000000000b2.md": variant(B, "Mountain"),
  "requirements/SR-0000000000d1.md": requirement(R, "Show the wind", ["acceptance-criteria:", ...CRITERIA]),
  "requirements/SR-0000000000d2.md": requirement(OTHER, "Show the snow", []),
  "requirements/SR-0000000000d3.md": requirement(NOTE, "Show the rain", [
    "acceptance-criteria:",
    "  - key: ksix",
    "    text: Another key.",
    "    note: here",
    `    only-in: [${entry(A, "Coast")}]`,
    "  - key: kten",
    `    only-in: [${entry(A, "Coast")}]`,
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

const OURS = new Set(["element.criterion-validity-invalid", "relation.missing-target"]);

/** The findings of SR-261 AK4: code, criterion number, line and target. */
const findingsOf = (problems: readonly Problem[], id = R) =>
  problems
    .filter((p) => OURS.has(p.code) && p.elementId === id)
    .map((p) => [p.code, p.severity, p.criteria?.[0]?.criterion, p.criteria?.[0]?.key, p.line, p.targetId]);

const letters = (views: readonly string[] | undefined): string[] => (views ?? []).map((v) => LETTER[v] ?? v);

describe("the check of criterion validities (SR-261 AK4)", () => {
  it("[SR-261/AK-sz9x] reports every faulty validity as an error at the file and the criterion, a missing variant as a missing target", async () => {
    const { workspace } = await open();
    const out = await run(workspace, "workspace.check", {});
    expect(out.ok).toBe(false);
    const invalid = "element.criterion-validity-invalid";
    expect(findingsOf(out.problems)).toEqual([
      [invalid, "error", 2, "ktwo", 14, undefined],
      [invalid, "error", 3, "kthr", 15, undefined],
      ["relation.missing-target", "error", 4, undefined, 20, GONE],
      [invalid, "error", 5, "kfou", 23, OTHER],
      [invalid, "error", 6, "kfiv", 26, undefined],
      [invalid, "error", 8, "keig", 32, undefined],
      [invalid, "error", 9, "knin", 35, undefined],
    ]);
    expect(findingsOf(out.problems, NOTE)).toEqual([
      [invalid, "error", 1, "ksix", 8, undefined],
      [invalid, "error", 2, "kten", 12, undefined],
    ]);
    // A criterion without text is named by number and key.
    expect(out.problems.find((p) => p.criteria?.[0]?.key === "kten")?.criteria).toEqual([
      { criterion: 2, key: "kten" },
    ]);
    // A missing variant in a validity in its form: the criterion is named with its validity (SR-205 AK5).
    expect(out.problems.find((p) => p.code === "relation.missing-target")?.criteria).toEqual([
      {
        criterion: 4,
        text: "Gone without key.",
        validity: {
          kind: "only-in",
          variants: [{ id: GONE, version: "n2:0000000000000000", title: "Gone" }],
        },
      },
    ]);
    const problem = out.problems.find((p) => p.code === invalid && p.criteria?.[0]?.key === "kthr");
    expect(problem).toMatchObject({ file: "requirements/SR-0000000000d1.md", key: "acceptance-criteria" });
    expect(problem?.message).toBe(
      "AK3 (kthr): only-in and not-in are both given; a criterion holds only in, or not in, its variants",
    );
    // Each such criterion holds wherever the requirement holds until it is fixed; the fine one and
    // the one on a variant that is not on this machine keep their own validity.
    const got = await run(workspace, "element.get", { ref: R });
    expect(got.criterionReferences?.criteria.map((c) => letters(c.views))).toEqual([
      ["A"],
      ["core", "A", "B"],
      ["core", "A", "B"],
      ["core", "A", "B"],
      ["core", "A", "B"],
      ["core", "A", "B"],
      [],
      ["core", "A", "B"],
      ["core", "A", "B"],
    ]);
    // The view of the element gives the same errors.
    expect(findingsOf(got.element.problems ?? []).map(([code, , n]) => [code, n])).toEqual(
      findingsOf(out.problems).map(([code, , n]) => [code, n]),
    );
  });

  it("reports a validity on a type without the property of the validity and lets the criterion hold everywhere", async () => {
    const source = await fs.readFile(
      path.join(
        import.meta.dirname,
        "../../../../../fixtures/SR-001/two-elements/metamodel/standard-model.yaml",
      ),
      "utf8",
    );
    const { workspace } = await open({
      "metamodel/standard-model.yaml": source.replace(/\n\s+validity,\n/, "\n"),
      "requirements/SR-0000000000d1.md": requirement(R, "Show the wind", [
        "acceptance-criteria:",
        "  - key: kone",
        "    text: Fine.",
        "    only-in:",
        `      - ${entry(A, "Coast")}`,
      ]),
    });
    const out = await run(workspace, "workspace.check", {});
    expect(findingsOf(out.problems)).toEqual([
      ["element.criterion-validity-invalid", "error", 1, "kone", 11, undefined],
    ]);
    const got = await run(workspace, "element.get", { ref: R });
    expect(got.criterionReferences?.criteria.map((c) => letters(c.views))).toEqual([["core", "A", "B"]]);
  });

  it("reports an entry whose UUID two files share as naming not exactly one variant", async () => {
    const { workspace } = await open({ "variants/VAR-0000000000a9.md": variant(A, "Coast twin") });
    const out = await run(workspace, "workspace.check", {});
    expect(findingsOf(out.problems).filter(([, , n]) => n === 1)).toEqual([
      ["element.criterion-validity-invalid", "error", 1, "kone", 11, A],
    ]);
  });

  it("checks again after a change the sources whose entries name a changed UUID, whatever its type", async () => {
    const { workspace, root } = await open({
      "requirements/SR-0000000000d1.md": requirement(R, "Show the wind", [
        "acceptance-criteria:",
        "  - key: kone",
        "    text: Fine.",
        "    only-in:",
        `      - ${entry(GONE, "Gone")}`,
        "  - key: ktwo",
        "    text: Coast.",
        "    only-in:",
        `      - ${entry(A, "Coast")}`,
      ]),
    });
    const codes = async (at: Workspace = workspace) =>
      findingsOf((await run(at, "workspace.check", {})).problems).map(([code, , n]) => [code, n]);
    const views = async (at: Workspace = workspace) =>
      (await run(at, "element.get", { ref: R })).criterionReferences?.criteria.map((c) => letters(c.views));
    expect(await views()).toEqual([["core", "A", "B"], ["A"]]);
    /** Writes the files and applies them as the watcher does; the check then equals a fresh one. */
    const external = async (files: Readonly<Record<string, string>>): Promise<void> => {
      for (const [file, text] of Object.entries(files)) {
        await fs.writeFile(path.join(root, file), text);
      }
      const layout = await workspace.get(workspaceLayoutState);
      expect(
        await applyStoreChange(workspace, (store) =>
          updateElements(store, layout, new Map([["system", { paths: Object.keys(files) }]])),
        ),
      ).toBeDefined();
      const fresh = new Workspace(root);
      onTestFinished(() => fresh.close());
      expect(await codes()).toEqual(await codes(fresh));
      // The views of the criteria come from the carried status: as a fresh build gives them.
      expect(await views()).toEqual(await views(fresh));
    };
    expect(await codes()).toEqual([["relation.missing-target", 1]]);
    // Another requirement changes: nothing to look at again.
    await external({ "requirements/SR-0000000000d2.md": requirement(OTHER, "Show the snow again", []) });
    expect(await codes()).toEqual([["relation.missing-target", 1]]);
    // A requirement takes the missing UUID: the entry now names no variant.
    await external({ "requirements/SR-0000000000e9.md": requirement(GONE, "Now here", []) });
    expect(await codes()).toEqual([["element.criterion-validity-invalid", 1]]);
    // The file becomes a variant: the entry is fine.
    await external({ "requirements/SR-0000000000e9.md": variant(GONE, "Here") });
    expect(await codes()).toEqual([]);
    // A requirement file takes the UUID of variant A: the entry names not exactly one variant.
    await external({ "requirements/SR-0000000000a1.md": requirement(A, "Twin", []) });
    expect(await codes()).toEqual([["element.criterion-validity-invalid", 2]]);
    expect((await views())?.[1]).toEqual(["core", GONE, "A", "B"]);
  });

  it("reports nothing without a property with the meaning acceptance-criteria", async () => {
    const source = await fs.readFile(
      path.join(
        import.meta.dirname,
        "../../../../../fixtures/SR-001/two-elements/metamodel/standard-model.yaml",
      ),
      "utf8",
    );
    const { workspace } = await open({
      "metamodel/standard-model.yaml": source.replace("    meaning: acceptance-criteria\n", ""),
    });
    expect(findingsOf((await run(workspace, "workspace.check", {})).problems)).toEqual([]);
    expect(findingsOf((await run(workspace, "element.get", { ref: R })).element.problems ?? [])).toEqual([]);
  });
});
