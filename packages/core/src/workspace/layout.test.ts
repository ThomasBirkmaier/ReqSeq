import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Problem } from "../catalog.js";
import { CommandError } from "../catalog.js";
import { PINNED_VERSION_PATTERN, PRODUCT_VERSION } from "../product.js";
import { contractsBundle } from "../runtime/contracts.js";
import { invoke } from "../runtime/invoke.js";
import { Workspace } from "../runtime/workspace.js";
import { LOCAL_FILE, WORKSPACE_FILE } from "./config.js";
import {
  committedStays,
  loadWorkspaceLayout,
  locate,
  settingLocation,
  variantIndependentOf,
  workspaceLayoutState,
} from "./layout.js";

/** A main repository `main/` with the given workspace and local files, plus sibling folders. */
const setup = async (
  workspaceYaml: string | undefined,
  options: { readonly local?: string; readonly folders?: readonly string[] } = {},
): Promise<FixtureWorkspace> => {
  const files: Record<string, string> = { "main/metamodel/types.yaml": "types: {}\n" };
  if (workspaceYaml !== undefined) {
    files[`main/${WORKSPACE_FILE}`] = workspaceYaml;
  }
  if (options.local !== undefined) {
    files[`main/${LOCAL_FILE}`] = options.local;
  }
  for (const folder of options.folders ?? []) {
    files[`${folder}/README.md`] = "x\n";
  }
  const ws = await createFixtureWorkspace({ files });
  onTestFinished(() => ws.cleanup());
  return ws;
};

const yaml = (repositories: string, rest = "metamodel: { repository: main, path: metamodel }\n"): string =>
  `reqseq-workspace: 1\nname: W\nrepositories:\n${repositories}${rest}`;

afterEach(() => {
  vi.restoreAllMocks();
});

const MAIN = "  - { name: main, url: u, main: true }\n";

const failure = async (promise: Promise<unknown>): Promise<CommandError> => {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CommandError);
  return error as CommandError;
};

describe("loadWorkspaceLayout", () => {
  it("locates repositories by path, by the default ../<name> and the main one at the root", async () => {
    const ws = await setup(
      yaml(
        `${MAIN}  - { name: a, url: u, variant-independent: false }\n  - { name: b, url: u, path: ../elsewhere/b, variant-independent: true }\n`,
      ),
      {
        folders: ["a", "elsewhere/b"],
      },
    );
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.root).toBe(ws.path("main"));
    expect(layout.name).toBe("W");
    expect(layout.file.name).toBe("W");
    expect(layout.main).toBe("main");
    expect(layout.repositories).toEqual([
      {
        name: "main",
        url: "u",
        main: true,
        variantIndependent: false,
        path: ".",
        folder: ws.path("main"),
        available: true,
        excludes: [],
      },
      {
        name: "a",
        url: "u",
        main: false,
        variantIndependent: false,
        path: "../a",
        folder: ws.path("a"),
        available: true,
        excludes: [],
      },
      {
        name: "b",
        url: "u",
        main: false,
        variantIndependent: true,
        path: "../elsewhere/b",
        folder: ws.path("elsewhere/b"),
        available: true,
        excludes: [],
      },
    ]);
    expect(layout.metamodel).toEqual({
      repository: "main",
      path: "metamodel",
      folder: ws.path("main/metamodel"),
      exists: true,
    });
    expect(layout.problems).toEqual([]);
    // The marked repositories (SR-173), built once per layout.
    expect([...variantIndependentOf(layout)]).toEqual(["b"]);
    expect(variantIndependentOf(layout)).toBe(variantIndependentOf(layout));
  });

  it("refuses a mark variant-independent that is no boolean, and .reqseq/local.yaml cannot set it (SR-173)", async () => {
    const ws = await setup(yaml(`${MAIN}  - { name: a, url: u, variant-independent: "yes" }\n`), {
      folders: ["a"],
    });
    expect((await failure(loadWorkspaceLayout(ws.path("main")))).code).toBe("file.faulty");
    const local = await setup(yaml(`${MAIN}  - { name: a, url: u }\n`), { folders: ["a"] });
    await local.write(
      `main/${LOCAL_FILE}`,
      "reqseq-local: 1\nrepositories:\n  a: { path: ../a, variant-independent: true }\n",
    );
    const layout = await loadWorkspaceLayout(local.path("main"));
    expect(layout.repositories.map((r) => r.variantIndependent)).toEqual([false, false]);
    expect(layout.problems.map((p) => p.severity)).toEqual(["warning"]);
  });

  it("[SR-004/AK-hpgp] applies relative and absolute paths of .reqseq/local.yaml", async () => {
    const ws = await setup(
      yaml(`${MAIN}  - { name: a, url: u }\n  - { name: b, url: u, path: ../b }\n  - { name: c, url: u }\n`),
      {
        folders: ["checkouts/a", "c"],
      },
    );
    const absolute = ws.path("checkouts/b-abs");
    await ws.write("checkouts/b-abs/README.md", "x\n");
    await ws.write(
      `main/${LOCAL_FILE}`,
      `reqseq-local: 1\nrepositories:\n  a: { path: ../checkouts/a }\n  b: { path: ${JSON.stringify(absolute)} }\n`,
    );
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.repositories.map((r) => [r.name, r.path, r.folder, r.available])).toEqual([
      ["main", ".", ws.path("main"), true],
      ["a", "../checkouts/a", ws.path("checkouts/a"), true],
      ["b", absolute, absolute, true],
      ["c", "../c", ws.path("c"), true],
    ]);
    expect(layout.problems).toEqual([]);
  });

  it("accepts a local file without repositories", async () => {
    const ws = await setup(yaml(MAIN), { local: "reqseq-local: 1\n" });
    expect((await loadWorkspaceLayout(ws.path("main"))).problems).toEqual([]);
  });

  it("warns about a local override for a repository the workspace file does not name", async () => {
    const ws = await setup(yaml(MAIN), {
      local: "reqseq-local: 1\nrepositories:\n  ghost: { path: ../ghost }\n",
    });
    expect((await loadWorkspaceLayout(ws.path("main"))).problems).toEqual([
      {
        code: "workspace.invalid",
        severity: "warning",
        file: LOCAL_FILE,
        message: `Repository ghost is not in ${WORKSPACE_FILE}; its path is ignored`,
      },
    ]);
  });

  it("[SR-008/AK-pm64] ignores a local file of an unknown format number with a warning", async () => {
    const ws = await setup(yaml(`${MAIN}  - { name: a, url: u }\n`), {
      local: "reqseq-local: 2\nrepositories:\n  a: { path: ../elsewhere }\n",
      folders: ["a", "elsewhere"],
    });
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.repositories.find((r) => r.name === "a")?.path).toBe("../a");
    expect(layout.problems.map((p) => [p.code, p.severity, p.file])).toEqual([
      ["workspace.invalid", "warning", LOCAL_FILE],
    ]);
  });

  it("ignores a faulty local file with a warning", async () => {
    const ws = await setup(yaml(`${MAIN}  - { name: a, url: u }\n`), {
      local: "reqseq-local: 1\nrepositories:\n  a: [unclosed\n",
      folders: ["a"],
    });
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.repositories[1]?.path).toBe("../a");
    expect(layout.problems).toHaveLength(1);
    expect(layout.problems[0]).toMatchObject({
      code: "file.invalid-yaml",
      severity: "warning",
      file: LOCAL_FILE,
    });
    expect(layout.problems[0]?.message).toMatch(/; \.reqseq\/local\.yaml is ignored$/);
  });

  it("ignores a local file that does not match its schema, with a warning per violation", async () => {
    const ws = await setup(yaml(`${MAIN}  - { name: a, url: u }\n`), {
      local: "reqseq-local: 1\nrepositories:\n  a: { folder: ../x }\nextra: 1\n",
      folders: ["a"],
    });
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.repositories[1]?.path).toBe("../a");
    expect(layout.problems.map((p) => [p.code, p.severity, p.file])).toEqual([
      ["workspace.invalid", "warning", LOCAL_FILE],
      ["workspace.invalid", "warning", LOCAL_FILE],
      ["workspace.invalid", "warning", LOCAL_FILE],
    ]);
  });

  it("keeps YAML warnings of both files", async () => {
    const ws = await setup(`${yaml(MAIN)}ignore: [!unknown x]\n`, {
      local: "reqseq-local: 1\nrepositories: !other {}\n",
    });
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.problems.map((p) => [p.code, p.file])).toEqual([
      ["file.yaml-warning", WORKSPACE_FILE],
      ["file.yaml-warning", LOCAL_FILE],
    ]);
  });

  it("keeps the YAML warnings of a local file that does not match its schema", async () => {
    const ws = await setup(yaml(MAIN), { local: "reqseq-local: !other 2\n" });
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.problems.map((p) => [p.code, p.severity])).toEqual([
      ["file.yaml-warning", "warning"],
      ["workspace.invalid", "warning"],
    ]);
  });

  it("refuses a workspace file that names a repository twice", async () => {
    const ws = await setup(yaml(`${MAIN}  - { name: a, url: first }\n  - { name: a, url: second }\n`));
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.code).toBe("file.faulty");
    expect(error.details?.["problems"]).toEqual([
      {
        code: "workspace.invalid",
        severity: "error",
        file: WORKSPACE_FILE,
        message: `Invalid ${WORKSPACE_FILE}: repository a is listed twice`,
      },
    ]);
  });

  it("refuses a workspace file with several repositories marked main", async () => {
    const ws = await setup(yaml(`${MAIN}  - { name: a, url: u, main: true }\n`));
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.code).toBe("file.faulty");
    // Readable (#851): what counts, not the schema's words.
    expect(error.message).toContain(
      "Invalid reqseq-workspace.yaml: repositories must have at most 1 item with main: true",
    );
  });

  it("refuses a workspace file with several repositories and none marked main", async () => {
    const ws = await setup(yaml("  - { name: main, url: u }\n  - { name: a, url: u }\n"));
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.code).toBe("file.faulty");
    // The items the check tried and the `if` around it add nothing (#851).
    expect((error.details?.["problems"] as readonly { message: string }[]).map((p) => p.message)).toEqual([
      "Invalid reqseq-workspace.yaml: repositories must have at least 1 item with main: true",
    ]);
  });

  it("keeps the main repository at the root whatever path the files give it", async () => {
    const ws = await setup(yaml("  - { name: main, url: u, main: true, path: ./ }\n"));
    expect((await loadWorkspaceLayout(ws.path("main"))).problems).toEqual([]);

    const moved = await setup(yaml("  - { name: main, url: u, main: true, path: ../main-copy }\n"));
    const layout = await loadWorkspaceLayout(moved.path("main"));
    expect(layout.repositories[0]?.folder).toBe(moved.path("main"));
    expect(layout.problems).toEqual([
      {
        code: "workspace.invalid",
        severity: "warning",
        file: WORKSPACE_FILE,
        message: 'Repository main holds the workspace file; its path is always "."',
      },
    ]);

    const overridden = await setup(yaml(MAIN), {
      local: "reqseq-local: 1\nrepositories:\n  main: { path: ../x }\n",
    });
    expect((await loadWorkspaceLayout(overridden.path("main"))).problems).toEqual([
      {
        code: "workspace.invalid",
        severity: "warning",
        file: LOCAL_FILE,
        message: 'Repository main holds the workspace file; its path is always "."',
      },
    ]);
  });

  it("warns about \\ in a committed path and uses / instead", async () => {
    const ws = await setup(yaml(`${MAIN}  - { name: a, url: u, path: "..\\\\shared\\\\a" }\n`), {
      folders: ["shared/a"],
    });
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.repositories[1]).toMatchObject({
      path: "../shared/a",
      folder: ws.path("shared/a"),
      available: true,
    });
    expect(layout.problems).toEqual([
      {
        code: "workspace.invalid",
        severity: "warning",
        file: WORKSPACE_FILE,
        message: "Repository a: write its path with / instead of \\",
      },
    ]);
  });

  it("[SR-004/AK-w2fk] ignores an absolute path in the committed workspace file with a warning", async () => {
    const ws = await setup(undefined, { folders: ["a", "elsewhere"] });
    for (const absolute of [ws.path("elsewhere"), "/abs/a", "C:/abs/a"]) {
      await ws.write(
        `main/${WORKSPACE_FILE}`,
        yaml(`${MAIN}  - { name: a, url: u, path: ${JSON.stringify(absolute)} }\n`),
      );
      const layout = await loadWorkspaceLayout(ws.path("main"));
      expect(layout.repositories[1]).toMatchObject({ path: "../a", folder: ws.path("a") });
      expect(layout.problems.map((p) => p.message)).toContain(
        `Repository a: an absolute path is ignored here; put it in ${LOCAL_FILE}`,
      );
    }
  });

  it("[SR-004/AK-w2fk] ignores a committed path out of the folder of the main repository or through a link out of a repository (#294)", async () => {
    const ws = await setup(undefined, { folders: ["a", "outside/a", "clone"] });
    await fs.symlink(ws.path("outside"), ws.path("main/vendor"), "junction");
    await fs.symlink(ws.path("outside"), ws.path("clone/x"), "junction");
    await fs.symlink("loop", ws.path("main/loop"), "dir");
    const up = "../../elsewhere";
    const share = [...Array.from({ length: 64 }, () => ".."), "net", "host", "a"].join("/");
    const realpath = vi.spyOn(fs, "realpath");
    const stat = vi.spyOn(fs, "stat");
    for (const committed of [share, up, "vendor/a", "../main/vendor/a", "../clone/x/a", "loop/a"]) {
      await ws.write(`main/${WORKSPACE_FILE}`, yaml(`${MAIN}  - { name: a, url: u, path: ${committed} }\n`));
      const layout = await loadWorkspaceLayout(ws.path("main"));
      expect(layout.repositories[1], committed).toMatchObject({ path: "../a", folder: ws.path("a") });
      expect(layout.problems.map((p) => p.message)).toContain(
        `Repository a: its path leaves the folder that holds the main repository or passes a link out of a repository, as a path to a network share can; it is ignored here; put it in ${LOCAL_FILE}`,
      );
    }
    const asked = [...realpath.mock.calls, ...stat.mock.calls].map(([p]) => p as string);
    const net = path.join(path.parse(ws.path("main")).root, "net");
    expect(asked.filter((p) => p.startsWith(net) || p.startsWith(ws.path("outside")))).toEqual([]);
    // Folders next to the main repository, below them and in it stay allowed.
    await fs.mkdir(ws.path("main/inner"));
    for (const [committed, folder] of [
      ["../outside/a", "outside/a"],
      ["../clone", "clone"],
      ["inner", "main/inner"],
      ["../..foo", "..foo"],
    ] as const) {
      await ws.write(`main/${WORKSPACE_FILE}`, yaml(`${MAIN}  - { name: a, url: u, path: ${committed} }\n`));
      const layout = await loadWorkspaceLayout(ws.path("main"));
      expect(layout.repositories[1], committed).toMatchObject({ path: committed, folder: ws.path(folder) });
    }
    // The local file may name any folder, as it belongs to the user's machine.
    await ws.write(`main/${LOCAL_FILE}`, "reqseq-local: 1\nrepositories:\n  a: { path: vendor/a }\n");
    const local = await loadWorkspaceLayout(ws.path("main"));
    expect(local.repositories[1]).toMatchObject({ path: "vendor/a", available: true });
  });

  it("takes from a main repository directly below a file system root only a folder next to it or a path into it (#294)", async () => {
    const lstat = vi.spyOn(fs, "lstat");
    const root = path.join(path.parse(process.cwd()).root, "reqseq-main");
    expect(await committedStays(root, "../net/host")).toBe(false);
    expect(await committedStays(root, "..")).toBe(false);
    expect(await committedStays(root, "../net")).toBe(true);
    expect(lstat).not.toHaveBeenCalled();
    expect(await committedStays(root, "inner/x")).toBe(true);
  });

  it("does not expand ~ in paths", async () => {
    const ws = await setup(yaml(`${MAIN}  - { name: a, url: u, path: ~/a }\n`));
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.repositories[1]).toMatchObject({
      path: "~/a",
      folder: path.join(ws.path("main"), "~", "a"),
      available: false,
    });
  });

  it("leaves out a repository that lies in the same folder as another one", async () => {
    const ws = await setup(
      yaml(
        `  - { name: a, url: u, path: ../shared }\n${MAIN}  - { name: b, url: u, path: ../shared/ }\n  - { name: c, url: u, path: . }\n`,
      ),
      { folders: ["shared"] },
    );
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.repositories.map((r) => r.name)).toEqual(["a", "main"]);
    expect(layout.problems).toEqual([
      {
        code: "workspace.invalid",
        severity: "error",
        file: WORKSPACE_FILE,
        message: "Repository b lies in the same folder as a; it is left out",
      },
      {
        code: "workspace.invalid",
        severity: "error",
        file: WORKSPACE_FILE,
        message: "Repository c lies in the same folder as main; it is left out",
      },
    ]);
  });

  it("tells each repository which nested repositories to skip", async () => {
    const ws = await setup(
      yaml(
        `${MAIN}  - { name: sub, url: u, path: modules/sub }\n  - { name: deep, url: u, path: modules/sub/deep }\n  - { name: gone, url: u, path: modules/gone }\n  - { name: side, url: u }\n`,
      ),
      { folders: ["main/modules/sub/deep", "side"] },
    );
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.repositories.map((r) => [r.name, r.excludes])).toEqual([
      ["main", [ws.path("main/modules/sub"), ws.path("main/modules/sub/deep")]],
      ["sub", [ws.path("main/modules/sub/deep")]],
      ["deep", []],
      ["gone", []],
      ["side", []],
    ]);
  });

  it("reports locations that name a repository not in the list", async () => {
    const ws = await setup(
      yaml(
        MAIN,
        "metamodel: { repository: nope, path: m }\nevidence:\n  - { repository: main, path: e }\n  - { repository: other, path: e }\nbaselines: { repository: b, path: x }\nfilters: { repository: f, path: x }\nmappings: { repository: main, path: x }\n",
      ),
    );
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.metamodel).toEqual({ repository: "nope", path: "m", folder: undefined, exists: false });
    expect(layout.problems.map((p) => [p.code, p.severity, p.message])).toEqual([
      ["workspace.invalid", "error", "evidence names repository other, which is not in repositories"],
      ["workspace.invalid", "error", "baselines names repository b, which is not in repositories"],
      ["workspace.invalid", "error", "filters names repository f, which is not in repositories"],
      ["metamodel.invalid", "error", "Metamodel repository nope is not in repositories"],
    ]);
  });

  it("warns once per folder ReqSeq writes into that meets Git, also a default one through a link, and workspace.check shows it", async () => {
    const ws = await setup(
      yaml(
        MAIN,
        "metamodel: { repository: main, path: metamodel }\n" +
          "evidence:\n  - { repository: main, path: .git/evidence }\n" +
          "baselines: { repository: main, path: .git./baselines }\n" +
          "mappings: { repository: main, path: GIT~1/reqif }\n",
      ),
      { folders: ["main/.git/x"] },
    );
    // The default filters folder is a link into .git.
    await fs.symlink(ws.path("main/.git/x"), ws.path("main/filters"), "junction");
    const warning = (setting: string, at: string, place: string): readonly string[] => [
      "workspace.invalid",
      "warning",
      `${setting}: ${at} in repository main: ${place} is .git or a name Windows or macOS take for it, or a link into such a folder (git-folder); ReqSeq never writes to Git, so it saves nothing there`,
    ];
    const expected = [
      warning("evidence", ".git/evidence", ".git"),
      warning("baselines", ".git./baselines", ".git."),
      warning("filters", "filters", "filters"),
      warning("mappings", "GIT~1/reqif", "GIT~1"),
    ];
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.problems.map((p) => [p.code, p.severity, p.message])).toEqual(expected);
    const workspace = new Workspace(ws.path("main"));
    onTestFinished(() => workspace.close());
    const checked = (await invoke("workspace.check", {}, { workspace })) as { problems: readonly Problem[] };
    expect(
      checked.problems
        .filter((p) => p.message.includes("git-folder"))
        .map((p) => [p.code, p.severity, p.message]),
    ).toEqual(expected);
  });

  it("warns about a folder of a repository of its own, but not about a repository below .git, a name that only starts with .git, a loop or a link out of the repository", async () => {
    const ws = await createFixtureWorkspace({
      files: {
        [`outer/.git/wt/main/${WORKSPACE_FILE}`]: yaml(
          MAIN,
          "metamodel: { repository: main, path: metamodel }\nfilters: { repository: main, path: gitfilters/.gitkeep }\n" +
            "baselines: { repository: main, path: own/baselines }\n" +
            "mappings: { repository: main, path: loop/reqif }\n" +
            "evidence:\n  - { repository: main, path: away/evidence }\n",
        ),
        "outer/.git/wt/main/metamodel/types.yaml": "types: {}\n",
        "outer/.git/wt/main/own/.git": "gitdir: elsewhere\n",
      },
    });
    onTestFinished(() => ws.cleanup());
    // A loop of links is not judged, and a link out of the repository is not followed (#294).
    await fs.symlink("loop", ws.path("outer/.git/wt/main/loop"), "dir");
    await fs.symlink(ws.path("outer/.git"), ws.path("outer/.git/wt/main/away"), "junction");
    const layout = await loadWorkspaceLayout(ws.path("outer/.git/wt/main"));
    expect(layout.problems.map((p) => p.message)).toEqual([
      "baselines: own/baselines in repository main: own holds a .git entry, so it is a repository of its own (git-entry); ReqSeq never writes to Git, so it saves nothing there",
    ]);
  });

  it("reports a missing metamodel folder in an available repository", async () => {
    const ws = await setup(yaml(MAIN, "metamodel: { repository: main, path: model }\n"));
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(layout.metamodel).toEqual({
      repository: "main",
      path: "model",
      folder: path.join(ws.path("main"), "model"),
      exists: false,
    });
    expect(layout.problems).toEqual([
      {
        code: "metamodel.invalid",
        severity: "error",
        file: WORKSPACE_FILE,
        message: "Metamodel folder model is missing in repository main",
      },
    ]);
  });

  it("gives an existing metamodel folder as its real path, links resolved and the name as stored, and refuses a link that leads out of the repository (ThomasBirkmaier/ReqSeq-archive#231, #294)", async () => {
    const ws = await setup(yaml(MAIN, "metamodel: { repository: main, path: METAMODEL }\n"));
    // Where the file system ignores letter case (APFS, NTFS), the folder typed in another case is
    // the stored one, spelled as stored; elsewhere it is missing.
    const typed = (await loadWorkspaceLayout(ws.path("main"))).metamodel;
    const sameCase = await fs.stat(ws.path("main/METAMODEL")).then(
      () => true,
      () => false,
    );
    expect(typed).toEqual({
      repository: "main",
      path: "METAMODEL",
      folder: ws.path(sameCase ? "main/metamodel" : "main/METAMODEL"),
      exists: sameCase,
    });
    await fs.symlink(ws.path("main/metamodel"), ws.path("main/linked"), "junction");
    await ws.write(`main/${WORKSPACE_FILE}`, yaml(MAIN, "metamodel: { repository: main, path: linked }\n"));
    expect((await loadWorkspaceLayout(ws.path("main"))).metamodel.folder).toBe(ws.path("main/metamodel"));
    await ws.write("shared/model/types.yaml", "types: {}\n");
    await fs.symlink(ws.path("shared/model"), ws.path("main/outside"), "junction");
    await ws.write(`main/${WORKSPACE_FILE}`, yaml(MAIN, "metamodel: { repository: main, path: outside }\n"));
    const realpath = vi.spyOn(fs, "realpath");
    const outside = await loadWorkspaceLayout(ws.path("main"));
    expect(outside.metamodel).toEqual({
      repository: "main",
      path: "outside",
      folder: undefined,
      exists: false,
    });
    expect(outside.problems).toContainEqual({
      code: "metamodel.invalid",
      severity: "error",
      file: WORKSPACE_FILE,
      message:
        "Metamodel folder outside is linked outside repository main; ReqSeq does not follow links out of a repository",
    });
    expect(realpath.mock.calls.filter(([p]) => String(p).startsWith(ws.path("main/outside")))).toEqual([]);
    // A folder the walk cannot look at counts as missing, as before.
    await ws.write(
      `main/${WORKSPACE_FILE}`,
      yaml(MAIN, "metamodel: { repository: main, path: metamodel }\n"),
    );
    const lstat = fs.lstat.bind(fs);
    vi.spyOn(fs, "lstat").mockImplementation(((p: string, ...rest: never[]) =>
      p === ws.path("main/metamodel")
        ? Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" }))
        : lstat(p, ...rest)) as typeof fs.lstat);
    expect((await loadWorkspaceLayout(ws.path("main"))).metamodel.exists).toBe(false);
  });

  it("[SR-226/AK-mjh8] fails with workspace.not-found when there is no workspace file, naming the creation of one in that folder as the next step", async () => {
    const ws = await setup(undefined);
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.toJSON()).toEqual({
      code: "workspace.not-found",
      message: `No ${WORKSPACE_FILE} in the workspace folder`,
      details: {
        file: WORKSPACE_FILE,
        next: [{ command: "workspace.init", input: { path: path.resolve(ws.path("main")) }, open: ["name"] }],
      },
    });
  });

  it("names the workspaces one level below in workspace.not-found (#640)", async () => {
    const ws = await setup(undefined);
    const folder = ws.path("main");
    for (const name of ["spec", "a", "b", "c"]) {
      await fs.mkdir(path.join(folder, name), { recursive: true });
      await fs.writeFile(path.join(folder, name, WORKSPACE_FILE), "");
    }
    await fs.mkdir(path.join(folder, "empty"), { recursive: true });
    await fs.writeFile(path.join(folder, "a-file"), "");
    const error = await failure(loadWorkspaceLayout(folder));
    expect(error.toJSON()).toEqual({
      code: "workspace.not-found",
      message: `No ${WORKSPACE_FILE} in the workspace folder; one level below lies a/${WORKSPACE_FILE}, b/${WORKSPACE_FILE}, c/${WORKSPACE_FILE} and 1 more: open that folder as the workspace`,
      details: { file: WORKSPACE_FILE, below: ["a", "b", "c", "spec"] },
    });
  });

  it("[SR-226/AK-mjh8] names creating a workspace as the next step when only reqseq-practices one level below holds a workspace file", async () => {
    const ws = await setup(undefined);
    await fs.mkdir(ws.path("main/reqseq-practices"), { recursive: true });
    await fs.writeFile(ws.path(`main/reqseq-practices/${WORKSPACE_FILE}`), "");
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.toJSON()).toEqual({
      code: "workspace.not-found",
      message: `No ${WORKSPACE_FILE} in the workspace folder`,
      details: {
        file: WORKSPACE_FILE,
        next: [{ command: "workspace.init", input: { path: path.resolve(ws.path("main")) }, open: ["name"] }],
      },
    });
  });

  it("[SR-226/AK-c8pp] names the workspaces one level below without reqseq-practices", async () => {
    const ws = await setup(undefined);
    for (const name of ["spec", "reqseq-practices"]) {
      await fs.mkdir(ws.path(`main/${name}`), { recursive: true });
      await fs.writeFile(ws.path(`main/${name}/${WORKSPACE_FILE}`), "");
    }
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.toJSON()).toEqual({
      code: "workspace.not-found",
      message: `No ${WORKSPACE_FILE} in the workspace folder; one level below lies spec/${WORKSPACE_FILE}: open that folder as the workspace`,
      details: { file: WORKSPACE_FILE, below: ["spec"] },
    });
  });

  it("fails with workspace.not-found when the folder does not exist, naming init only where it can create the folder", async () => {
    const ws = await setup(undefined);
    const error = await failure(loadWorkspaceLayout(ws.path("nowhere")));
    expect(error.code).toBe("workspace.not-found");
    // init creates only a missing last folder (#637).
    expect(error.details?.["next"]).toEqual([
      { command: "workspace.init", input: { path: path.resolve(ws.path("nowhere")) }, open: ["name"] },
    ]);
    const deeper = await failure(loadWorkspaceLayout(ws.path("nowhere/deeper")));
    expect(deeper.details).toEqual({ file: WORKSPACE_FILE });
    await fs.writeFile(ws.path("a-file"), "");
    const file = await failure(loadWorkspaceLayout(ws.path("a-file")));
    expect(file.details).toEqual({ file: WORKSPACE_FILE });
  });

  it("fails with file.faulty for a workspace file with invalid YAML", async () => {
    const ws = await setup("reqseq-workspace: 1\nname: [unclosed\n");
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.code).toBe("file.faulty");
    expect(error.details?.["problems"]).toEqual([
      expect.objectContaining({ code: "file.invalid-yaml", file: WORKSPACE_FILE }),
    ]);
    expect(error.message).toMatch(/^reqseq-workspace\.yaml is faulty: Invalid YAML at line/);
  });

  it("[SR-008/AK-pm64] fails with file.faulty for a workspace file that does not match its schema, also one of an unknown format number", async () => {
    const ws = await setup("reqseq-workspace: 2\nname: W\nrepositories: []\n");
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.code).toBe("file.faulty");
    const problems = error.details?.["problems"] as readonly {
      code: string;
      severity: string;
      file: string;
    }[];
    expect(problems.length).toBeGreaterThanOrEqual(3);
    expect(new Set(problems.map((p) => `${p.code} ${p.severity} ${p.file}`))).toEqual(
      new Set([`workspace.invalid error ${WORKSPACE_FILE}`]),
    );
    expect(error.message).toContain("Invalid reqseq-workspace.yaml: reqseq-workspace 2 is not 1");
  });

  it("[SR-255/AK-q6f0] checks reqseq-version with the pattern the code uses", () => {
    const schema = contractsBundle.schemas.find(
      (s) => s["$id"] === "https://reqseq.dev/schemas/workspace.schema.json",
    );
    const properties = schema?.["properties"] as Record<string, { $ref?: string }> | undefined;
    const defs = schema?.["$defs"] as Record<string, { pattern?: string }> | undefined;
    expect(properties?.["reqseq-version"]?.$ref).toBe("#/$defs/pinnedVersion");
    expect(defs?.["pinnedVersion"]?.pattern).toBe(PINNED_VERSION_PATTERN.source);
  });

  it("[SR-255/AK-q6f0] reads a pinned ReqSeq version of the form x.y.z, quoted or not", async () => {
    for (const value of ["0.0.0", "1.15.3", "99999.99999.99999", '"2.0.1"']) {
      const ws = await setup(
        yaml(MAIN, `metamodel: { repository: main, path: metamodel }\nreqseq-version: ${value}\n`),
      );
      const layout = await loadWorkspaceLayout(ws.path("main"));
      expect(layout.file["reqseq-version"]).toBe(value.replaceAll('"', ""));
    }
  });

  it("[SR-255/AK-q6f0] [SR-004/AK-gm6w] fails with file.faulty for reqseq-version without a value, empty or not text of the form x.y.z", async () => {
    for (const value of [
      "",
      '""',
      "~",
      "1.2",
      "1",
      "01.2.3",
      "1.02.3",
      "100000.0.0",
      "1.2.3.4",
      "v1.2.3",
      '"1.2.3 "',
      "[1.2.3]",
      "1.2.3-rc.1",
    ]) {
      const ws = await setup(
        yaml(MAIN, `metamodel: { repository: main, path: metamodel }\nreqseq-version: ${value}\n`),
      );
      const error = await failure(loadWorkspaceLayout(ws.path("main")));
      expect(error.code, value).toBe("file.faulty");
      expect(error.message, value).toContain("reqseq-version");
      expect(error.details?.["pinnedVersion"], value).toBeUndefined();
    }
  });

  it("[SR-255/AK-fg1s] [SR-008/AK-pm64] names the pinned ReqSeq version of a faulty workspace file, its release page and to install it", async () => {
    const ws = await setup("reqseq-workspace: 2\nname: W\nreqseq-version: 0.1.0\nrepositories: []\n");
    const error = await failure(loadWorkspaceLayout(ws.path("main")));
    expect(error.code).toBe("file.faulty");
    expect(error.message).toMatch(
      /^reqseq-workspace\.yaml is faulty: Invalid reqseq-workspace\.yaml: .*; its pinned ReqSeq version is 0\.1\.0: install that ReqSeq version \(release page: https:\/\/github\.com\/ThomasBirkmaier\/ReqSeq\/releases\/tag\/v0\.1\.0\)$/,
    );
    expect(error.details?.["pinnedVersion"]).toBe("0.1.0");
  });

  it("[SR-255/AK-fg1s] keeps the message of a faulty workspace file in every other case", async () => {
    for (const text of [
      // The running ReqSeq version.
      `reqseq-workspace: 2\nname: W\nreqseq-version: ${PRODUCT_VERSION}\n`,
      // Not of the form x.y.z.
      "reqseq-workspace: 2\nname: W\nreqseq-version: 0.1\n",
      "reqseq-workspace: 2\nname: W\nreqseq-version: { v: 0.1.0 }\n",
      // Not valid YAML: a key given twice, an unclosed bracket.
      "reqseq-workspace: 2\nreqseq-version: 0.1.0\nreqseq-version: 0.1.0\n",
      "reqseq-workspace: 2\nreqseq-version: 0.1.0\nname: [\n",
      // No mapping at the top level.
      "- reqseq-version: 0.1.0\n",
      "0.1.0\n",
    ]) {
      const ws = await setup(text);
      const error = await failure(loadWorkspaceLayout(ws.path("main")));
      expect(error.code, text).toBe("file.faulty");
      expect(error.message, text).not.toContain("pinned ReqSeq version");
      expect(error.details?.["pinnedVersion"], text).toBeUndefined();
    }
  });
});

describe("locate and settingLocation", () => {
  it("resolve locations of the workspace file and the defaults in the main repository", async () => {
    const ws = await setup(
      yaml(
        `${MAIN}  - { name: a, url: u }\n  - { name: gone, url: u }\n`,
        "metamodel: { repository: main, path: metamodel }\nbaselines: { repository: a, path: snapshots }\n",
      ),
      { folders: ["a"] },
    );
    const layout = await loadWorkspaceLayout(ws.path("main"));
    expect(locate(layout, { repository: "a", path: "x/y" })).toEqual({
      repository: layout.repositories[1],
      folder: path.join(ws.path("a"), "x", "y"),
    });
    expect(locate(layout, { repository: "gone", path: "x" })).toEqual({
      repository: layout.repositories[2],
      folder: undefined,
    });
    expect(locate(layout, { repository: "nope", path: "x" })).toEqual({
      repository: undefined,
      folder: undefined,
    });
    expect(settingLocation(layout, "baselines")).toEqual({ repository: "a", path: "snapshots" });
    expect(settingLocation(layout, "filters")).toEqual({ repository: "main", path: "filters" });
    expect(settingLocation(layout, "mappings")).toEqual({ repository: "main", path: "reqif" });
  });
});

describe("workspaceLayoutState", () => {
  it("reads the layout once per workspace and again after a reset", async () => {
    const ws = await setup(yaml(MAIN));
    const workspace = new Workspace(ws.path("main"));
    onTestFinished(() => workspace.close());
    const first = await workspace.get(workspaceLayoutState);
    expect(await workspace.get(workspaceLayoutState)).toBe(first);
    await ws.write(`main/${WORKSPACE_FILE}`, yaml(MAIN).replace("name: W", "name: Renamed"));
    expect((await workspace.get(workspaceLayoutState)).name).toBe("W");
    await workspace.reset(workspaceLayoutState);
    expect((await workspace.get(workspaceLayoutState)).name).toBe("Renamed");
  });

  it("does not keep a failed read", async () => {
    const ws = await setup(undefined);
    const workspace = new Workspace(ws.path("main"));
    onTestFinished(() => workspace.close());
    await expect(workspace.get(workspaceLayoutState)).rejects.toMatchObject({ code: "workspace.not-found" });
    await ws.write(`main/${WORKSPACE_FILE}`, yaml(MAIN));
    expect((await workspace.get(workspaceLayoutState)).name).toBe("W");
  });
});
