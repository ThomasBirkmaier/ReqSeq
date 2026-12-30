// baseline.create through `invoke` (SR-050) on fixtures/SR-061/export (main repository `system` with
// the metamodel, the baseline „Release 1“ and the saved filter `Functional`; repository `sensor`;
// its README lists the elements and versions). The CLI end to end: packages/cli/test/e2e/baseline-create.test.ts.
import fs from "node:fs";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureOptions, FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { readBaselines } from "../../baselines/index.js";
import { scanBaseline } from "../../baselines/scan.js";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import * as model from "../../model/index.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { workspaceLayoutState } from "../../workspace/index.js";

vi.mock("../../model/index.js", async (importOriginal) => {
  const original = await importOriginal<typeof model>();
  return { ...original, currentVersionsOf: vi.fn(original.currentVersionsOf) };
});

type Output = CommandOutput<"baseline.create">;

const ID = "61061061-0000-4000-8000-0000000000";
const PACKAGE = { package: "PKG-0000d1" };
const NOW = new Date("2026-11-02T13:00:00.250Z");

const fixture = async (git: FixtureOptions["git"] = ["system", "sensor"]): Promise<FixtureWorkspace> => {
  const created = await createFixtureWorkspace({ fixture: "SR-061/export", git });
  onTestFinished(() => created.cleanup());
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  return created;
};

/**
 * baseline.create on a fresh workspace object of `system`, so every call reads the files as they are; without
 * `selection` the input has none.
 */
const create = async (ws: FixtureWorkspace, name: string, selection?: object | null): Promise<Output> => {
  const workspace = new Workspace(ws.path("system"));
  try {
    const input = selection === undefined ? { name } : { name, selection };
    return (await invoke("baseline.create", input, { workspace })) as Output;
  } finally {
    await workspace.close();
  }
};

const failure = async (ws: FixtureWorkspace, name: string, selection: object): Promise<CommandError> => {
  const error = await create(ws, name, selection).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(CommandError);
  return error as CommandError;
};

const read = (ws: FixtureWorkspace, file: string): string =>
  fs.readFileSync(ws.path(`system/${file}`), "utf8");

/** The element lines of b1, b2 and e1 with their current versions as element.get shows them. */
const entries = async (ws: FixtureWorkspace): Promise<{ B1: string; B2: string; E1: string }> => {
  const workspace = new Workspace(ws.path("system"));
  try {
    const version = async (ref: string): Promise<string> =>
      ((await invoke("element.get", { ref }, { workspace })) as CommandOutput<"element.get">).element
        .version ?? "";
    return {
      B1: `  - { id: ${ID}b1, version: ${await version(`${ID}b1`)} }`,
      B2: `  - { id: ${ID}b2, version: ${await version(`${ID}b2`)} }`,
      E1: `  - { id: ${ID}e1, version: ${await version(`${ID}e1`)}, repository: sensor }`,
    };
  } finally {
    await workspace.close();
  }
};

/** The repositories lines of the file of `out` and its elements lines. */
const bodyOf = (ws: FixtureWorkspace, out: Output): string =>
  read(ws, out.baseline.file).slice(read(ws, out.baseline.file).indexOf("repositories:"));

describe("baseline.create", () => {
  it("[SR-050/AK-cvrg] [SR-101/AK-dj6m] baseline.create writes a file in the baseline folder with name, date, commits and id plus version, for exactly the elements of the package", async () => {
    const ws = await fixture();
    const head = await ws.head("system");
    const { B1, B2 } = await entries(ws);
    const out = await create(ws, "Release 2", PACKAGE);
    const file = "baselines/Release-2.yaml";
    expect(out).toEqual({
      answer: "Created baseline Release 2 with 2 elements; 1 file written.",
      files: [file],
      baseline: {
        name: "Release 2",
        file,
        repository: "system",
        date: "2026-11-02T13:00:00Z",
        elements: 2,
        // The elements the number counts, in the order of the file (SR-224 AK4).
        entries: ["b1", "b2"].map((tail) => ({
          id: `${ID}${tail}`,
          shortId: `SR-0000${tail}`,
          repository: "system",
        })),
      },
    });
    const text = [
      "reqseq-baseline: 1",
      "name: Release 2",
      "date: 2026-11-02T13:00:00Z",
      "selection:",
      `  package: { id: ${ID}d1, title: Display }`,
      "repositories:",
      `  - { name: system, commit: ${head} }`,
      "elements:",
      B1,
      B2,
      "",
    ].join("\n");
    expect(read(ws, file)).toBe(text);
    // The fast reader reads it, and the reader names it at once; Git is not touched (SR-083).
    expect(scanBaseline(text)?.name).toBe("Release 2");
    const workspace = new Workspace(ws.path("system"));
    onTestFinished(() => workspace.close());
    const baselines = await readBaselines(await workspace.get(workspaceLayoutState));
    expect(baselines.baselines.map((b) => b.file)).toContain(file);
    expect(await ws.head("system")).toBe(head);
    expect(await ws.git(["status", "--porcelain"], "system")).toBe(`?? ${file}\n`);
  });

  it("[SR-050/AK-cvrg] a server that holds versions writes those of the commit it names, right after files changed, came and went", async () => {
    const ws = await fixture();
    const server = new Workspace(ws.path("system"));
    onTestFinished(() => server.close());
    // Reads the store and every version, which the server then keeps; no watcher tells it of the change.
    await invoke("workspace.check", {}, { workspace: server });
    const b1 = "requirements/SR-0000000000b1.md";
    await fs.promises.appendFile(ws.path(`system/${b1}`), "\nChanged by a pull.\n");
    await fs.promises.writeFile(
      ws.path("system/requirements/SR-0000000000b9.md"),
      read(ws, b1).replace(`id: ${ID}b1`, `id: ${ID}b9`),
    );
    await fs.promises.rm(ws.path("system/requirements/SR-0000000000b2.md"));
    await ws.commit("system", "pull");
    const kept = (await invoke("baseline.create", { name: "Kept" }, { workspace: server })) as Output;
    const fresh = await create(ws, "Fresh");
    expect(bodyOf(ws, kept)).toBe(bodyOf(ws, fresh));
    const ids = kept.baseline.entries.map((entry) => entry.id);
    expect([ids.includes(`${ID}b9`), ids.includes(`${ID}b2`)]).toEqual([true, false]);
  });

  it("[SR-050/AK-dw8y] uncommitted or never committed files of the selection, embedded files, metamodel or workspace file refuse the baseline; evidence records do not", async () => {
    const ws = await fixture();
    const b1 = { id: `${ID}b1`, repository: "system", file: "requirements/SR-0000000000b1.md" };
    const refused = async (change: () => Promise<void>): Promise<unknown> => {
      await change();
      const error = await failure(ws, "Changed", PACKAGE);
      expect(error.code).toBe("baseline.uncommitted-changes");
      await ws.git(["reset", "--hard", "-q"], "system");
      await ws.git(["clean", "-fdq"], "system");
      return error.details;
    };
    const append = (file: string, text: string) => async () =>
      fs.promises.appendFile(ws.path(`system/${file}`), text);
    expect(await refused(append(b1.file, "edited\n"))).toEqual({ elements: [b1], files: [] });
    for (const file of ["metamodel/standard-model.yaml", "reqseq-workspace.yaml"]) {
      expect(await refused(append(file, "# edited\n"))).toEqual({
        elements: [],
        files: [{ repository: "system", file }],
      });
    }
    const added = { id: `${ID}b9`, repository: "system", file: "requirements/SR-0000000000b9.md" };
    const addElement = async (): Promise<void> => {
      const b2 = read(ws, "requirements/SR-0000000000b2.md");
      await ws.write(`system/${added.file}`, b2.replace(`${ID}b2`, added.id));
    };
    expect(await refused(addElement)).toEqual({ elements: [added], files: [] });
    // An embedded image: committed, then changed.
    await ws.write("system/requirements/wind.png", "png");
    await fs.promises.appendFile(ws.path(`system/${b1.file}`), "![Wind](wind.png)\n");
    await ws.commit("system");
    expect(await refused(append("requirements/wind.png", "changed"))).toEqual({
      elements: [b1],
      files: [{ repository: "system", file: "requirements/wind.png" }],
    });
    // A committed metamodel file removed from disk, which the metamodel no longer lists.
    await ws.write("system/metamodel/extra.yaml", "reqseq-metamodel: 1\n");
    await ws.commit("system");
    const removeExtra = async (): Promise<void> => fs.promises.rm(ws.path("system/metamodel/extra.yaml"));
    expect(await refused(removeExtra)).toEqual({
      elements: [],
      files: [{ repository: "system", file: "metamodel/extra.yaml" }],
    });
    // Allowed: an element outside the selection, a new evidence record, a file touched but equal.
    await fs.promises.appendFile(ws.path("system/requirements/SR-0000000000b3.md"), "edited\n");
    await ws.write(
      "system/evidence/2026-11-01-SR-0000b1-test.md",
      read(ws, "evidence/2026-10-20-SR-0000b1-test.md"),
    );
    fs.writeFileSync(ws.path(`system/${b1.file}`), read(ws, b1.file));
    expect((await create(ws, "Allowed", PACKAGE)).baseline.elements).toBe(2);
  });

  it("[SR-050/AK-v9bb] refuses a view that differs from the saved filter's view and stores the same view once", async () => {
    const ws = await fixture();
    await ws.write(
      "system/filters/coast.yaml",
      "reqseq-filter: 1\nname: CoastOnly\nview: VAR-0000c1\nwhere: { all: [] }\n",
    );
    const error = await failure(ws, "X", { filter: "CoastOnly", view: "VAR-0000c2" });
    expect([error.code, error.details]).toEqual([
      "input.invalid",
      { command: "baseline.create", fields: ["selection.view"] },
    ]);
    expect(error.message).toContain("CoastOnly has the view VAR-0000c1");
    const core = await failure(ws, "Y", { filter: "CoastOnly", view: "core" });
    expect(core.code).toBe("input.invalid");
    expect(core.message).toContain("CoastOnly has the view VAR-0000c1");
    const same = await create(ws, "Coast again", { filter: "CoastOnly", view: `${ID}c1` });
    expect(read(ws, same.baseline.file)).toContain(
      `selection:\n  where:\n    all: []\n  view: { id: ${ID}c1, title: Coast }\nrepositories:\n`,
    );
  });

  it("[SR-050/AK-n87p] a baseline through a view, a variant or the core, names that view", async () => {
    const ws = await fixture();
    const out = await create(ws, "Coast", { view: "VAR-0000c1" });
    expect(read(ws, out.baseline.file)).toContain(
      `selection:\n  view: { id: ${ID}c1, title: Coast }\nrepositories:\n`,
    );
    // A saved filter is stored resolved: its where (with the input's) and its view.
    const where = { property: "requirement-type", op: "in", value: ["Functional", "quality"] };
    const filtered = await create(ws, "Coast functional", { filter: "Functional", where });
    expect(read(ws, filtered.baseline.file)).toContain(
      [
        "selection:",
        "  where:",
        "    all:",
        "      - property: requirement-type",
        "        op: eq",
        "        value: functional",
        "      - property: requirement-type",
        "        op: in",
        "        value: [ functional, quality ]",
        "repositories:",
      ].join("\n"),
    );
    const core = await create(ws, "Core", {
      view: "Core",
      where: { property: "status", op: "eq", value: "draft" },
    });
    expect(read(ws, core.baseline.file)).toContain(
      "selection:\n  where:\n    property: status\n    op: eq\n    value: draft\n  view: core\n",
    );
  });

  it("[SR-050/AK-j37t] R1 in system and R2 in sensor give the commits of system and sensor once each", async () => {
    const ws = await fixture();
    const [system, sensor] = [await ws.head("system"), await ws.head("sensor")];
    const { B1, E1 } = await entries(ws);
    const out = await create(ws, "Both", { ids: ["SR-0000b1", "SR-0000e1", `${ID}b1`] });
    expect(read(ws, out.baseline.file)).toBe(
      [
        "reqseq-baseline: 1",
        "name: Both",
        "date: 2026-11-02T13:00:00Z",
        "selection:",
        "  ids:",
        `    - ${ID}b1`,
        `    - { id: ${ID}e1, repository: sensor }`,
        "repositories:",
        `  - { name: system, commit: ${system} }`,
        `  - { name: sensor, commit: ${sensor} }`,
        "elements:",
        B1,
        E1,
        "",
      ].join("\n"),
    );
    // Only system is involved without an element of sensor.
    expect(bodyOf(ws, await create(ws, "System", { ids: ["SR-0000b1"] }))).toBe(
      `repositories:\n  - { name: system, commit: ${system} }\nelements:\n${B1}\n`,
    );
  });

  it("[SR-050/AK-knpc] an empty selection writes a file with an empty element list", async () => {
    const ws = await fixture();
    fs.rmSync(ws.path("system/baselines"), { recursive: true });
    const out = await create(ws, "基线一", { ids: [] });
    expect(out.baseline).toMatchObject({ file: "baselines/baseline.yaml", elements: 0 });
    expect(bodyOf(ws, out)).toBe(
      `repositories:\n  - { name: system, commit: ${await ws.head("system")} }\nelements: []\n`,
    );
    expect(scanBaseline(read(ws, out.baseline.file))?.elements).toEqual([]);
  });

  it("[SR-050/AK-d0qv] without a selection, with null or with {} the file holds every element in no view, and a later element is added", async () => {
    const ws = await fixture();
    const all = ["a1", "b1", "b2", "b3", "b4", "c1", "c2", "d1", "e1"].map((x) => `${ID}${x}`);
    for (const [name, selection] of [
      ["Whole", undefined],
      ["Null", null],
      ["Empty", {}],
    ] as const) {
      const out = await create(ws, name, selection);
      expect(out.baseline.entries.map((e) => e.id)).toEqual(all);
      expect(out).not.toHaveProperty("incomplete");
      expect(read(ws, out.baseline.file)).toContain(
        `date: 2026-11-02T13:00:00Z\nselection: {}\nrepositories:\n`,
      );
    }
    await ws.write(
      "system/requirements/SR-0000000000b5.md",
      read(ws, "requirements/SR-0000000000b3.md").replaceAll("b3", "b5"),
    );
    await ws.commit("system");
    const workspace = new Workspace(ws.path("system"));
    try {
      const got = (await invoke(
        "baseline.get",
        { baseline: "Whole" },
        { workspace },
      )) as CommandOutput<"baseline.get">;
      expect(got.selectionKnown).toBe(true);
      expect(got.elements.filter((r) => r.state === "added").map((r) => r.id)).toEqual([`${ID}b5`]);
    } finally {
      await workspace.close();
    }
    // An empty list of IDs is AK5, not the whole workspace.
    expect((await create(ws, "No ids", { ids: [] })).baseline.elements).toBe(0);
    // A workspace without elements gives an empty list.
    for (const folder of [
      "system/needs",
      "system/packages",
      "system/requirements",
      "system/variants",
      "sensor/requirements",
    ]) {
      fs.rmSync(ws.path(folder), { recursive: true });
    }
    await ws.commit("system");
    await ws.commit("sensor");
    const none = await create(ws, "None");
    expect(none.baseline.elements).toBe(0);
    expect(bodyOf(ws, none)).toMatch(/\nelements: \[\]\n$/);
  });

  it("[SR-050/AK-bmvv] without a selection and a repository not here, the file holds the elements that are here, the output alone says incomplete", async () => {
    const ws = await fixture(["system"]);
    fs.rmSync(ws.path("sensor"), { recursive: true });
    const out = await create(ws, "Here");
    expect(out).toMatchObject({ incomplete: true, baseline: { elements: 8 } });
    expect(out.baseline.entries.map((e) => e.repository)).not.toContain("sensor");
    expect(out.problems?.map((p) => p.code)).toEqual(["workspace.repository-missing"]);
    expect(read(ws, out.baseline.file)).not.toMatch(/incomplete|missing|sensor/);
  });

  it("[SR-050/AK-g01t] a second baseline „Release 1“ is refused naming the existing file, nothing overwritten", async () => {
    const ws = await fixture();
    const before = read(ws, "baselines/release-1.yaml");
    for (const name of ["Release 1", "RELEASE 1"]) {
      const error = await failure(ws, name, PACKAGE);
      expect([error.code, error.details]).toEqual([
        "baseline.exists",
        { file: "baselines/release-1.yaml", repository: "system" },
      ]);
      expect(error.message).toContain("baselines/release-1.yaml");
    }
    expect(read(ws, "baselines/release-1.yaml")).toBe(before);
    expect(fs.readdirSync(ws.path("system/baselines")).sort()).toEqual(["broken.yaml", "release-1.yaml"]);
    // Another name whose file name is taken gets the next free one.
    expect((await create(ws, "Release-1", PACKAGE)).files).toEqual(["baselines/Release-1-2.yaml"]);
  });

  it("[SR-050/AK-cvrg] stores the elements inRepository names as ids, only those ids names too, and refuses two copies in one repository (#2024)", async () => {
    const ws = await fixture();
    // e1 of sensor copied twice into system, committed: three files share its UUID (SR-088).
    const e1 = fs.readFileSync(ws.path("sensor/requirements/SR-0000000000e1.md"));
    await ws.write("system/requirements/SR-0000000000e1.md", e1);
    await ws.write("system/copies/SR-0000000000e1.md", e1);
    await ws.commit("system");
    const sensor = await create(ws, "Sensor copy", {
      inRepository: [{ id: `${ID}E1`, repository: "sensor" }],
    });
    expect(read(ws, sensor.baseline.file)).toContain(
      `selection:\n  ids:\n    - { id: ${ID}e1, repository: sensor }\nrepositories:`,
    );
    expect(bodyOf(ws, sensor)).toMatch(
      new RegExp(`elements:\\n  - \\{ id: ${ID}e1, version: [^,]+, repository: sensor \\}\\n$`),
    );
    const both = await create(ws, "Both", {
      ids: [`${ID}b1`, `${ID}b2`],
      inRepository: [
        { id: `${ID}b1`, repository: "system" },
        { id: `${ID}e1`, repository: "sensor" },
      ],
    });
    expect(read(ws, both.baseline.file)).toContain(`selection:\n  ids:\n    - ${ID}b1\nrepositories:`);
    expect(bodyOf(ws, both)).toMatch(new RegExp(`elements:\\n  - \\{ id: ${ID}b1, version: [^,}]+ \\}\\n$`));
    const error = await failure(ws, "Two copies", {
      inRepository: [{ id: `${ID}e1`, repository: "system" }],
    });
    expect([error.code, error.message, error.details]).toEqual([
      "ref.ambiguous",
      `${ID}e1 names more than one element in repository system, which the UUID and repository cannot tell apart; see the candidates`,
      {
        ref: `${ID}e1`,
        repository: "system",
        candidates: [
          { id: `${ID}e1`, repository: "system", file: "copies/SR-0000000000e1.md" },
          { id: `${ID}e1`, repository: "system", file: "requirements/SR-0000000000e1.md" },
        ],
      },
    ]);
  });

  it("[SR-050/AK-k905] a repository without a commit refuses the baseline naming it", async () => {
    const ws = await fixture(["system"]);
    const refusal = async (): Promise<unknown> => {
      const error = await failure(ws, "Sensor", { ids: ["SR-0000e1"] });
      expect(error.message).toContain("repository sensor has no commit");
      return [error.code, error.details];
    };
    expect(await refusal()).toEqual(["git.unavailable", { repository: "sensor" }]);
    await ws.git(["init", "-q"], "sensor");
    expect(await refusal()).toEqual(["git.unavailable", { repository: "sensor" }]);
    expect(fs.readdirSync(ws.path("system/baselines")).sort()).toEqual(["broken.yaml", "release-1.yaml"]);
  });

  it("[SR-050/AK-b59n] a baseline or a command output as the selection is refused naming its field, nothing written", async () => {
    const ws = await fixture();
    // A baseline without elements, next to „Release 1“ and the unreadable `broken.yaml`.
    await ws.write(
      "system/baselines/empty.yaml",
      "reqseq-baseline: 1\nname: Empty\ndate: 2026-10-23T09:00:00Z\nrepositories:\n  - { name: system, commit: 61aa061aa061aa061aa061aa061aa061aa061aa0 }\nelements: []\n",
    );
    const files = (): string[] => fs.readdirSync(ws.path("system/baselines")).sort();
    const before = files();
    const reasons = {
      "selection.baseline": "a baseline is not made of another baseline; leave it out",
      "selection.output":
        "a baseline stores its selection, and a command output is no stored selection; leave it out",
    } as const;
    const output = (command: string, input: object): object => ({ output: { command, input } });
    const cases: readonly (readonly [keyof typeof reasons, object])[] = [
      ["selection.baseline", { baseline: "Release 1" }],
      ["selection.baseline", { baseline: "Release 1", ...PACKAGE }],
      ["selection.baseline", { baseline: "Empty" }],
      ["selection.baseline", { baseline: "Nowhere" }],
      ["selection.baseline", { baseline: "broken" }],
      ["selection.output", output("baseline.get", { baseline: "Release 1" })],
      ["selection.output", { ...output("element.list", { selection: PACKAGE }), ...PACKAGE }],
      // A search without a word to look for lists no elements.
      ["selection.output", output("element.search", { query: "!!" })],
      ["selection.output", output("nothing.here", {})],
      ["selection.output", output("element.update", { ref: "SR-0000b1", title: "x" })],
      ["selection.output", output("element.list", { group: "nonsense" })],
      ["selection.baseline", { baseline: "Release 1", ...output("element.list", {}) }],
    ];
    for (const [field, selection] of cases) {
      const error = await failure(ws, "Release 2", selection);
      expect([error.code, error.details], JSON.stringify(selection)).toEqual([
        "input.invalid",
        { command: "baseline.create", fields: [field] },
      ]);
      expect(error.message).toBe(`${field}: ${reasons[field]}`);
    }
    expect(files()).toEqual(before);
  });

  it("refuses a folder that is not here or cannot be read, and an element without version", async () => {
    const ws = await fixture();
    vi.mocked(model.currentVersionsOf).mockImplementationOnce(async (workspace, records) => {
      const versions = await vi.importActual<typeof model>("../../model/index.js");
      const all = await versions.currentVersionsOf(workspace, records);
      const [first] = records;
      return new Map(
        [...all].map(([r, v]) => [
          r,
          r === first ? { kind: "unknown", reason: "not-in-file", message: "gone" } : v,
        ]),
      );
    });
    const faulty = await failure(ws, "F", PACKAGE);
    expect([faulty.code, faulty.details]).toEqual([
      "file.faulty",
      { elements: [{ id: `${ID}b1`, repository: "system", file: "requirements/SR-0000000000b1.md" }] },
    ]);
    const settings = read(ws, "reqseq-workspace.yaml");
    await ws.write(
      "system/reqseq-workspace.yaml",
      `${settings}baselines: { repository: system, path: requirements/SR-0000000000b1.md }\n`,
    );
    const unreadable = await failure(ws, "U", PACKAGE);
    expect([unreadable.code, unreadable.details]).toEqual([
      "file.faulty",
      { repository: "system", file: "requirements/SR-0000000000b1.md" },
    ]);
    await ws.write(
      "system/reqseq-workspace.yaml",
      `${settings}baselines: { repository: sensor, path: baselines }\n`,
    );
    fs.rmSync(ws.path("sensor"), { recursive: true });
    const missing = await failure(ws, "H", PACKAGE);
    expect([missing.code, missing.details]).toEqual(["file.folder-missing", { repository: "sensor" }]);
  });

  it("[SR-083/AK-s4q9] writes no baseline below .git, also when the workspace file places the baselines folder there", async () => {
    const ws = await fixture();
    const settings = read(ws, "reqseq-workspace.yaml");
    const inGit = (): string[] => fs.readdirSync(ws.path("system/.git")).sort();
    const before = inGit();
    for (const folder of [
      ".git/baselines",
      ".GIT/baselines",
      ".git./baselines",
      // The NTFS stream form, and an invisible character HFS+ ignores (zero-width non-joiner).
      ".git::$INDEX_ALLOCATION/baselines",
      ".g\u200cit/baselines",
      "requirements/.git",
    ]) {
      await ws.write(
        "system/reqseq-workspace.yaml",
        `${settings}baselines: { repository: system, path: ${JSON.stringify(folder)} }\n`,
      );
      const error = await failure(ws, "Release 1", PACKAGE);
      expect([folder, error.code, error.details?.["reason"]]).toEqual([
        folder,
        "input.invalid",
        "git-folder",
      ]);
    }
    expect(inGit()).toEqual(before);
    expect(fs.existsSync(ws.path("system/requirements/.git"))).toBe(false);
    expect(fs.existsSync(ws.path("system/.git."))).toBe(false);
  });

  it("says when a repository is not here and stores a package without title with an empty one", async () => {
    const ws = await fixture(["system"]);
    fs.rmSync(ws.path("sensor"), { recursive: true });
    const out = await create(ws, "Next", PACKAGE);
    expect(out).toMatchObject({ incomplete: true });
    expect(out.problems?.map((p) => p.code)).toEqual(["workspace.repository-missing"]);
    // A metamodel in a repository that is not here makes the workspace read-only: refused before Git is asked.
    const settings = read(ws, "reqseq-workspace.yaml");
    await ws.write(
      "system/reqseq-workspace.yaml",
      settings.replace("metamodel: { repository: system", "metamodel: { repository: sensor"),
    );
    expect((await failure(ws, "Away", { ids: [] })).code).toBe("workspace.read-only");
    await ws.write("system/reqseq-workspace.yaml", settings);
    // A package without title is stored with an empty one.
    const pkg = "packages/PKG-0000000000d1.md";
    await ws.write(`system/${pkg}`, read(ws, pkg).replace("title: Display\n", ""));
    const untitled = await create(ws, "Untitled", PACKAGE);
    expect(read(ws, untitled.baseline.file)).toContain(`  package: { id: ${ID}d1, title: "" }\n`);
  });
});
