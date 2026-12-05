// Acceptance criteria that hold nowhere (SR-261 AK6) on the example set of SR-261: variants A, B, C;
// R1 without validity with AK1 without validity, AK2 only in A and AK3 not in B; R2 valid in A and B
// with AK1 not in A; R3 in the core, excluded by C, with AK1 only in C.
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
const C = `${P}c3`;
const R1 = `${P}d1`;
const R2 = `${P}d2`;
const R3 = `${P}d3`;
const R4 = `${P}d4`;
const R7 = `${P}d7`;
const R8 = `${P}d8`;
const R10 = `${P}da`;
const LETTER: Readonly<Record<string, string>> = { core: "core", [A]: "A", [B]: "B", [C]: "C" };
const TAIL: Readonly<Record<string, string>> = {
  [R1]: "R1",
  [R2]: "R2",
  [R3]: "R3",
  [R4]: "R4",
  [R7]: "R7",
  [R8]: "R8",
  [R10]: "R10",
};

const entry = (id: string, title: string, more = ""): string =>
  `{ id: ${id}, version: n2:0000000000000000, title: ${title}${more} }`;

const variant = (id: string, title: string, more: readonly string[] = []): string =>
  ["---", `id: ${id}`, "type: variant", "status: draft", `title: ${title}`, ...more, "---", ""].join("\n");

const requirement = (id: string, title: string, lines: readonly string[], status = "draft"): string =>
  [
    "---",
    `id: ${id}`,
    "type: system-requirement",
    `status: ${status}`,
    `title: ${title}`,
    "requirement-type: functional",
    ...lines,
    "---",
    "",
  ].join("\n");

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
  "variants/VAR-0000000000c3.md": variant(C, "Desert", [`excludes: [${entry(R3, "Gusts")}]`]),
  "requirements/SR-0000000000d1.md": requirement(R1, "Show the wind", [
    "acceptance-criteria:",
    "  - key: kone",
    "    text: Given wind, then it shows.",
    "  - key: ktwo",
    "    text: Given the coast, then waves show.",
    "    only-in:",
    `      - ${entry(A, "Coast")}`,
    "  - key: kthr",
    "    text: Given low ground, then fog shows.",
    "    not-in:",
    `      - ${entry(B, "Mountain")}`,
  ]),
  "requirements/SR-0000000000d2.md": requirement(R2, "Show the snow", [
    `validity: [${entry(A, "Coast")}, ${entry(B, "Mountain")}]`,
    "acceptance-criteria:",
    "  - key: kfou",
    "    text: Given snow, then it shows.",
    "    not-in:",
    `      - ${entry(A, "Coast")}`,
  ]),
  "requirements/SR-0000000000d3.md": requirement(R3, "Show the gusts", [
    "acceptance-criteria:",
    "  - key: kfiv",
    "    text: Given the desert, then sand shows.",
    "    only-in:",
    `      - ${entry(C, "Desert")}`,
  ]),
  // Only in a variant of a repository that is not on this machine: it counts as holding there.
  "requirements/SR-0000000000d4.md": requirement(R4, "Show the heat", [
    "acceptance-criteria:",
    "  - key: ksix",
    "    text: Given heat, then it shows.",
    "    only-in:",
    `      - ${entry(`${P}f7`, "Far", ", repository: vault")}`,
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

const CODES = new Set(["element.criterion-holds-nowhere", "element.criteria-hold-nowhere-in-views"]);

/** The findings of AK6: code, severity, requirement, criterion key, views by letter, line. */
const findingsOf = (problems: readonly Problem[]) =>
  problems
    .filter((p) => CODES.has(p.code))
    .map((p) => [
      p.code,
      p.severity,
      TAIL[p.elementId ?? ""],
      p.criteria?.[0]?.key,
      p.views?.map((v) => LETTER[v] ?? v),
      p.line,
    ]);

const WARNING = "element.criterion-holds-nowhere";
const INFO = "element.criteria-hold-nowhere-in-views";

describe("acceptance criteria that hold nowhere (SR-261 AK6)", () => {
  it("[SR-261/AK-s8q1] warns at a criterion that holds in no view and names the views where none holds", async () => {
    const { workspace } = await open();
    const out = await run(workspace, "workspace.check", {});
    expect(findingsOf(out.problems)).toEqual([
      [INFO, "info", "R2", undefined, ["A"], 8],
      [WARNING, "warning", "R3", "kfiv", undefined, 11],
      [INFO, "info", "R3", undefined, ["core", "A", "B"], 7],
      // R4's criterion holds only in a variant that is not on this machine: no warning, but it
      // holds in none of the views here.
      [INFO, "info", "R4", undefined, ["core", "A", "B", "C"], 7],
    ]);
    expect(out.problems.find((p) => p.code === WARNING)?.message).toBe(
      "AK1 (kfiv) holds in no view of this System Requirement: its only-in leaves out every view the System Requirement is in",
    );
    expect(out.problems.find((p) => p.code === INFO && p.elementId === R3)?.message).toMatch(
      /^No acceptance criterion of this System Requirement holds in core, Variant VAR-\w+, Variant VAR-\w+$/,
    );
    // Neither is an error: the check passes.
    expect(out.ok).toBe(true);
    // The warning is a hint, in the whole list and at the element.
    const hints = await run(workspace, "hint.list", { kind: [WARNING, INFO] });
    expect(findingsOf(hints.hints)).toEqual([[WARNING, "warning", "R3", "kfiv", undefined, 11]]);
    const byRef = await run(workspace, "hint.list", { ref: R3 });
    expect(findingsOf(byRef.hints)).toEqual([[WARNING, "warning", "R3", "kfiv", undefined, 11]]);
    // The element shows both.
    const got = await run(workspace, "element.get", { ref: R3 });
    expect(findingsOf(got.element.problems ?? []).map(([code]) => code)).toEqual([WARNING, INFO]);
  });

  it("[SR-261/AK-s8q1] writes store both cases and show them at the written element", async () => {
    const { workspace, root } = await open();
    const { fileSha256 } = await run(workspace, "element.get", { ref: R2 });
    const updated = await run(workspace, "element.update", {
      ref: R2,
      expectedFileSha256: fileSha256,
      setItems: { "acceptance-criteria": { "1": { "only-in": [C], "not-in": null } } },
    });
    expect((updated.element.problems ?? []).filter((p) => CODES.has(p.code)).map((p) => p.code)).toEqual([
      WARNING,
      INFO,
    ]);
    const stored = await fs.readFile(path.join(root, "requirements/SR-0000000000d2.md"), "utf8");
    expect(stored).toContain(`only-in:\n      - { id: ${C}`);
    const created = await run(workspace, "element.create", {
      type: "system-requirement",
      title: "Show the cold",
      properties: {
        validity: [A],
        "acceptance-criteria": [{ text: "Given cold, then it shows.", "only-in": [B] }],
      },
    });
    expect((created.element.problems ?? []).filter((p) => CODES.has(p.code)).map((p) => p.code)).toEqual([
      WARNING,
      INFO,
    ]);
  });

  it("[SR-261/AK-s8q1] warns in a requirement in no view only at a criterion with a validity of its own, and never at a faulty one", async () => {
    const { workspace } = await open({
      // Valid only in a variant that does not exist: R7 stands in no view.
      "requirements/SR-0000000000d7.md": requirement(R7, "Show the dust", [
        `validity: [${entry(`${P}e8`, "Gone")}]`,
        "acceptance-criteria:",
        "  - key: kdon",
        "    text: Given dust, then it shows.",
        "  - key: kdtw",
        "    text: Given a dust storm, then a warning shows.",
        "    only-in:",
        // A variant that does not exist: a missing target (SR-261 AK4), no validity of its own here.
        `      - ${entry(`${P}e9`, "Nowhere")}`,
        "  - key: kdth",
        "    text: Given the desert, then dunes show.",
        "    only-in:",
        `      - ${entry(C, "Desert")}`,
      ]),
    });
    const out = await run(workspace, "workspace.check", {});
    // Only the criterion with a validity the check reads gets the warning; no view, so no info.
    expect(findingsOf(out.problems).filter(([, , r]) => r === "R7")).toEqual([
      [WARNING, "warning", "R7", "kdth", undefined, 18],
    ]);
    // The faulty entry gets its AK4 error, and no warning.
    expect(
      out.problems
        .filter((p) => p.elementId === R7 && p.criteria?.[0]?.key === "kdtw")
        .map((p) => [p.code, p.severity]),
    ).toEqual([["relation.missing-target", "error"]]);
  });

  it("[SR-261/AK-s8q1] counts a variant of the requirement's validity in a missing repository as no view", async () => {
    const FAR = entry(`${P}f7`, "Far", ", repository: vault");
    const { workspace } = await open({
      // Valid only in a variant whose repository is not on this machine: in no view here.
      "requirements/SR-0000000000d7.md": requirement(R7, "Show the frost", [
        `validity: [${FAR}]`,
        "acceptance-criteria:",
        "  - key: kfon",
        "    text: Given frost, then it shows.",
        "    not-in:",
        `      - ${entry(B, "Mountain")}`,
        "  - key: kfow",
        "    text: Given ice, then it shows.",
        "  - key: kfoh",
        "    text: Given the far land, then it shows.",
        "    only-in:",
        `      - ${FAR}`,
      ]),
      // Valid in the far variant and in B: only B is a view here.
      "requirements/SR-0000000000d8.md": requirement(R8, "Show the hail", [
        `validity: [${FAR}, ${entry(B, "Mountain")}]`,
        "acceptance-criteria:",
        "  - key: khal",
        "    text: Given the far land, then hail shows.",
        "    only-in:",
        `      - ${FAR}`,
      ]),
      // Valid in the far variant and in B, its criterion only in B: every view here has one.
      "requirements/SR-0000000000da.md": requirement(R10, "Show the rime", [
        `validity: [${FAR}, ${entry(B, "Mountain")}]`,
        "acceptance-criteria:",
        "  - key: krim",
        "    text: Given the mountain, then rime shows.",
        "    only-in:",
        `      - ${entry(B, "Mountain")}`,
      ]),
    });
    const out = await run(workspace, "workspace.check", {});
    const own = (id: string) =>
      findingsOf(out.problems.filter((p) => p.elementId === id)).map(([code, , , key, views]) => [
        code,
        key,
        views,
      ]);
    // R7: the warning at "not in B" only; none at the criterion without a validity of its own, none
    // at the one with an entry on the far variant; no info.
    expect(own(R7)).toEqual([[WARNING, "kfon", undefined]]);
    // R8: no warning at "only in the far variant"; the info names B and not the far variant.
    expect(own(R8)).toEqual([[INFO, undefined, ["B"]]]);
    // R10: the far variant is no view, so no info names it.
    expect(own(R10)).toEqual([]);
  });

  it("reports in a restricted check the warning only at a changed requirement and never the info (SR-092)", async () => {
    const { workspace, root } = await open();
    const restricted = async (files: readonly string[]) =>
      findingsOf(
        (
          await run(workspace, "workspace.check", {
            changedFiles: files.map((file) => path.join(root, file)),
          })
        ).problems,
      );
    // C changed: R3 lands among its targets, unchanged, so neither finding is kept.
    expect(await restricted(["variants/VAR-0000000000c3.md"])).toEqual([]);
    // R3 changed: its warning is kept, its info not.
    expect(await restricted(["requirements/SR-0000000000d3.md"])).toEqual([
      [WARNING, "warning", "R3", "kfiv", undefined, 11],
    ]);
  });

  it("reports nothing for a superseded requirement and for one whose criteria all hold", async () => {
    const { workspace } = await open({
      "requirements/SR-0000000000d3.md": requirement(
        R3,
        "Show the gusts",
        [
          "acceptance-criteria:",
          "  - key: kfiv",
          "    text: Sand.",
          "    only-in:",
          `      - ${entry(C, "Desert")}`,
        ],
        "obsolete",
      ),
      // A faulty validity holds wherever the requirement holds (SR-261 AK4): nothing to report here.
      "requirements/SR-0000000000d6.md": requirement(`${P}d6`, "Show the haze", [
        "acceptance-criteria:",
        "  - key: kfau",
        "    text: Given haze, then it shows.",
        "    only-in: []",
      ]),
    });
    const out = await run(workspace, "workspace.check", {});
    expect(findingsOf(out.problems).filter(([, , r]) => r !== "R4")).toEqual([
      [INFO, "info", "R2", undefined, ["A"], 8],
    ]);
  });

  it("names a criterion without key by its number, and one not in every view of its requirement", async () => {
    const R5 = `${P}d5`;
    const { workspace } = await open({
      "requirements/SR-0000000000d5.md": requirement(R5, "Show the dew", [
        `validity: [${entry(A, "Coast")}]`,
        "acceptance-criteria:",
        "  - text: Given dew, then it shows.",
        "    not-in:",
        `      - ${entry(A, "Coast")}`,
      ]),
    });
    const out = await run(workspace, "workspace.check", {});
    const own = out.problems.filter((p) => CODES.has(p.code) && p.elementId === R5);
    expect(own.map((p) => [p.code, p.criteria, p.views?.map((v) => LETTER[v] ?? v)])).toEqual([
      [
        WARNING,
        [
          {
            criterion: 1,
            text: "Given dew, then it shows.",
            // The criterion is named with its validity (SR-205 AK5).
            validity: {
              kind: "not-in",
              variants: [{ id: A, version: "n2:0000000000000000", title: "Coast" }],
            },
          },
        ],
        undefined,
      ],
      [INFO, undefined, ["A"]],
    ]);
    expect(own[0]?.message).toBe(
      "AK1 holds in no view of this System Requirement: its not-in leaves out every view the System Requirement is in",
    );
  });

  it("gives after a store change what a fresh workspace gives: an exclusion removed, a replacement added and removed", async () => {
    const { workspace, root } = await open();
    const R9 = `${P}d9`;
    /** The findings of the check and the hints, and the views of R3's criteria. */
    const state = async (at: Workspace) => ({
      check: findingsOf((await run(at, "workspace.check", {})).problems),
      hints: findingsOf((await run(at, "hint.list", {})).hints),
      views: (await run(at, "element.get", { ref: R3 })).criterionReferences?.criteria.map((c) => c.views),
    });
    // Each change as the watcher brings it: the states are built first, then carried or built again.
    const change = async (files: Readonly<Record<string, string>>) => {
      await state(workspace);
      for (const [file, text] of Object.entries(files)) {
        await fs.writeFile(path.join(root, file), text);
      }
      const layout = await workspace.get(workspaceLayoutState);
      await applyStoreChange(workspace, (store) =>
        updateElements(store, layout, new Map([["system", { paths: Object.keys(files) }]])),
      );
      const fresh = new Workspace(root);
      onTestFinished(() => fresh.close());
      const carried = await state(workspace);
      expect(carried).toEqual(await state(fresh));
      return carried;
    };
    const WARNED = [WARNING, "warning", "R3", "kfiv", undefined, 11];
    // C no longer excludes R3: kfiv holds in C now, so it gets no warning.
    expect((await change({ "variants/VAR-0000000000c3.md": variant(C, "Desert") })).check).not.toContainEqual(
      WARNED,
    );
    // A requirement of C replaces R3: R3 leaves C, so kfiv holds nowhere again.
    const R9_FILE = "requirements/SR-0000000000d9.md";
    const replaced = await change({
      [R9_FILE]: requirement(R9, "Desert gusts", [
        `validity: [${entry(C, "Desert")}]`,
        `replaces: [${entry(R3, "Gusts")}]`,
      ]),
    });
    expect(replaced.check).toContainEqual(WARNED);
    // The replacement removed: as before it.
    const back = await change({
      [R9_FILE]: requirement(R9, "Desert gusts", [`validity: [${entry(C, "Desert")}]`]),
    });
    expect(back.check).not.toContainEqual(WARNED);
  });
});
