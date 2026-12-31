// What an import of a file of ReqSeq points at (SR-053 AK5, SR-052 AK3, SR-056 AK2): the references,
// relations and criterion validities on elements of the same or of an earlier delivery. The source is
// fixtures/SR-052/package with two requirements PUMP and VALVE that name each other, the target
// fixtures/SR-052/empty, both with the meaning acceptance-criteria in the model.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import type { ReqifSpecObject, ReqifValue, XhtmlNode } from "../../reqif/model.js";
import { XHTML_NAMESPACE } from "../../reqif/model.js";
import { parseReqif } from "../../reqif/parse.js";
import { writeReqif } from "../../reqif/write.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

type Imported = CommandOutput<"reqif.import">;
type Analysis = CommandOutput<"reqif.analyze">;
type Got = CommandOutput<"element.get">;

const NEED = "52052052-0000-4000-8000-0000000052d1";
const COAST = "52052052-0000-4000-8000-0000000052c1";
const PUMP = "52052052-0000-4000-8000-0000000052a6";
const VALVE = "52052052-0000-4000-8000-0000000052a7";
const OLD = "n2:0000000000000001";
const CRITERIA = "acceptance-criteria";
const MODEL_FILE = "metamodel/standard-model.yaml";

const MODEL = (
  await fs.readFile(new URL(`../../../../../fixtures/SR-052/empty/${MODEL_FILE}`, import.meta.url), "utf8")
).replace(
  "  - key: acceptance-criteria\n",
  "  - key: acceptance-criteria\n    meaning: acceptance-criteria\n",
);

const link = (label: string, id: string, query = `?version=${OLD}`): string =>
  `[${label}](reqseq:${id}${query})`;

const requirement = (id: string, head: readonly string[], text: string): string =>
  ["---", `id: ${id}`, "type: system-requirement", "status: draft", ...head, "---", "", text, ""].join("\n");

const PUMP_FILE = "requirements/SR-0000000052a6.md";
const VALVE_FILE = "requirements/SR-0000000052a7.md";
const NEED_FILE = "needs/N-0000000052d1.md";

/** The criteria of PUMP: one on NEED that holds only at the coast, one without reference. */
const PUMP_HEAD = [
  "title: Pump",
  `rationale: "Why: ${link("Know", NEED)}."`,
  `${CRITERIA}:`,
  "  - key: kneed",
  `    text: "Given ${link("Know", NEED)}, then it pumps."`,
  "    only-in:",
  `      - { id: ${COAST}, version: ${OLD}, title: Coast }`,
  "  - key: kplain",
  "    text: Given nothing, then it rests.",
  "derives-from:",
  `  - { id: ${NEED}, version: ${OLD}, title: Know the weather }`,
];

const FILES: Readonly<Record<string, string>> = {
  [MODEL_FILE]: MODEL,
  [PUMP_FILE]: requirement(
    PUMP,
    PUMP_HEAD,
    `Opens the ${link("Valve", VALVE)} for ${link("Know *it*", NEED)}, see ${link("itself", PUMP)}.`,
  ),
  [VALVE_FILE]: requirement(VALVE, ["title: Valve"], `Opened by the ${link("Pump", PUMP, "")}.`),
};

const open = async (
  fixture: string,
  files: Readonly<Record<string, string>>,
): Promise<{ fixture: FixtureWorkspace; workspace: Workspace }> => {
  const made = await createFixtureWorkspace({ fixture, files });
  onTestFinished(() => made.cleanup());
  const workspace = new Workspace(made.root);
  onTestFinished(() => workspace.close());
  return { fixture: made, workspace };
};

const run = async <T>(workspace: Workspace, command: string, input: Record<string, unknown>): Promise<T> =>
  (await invoke(command, input, { workspace })) as T;

/** What the source with `files` exports of `ids`, changed by `change` as another tool would change it. */
const exported = async (
  ids: readonly string[],
  files: Readonly<Record<string, string>> = {},
  change?: (object: ReqifSpecObject) => ReqifSpecObject,
): Promise<string> => {
  const { fixture, workspace } = await open("SR-052/package", { ...FILES, ...files });
  await run(workspace, "reqif.export", { output: "x.reqif", selection: { ids } });
  const text = await fs.readFile(fixture.path("x.reqif"), "utf8");
  if (change === undefined) {
    return text;
  }
  const outcome = parseReqif(new TextEncoder().encode(text));
  if (outcome.kind !== "parsed") {
    throw new Error(outcome.message);
  }
  const written = writeReqif({ ...outcome.file, specObjects: outcome.file.specObjects.map(change) });
  if (written.kind !== "written") {
    throw new Error(JSON.stringify(written.problems));
  }
  return written.chunks.join("");
};

/** `object` with another title, so that its readable values are imported. */
const retitled = (object: ReqifSpecObject): ReqifSpecObject => ({
  ...object,
  values: object.values.map((v) =>
    v.kind === "string" && v.definition.endsWith(".title") ? { ...v, value: `${v.value} (edited)` } : v,
  ),
});

/**
 * The target workspace: SR-052/empty, or with `repositories` the main one of SR-004/three-repositories.
 * `deliver` imports a file, and `ids` keeps the UUID each UUID of the source got here.
 */
const target = async (repositories = false, model = MODEL) => {
  const main = repositories ? "system/" : "";
  const opened = await open(repositories ? "SR-004/three-repositories" : "SR-052/empty", {
    [`${main}${MODEL_FILE}`]: model,
  });
  const root = opened.fixture.path(main === "" ? "." : "system");
  const fresh = (): Workspace => {
    const made = new Workspace(root);
    onTestFinished(() => made.close());
    return made;
  };
  let workspace = fresh();
  const ids = new Map<string, string>();
  const input = { file: "in/x.reqif" };
  const file = async (id: string): Promise<string> => {
    const [, repository = "", name = ""] = /^(?:(\w+):)?(.*)$/.exec((await at.get(id)).element.file) ?? [];
    return repositories ? opened.fixture.path(`${repository || "system"}/${name}`) : path.join(root, name);
  };
  const at = {
    ids,
    root,
    /** Changes the file of an element outside ReqSeq, or moves it to the repository `to`. */
    edit: async (id: string, change: (text: string) => string, to?: string): Promise<void> => {
      const from = await file(id);
      const text = change(await fs.readFile(from, "utf8"));
      await fs.writeFile(from, text);
      if (to !== undefined) {
        await fs.rename(from, opened.fixture.path(`${to}/${path.basename(from)}`));
      }
      workspace = fresh();
    },
    analyze: async (text: string): Promise<Analysis> => {
      await opened.fixture.write(`${main}${input.file}`, text);
      return await run<Analysis>(workspace, "reqif.analyze", input);
    },
    deliver: async (text: string): Promise<Imported> => {
      await opened.fixture.write(`${main}${input.file}`, text);
      const out = await run<Imported>(workspace, "reqif.import", { ...input, delivery: "1" });
      for (const { identifier, id } of out.created) {
        ids.set(identifier.slice(1), String(id));
      }
      return out;
    },
    get: async (id: string): Promise<Got> => run<Got>(workspace, "element.get", { ref: ids.get(id) ?? id }),
    read: async (id: string): Promise<string> => fs.readFile(await file(id), "utf8"),
    version: async (id: string): Promise<string> => String((await at.get(id)).element.version),
    /** The link to the imported element of `id` with its current version. */
    link: async (label: string, id: string, more = ""): Promise<string> =>
      link(label, ids.get(id) ?? "", `?version=${await at.version(id)}${more}`),
    criteria: async (id: string): Promise<Record<string, unknown>[]> =>
      (await at.get(id)).element.properties[CRITERIA] as Record<string, unknown>[],
    update: async (id: string, set: Record<string, unknown>): Promise<void> => {
      const { fileSha256 } = await at.get(id);
      await run(workspace, "element.update", { ref: ids.get(id), expectedFileSha256: fileSha256, ...set });
    },
    problems: async (): Promise<string[]> => {
      const { problems } = await run<CommandOutput<"workspace.check">>(workspace, "workspace.check", {});
      const { hints } = await run<CommandOutput<"hint.list">>(workspace, "hint.list", {});
      return [...problems.map(({ code }) => code), ...hints.map(({ code }) => code)].filter((code) =>
        /relation|reference|validity|outdated/.test(code),
      );
    },
  };
  return at;
};

const ALL = [NEED, COAST, PUMP, VALVE];

const refusal = async (promise: Promise<unknown>): Promise<CommandError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CommandError) {
      return error;
    }
    throw error;
  }
  throw new Error("nothing was refused");
};

describe("references to elements of the same delivery", () => {
  it("[SR-052/AK-n04g] points the references of text, criteria and Markdown properties at the imported elements with their versions, in a circle and without a version too", async () => {
    const at = await target();
    const out = await at.deliver(await exported(ALL));
    expect(out.problems ?? []).toEqual([]);
    const pump = await at.get(PUMP);
    const need = await at.link("Know", NEED);
    expect(pump.element.text?.trim()).toBe(
      `Opens the ${await at.link("Valve", VALVE)} for ${await at.link("Know *it*", NEED)}, see ${await at.link("itself", PUMP)}.`,
    );
    expect(pump.element.properties["rationale"]).toBe(`Why: ${need}.`);
    expect((await at.criteria(PUMP)).map((c) => [c["key"], c["text"]])).toEqual([
      ["kneed", `Given ${need}, then it pumps.`],
      ["kplain", "Given nothing, then it rests."],
    ]);
    expect((await at.get(VALVE)).element.text?.trim()).toBe(`Opened by the ${await at.link("Pump", PUMP)}.`);
    expect(await at.problems()).toEqual([]);
    for (const id of [PUMP, VALVE]) {
      expect(await at.read(id)).toContain(`import-version: ${await at.version(id)}`);
    }
  });

  it("[SR-052/AK-n04g] leaves a reference in code, in reference style, by short ID and in a property without Markdown as it is", async () => {
    const kept = [
      `\`${link("a", NEED)}\``,
      "```",
      link("b", NEED),
      "```",
      "",
      "[c][n] and [d](reqseq:N-0052d1)",
      "",
      `[n]: reqseq:${NEED}?version=${OLD}`,
    ].join("\n");
    const at = await target();
    await at.deliver(
      await exported([NEED, PUMP], {
        [PUMP_FILE]: requirement(PUMP, ["title: Pump", `topic: "${link("e", NEED)}"`], kept),
      }),
    );
    const { element } = await at.get(PUMP);
    expect(element.text?.trim()).toBe(kept);
    expect(element.properties["topic"]).toBe(link("e", NEED));
  });

  it("[SR-053/AK-n4w2] points the references of the readable values too, also with a repository of the source and beside markup another tool added", async () => {
    const foreign = `?version=${OLD}&repository=elsewhere`;
    const text = `For ${link("Know", NEED, foreign)} and ${link("Gone", VALVE, foreign)}.`;
    const files = { [PUMP_FILE]: requirement(PUMP, PUMP_HEAD, text) };
    const bold = (node: XhtmlNode): XhtmlNode =>
      typeof node !== "string" && node.name === "li"
        ? {
            ...node,
            children: [
              ...node.children,
              { name: "b", namespace: XHTML_NAMESPACE, attributes: [], children: ["now"] },
            ],
          }
        : typeof node === "string"
          ? node
          : { ...node, children: node.children.map(bold) };
    const marked = (object: ReqifSpecObject): ReqifSpecObject => ({
      ...object,
      values: object.values.map((v): ReqifValue =>
        v.kind === "xhtml" && v.definition.endsWith(CRITERIA) ? { ...v, value: v.value.map(bold) } : v,
      ),
    });
    const at = await target();
    const out = await at.deliver(await exported([NEED, COAST, PUMP], files, marked));
    expect(out.problems?.map((p) => p.code)).toEqual(["reqif.edited-elsewhere"]);
    expect((await at.get(PUMP)).element.text?.trim()).toBe(
      `For ${await at.link("Know", NEED)} and ${link("Gone", VALVE, foreign)}.`,
    );
    expect((await at.criteria(PUMP)).map((c) => c["text"])).toEqual([
      `Given ${await at.link("Know", NEED)}, then it pumps.**now**`,
      "Given nothing, then it rests.**now**",
    ]);
    // The same through the channels.
    const raw = await target();
    await raw.deliver(await exported([NEED, COAST, PUMP], files));
    expect((await raw.get(PUMP)).element.text?.trim()).toBe(
      `For ${await raw.link("Know", NEED)} and ${link("Gone", VALVE, foreign)}.`,
    );
  });

  it("[SR-053/AK-n4w2] names the repository of a target in another one, by its short ID in a text and without a title in a relation", async () => {
    const at = await target(true);
    const file = await exported(ALL);
    await at.deliver(file);
    await at.edit(NEED, (text) => text, "sensor");
    await at.edit(COAST, (text) => text, "product");
    // Repository and short ID count to the version, so the elements that point there are changed once.
    const again = await at.deliver(file);
    expect(again.updated.map((u) => u.identifier)).toEqual([`_${PUMP}`, `_${VALVE}`]);
    const short = `N-${String(at.ids.get(NEED)).slice(-6)}`;
    const need = await at.link(short, NEED, "&repository=sensor");
    const { element } = await at.get(PUMP);
    expect(element.text).toContain(`for ${need}, see`);
    expect((await at.criteria(PUMP))[0]?.["text"]).toBe(`Given ${need}, then it pumps.`);
    const entry = async (id: string, repository: string) => ({
      id: at.ids.get(id),
      version: await at.version(id),
      repository,
    });
    expect((await at.criteria(PUMP))[0]?.["only-in"]).toEqual([await entry(COAST, "product")]);
    expect(await at.read(PUMP)).not.toContain("title: Know the weather");
    expect(element.relations).toEqual([
      expect.objectContaining({
        id: at.ids.get(NEED),
        storedVersion: await at.version(NEED),
        repository: "sensor",
        targetState: "available",
      }) as unknown,
    ]);
    expect((await at.deliver(file)).files).toEqual([]);
    // Back in one repository, the source's own `repository` of a reference does not stay either.
    const other = await target(true);
    const foreign = `?repository=sensor&version=${OLD}&version=`;
    const named = await exported([NEED, PUMP], {
      [PUMP_FILE]: requirement(PUMP, ["title: Pump"], `For ${link("Know", NEED, foreign)}.`),
    });
    await other.deliver(named);
    expect((await other.get(PUMP)).element.text?.trim()).toBe(`For ${await other.link("Know", NEED)}.`);
    await other.edit(NEED, (text) => text, "product");
    await other.deliver(named);
    const moved = `N-${String(other.ids.get(NEED)).slice(-6)}`;
    expect((await other.get(PUMP)).element.text?.trim()).toBe(
      `For ${await other.link(moved, NEED, "&repository=product")}.`,
    );
  });
});

describe("references to elements of an earlier delivery", () => {
  it("[SR-053/AK-n4w2] points relation, validity and references at the elements of an earlier delivery, and leaves a target of none", async () => {
    const at = await target();
    await at.deliver(await exported([NEED, COAST]));
    const out = await at.deliver(await exported([PUMP]));
    expect(out.problems ?? []).toEqual([]);
    const need = await at.link("Know *it*", NEED);
    const { element } = await at.get(PUMP);
    expect(element.text).toContain(`the ${link("Valve", VALVE)} for ${need}`);
    expect(element.relations.map((r) => [r.id, r.storedVersion])).toEqual([
      [at.ids.get(NEED), await at.version(NEED)],
    ]);
    const [criterion] = await at.criteria(PUMP);
    expect(criterion?.["only-in"]).toEqual([
      expect.objectContaining({ id: at.ids.get(COAST), version: await at.version(COAST) }) as unknown,
    ]);
    // Only the valve is in no delivery yet; it comes, and the next delivery of the pump finds it.
    expect(await at.problems()).toEqual(["relation.missing-target"]);
    await at.deliver(await exported([VALVE]));
    const repaired = await at.deliver(await exported([PUMP]));
    expect(repaired.updated.map((u) => u.identifier)).toEqual([`_${PUMP}`]);
    expect((await at.get(PUMP)).element.text).toContain(await at.link("Valve", VALVE));
  });

  it("[SR-053/AK-n4w2] leaves a relation to an element of no delivery with the version and repository it was delivered with", async () => {
    const entry = { id: NEED, version: OLD, repository: "elsewhere" };
    const files = {
      [PUMP_FILE]: requirement(
        PUMP,
        ["title: Pump", "derives-from:", `  - ${JSON.stringify(entry)}`],
        "Pumps.",
      ),
    };
    for (const change of [undefined, retitled]) {
      const at = await target();
      await at.deliver(await exported([PUMP], files, change));
      expect((await at.get(PUMP)).element.relations).toEqual([
        expect.objectContaining({ id: NEED, storedVersion: OLD, repository: "elsewhere" }) as unknown,
      ]);
    }
  });

  it("names an element of an earlier delivery whose type the metamodel no longer has by the short ID the workspace gives it", async () => {
    const at = await target(true);
    await at.deliver(await exported([NEED]));
    await at.edit(NEED, (text) => text.replace("type: need", "type: gadget"), "sensor");
    const text = `For ${link("Know", NEED)}.`;
    await at.deliver(await exported([PUMP], { [PUMP_FILE]: requirement(PUMP, ["title: Pump"], text) }));
    expect((await at.get(PUMP)).element.text).toContain(
      `[UNKNOWN-${String(at.ids.get(NEED)).slice(-6)}](reqseq:${String(at.ids.get(NEED))}?version=`,
    );
  });

  it.each([
    ["channels", undefined],
    ["readable values", retitled],
  ] as const)(
    "[SR-053/AK-n4w2] [SR-056/AK-fxds] a delivery of the pointing element alone changes nothing, also with a local edit (%s)",
    async (_name, change) => {
      const at = await target();
      await at.deliver(await exported(ALL, {}, change));
      const alone = await exported([PUMP], {}, change);
      const before = await at.read(PUMP);
      const listed = async () => {
        const { changed, conflicts, problems = [] } = await at.analyze(alone);
        return [changed, conflicts, problems.filter((p) => p.code !== "reqif.edited-elsewhere")];
      };
      expect(await listed()).toEqual([[], [], []]);
      expect((await at.deliver(alone)).files).toEqual([]);
      expect(await at.read(PUMP)).toBe(before);
      await at.update(PUMP, { text: "Edited here." });
      expect(await listed()).toEqual([[], [], []]);
    },
  );

  it("[SR-053/AK-n4w2] does not write a relation the metamodel does not allow to that target, and refuses two elements with its IDENTIFIER", async () => {
    const at = await target();
    await at.deliver(await exported([NEED, VALVE]));
    const files = {
      [PUMP_FILE]: requirement(
        PUMP,
        [
          "title: Pump",
          "refines:",
          `  - { id: ${VALVE}, version: ${OLD} }`,
          "derives-from:",
          `  - { id: ${NEED}, version: ${OLD} }`,
        ],
        "Pumps.",
      ),
    };
    for (const change of [undefined, retitled]) {
      const file = await exported([PUMP], files, change);
      const analysis = await at.analyze(file);
      expect(analysis.losses.filter((l) => l.code === "relation-not-allowed")).toEqual([]);
    }
    await at.edit(NEED, (text) => text.replace("type: need", "type: decision"));
    for (const change of [undefined, retitled]) {
      const analysis = await at.analyze(await exported([PUMP], files, change));
      expect(analysis.losses.filter((l) => l.code === "relation-not-allowed").map((l) => l.reason)).toEqual([
        "the metamodel does not allow derives-from from system-requirement to decision",
      ]);
    }
    // A target without a version, then a second element with its IDENTIFIER.
    await at.edit(NEED, (text) => text.replace("type: decision", "type: need"));
    await at.edit(VALVE, (text) => text.replace("title: Valve", "title: Valve\nacceptance-criteria: [.inf]"));
    const unknown = await refusal(at.analyze(await exported([PUMP], files)));
    expect([unknown.details?.["reason"], unknown.details?.["identifier"]]).toEqual([
      "no-version",
      `_${VALVE}`,
    ]);
    await at.edit(VALVE, (text) => text.replace(`_${VALVE}`, `_${NEED}`));
    const error = await refusal(at.analyze(await exported([PUMP], files)));
    expect([error.code, error.details?.["reason"], error.details?.["identifier"]]).toEqual([
      "input.invalid",
      "origin-duplicate",
      `_${NEED}`,
    ]);
    // The same where only a reference names it, so the file has no object for it.
    const only = requirement(PUMP, ["title: Pump"], `For ${link("Know", NEED)}.`);
    const named = await refusal(at.analyze(await exported([PUMP], { [PUMP_FILE]: only })));
    expect(named.details?.["reason"]).toBe("origin-duplicate");
  });
});

describe("a repeated delivery with references (SR-056)", () => {
  it("[SR-056/AK-c7b8] writes nothing for the same delivery, and only the new version when a target alone changed, without a warning", async () => {
    const at = await target();
    const file = await exported(ALL);
    await at.deliver(file);
    expect(await at.analyze(file)).toMatchObject({ changed: [], conflicts: [] });
    expect((await at.deliver(file)).files).toEqual([]);
    const keys = (await at.criteria(PUMP)).map((c) => c["key"]);
    const newer = await exported(ALL, {
      [NEED_FILE]: [
        "---",
        `id: ${NEED}`,
        "type: need",
        "status: draft",
        "title: Know",
        "---",
        "",
        "New.",
        "",
      ].join("\n"),
    });
    const out = await at.deliver(newer);
    expect(out.problems?.map((p) => p.message.split(":")[0]) ?? []).toEqual([`_${NEED}`]);
    expect(out.updated.map((u) => u.identifier).sort()).toEqual([`_${PUMP}`, `_${NEED}`].sort());
    expect((await at.criteria(PUMP))[0]?.["text"]).toBe(
      `Given ${await at.link("Know", NEED)}, then it pumps.`,
    );
    expect((await at.criteria(PUMP)).map((c) => c["key"])).toEqual(keys);
    expect(await at.problems()).toEqual([]);
  });

  it("[SR-056/AK-c7b8] [SR-053/AK-n4w2] repairs an element imported with the UUIDs of the source, unless it is changed only here or repaired by hand already", async () => {
    const file = await exported(ALL);
    /** The file as an import wrote it that left the references alone, and the relation too. */
    const imported = async () => {
      const at = await target();
      await at.deliver(file);
      const right = await at.read(PUMP);
      const need = String(at.ids.get(NEED));
      await at.edit(PUMP, (text) => text.replaceAll(need, NEED));
      const dead = await at.version(PUMP);
      await at.edit(PUMP, (text) => text.replace(/import-version: .*/, `import-version: ${dead}`));
      return { at, right, need };
    };
    const first = await imported();
    const analysis = await first.at.analyze(file);
    expect(analysis.changed.map((c) => c.identifier)).toEqual([`_${PUMP}`]);
    expect(analysis.conflicts).toEqual([]);
    expect(analysis.problems?.map((p) => p.code)).toEqual(["reqif.replaces-local"]);
    await first.at.deliver(file);
    expect(await first.at.read(PUMP)).not.toContain(NEED.concat("?"));
    expect((await first.at.get(PUMP)).element.relations.map((r) => r.id)).toEqual([first.need]);
    expect(await first.at.problems()).toEqual([]);

    // Repaired by hand, with an import version in either normal form: the same result, no conflict.
    for (const stored of [undefined, "n1:0000000000000001"]) {
      const { at, right } = await imported();
      await at.edit(PUMP, (text) => {
        const kept = stored ?? /import-version: (.*)/.exec(text)?.[1] ?? "";
        return right.replace(/import-version: .*/, `import-version: ${kept}`);
      });
      const repaired = await at.analyze(file);
      expect([repaired.changed.length, repaired.conflicts]).toEqual([1, []]);
      await at.deliver(file);
      expect(await at.read(PUMP)).toBe(right);
    }

    // Edited here as well: a conflict.
    const edited = await imported();
    await edited.at.update(PUMP, { text: "Edited here." });
    expect((await edited.at.analyze(file)).conflicts.map((c) => c.identifier)).toEqual([`_${PUMP}`]);
  });

  it("[SR-053/AK-n4w2] keeps a relation entry whose UUID an element of the workspace has beside the delivered one", async () => {
    const at = await target();
    const file = await exported(ALL);
    await at.deliver(file);
    const need = String(at.ids.get(NEED));
    await at.edit(PUMP, (text) =>
      text.replace("derives-from:\n", `derives-from:\n  - { id: ${NEED}, version: ${OLD} }\n`),
    );
    const relations = async () => (await at.get(PUMP)).element.relations.map((r) => r.id);
    await fs.writeFile(
      path.join(path.dirname(at.root), path.basename(at.root), "N-own.md"),
      ["---", `id: ${NEED}`, "type: need", "status: draft", "title: Own", "---", "", "Own.", ""].join("\n"),
    );
    await at.edit(PUMP, (text) => text);
    expect((await at.deliver(file)).files).toEqual([]);
    expect((await relations()).sort()).toEqual([NEED, need].sort());
    await fs.rm(path.join(at.root, "N-own.md"));
    await at.edit(PUMP, (text) => text);
    const out = await at.deliver(file);
    expect(out.problems?.map((p) => p.code)).toEqual(["reqif.replaces-local"]);
    expect(await relations()).toEqual([need]);
  });

  it("[SR-204/AK-ftt1] keeps key and validity of a criterion delivered as a text when only the version of its reference is new, and reports no loss", async () => {
    const at = await target();
    await at.deliver(await exported(ALL));
    const before = await at.criteria(PUMP);
    const newer = await exported(
      ALL,
      {
        [NEED_FILE]: [
          "---",
          `id: ${NEED}`,
          "type: need",
          "status: draft",
          "title: Know the weather",
          "---",
          "",
          "New.",
          "",
        ].join("\n"),
      },
      retitled,
    );
    const out = await at.deliver(newer);
    expect(out.losses.filter((l) => l.code === "omitted-value")).toEqual([]);
    const after = await at.criteria(PUMP);
    const text = `Given ${await at.link("Know", NEED)}, then it pumps.`;
    expect(after.map((c) => [c["key"], c["text"]])).toEqual([
      [before[0]?.["key"], text],
      [before[1]?.["key"], before[1]?.["text"]],
    ]);
    expect(after[0]?.["only-in"]).toEqual([
      expect.objectContaining({ id: at.ids.get(COAST), version: await at.version(COAST) }) as unknown,
    ]);
    expect(before[0]?.["text"]).not.toBe(text);
    expect((await at.deliver(newer)).files).toEqual([]);
  });

  it("[SR-204/AK-ftt1] pairs two criteria that differ only in the version of a reference before the new version is entered, so neither takes the other's key or validity", async () => {
    const at = await target();
    const twice = requirement(
      PUMP,
      [
        "title: Pump",
        `${CRITERIA}:`,
        ...["only-in", "not-in"].flatMap((kind, n) => [
          `  - key: kone${String(n)}`,
          `    text: "Given ${link("Know", NEED)}."`,
          `    ${kind}:`,
          `      - { id: ${COAST}, version: ${OLD} }`,
        ]),
      ],
      "Pumps.",
    );
    const files = { [PUMP_FILE]: twice };
    await at.deliver(await exported([NEED, COAST, PUMP], files));
    const right = await at.read(PUMP);
    // The first criterion is behind: the second one has the text both get.
    const version = await at.version(NEED);
    await at.edit(PUMP, (text) => text.replace(`?version=${version}`, `?version=${OLD}`));
    expect(await at.read(PUMP)).not.toBe(right);
    const out = await at.deliver(await exported([NEED, COAST, PUMP], files, retitled));
    expect(out.losses.filter((l) => l.code === "omitted-value")).toEqual([]);
    const criteria = await at.criteria(PUMP);
    expect(criteria.map((c) => [c["key"], c["text"], Object.keys(c)[2]])).toEqual([
      ["kone0", `Given ${await at.link("Know", NEED)}.`, "only-in"],
      ["kone1", `Given ${await at.link("Know", NEED)}.`, "not-in"],
    ]);
  });

  it("[SR-053/AK-n4w2] takes the backslash out of a reference an earlier import of the readable text wrote, which is no change of the element", async () => {
    const foreign = `?version=${OLD}&repository=elsewhere`;
    const file = await exported(
      [PUMP],
      { [PUMP_FILE]: requirement(PUMP, ["title: Pump"], `For ${link("Know", NEED, foreign)}.`) },
      retitled,
    );
    const at = await target();
    await at.deliver(file);
    const right = await at.read(PUMP);
    await at.edit(PUMP, (text) => text.replace("&repository", "\\&repository"));
    // The version leaves out `version=` up to the next `&`, the backslash included (ADR-0005).
    expect(await at.read(PUMP)).toContain(`import-version: ${await at.version(PUMP)}`);
    const { changed, conflicts } = await at.analyze(file);
    expect([changed, conflicts]).toEqual([[], []]);
    await at.deliver(file);
    expect(await at.read(PUMP)).toBe(right);
    expect((await at.deliver(file)).files).toEqual([]);
  });

  it.each([
    ["channels", undefined],
    ["readable values", retitled],
  ] as const)(
    "[SR-056/AK-c7b8] writes an empty or single criterion into an element that has none or a plain text there (%s)",
    async (_name, change) => {
      for (const [delivered, stored, written] of [
        [[], undefined, []],
        [["Rests."], "Rests.", [{ key: expect.any(String) as string, text: "Rests." }]],
      ] as const) {
        const head = ["title: Pump", `${CRITERIA}: ${JSON.stringify(delivered)}`];
        const file = await exported([PUMP], { [PUMP_FILE]: requirement(PUMP, head, "Pumps.") }, change);
        const at = await target();
        await at.deliver(file);
        expect((await at.deliver(file)).files).toEqual([]);
        await at.edit(PUMP, (text) =>
          text
            .replace(
              /^acceptance-criteria:.*\n(?: .*\n)*/m,
              stored === undefined ? "" : `${CRITERIA}: ${stored}\n`,
            )
            .replace(/import-version: .*\n/, ""),
        );
        const version = await at.version(PUMP);
        await at.edit(PUMP, (text) => text.replace("delivery:", `import-version: ${version}\ndelivery:`));
        await at.deliver(file);
        // The readable list has no item where the criteria are empty, so the property has no value.
        const expected = change !== undefined && written.length === 0 ? undefined : written;
        expect((await at.get(PUMP)).element.properties[CRITERIA]).toEqual(expected);
        expect((await at.deliver(file)).files).toEqual([]);
      }
    },
  );

  it("[SR-053/AK-n4w2] replaces the dead entry of a relation whose target a later delivery brings, also for readable values and without a reference in the text", async () => {
    const files = {
      [PUMP_FILE]: requirement(
        PUMP,
        ["title: Pump", "derives-from:", `  - { id: ${NEED}, version: ${OLD} }`],
        "Pumps.",
      ),
    };
    for (const change of [undefined, retitled]) {
      const at = await target();
      await at.deliver(await exported([PUMP], files, change));
      expect(await at.problems()).toEqual(["relation.missing-target"]);
      await at.deliver(await exported([NEED, PUMP], files, change));
      expect((await at.get(PUMP)).element.relations.map((r) => r.id)).toEqual([at.ids.get(NEED)]);
      expect(await at.problems()).toEqual([]);
    }
  });

  it.each([
    ["channels", undefined],
    ["readable values", retitled],
  ] as const)(
    "[SR-053/AK-n4w2] replaces the entry on a missing target an earlier import stored without its repository, and keeps one that finds an element (%s)",
    async (_name, change) => {
      const entry = `  - { id: ${NEED}, version: ${OLD}, repository: elsewhere }`;
      const head = ["title: Pump", "derives-from:", entry];
      const file = await exported([PUMP], { [PUMP_FILE]: requirement(PUMP, head, "Pumps.") }, change);
      const at = await target();
      await at.deliver(file);
      const right = await at.read(PUMP);
      await at.edit(PUMP, (text) => text.replace(", repository: elsewhere", ""));
      expect(await at.read(PUMP)).not.toBe(right);
      await at.deliver(file);
      expect(await at.read(PUMP)).toBe(right);
      expect((await at.deliver(file)).files).toEqual([]);
      // An element with that UUID here: the entry without a repository is a local relation.
      await fs.writeFile(
        path.join(at.root, "N-own.md"),
        ["---", `id: ${NEED}`, "type: need", "status: draft", "title: Own", "---", "", "Own.", ""].join("\n"),
      );
      await at.edit(PUMP, (text) =>
        text.replace("derives-from:\n", `derives-from:\n  - { id: ${NEED}, version: ${OLD} }\n`),
      );
      expect((await at.deliver(file)).files).toEqual([]);
      expect((await at.get(PUMP)).element.relations).toHaveLength(2);
    },
  );

  it("[SR-053/AK-n4w2] treats a property without `markdown` as plain text: no loss of a validity the file keeps, and a warning for a local edit of a version", async () => {
    const model = MODEL.replace(/(key: acceptance-criteria\n(?: {4}.*\n)*?) {4}markdown: true\n/, "$1");
    expect(model).not.toBe(MODEL);
    const files = {
      [MODEL_FILE]: model,
      [PUMP_FILE]: requirement(PUMP, [...PUMP_HEAD, `topic: "${link("Know", NEED)}"`], "Pumps."),
    };
    const ids = [NEED, COAST, PUMP];
    const at = await target(false, model);
    await at.deliver(await exported(ids, files));
    const text = `Given ${link("Know", NEED)}, then it pumps.`;
    const edited = await exported(ids, files, retitled);
    const out = await at.deliver(edited);
    expect((await at.criteria(PUMP))[0]).toMatchObject({
      key: "kneed",
      text,
      "only-in": [{ title: "Coast (edited)" }],
    });
    expect(out.losses.filter((l) => l.code === "omitted-value")).toEqual([]);
    await at.edit(PUMP, (file) =>
      file.replace(/topic: .*/, `topic: "${link("Know", NEED, "?version=n2:0000000000000002")}"`),
    );
    const { problems } = await at.analyze(edited);
    expect(problems?.filter((p) => p.code === "reqif.replaces-local").map((p) => p.message)).toEqual([
      expect.stringContaining("writes topic into") as unknown,
    ]);
  });

  it("[SR-204/AK-ftt1] element.update with the same criteria and a new version in a reference keeps their keys and validity", async () => {
    const at = await target();
    await at.deliver(await exported(ALL));
    const before = await at.criteria(PUMP);
    await at.update(NEED, { text: "New." });
    const without = String(before[0]?.["text"]).replace(/\?version=[^)]*/, "");
    await at.update(PUMP, { set: { [CRITERIA]: [before[1]?.["text"], without] } });
    expect(await at.criteria(PUMP)).toEqual([
      before[1],
      { ...before[0], text: `Given ${await at.link("Know", NEED)}, then it pumps.` },
    ]);
  });
});
