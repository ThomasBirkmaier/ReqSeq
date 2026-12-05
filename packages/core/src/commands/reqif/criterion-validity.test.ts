// The own validity of acceptance criteria in the ReqIF exchange (SR-052 AK4, SR-261): fixtures/SR-052/package
// with a second variant Inland and two requirements whose criteria hold only in or not in variants,
// exported without Inland and imported into fixtures/SR-052/empty, with the meaning
// acceptance-criteria in the model of both.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import type { ReqifFile, ReqifSpecObject } from "../../reqif/model.js";
import { parseReqif } from "../../reqif/parse.js";
import { writeReqif } from "../../reqif/write.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

type Imported = CommandOutput<"reqif.import">;
type Got = CommandOutput<"element.get">;

const DECISION = "52052052-0000-4000-8000-0000000052e1";
const COAST = "52052052-0000-4000-8000-0000000052c1";
const INLAND = "52052052-0000-4000-8000-0000000052c2";
const WARNING = "52052052-0000-4000-8000-0000000052a4";
const CALM = "52052052-0000-4000-8000-0000000052a5";
/** The version every entry stores in the original; the import writes the target's version instead. */
const STORED = "n2:0000000000000001";
const CRITERIA = "acceptance-criteria";

const MODEL_FILE = "metamodel/standard-model.yaml";
/** The model of the SR-052 fixtures with the meaning `acceptance-criteria`, which they lack. */
const MODEL = (
  await fs.readFile(new URL(`../../../../../fixtures/SR-052/empty/${MODEL_FILE}`, import.meta.url), "utf8")
).replace(
  "  - key: acceptance-criteria\n",
  "  - key: acceptance-criteria\n    meaning: acceptance-criteria\n",
);

/** Inland, and WARNING with four criteria with a validity (one without key, one on a decision), and CALM. */
const FILES: Readonly<Record<string, string>> = {
  [MODEL_FILE]: MODEL,
  "variants/VAR-0000000052c2.md": [
    "---",
    `id: ${INLAND}`,
    "type: variant",
    "status: draft",
    "title: Inland",
    "---",
    "",
  ].join("\n"),
  "requirements/SR-0000000052a4.md": [
    "---",
    `id: ${WARNING}`,
    "type: system-requirement",
    "status: draft",
    "title: Warn of storms",
    "acceptance-criteria:",
    "  - key: kcoas",
    "    text: Given the coast, then it warns.",
    "    only-in:",
    `      - { id: ${COAST}, version: ${STORED}, title: Coast }`,
    "  - key: kinla",
    "    text: Given no lake, then it warns.",
    "    not-in:",
    `      - { id: ${INLAND}, version: ${STORED}, title: Inland }`,
    "  - key: kdecs",
    "    text: Given the decision, then it warns.",
    "    only-in:",
    `      - { id: ${DECISION}, version: ${STORED}, title: Measure with an anemometer }`,
    "  - text: Given no key, then it warns.",
    "    only-in:",
    `      - { id: ${COAST}, version: ${STORED}, title: Coast }`,
    "---",
    "",
    "The station warns of storms.",
    "",
  ].join("\n"),
  "requirements/SR-0000000052a5.md": [
    "---",
    `id: ${CALM}`,
    "type: system-requirement",
    "status: draft",
    "title: Show calm",
    "acceptance-criteria:",
    "  - key: kcalm",
    "    text: Given calm, then it shows.",
    "    not-in:",
    `      - { id: ${INLAND}, version: ${STORED}, title: Inland }`,
    "---",
    "",
    "The station shows calm.",
    "",
  ].join("\n"),
};
/** Everything with a criterion validity, without Inland. */
const SELECTION = { ids: [COAST, DECISION, WARNING, CALM] };

const open = async (
  fixture: string,
  files: Readonly<Record<string, string>> = {},
): Promise<{ fixture: FixtureWorkspace; workspace: Workspace }> => {
  const made = await createFixtureWorkspace({ fixture, files });
  onTestFinished(() => made.cleanup());
  const workspace = new Workspace(made.root);
  onTestFinished(() => workspace.close());
  return { fixture: made, workspace };
};

const run = async <T>(workspace: Workspace, command: string, input: Record<string, unknown>): Promise<T> =>
  (await invoke(command, input, { workspace })) as T;

const refusal = async (workspace: Workspace, input: Record<string, unknown>): Promise<CommandError> => {
  try {
    await run(workspace, "reqif.import", input);
  } catch (error) {
    if (error instanceof CommandError) {
      return error;
    }
    throw error;
  }
  throw new Error("reqif.import did not fail");
};

/** The original workspace and what it exports with `extra` input, as text and parsed. */
const exported = async (
  extra: Record<string, unknown> = {},
): Promise<{ readonly original: Workspace; readonly text: string; readonly file: ReqifFile }> => {
  const { fixture, workspace } = await open("SR-052/package", FILES);
  await run(workspace, "reqif.export", { output: "x.reqif", selection: SELECTION, ...extra });
  const text = await fs.readFile(fixture.path("x.reqif"), "utf8");
  const outcome = parseReqif(new TextEncoder().encode(text));
  if (outcome.kind !== "parsed") {
    throw new Error(outcome.message);
  }
  return { original: workspace, text, file: outcome.file };
};

/** `file` written again, as text. */
const rewritten = (file: ReqifFile): string => {
  const written = writeReqif(file);
  if (written.kind !== "written") {
    throw new Error(JSON.stringify(written.problems));
  }
  return written.chunks.join("");
};

/** `file` with `change` applied to the object `_<id>`. */
const changed = (
  file: ReqifFile,
  id: string,
  change: (o: ReqifSpecObject) => ReqifSpecObject,
): ReqifFile => ({
  ...file,
  specObjects: file.specObjects.map((o) => (o.identifier === `_${id}` ? change(o) : o)),
});

/** The `reqseq-values` of `_<id>` in `file`, parsed. */
const valuesOf = (file: ReqifFile, id: string): Record<string, unknown> => {
  const value = file.specObjects
    .find((o) => o.identifier === `_${id}`)
    ?.values.find((v) => v.definition.endsWith(".values"));
  return JSON.parse(value?.kind === "string" ? value.value : "{}") as Record<string, unknown>;
};

/** `file` with the criteria of `_<id>` in `reqseq-values` replaced by `criteria`, MAX-LENGTH widened. */
const withCriteria = (file: ReqifFile, id: string, criteria: unknown): ReqifFile => {
  const edited = changed(file, id, (o) => ({
    ...o,
    values: o.values.map((v) =>
      v.kind === "string" && v.definition.endsWith(".values")
        ? { ...v, value: JSON.stringify({ ...valuesOf(file, id), [CRITERIA]: criteria }) }
        : v,
    ),
  }));
  return { ...edited, datatypes: edited.datatypes.map((d) => ({ ...d, maxLength: "1000000" })) };
};

/** The empty workspace with `text` at in/x.reqif. */
const target = (text: string): Promise<{ fixture: FixtureWorkspace; workspace: Workspace }> =>
  open("SR-052/empty", { [MODEL_FILE]: MODEL, "in/x.reqif": text });

const imported = (workspace: Workspace, delivery = "1"): Promise<Imported> =>
  run<Imported>(workspace, "reqif.import", { file: "in/x.reqif", delivery });

const get = async (workspace: Workspace, ref: string | undefined): Promise<Got["element"]> =>
  (await run<Got>(workspace, "element.get", { ref })).element;

const newId = (result: Imported, id: string): string =>
  result.created.find((c) => c.identifier === `_${id}`)?.id ?? "";

describe("reqif export and import of the own validity of acceptance criteria (SR-052 AK4)", () => {
  it("gives the export in fixtures/SR-052/empty/in/criteria.reqif that the cross-access scenario imports", async () => {
    const { text } = await exported();
    /** The file without what changes with each export: header UUID, times and the tool version. */
    const masked = (file: string): string =>
      file
        .replace(/_hd-[0-9a-f-]{36}/, "_hd-")
        .replaceAll(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/g, "T")
        .replace(/<SOURCE-TOOL-ID>[^<]*/, "<SOURCE-TOOL-ID>");
    // When the export changes, write `text` to fixtures/SR-052/empty/in/criteria.reqif.
    const committed = new URL("../../../../../fixtures/SR-052/empty/in/criteria.reqif", import.meta.url);
    expect(masked(text)).toBe(masked(await fs.readFile(committed, "utf8")));
  });

  it("[SR-052/AK-ys33] keeps each criterion's validity, an entry on an exported element rewritten to the imported one with its version, one on a variant not exported kept with ID and version, and the check reports it", async () => {
    const { original, file, text } = await exported();
    // No SPEC-RELATION and no stub for a criterion entry: it is no relation (SR-261 AK5).
    expect(file.specObjects.map((o) => o.identifier)).not.toContain(`_${INLAND}`);
    expect(file.specRelations).toEqual([]);
    // Of the variant outside the export the file holds ID and version only (SR-059 AK2).
    expect(valuesOf(file, CALM)[CRITERIA]).toEqual([
      { key: "kcalm", text: "Given calm, then it shows.", "not-in": [{ id: INLAND, version: STORED }] },
    ]);
    const { workspace } = await target(text);
    const result = await imported(workspace);
    expect(result.problems).toEqual([]);
    expect(result.losses.map((l) => l.code)).toEqual(["hierarchy"]);
    const coast = await get(workspace, newId(result, COAST));
    const decision = await get(workspace, newId(result, DECISION));
    const warning = await get(workspace, newId(result, WARNING));
    expect(warning.properties[CRITERIA]).toEqual([
      {
        key: "kcoas",
        text: "Given the coast, then it warns.",
        "only-in": [{ id: coast.id, version: coast.version, title: "Coast" }],
      },
      { key: "kinla", text: "Given no lake, then it warns.", "not-in": [{ id: INLAND, version: STORED }] },
      // An entry on an element that is no variant is rewritten too; the check reports it as before.
      {
        key: "kdecs",
        text: "Given the decision, then it warns.",
        "only-in": [{ id: decision.id, version: decision.version, title: "Measure with an anemometer" }],
      },
      // A criterion without key gets one on the write (SR-204 AK1) and keeps its validity.
      {
        key: expect.stringMatching(/^[a-z][a-z0-9]{3,15}$/) as unknown,
        text: "Given no key, then it warns.",
        "only-in": [{ id: coast.id, version: coast.version, title: "Coast" }],
      },
    ]);
    // The version counts the variants by UUID (SR-091 AK7): new where an entry was rewritten (AK3).
    const before = async (id: string): Promise<string> => (await get(original, id)).version ?? "";
    expect(warning.version).not.toBe(await before(WARNING));
    expect((await get(workspace, newId(result, CALM))).version).toBe(await before(CALM));
    // Every rewritten entry carries its target's version as imported, so none is outdated.
    const hints = await run<CommandOutput<"hint.list">>(workspace, "hint.list", {});
    expect(hints.hints.filter((h) => h.elementId === warning.id).map((h) => h.code)).toEqual([
      "element.missing-required",
      "trace.no-parent",
    ]);
    const check = await run<CommandOutput<"workspace.check">>(workspace, "workspace.check", {});
    const at = (id: string): [string, string][] =>
      check.problems
        .filter((p) => p.elementId === id && p.severity === "error")
        .map((p) => [p.code, p.message]);
    expect(at(warning.id).map(([code]) => code)).toEqual([
      "relation.missing-target",
      "element.criterion-validity-invalid",
    ]);
    expect(at(warning.id)[0]?.[1]).toContain(INLAND);
    expect(at(newId(result, CALM)).map(([code]) => code)).toEqual(["relation.missing-target"]);
    // The same delivery again changes nothing (SR-056), its entries compared up to their versions.
    const again = await imported(workspace, "2");
    expect([again.created, again.updated, again.files]).toEqual([[], [], []]);
  });

  it("[SR-059/AK-d5s8] drops the title of every criterion entry when the title is omitted, and keeps the criterion validity when the validity is omitted", async () => {
    const untitled = (await exported({ omitProperties: ["title"] })).file;
    expect(valuesOf(untitled, WARNING)[CRITERIA]).toEqual([
      { key: "kcoas", text: "Given the coast, then it warns.", "only-in": [{ id: COAST, version: STORED }] },
      { key: "kinla", text: "Given no lake, then it warns.", "not-in": [{ id: INLAND, version: STORED }] },
      {
        key: "kdecs",
        text: "Given the decision, then it warns.",
        "only-in": [{ id: DECISION, version: STORED }],
      },
      { text: "Given no key, then it warns.", "only-in": [{ id: COAST, version: STORED }] },
    ]);
    const kept = (await exported({ omitProperties: ["validity"] })).file;
    expect(valuesOf(kept, CALM)[CRITERIA]).toEqual([
      { key: "kcalm", text: "Given calm, then it shows.", "not-in": [{ id: INLAND, version: STORED }] },
    ]);
  });

  it("takes a validity of another form the writer keeps (a scalar, one mapping, both kinds) and refuses one nested deeper as reqif.invalid (#716)", async () => {
    const { file } = await exported();
    const criterion = (validity: Record<string, unknown>): unknown[] => [
      { key: "kcalm", text: "Given calm, then it shows.", ...validity },
    ];
    /** The criterion of CALM written for `validity`, with the new UUID and version of Coast. */
    const written = async (validity: Record<string, unknown>): Promise<unknown> => {
      const { workspace } = await target(rewritten(withCriteria(file, CALM, criterion(validity))));
      const result = await imported(workspace);
      expect(result.problems).toEqual([]);
      const coast = await get(workspace, newId(result, COAST));
      const calm = await get(workspace, newId(result, CALM));
      return { coast: { id: coast.id, version: coast.version }, criteria: calm.properties[CRITERIA] };
    };
    const pointed = (shown: unknown): unknown => (shown as { coast: unknown }).coast;
    // A scalar stays; an entry on an exported variant points at the imported one in any form.
    const scalar = await written({ "only-in": "VAR-0000000052c2" });
    expect((scalar as { criteria: unknown }).criteria).toEqual(criterion({ "only-in": "VAR-0000000052c2" }));
    const one = await written({ "not-in": { id: COAST, version: STORED } });
    expect((one as { criteria: unknown }).criteria).toEqual(criterion({ "not-in": pointed(one) }));
    const both = await written({ "only-in": [{ id: COAST }], "not-in": [{ id: INLAND }] });
    expect((both as { criteria: unknown }).criteria).toEqual(
      criterion({ "only-in": [pointed(both)], "not-in": [{ id: INLAND }] }),
    );
    const { fixture, workspace } = await target(
      rewritten(withCriteria(file, CALM, criterion({ "only-in": [[{ id: COAST }]] }))),
    );
    const error = await refusal(workspace, { file: "in/x.reqif", delivery: "1" });
    expect([error.code, error.message]).toEqual([
      "reqif.invalid",
      `file: SPEC-OBJECT _${CALM} holds a value of ${CRITERIA} in reqseq-values that ReqSeq cannot write`,
    ]);
    await expect(fs.stat(fixture.path("reqif"))).rejects.toThrow();
  });

  it("refuses a criterion with a validity as reqif.invalid where the model has no acceptance criteria, or under another property (#716)", async () => {
    const { text, file } = await exported();
    const refused = async (
      made: { fixture: FixtureWorkspace; workspace: Workspace },
      key: string,
    ): Promise<void> => {
      const error = await refusal(made.workspace, { file: "in/x.reqif", delivery: "1" });
      expect([error.code, error.message]).toEqual([
        "reqif.invalid",
        `file: SPEC-OBJECT _${WARNING} holds a value of ${key} in reqseq-values that ReqSeq cannot write`,
      ]);
      await expect(fs.stat(made.fixture.path("reqif"))).rejects.toThrow();
    };
    // Without the meaning, the criteria are a text list whose items cannot hold a validity.
    await refused(await open("SR-052/empty", { "in/x.reqif": text }), CRITERIA);
    // WARNING has no readable topic, so the stored value is what the import would take.
    const topic = changed(file, WARNING, (o) => ({
      ...o,
      values: o.values.map((v) =>
        v.kind === "string" && v.definition.endsWith(".values")
          ? {
              ...v,
              value: JSON.stringify({
                ...valuesOf(file, WARNING),
                topic: [{ key: "kwind", text: "Given wind.", "only-in": [{ id: COAST }] }],
              }),
            }
          : v,
      ),
    }));
    const roomy = { ...topic, datatypes: topic.datatypes.map((d) => ({ ...d, maxLength: "1000000" })) };
    await refused(await target(rewritten(roomy)), "topic");
  });

  it("[SR-053/AK-gkxw] lists as a loss each criterion validity of an object another tool changed, but not one the next delivery keeps", async () => {
    const { file, text } = await exported();
    const edited = rewritten(
      changed(file, WARNING, (o) => ({
        ...o,
        values: o.values.map((v) =>
          v.kind === "string" && v.definition.endsWith(".title") ? { ...v, value: `${v.value} (edited)` } : v,
        ),
      })),
    );
    // Another tool removed the criteria of CALM, whose stored validity is a scalar.
    // The second has a key beside its validity, a validity of another form too (SR-261 AK4).
    const scalar = withCriteria(file, CALM, [
      { key: "kcalm", text: "Given calm, then it shows.", "not-in": "VAR-0000000052c2" },
      { key: "kgust", text: "Given gusts, then it shows.", "only-in": [{ id: COAST }], note: 1 },
    ]);
    const bare = changed(scalar, CALM, (o) => ({
      ...o,
      values: o.values.filter((v) => !v.definition.endsWith(`.${CRITERIA}`)),
    }));
    const first = await target(rewritten(bare));
    const result = await imported(first.workspace);
    const reason = (n: number): string =>
      `the own validity of acceptance criterion ${String(n)} is not imported: only reqseq-values holds it, and the readable values are imported`;
    expect(result.losses.filter((l) => l.code === "omitted-value").map((l) => [l.id, l.reason])).toEqual([
      [newId(result, CALM), reason(1)],
      [newId(result, CALM), reason(2)],
    ]);
    const second = await target(edited);
    const lost = await imported(second.workspace);
    const warning = newId(lost, WARNING);
    expect(lost.losses.filter((l) => l.code === "omitted-value").map((l) => [l.id, l.reason])).toEqual(
      [1, 2, 3, 4].map((n) => [warning, reason(n)]),
    );
    // Imported with its validities first, the edited file as next delivery keeps them: no loss.
    const { fixture, workspace } = await target(text);
    await imported(workspace);
    await fs.writeFile(fixture.path("in/x.reqif"), edited);
    const next = await imported(workspace, "2");
    expect(next.losses.filter((l) => l.code === "omitted-value")).toEqual([]);
    expect(next.updated.map((u) => u.identifier)).toEqual([`_${WARNING}`]);
  });
});
