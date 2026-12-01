// workspace.pinVersion (SR-255 AK4) on the fixture SR-004/one-repository: the running ReqSeq version as the pinned
// ReqSeq version in the workspace file, line by line, and every refusal writing nothing.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommandOutput, InvokedOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import type * as Files from "../../files/index.js";
import { PRODUCT_VERSION } from "../../product.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { WORKSPACE_FILE } from "../../workspace/index.js";

type Pinned = InvokedOutput<"workspace.pinVersion">;

// Runs once right after the next read of the workspace file, for the change of another process (SR-166 AK3).
const hooks = vi.hoisted(() => ({ afterRead: undefined as (() => Promise<void>) | undefined }));
vi.mock("../../files/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof Files>();
  return {
    ...actual,
    readYamlFile: async (...args: Parameters<typeof actual.readYamlFile>) => {
      const read = await actual.readYamlFile(...args);
      const after = args[1] === "reqseq-workspace.yaml" ? hooks.afterRead : undefined;
      if (after !== undefined) {
        hooks.afterRead = undefined;
        await after();
      }
      return read;
    },
  };
});

const FILE = [
  "reqseq-workspace: 1 # format",
  "name: Weather station",
  "repositories:",
  '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }',
  "metamodel: { repository: system, path: metamodel }",
  "",
].join("\n");

/** A workspace of the fixture with `file` as its workspace file and more files; the file read back. */
const open = async (
  file: string,
  files: Readonly<Record<string, string>> = {},
): Promise<{
  readonly workspace: Workspace;
  readonly read: () => Promise<string>;
  readonly where: string;
}> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-004/one-repository",
    files: { [WORKSPACE_FILE]: file, ...files },
    git: true,
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  const where = fixture.path(WORKSPACE_FILE);
  return { workspace, where, read: () => fs.readFile(where, "utf8") };
};

const pin = async (workspace: Workspace): Promise<Pinned> =>
  (await invoke("workspace.pinVersion", {}, { workspace, access: "mcp" })) as Pinned;

const failure = async (workspace: Workspace): Promise<CommandError> => {
  const error: unknown = await pin(workspace).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(CommandError);
  return error as CommandError;
};

const V = PRODUCT_VERSION;

/** Every file below `.git` of `root` with its content, to show that nothing there changed (D-036). */
const gitFiles = async (root: string): Promise<Record<string, string>> => {
  const folder = path.join(root, ".git");
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [path.relative(folder, file), await fs.readFile(file, "base64")] as const),
    ),
  );
};

describe("workspace.pinVersion (SR-255 AK4)", () => {
  it("[SR-255/AK-k0qq] appends the running ReqSeq version as the new last line, keeps every other line, writes nothing in Git and names the file", async () => {
    const { workspace, read } = await open(FILE.replaceAll("\n", "\r\n").replace(/\r\n$/, ""));
    const git = await gitFiles(workspace.root);
    expect(await pin(workspace)).toEqual({
      answer: `Pinned ReqSeq version ${V} in reqseq-workspace.yaml.`,
      file: "reqseq-workspace.yaml",
      pinnedVersion: V,
      previous: null,
      written: true,
    });
    expect(await read()).toBe(`${FILE.replaceAll("\n", "\r\n")}reqseq-version: ${V}\r\n`);
    expect(await gitFiles(workspace.root)).toEqual(git);
    // The next command of the process reads the new pinned ReqSeq version.
    const info = (await invoke("tool.info", {}, { workspace })) as CommandOutput<"tool.info">;
    expect(info.workspace.pinnedVersion).toBe(V);
  });

  it("[SR-255/AK-k0qq] replaces the line of the key, also with an older ReqSeq version, and loses only its comment", async () => {
    const { workspace, read } = await open(FILE.replace("name:", "reqseq-version: 99999.0.0 # newer\nname:"));
    const pinned = await pin(workspace);
    expect([pinned.answer, pinned.previous]).toEqual([
      `Pinned ReqSeq version ${V} in reqseq-workspace.yaml; it pinned 99999.0.0 before.`,
      "99999.0.0",
    ]);
    expect(await read()).toBe(FILE.replace("name:", `reqseq-version: ${V}\nname:`));
  });

  it("[SR-255/AK-k0qq] writes nothing and succeeds when the running ReqSeq version is pinned already", async () => {
    const file = `${FILE}reqseq-version: ${V} # pinned\n`;
    const { workspace, read, where } = await open(file);
    const before = await fs.stat(where);
    expect(await pin(workspace)).toEqual({
      answer: `reqseq-workspace.yaml already pins ReqSeq version ${V}; nothing written.`,
      file: "reqseq-workspace.yaml",
      pinnedVersion: V,
      previous: V,
      written: false,
    });
    expect([await read(), (await fs.stat(where)).mtimeMs]).toEqual([file, before.mtimeMs]);
  });

  it("[SR-255/AK-k0qq] refuses with file and line a value on a following line, a file in braces and an anchor, and writes nothing", async () => {
    for (const [file, line] of [
      [FILE.replace("name:", "reqseq-version:\n  0.1.0\nname:"), 2],
      [
        `{ reqseq-workspace: 1, name: W,\n  repositories: [{ name: system, url: "", main: true }],\n  metamodel: { repository: system, path: metamodel } }\n`,
        1,
      ],
      [FILE.replace("name: Weather station", "name: &n Weather station\nreqseq-version: &v 0.1.0"), 3],
      // A line after the document-end marker would start a second document (#2621).
      [`${FILE}... # end\n`, 6],
    ] as const) {
      const { workspace, read } = await open(file);
      const refused = await failure(workspace);
      expect([refused.code, refused.details, refused.message]).toEqual([
        "file.faulty",
        { file: "reqseq-workspace.yaml", line },
        expect.stringMatching(
          new RegExp(
            `^Not written: reqseq-workspace\\.yaml line ${String(line)}: .+; "Pin ReqSeq version" changes no file$`,
          ),
        ),
      ]);
      expect(await read()).toBe(file);
    }
  });

  it("[SR-255/AK-k0qq] refuses a faulty workspace file, a refused write command, a read-only file and a file another process changed, and writes nothing", async () => {
    const faulty = await open(FILE.replace("name: Weather station", "name: W\nreqseq-version: 1.0"));
    expect((await failure(faulty.workspace)).code).toBe("file.faulty");
    expect(await faulty.read()).toContain("reqseq-version: 1.0\n");

    const readOnly = await open(FILE, { "metamodel/standard-model.yaml": "reqseq-metamodel: 1\ntypes: [\n" });
    const refused = await failure(readOnly.workspace);
    expect([refused.code, refused.details?.["command"]]).toEqual([
      "workspace.read-only",
      "workspace.pinVersion",
    ]);
    expect(await readOnly.read()).toBe(FILE);

    const locked = await open(FILE);
    await fs.chmod(locked.where, 0o444);
    onTestFinished(() => fs.chmod(locked.where, 0o644));
    expect((await failure(locked.workspace)).code).toBe("file.read-only");
    expect(await locked.read()).toBe(FILE);

    const changed = await open(FILE);
    // The layout is read first, so the hook meets the read of the command.
    await invoke("tool.info", {}, { workspace: changed.workspace });
    const other = `${FILE}# another process\n`;
    hooks.afterRead = () => fs.writeFile(changed.where, other);
    expect((await failure(changed.workspace)).code).toBe("file.changed-on-disk");
    expect(await changed.read()).toBe(other);

    const removed = await open(FILE);
    await invoke("tool.info", {}, { workspace: removed.workspace });
    await fs.rm(removed.where);
    const gone = await failure(removed.workspace);
    expect([gone.code, gone.details]).toEqual(["file.changed-on-disk", { file: "reqseq-workspace.yaml" }]);
    await expect(fs.stat(removed.where)).rejects.toThrow();
  });

  it("[SR-255/AK-k0qq] checks a refusal of write commands and a faulty file before the pin, and the pin before the line shape (#2621)", async () => {
    const pinnedFile = `${FILE}reqseq-version: ${V}\n`;
    // Write commands refused: refused although the file pins the running ReqSeq version.
    const readOnly = await open(pinnedFile, {
      "metamodel/standard-model.yaml": "reqseq-metamodel: 1\ntypes: [\n",
    });
    expect((await failure(readOnly.workspace)).code).toBe("workspace.read-only");
    expect(await readOnly.read()).toBe(pinnedFile);

    // A faulty workspace file that carries the running ReqSeq version: refused.
    const faultyFile = `${pinnedFile}unknown: 1\n`;
    const faulty = await open(faultyFile);
    expect((await failure(faulty.workspace)).code).toBe("file.faulty");
    expect(await faulty.read()).toBe(faultyFile);

    // A file in braces that pins the running ReqSeq version already: success, nothing written.
    const braces = `{ reqseq-workspace: 1, name: W, reqseq-version: ${V},\n  repositories: [{ name: system, url: "", main: true }],\n  metamodel: { repository: system, path: metamodel } }\n`;
    const flow = await open(braces);
    const before = await fs.stat(flow.where);
    expect((await pin(flow.workspace)).written).toBe(false);
    expect([await flow.read(), (await fs.stat(flow.where)).mtimeMs]).toEqual([braces, before.mtimeMs]);
  });

  it("[SR-255/AK-k0qq] refuses a file without the key that ends with `...`, a blank line and a comment, with the line of the marker", async () => {
    const file = `${FILE}... # end\n\n# after\n`;
    const { workspace, read } = await open(file);
    const refused = await failure(workspace);
    expect([refused.code, refused.details]).toEqual([
      "file.faulty",
      { file: "reqseq-workspace.yaml", line: 6 },
    ]);
    expect(file.split("\n")[5]).toBe("... # end");
    expect(await read()).toBe(file);
  });

  it("[SR-255/AK-k0qq] gives a replaced line the line ending of the first line", async () => {
    const file = FILE.replace("# format\n", "# format\r\n").replace("name:", "reqseq-version: 0.1.0\nname:");
    const { workspace, read } = await open(file);
    expect((await pin(workspace)).written).toBe(true);
    expect(await read()).toBe(file.replace("reqseq-version: 0.1.0\n", `reqseq-version: ${V}\r\n`));
  });

  it("[SR-255/AK-k0qq] runs two calls at once in one process as one after the other (SR-166)", async () => {
    const { workspace, read } = await open(FILE);
    const both = await Promise.all([pin(workspace), pin(workspace)]);
    expect(both.map((out) => out.written).sort()).toEqual([false, true]);
    expect(await read()).toBe(`${FILE}reqseq-version: ${V}\n`);
  });
});
