// workspace.init with `practices` (SR-270): the folder `reqseq-practices` at the Git root with the shipped practices,
// what the new workspace file leaves out, every case without a folder, and the workspace file in the Git root above.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";
import type { CommandOutput, InvokedOutput } from "../../../catalog.js";
import type { AccessName } from "../../../model/activity.js";
import { invoke } from "../../../runtime/invoke.js";
import { Workspace } from "../../../runtime/workspace.js";
import { PRODUCT_VERSION } from "../../../product.js";
import { WORKSPACE_FILE } from "../../../workspace/index.js";
import { SHIPPED_FILES, SHIPPED_PACKAGES } from "./practices.js";

type Output = InvokedOutput<"workspace.init">;

/** The packages SR-270 AK1 names. */
const PACKAGES = [
  "moments",
  "requirement-writing",
  "requirements-traceability",
  "requirement-changes",
  "reqseq-requirement-writing",
  "reqseq-requirements-traceability",
];

/** The files of the folder, in the order the output lists them (AK1). */
const FOLDER_FILES = [WORKSPACE_FILE, ".gitignore", ...Object.keys(SHIPPED_FILES), "evidence/.gitkeep"];

/** The files of the new workspace itself, without skill files. */
const OWN = ["metamodel/standard-model.yaml", WORKSPACE_FILE, "evidence/.gitkeep", ".gitignore"];

const NOT_WRITTEN = "workspace.practices-not-written";

/** An empty temporary folder, removed after the test. */
const emptyFolder = async (): Promise<FixtureWorkspace> => {
  const ws = await createFixtureWorkspace();
  onTestFinished(() => ws.cleanup());
  return ws;
};

/** A `.git` folder in `folder` that `workTreeOf` takes for a repository, without running git. */
const gitAt = async (folder: string): Promise<void> => {
  await fs.mkdir(path.join(folder, ".git", "objects"), { recursive: true });
  await fs.mkdir(path.join(folder, ".git", "refs"), { recursive: true });
  await fs.writeFile(path.join(folder, ".git", "HEAD"), "ref: refs/heads/main\n");
};

/** An empty folder that is the root of a Git repository. */
const repository = async (): Promise<FixtureWorkspace> => {
  const ws = await emptyFolder();
  await gitAt(ws.root);
  return ws;
};

const open = (root: string): Workspace => {
  const workspace = new Workspace(root);
  onTestFinished(() => workspace.close());
  return workspace;
};

/** `workspace.init` through `invoke`, in the workspace `root` of the call, through `access` (none: the core). */
const init = async (root: string, input: Record<string, unknown>, access?: AccessName): Promise<Output> =>
  (await invoke(
    "workspace.init",
    { skill: false, ...input },
    {
      workspace: open(root),
      ...(access === undefined ? {} : { access }),
    },
  )) as Output;

/** The `ignore` of a workspace file. */
const ignoreOf = async (file: string): Promise<unknown> =>
  (parse(await fs.readFile(file, "utf8")) as { ignore?: unknown }).ignore;

const codes = (output: CommandOutput<"workspace.init">): string[] =>
  (output.problems ?? []).map((problem) => problem.code);

/** Whether this file system tells names apart that differ only in case. */
const caseSensitive = async (folder: string): Promise<boolean> => {
  await fs.writeFile(path.join(folder, "case-probe"), "");
  return fs.lstat(path.join(folder, "CASE-PROBE")).then(
    () => false,
    () => true,
  );
};

describe("workspace.init with practices", () => {
  it("ships exactly the packages SR-270 names, with the metamodel", () => {
    expect([...SHIPPED_PACKAGES].sort()).toEqual([...PACKAGES].sort());
    expect(Object.keys(SHIPPED_FILES).filter((file) => file.startsWith("metamodel/"))).toEqual([
      "metamodel/practices.yaml",
      "metamodel/standard-model.yaml",
    ]);
    expect(Object.keys(SHIPPED_FILES)).toHaveLength(27);
  });

  it("[SR-270/AK-vv1p] [SR-014/AK-yh7s] writes the folder at the Git root above the workspace, every file listed, with the sentence on taking them over", async () => {
    const ws = await repository();
    const out = await init(ws.root, { path: "spec", name: "Spec", practices: true });
    expect(out.problems).toEqual([]);
    expect(out.files).toEqual([...OWN, ...FOLDER_FILES.map((file) => `../reqseq-practices/${file}`)]);
    expect(out.practices).toEqual({ path: "../reqseq-practices" });
    expect(out.answer).toBe(
      `Created workspace Spec; 34 files written. Taking the practices in ../reqseq-practices into the Git repository is a change of its own.`,
    );
    // Each shipped file byte for byte, and nothing else in the folder.
    const folder = ws.path("reqseq-practices");
    const found = (await fs.readdir(folder, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) =>
        path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"),
      )
      .sort();
    expect(found).toEqual([...FOLDER_FILES].sort());
    for (const [file, text] of Object.entries(SHIPPED_FILES)) {
      expect((await fs.readFile(path.join(folder, file))).equals(Buffer.from(text, "utf8"))).toBe(true);
    }
    expect(await fs.readFile(path.join(folder, ".gitignore"), "utf8")).toBe(
      "*.reqseq-tmp\n.reqseq/local.yaml\n",
    );
    expect(await fs.readFile(path.join(folder, "evidence/.gitkeep"), "utf8")).toBe("");
    expect(parse(await fs.readFile(path.join(folder, WORKSPACE_FILE), "utf8"))).toEqual({
      "reqseq-workspace": 1,
      name: "Practices",
      "reqseq-version": PRODUCT_VERSION,
      repositories: [
        { name: "practices", url: "", main: true },
        ...[...PACKAGES].sort().map((name) => ({ name, url: "", path: `packages/${name}` })),
      ],
      metamodel: { repository: "practices", path: "metamodel" },
      evidence: [{ repository: "practices", path: "evidence" }],
    });
    // Below the Git root, the new workspace file leaves nothing out (AK3); no staging folder is left.
    expect(await ignoreOf(ws.path(`spec/${WORKSPACE_FILE}`))).toBeUndefined();
    expect((await fs.readdir(ws.root)).sort()).toEqual([".git", "reqseq-practices", "spec"]);
  });

  it("[SR-270/AK-qkyv] the folder checks clean, and the steps of following-practices find a moment with a rule", async () => {
    const ws = await repository();
    await init(ws.root, { path: "spec", name: "Spec", practices: true });
    const practices = ws.path("reqseq-practices");
    const run = async (name: string, input: Record<string, unknown>): Promise<Record<string, unknown>> =>
      (await invoke(name, input, { workspace: open(practices) })) as Record<string, unknown>;
    const check = await run("workspace.check", {});
    expect(check["problems"]).toEqual([]);
    expect(check["ok"]).toBe(true);
    const hints = await run("hint.list", {});
    expect(hints["total"]).toBe(0);
    const moments = (await run("element.list", { selection: { where: { type: ["moment"] } } }))[
      "elements"
    ] as {
      id: string;
    }[];
    expect(moments.length).toBeGreaterThan(0);
    let rules = 0;
    for (const moment of moments) {
      const related = await run("trace.related", { refs: [moment.id], direction: "children" });
      rules += (related["elements"] as unknown[]).length;
    }
    expect(rules).toBeGreaterThan(0);
  });

  it("[SR-270/AK-b4sq] [SR-014/AK-yh7s] writes nothing named reqseq-practices without the input, and leaves out only one that is there", async () => {
    const ws = await repository();
    const plain = await init(ws.root, { path: "spec", name: "Spec" });
    expect(plain.files).toEqual(OWN);
    expect(plain.practices).toBeUndefined();
    await expect(fs.lstat(ws.path("reqseq-practices"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await ignoreOf(ws.path(`spec/${WORKSPACE_FILE}`))).toBeUndefined();
    // At the Git root too, the workspace file leaves nothing out without the input.
    const root = await repository();
    await init(root.root, { path: ".", name: "Root" });
    expect(await ignoreOf(root.path(WORKSPACE_FILE))).toBeUndefined();
    // Something named reqseq-practices in the folder is left out, with or without the input, Git or not (SR-003 AK1).
    for (const practices of [false, true]) {
      const there = await emptyFolder();
      await fs.mkdir(there.path("reqseq-practices"));
      await init(there.root, { path: ".", name: "There", practices });
      expect(await ignoreOf(there.path(WORKSPACE_FILE))).toEqual(["reqseq-practices/**"]);
      expect(await fs.readdir(there.path("reqseq-practices"))).toEqual([]);
    }
  });

  it("[SR-270/AK-dczm] leaves the folder out of a workspace at the Git root, and writes it there", async () => {
    const ws = await repository();
    const out = await init(ws.root, { path: ".", name: "Root", practices: true });
    expect(out.problems).toEqual([]);
    expect(out.practices).toEqual({ path: "reqseq-practices" });
    expect(out.files.slice(OWN.length)).toEqual(FOLDER_FILES.map((file) => `reqseq-practices/${file}`));
    expect(await ignoreOf(ws.path(WORKSPACE_FILE))).toEqual(["reqseq-practices/**"]);
    // The new workspace reads none of the practices as its own elements.
    const check = (await invoke("workspace.check", {}, { workspace: open(ws.root) })) as {
      checkedElements: number;
    };
    expect(check.checkedElements).toBe(0);
    // An existing reqseq-practices in the new workspace folder is left out also below the Git root and without Git
    // (the assumption of #2874), and nothing is left out where there is none.
    const below = await repository();
    await fs.mkdir(below.path("spec/reqseq-practices"), { recursive: true });
    await init(below.root, { path: "spec", name: "Spec", practices: true });
    expect(await ignoreOf(below.path(`spec/${WORKSPACE_FILE}`))).toEqual(["reqseq-practices/**"]);
    const plain = await emptyFolder();
    await fs.mkdir(plain.path("reqseq-practices"));
    await init(plain.root, { path: ".", name: "Plain", practices: true });
    expect(await ignoreOf(plain.path(WORKSPACE_FILE))).toEqual(["reqseq-practices/**"]);
    const none = await emptyFolder();
    await init(none.root, { path: ".", name: "None", practices: true });
    expect(await ignoreOf(none.path(WORKSPACE_FILE))).toBeUndefined();
  });

  it("[SR-270/AK-tg2w] writes no folder without Git, naming the workspace folder, and the call does not fail", async () => {
    const ws = await emptyFolder();
    const out = await init(ws.root, { path: ".", name: "W", practices: true });
    expect(out.files).toEqual(OWN);
    expect(out.practices).toBeUndefined();
    expect(out.problems).toEqual([
      {
        code: NOT_WRITTEN,
        severity: "warning",
        message:
          "The practices were not written: .: the workspace folder lies in no Git repository, and ReqSeq writes the folder reqseq-practices only in the root of one",
        file: ".",
      },
    ]);
    expect(await fs.readdir(ws.root)).not.toContain("reqseq-practices");
    expect(await ignoreOf(ws.path(WORKSPACE_FILE))).toBeUndefined();
  });

  it("[SR-270/AK-tg2w] writes no folder when the workspace folder is reqseq-practices or lies in it", async () => {
    for (const folder of ["reqseq-practices", "reqseq-practices/spec"]) {
      const ws = await repository();
      await fs.mkdir(ws.path("reqseq-practices"), { recursive: true });
      const out = await init(ws.root, { path: folder, name: "W", practices: true });
      const shown = folder === "reqseq-practices" ? "." : "..";
      expect(out.problems).toEqual([
        {
          code: NOT_WRITTEN,
          severity: "warning",
          message: `The practices were not written: ${shown}: the workspace folder is this folder or lies in it`,
          file: shown,
        },
      ]);
      expect((await fs.readdir(ws.root)).sort()).toEqual([".git", "reqseq-practices"]);
    }
  });

  it("[SR-270/AK-tg2w] replaces nothing named reqseq-practices at the Git root: a folder, also empty, a file, a link, also broken", async () => {
    const ws = await repository();
    const cases: Record<string, (place: string) => Promise<void>> = {
      empty: (place) => fs.mkdir(place),
      full: async (place) => {
        await fs.mkdir(place);
        await fs.writeFile(path.join(place, "own.md"), "own");
      },
      file: (place) => fs.writeFile(place, "own"),
      link: async (place) => {
        await fs.mkdir(`${place}-target`);
        await fs.symlink(`${place}-target`, place, "junction");
      },
      broken: (place) => fs.symlink(path.join(path.dirname(place), "gone"), place, "junction"),
    };
    for (const [name, make] of Object.entries(cases)) {
      const root = ws.path(name);
      await fs.mkdir(root);
      await gitAt(root);
      await make(path.join(root, "reqseq-practices"));
      const before = await fs.readdir(root);
      const out = await init(root, { path: "spec", name: "W", practices: true });
      expect(out.problems, name).toEqual([
        {
          code: NOT_WRITTEN,
          severity: "warning",
          message:
            "The practices were not written: ../reqseq-practices: something named reqseq-practices is already there, and ReqSeq replaces nothing there",
          file: "../reqseq-practices",
        },
      ]);
      expect((await fs.readdir(root)).sort(), name).toEqual([...before, "spec"].sort());
    }
    expect(await fs.readFile(ws.path("full/reqseq-practices/own.md"), "utf8")).toBe("own");
    expect(await fs.readFile(ws.path("file/reqseq-practices"), "utf8")).toBe("own");
  });

  it("[SR-270/AK-tg2w] takes a folder in another case for reqseq-practices only where the file system ignores case", async () => {
    const ws = await repository();
    await fs.mkdir(ws.path("Reqseq-Practices"));
    const out = await init(ws.root, { path: "spec", name: "W", practices: true });
    if (await caseSensitive(ws.path("spec"))) {
      expect(out.practices).toEqual({ path: "../reqseq-practices" });
    } else {
      expect(codes(out)).toEqual([NOT_WRITTEN]);
      expect(await fs.readdir(ws.path("Reqseq-Practices"))).toEqual([]);
    }
  });

  it("[SR-270/AK-tg2w] [SR-142/AK-dx5g] writes no folder through the MCP server and the API outside the repositories of the workspace, and nothing there", async () => {
    for (const access of ["mcp", "api"] as const) {
      const ws = await repository();
      await init(ws.root, { path: "spec", name: "Spec" });
      const out = await init(ws.path("spec"), { path: "new", name: "New", practices: true }, access);
      expect(out.problems).toEqual([
        {
          code: NOT_WRITTEN,
          severity: "warning",
          message:
            "The practices were not written: ../../reqseq-practices: it lies outside the repositories of the workspace, and through the API and the MCP server ReqSeq writes only inside them",
          file: "../../reqseq-practices",
        },
      ]);
      expect((await fs.readdir(ws.root)).sort()).toEqual([".git", "spec"]);
      // Inside the repositories they write it.
      const inside = await repository();
      const written = await init(inside.root, { path: "spec", name: "Spec", practices: true }, access);
      expect(written.practices).toEqual({ path: "../reqseq-practices" });
    }
  });

  it("[SR-270/AK-vv1p] writes the folder through the web UI at the Git root outside the repositories of the open workspace", async () => {
    const ws = await repository();
    await init(ws.root, { path: "spec", name: "Spec" });
    const out = await init(ws.path("spec"), { path: ws.path("new"), name: "New", practices: true }, "ui");
    expect(out.problems).toEqual([]);
    expect(out.practices).toEqual({ path: "../reqseq-practices" });
    expect(await fs.readdir(ws.path("reqseq-practices"))).toContain(WORKSPACE_FILE);
  });

  it("[SR-270/AK-cwqr] names a workspace file in the Git root that does not leave the folder out, or cannot be read, and changes it not", async () => {
    const files: Record<string, string | undefined> = {
      missing: `reqseq-workspace: 1\nname: Root\nrepositories:\n  - { name: root, url: "", main: true }\nmetamodel: { repository: root, path: metamodel }\n`,
      faulty: "reqseq-workspace: [\n",
      kept: `reqseq-workspace: 1\nname: Root\nrepositories:\n  - { name: root, url: "", main: true }\nignore: ["reqseq-*/**"]\nmetamodel: { repository: root, path: metamodel }\n`,
      none: undefined,
    };
    for (const [name, text] of Object.entries(files)) {
      const ws = await repository();
      if (text !== undefined) {
        await fs.writeFile(ws.path(WORKSPACE_FILE), text);
      }
      const out = await init(ws.root, { path: "spec", name: "W", practices: true });
      expect(out.practices, name).toEqual({ path: "../reqseq-practices" });
      if (name === "kept" || name === "none") {
        expect(out.problems, name).toEqual([]);
        continue;
      }
      const state = name === "faulty" ? "cannot be read, so it may read" : "does not leave out";
      expect(out.problems, name).toEqual([
        {
          code: "workspace.practices-not-ignored",
          severity: "warning",
          message: `../${WORKSPACE_FILE} ${state} the practices in ../reqseq-practices as its own elements; ReqSeq does not change it: add the entry ignore: ["reqseq-practices/**"]`,
          file: `../${WORKSPACE_FILE}`,
        },
      ]);
      expect(await fs.readFile(ws.path(WORKSPACE_FILE), "utf8")).toBe(text);
    }
  });
});
