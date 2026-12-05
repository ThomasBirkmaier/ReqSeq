// workspace.init with `mcpJson` (SR-227 AK8, SR-014 AK1): `.mcp.json` with the entry of AK7 for this system, only
// on request and only where nothing is; the cases without a file, each a warning with the entries; the note on the
// PATH. The entry itself is agent-setup.test.ts; the same output in every access is the cross-access scenario.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { InvokedOutput, LocalPaths } from "../../../catalog.js";
import { CommandError } from "../../../catalog.js";
import { mcpJsonOf } from "../../../agent-setup.js";
import { setInstallation } from "../../../installation.js";
import { invoke } from "../../../runtime/invoke.js";
import type { AccessName } from "../../../model/activity.js";
import { Workspace } from "../../../runtime/workspace.js";
import { OPEN_LOCAL_PATHS } from "../../../workspace/local-paths.js";
import type { McpJsonSystem } from "./mcp-json.js";
import { launcherOnPath, writeMcpJson } from "./mcp-json.js";

type Output = InvokedOutput<"workspace.init">;

const THIS = process.platform === "win32" ? "windows" : "macos-linux";
const OTHER = process.platform === "win32" ? "macos-linux" : "windows";

const folder = async (files: Record<string, string> = {}): Promise<FixtureWorkspace> => {
  const ws = await createFixtureWorkspace({ files });
  onTestFinished(() => ws.cleanup());
  return ws;
};

/** A `.git` folder that `workTreeOf` takes for a repository, without running git. */
const gitRoot = async (ws: FixtureWorkspace): Promise<void> => {
  await fs.mkdir(ws.path(".git/objects"), { recursive: true });
  await fs.mkdir(ws.path(".git/refs"), { recursive: true });
  await fs.writeFile(ws.path(".git/HEAD"), "ref: refs/heads/main\n");
};

const open = (root: string): Workspace => {
  const workspace = new Workspace(root);
  onTestFinished(() => workspace.close());
  return workspace;
};

const init = async (root: string, input: Record<string, unknown>, access?: AccessName): Promise<Output> =>
  (await invoke(
    "workspace.init",
    { skill: false, ...input },
    { workspace: open(root), ...(access === undefined ? {} : { access }) },
  )) as Output;

/** A command line entry, `<top>/cli/dist/bin.js`, as the installation of this process. */
const installation = async (top?: string): Promise<string> => {
  const base = top ?? (await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-mcp-json-"))));
  onTestFinished(() => fs.rm(base, { recursive: true, force: true }));
  const entry = path.join(base, "cli", "dist", "bin.js");
  await fs.mkdir(path.dirname(entry), { recursive: true });
  await fs.writeFile(entry, "");
  setInstallation({ runtime: process.execPath, entry });
  return entry;
};

/** The entries of AK7 for a workspace at `workspace` relative to the folder of the file. */
const entriesFor = (workspace: string): ReturnType<typeof mcpJsonOf>["entries"] =>
  mcpJsonOf({ repository: { folder: "/unused", workspace } }).entries;

const textFor = (workspace: string, systems: string): string =>
  entriesFor(workspace).find((entry) => entry.systems === systems)?.text ?? "";

afterEach(() => {
  setInstallation(undefined);
  vi.unstubAllEnvs();
});

describe("workspace.init with mcpJson", () => {
  it("[SR-227/AK-c8jg] [SR-014/AK-yh7s] writes no .mcp.json without the option", async () => {
    const ws = await folder();
    const out = await init(ws.root, { path: ws.root, name: "W" });
    expect(out.files).not.toContain(".mcp.json");
    expect(out.mcpJson).toBeUndefined();
    await expect(fs.lstat(ws.path(".mcp.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("[SR-227/AK-c8jg] [SR-014/AK-yh7s] writes the entry for this system in the Git root, lists it, names the others and that the PATH has no reqseq", async () => {
    const ws = await folder();
    await gitRoot(ws);
    const entry = await installation();
    const empty = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-path-"));
    onTestFinished(() => fs.rm(empty, { recursive: true, force: true }));
    vi.stubEnv("PATH", empty);
    const out = await init(ws.root, { path: "spec", name: "W", mcpJson: true });
    expect(await fs.readFile(ws.path(".mcp.json"), "utf8")).toBe(`${textFor("spec", THIS)}\n`);
    expect(out.files.at(-1)).toBe("../.mcp.json");
    expect(out.problems).toEqual([]);
    expect(out.answer).toBe(
      `Created workspace W; wrote ../.mcp.json for ${THIS === "windows" ? "Windows" : "macOS and Linux"}; 5 files written.`,
    );
    expect(out.mcpJson).toMatchObject({
      path: "../.mcp.json",
      written: THIS,
      entries: entriesFor("spec").filter((one) => one.systems === OTHER),
    });
    const shell = process.platform === "win32" ? "PowerShell" : "a terminal";
    const launcher = process.platform === "win32" ? "reqseq.cmd" : "reqseq";
    expect(out.mcpJson?.pathNote).toMatch(
      new RegExp(
        `^No folder of the PATH of this process holds ${launcher.replace(".", "\\.")}, so the server of \\.mcp\\.json does not start for this PATH; to connect Claude Code on this machine, run this in ${shell}: claude mcp add --transport stdio reqseq `,
      ),
    );
    expect(out.mcpJson?.pathNote).toContain(path.basename(entry));
  });

  it("[SR-227/AK-c8jg] says nothing of the PATH when a folder of it holds reqseq, also as a link to a file", async () => {
    const ws = await folder();
    await installation();
    const bin = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-bin-")));
    onTestFinished(() => fs.rm(bin, { recursive: true, force: true }));
    const launcher = process.platform === "win32" ? "reqseq.cmd" : "reqseq";
    await fs.writeFile(path.join(bin, launcher), "");
    vi.stubEnv("PATH", `${path.join(bin, "missing")}${path.delimiter}${bin}`);
    const out = await init(ws.root, { path: "a", name: "A", mcpJson: true });
    expect(out.mcpJson).toEqual({
      path: ".mcp.json",
      written: THIS,
      entries: entriesFor(".").filter((one) => one.systems === OTHER),
    });
    expect(await fs.readFile(ws.path("a/.mcp.json"), "utf8")).toBe(`${textFor(".", THIS)}\n`);
  });

  it.skipIf(process.platform === "win32")(
    "[SR-227/AK-c8jg] counts a link to a file named reqseq, but not a folder or a broken link",
    async () => {
      const ws = await folder({
        "real/reqseq": "",
        "linked/.keep": "",
        "folder/reqseq/.keep": "",
        "broken/.keep": "",
      });
      await fs.symlink(ws.path("real/reqseq"), ws.path("linked/reqseq"));
      await fs.symlink(ws.path("gone"), ws.path("broken/reqseq"));
      await installation();
      for (const [bin, found] of [
        ["linked", true],
        ["folder", false],
        ["broken", false],
      ] as const) {
        vi.stubEnv("PATH", ws.path(bin));
        const out = await init(ws.root, { path: `w-${bin}`, name: bin, mcpJson: true });
        expect(out.mcpJson?.written).toBe("macos-linux");
        expect(out.mcpJson?.pathNote === undefined).toBe(found);
      }
    },
  );

  it("[SR-227/AK-c8jg] looks for reqseq.cmd on Windows and skips empty entries and those on a network share", async () => {
    const asked: string[] = [];
    const isFile = (file: string): Promise<boolean> => {
      asked.push(file);
      return Promise.resolve(false);
    };
    expect(
      await launcherOnPath(
        'C:\\a;;\\\\server\\share;//server/share;/\\server\\share;\\/server/share;"C:\\b c"',
        "win32",
        isFile,
      ),
    ).toBe(false);
    expect(asked).toEqual(["C:\\a\\reqseq.cmd", "C:\\b c\\reqseq.cmd"]);
    asked.length = 0;
    expect(await launcherOnPath("/a::\\\\server/share://server/share", "linux", isFile)).toBe(false);
    expect(asked).toEqual(["/a/reqseq"]);
    expect(await launcherOnPath(undefined, "linux", isFile)).toBe(false);
    expect(await launcherOnPath("/x:/y", "darwin", (file) => Promise.resolve(file === "/y/reqseq"))).toBe(
      true,
    );
  });

  it("[SR-227/AK-c8jg] leaves a file, a folder and a link at the path as they are, warns with the place and names the entries", async () => {
    const ws = await folder({ "a/.mcp.json": '{ "mine": true }', "b/.mcp.json/.keep": "", "c/.keep": "" });
    await fs.mkdir(ws.path("gone"));
    await fs.symlink(ws.path("gone"), ws.path("c/.mcp.json"), "junction");
    await fs.rm(ws.path("gone"), { recursive: true });
    await installation();
    for (const name of ["a", "b", "c"]) {
      const out = await init(ws.root, { path: name, name, mcpJson: true });
      expect(out.files).not.toContain(".mcp.json");
      expect(out.problems).toEqual([
        {
          code: "workspace.mcp-json-not-written",
          severity: "warning",
          message:
            "Not written: .mcp.json: something is already at this path, and ReqSeq changes no existing file there",
          file: ".mcp.json",
        },
      ]);
      expect(out.mcpJson).toEqual({ path: ".mcp.json", entries: entriesFor(".") });
      expect(out.answer).toBe(`Created workspace ${name}; 4 files written; 1 problem.`);
    }
    expect(await fs.readFile(ws.path("a/.mcp.json"), "utf8")).toBe('{ "mine": true }');
    expect((await fs.lstat(ws.path("b/.mcp.json"))).isDirectory()).toBe(true);
    expect((await fs.lstat(ws.path("c/.mcp.json"))).isSymbolicLink()).toBe(true);
  });

  it("[SR-227/AK-c8jg] through the API, the MCP server and the web UI writes no file outside the repositories of the workspace", async () => {
    const ws = await folder({ "spec/.keep": "", "ui/.keep": "" });
    await gitRoot(ws);
    await installation();
    const outside: Output["problems"] = [
      {
        code: "workspace.mcp-json-not-written",
        severity: "warning",
        message:
          "Not written: ../.mcp.json: it lies outside the repositories of the workspace, and through the API, the MCP server and the web UI ReqSeq writes only inside them",
        file: "../.mcp.json",
      },
    ];
    for (const access of ["api", "mcp"] as const) {
      const out = await init(ws.path("spec"), { path: ".", name: access, mcpJson: true }, access);
      await fs.rm(ws.path("spec/reqseq-workspace.yaml"));
      expect(out.problems).toEqual(outside);
      expect(out.mcpJson).toEqual({ path: "../.mcp.json", entries: entriesFor("spec") });
    }
    // The web UI creates a workspace anywhere (SR-248 AK4), but the file beside it only inside its repositories.
    const ui = await init(ws.root, { path: ws.path("ui"), name: "U", mcpJson: true }, "ui");
    expect(ui.problems).toEqual(outside);
    expect(ui.mcpJson).toEqual({ path: "../.mcp.json", entries: entriesFor("ui") });
    await expect(fs.lstat(ws.path(".mcp.json"))).rejects.toMatchObject({ code: "ENOENT" });
    // Inside them, each access writes it.
    const plain = await folder({ "x/.keep": "", "y/.keep": "" });
    expect((await init(plain.path("x"), { path: ".", name: "X", mcpJson: true }, "api")).files).toContain(
      ".mcp.json",
    );
    expect(
      (await init(plain.root, { path: plain.path("y"), name: "Y", mcpJson: true }, "ui")).files,
    ).toContain(".mcp.json");
  });
});

describe("writeMcpJson on other systems", () => {
  const system = (platform: string, onPath = false): McpJsonSystem => ({
    platform,
    pathVariable: "/bin",
    isFile: () => Promise.resolve(onPath),
  });
  const ctx = { localPaths: OPEN_LOCAL_PATHS };

  /** A new workspace in `<root>/<name>`, created through the command, without the file. */
  const created = async (ws: FixtureWorkspace, name: string): Promise<Workspace> => {
    await init(ws.root, { path: name, name });
    return open(ws.path(name));
  };

  it("[SR-227/AK-c8jg] on Windows writes the form with cmd and names reqseq.cmd and PowerShell", async () => {
    const ws = await folder();
    await installation();
    const result = await writeMcpJson(ctx, await created(ws, "w"), "w", system("win32"));
    expect(result.file).toBe(".mcp.json");
    expect(await fs.readFile(ws.path("w/.mcp.json"), "utf8")).toBe(`${textFor(".", "windows")}\n`);
    expect(result.output).toMatchObject({ written: "windows", entries: entriesFor(".").slice(0, 1) });
    expect(result.output.pathNote).toMatch(
      /^No folder of the PATH of this process holds reqseq\.cmd, .* run this in PowerShell: claude mcp add --transport stdio reqseq '--' '/,
    );
  });

  it("[SR-227/AK-c8jg] on Windows writes no file for a workspace path cmd would read, and names the entry for macOS and Linux", async () => {
    const ws = await folder();
    await gitRoot(ws);
    await installation();
    const result = await writeMcpJson(ctx, await created(ws, "my spec"), "my spec", system("win32"));
    const windowsMissing =
      "There is no entry for Windows: the path of the workspace, my spec, holds a space, which cmd would read.";
    expect(result).toEqual({
      output: { path: "../.mcp.json", entries: entriesFor("my spec"), windowsMissing },
      problems: [
        {
          code: "workspace.mcp-json-not-written",
          severity: "warning",
          message: `Not written: ../.mcp.json: ${windowsMissing}`,
          file: "../.mcp.json",
        },
      ],
    });
    await expect(fs.lstat(ws.path(".mcp.json"))).rejects.toMatchObject({ code: "ENOENT" });
    // On macOS and Linux the same path has its entry, and the reason stays in the output.
    const unix = await writeMcpJson(ctx, open(ws.path("my spec")), "my spec", system("linux", true));
    expect(unix.output).toEqual({
      path: "../.mcp.json",
      written: "macos-linux",
      entries: [],
      windowsMissing,
    });
  });

  it("[SR-227/AK-c8jg] writes no file and names no entry while the app runs translocated on macOS (AK4)", async () => {
    const ws = await folder();
    const top = path.join(await fs.realpath(os.tmpdir()), `AppTranslocation-${String(process.pid)}`);
    await fs.rm(top, { recursive: true, force: true });
    await installation(path.join(top, "AppTranslocation", "x"));
    onTestFinished(() => fs.rm(top, { recursive: true, force: true }));
    const result = await writeMcpJson(ctx, await created(ws, "m"), "m", system("darwin"));
    expect(result.output).toEqual({ path: ".mcp.json", entries: [] });
    expect(result.problems.map((problem) => problem.message)).toEqual([
      "Not written: .mcp.json: ReqSeq runs from a temporary place macOS gave it for this start, so a setup would stop working. Move ReqSeq.app to /Applications, start it from there, and run Connect AI agent again.",
    ]);
    await expect(fs.lstat(ws.path("m/.mcp.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("[SR-227/AK-c8jg] without the command line of this installation names connect-agent for the command", async () => {
    const ws = await folder();
    setInstallation({ runtime: process.execPath, entry: ws.path("missing.js") });
    const result = await writeMcpJson(ctx, await created(ws, "n"), "n", system("linux"));
    expect(result.output.pathNote).toBe(
      "No folder of the PATH of this process holds reqseq, so the server of .mcp.json does not start for this PATH; to connect Claude Code on this machine, run this in a terminal: reqseq workspace connect-agent --client claude-code",
    );
  });

  it("[SR-227/AK-c8jg] warns when the place cannot be checked, and lets an error that is no refusal through", async () => {
    const ws = await folder();
    const workspace = await created(ws, "c");
    const refusing = (error: Error): { localPaths: LocalPaths } => ({
      localPaths: { check: () => Promise.reject(error) },
    });
    const unchecked = await writeMcpJson(
      refusing(new CommandError("input.invalid", "x", { reason: "path-unreadable" })),
      workspace,
      "c",
      system("linux"),
    );
    expect(unchecked.problems.map((problem) => problem.message)).toEqual([
      "Not written: .mcp.json: its place cannot be checked",
    ]);
    await expect(writeMcpJson(refusing(new Error("bug")), workspace, "c", system("linux"))).rejects.toThrow(
      "bug",
    );
  });
});
