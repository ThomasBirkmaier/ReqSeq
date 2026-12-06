import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import { afterEach, describe, expect, it } from "vitest";
import { zipArchive, zipEntries } from "./mcpb.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const STATIC_IMPORT = /^(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"|^import\s+"([^"]+)"/gm;

/** The specifiers of the static imports of `file` and of the local modules it imports, by file. */
async function staticImports(file, seen = new Map()) {
  if (seen.has(file)) {
    return seen;
  }
  const specifiers = [...(await fs.readFile(file, "utf8")).matchAll(STATIC_IMPORT)].map((m) => m[1] ?? m[2]);
  seen.set(file, specifiers);
  for (const specifier of specifiers.filter((s) => s.startsWith("."))) {
    await staticImports(path.resolve(path.dirname(file), specifier), seen);
  }
  return seen;
}

let temporary;
afterEach(async () => {
  if (temporary !== undefined) {
    await fs.rm(temporary, { recursive: true, force: true });
    temporary = undefined;
  }
});

// The release job runs `--check-tag` and `--release-body` before any install (release.yml, job `release`).
describe("stage.mjs without installed packages", () => {
  it("imports only node: modules and local files statically", async () => {
    const graph = await staticImports(path.join(root, "scripts", "package", "stage.mjs"));
    const packages = [...graph].flatMap(([file, specifiers]) =>
      specifiers
        .filter((s) => !s.startsWith(".") && !s.startsWith("node:"))
        .map((s) => `${path.relative(root, file)}: ${s}`),
    );
    expect(packages).toEqual([]);
  });

  it("runs --check-tag from a copy with no node_modules anywhere above it", async () => {
    temporary = await fs.mkdtemp(path.join(os.tmpdir(), "stage-"));
    for (const folder of ["scripts/package", "scripts/licenses"]) {
      await fs.cp(path.join(root, folder), path.join(temporary, folder), {
        recursive: true,
        filter: (source) => !source.includes("node_modules") && !source.endsWith(".test.mjs"),
      });
    }
    await fs.cp(
      path.join(root, "toolchain", "packaging", "names.json"),
      path.join(temporary, "toolchain", "packaging", "names.json"),
    );
    const { version } = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
    await fs.writeFile(path.join(temporary, "package.json"), JSON.stringify({ version, type: "module" }));
    const output = execFileSync(
      process.execPath,
      ["scripts/package/stage.mjs", "--check-tag", `v${version}`],
      {
        cwd: temporary,
        encoding: "utf8",
      },
    );
    expect(output.trim()).toBe(`v${version} releases ${version}`);
  });
});

describe("stage.mjs --whats-new", () => {
  /** A copy of stage.mjs in a new Git repository, with `commits`: a subject each, and the tag it gets, if any. */
  async function repository(commits) {
    temporary = await fs.mkdtemp(path.join(os.tmpdir(), "whats-new-"));
    for (const folder of ["scripts/package", "scripts/licenses"]) {
      await fs.cp(path.join(root, folder), path.join(temporary, folder), {
        recursive: true,
        filter: (source) => !source.includes("node_modules") && !source.endsWith(".test.mjs"),
      });
    }
    await fs.cp(
      path.join(root, "toolchain", "packaging", "names.json"),
      path.join(temporary, "toolchain", "packaging", "names.json"),
    );
    await fs.writeFile(
      path.join(temporary, "package.json"),
      JSON.stringify({ version: "1.1.0", type: "module" }),
    );
    const git = (...args) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=T",
          "-c",
          "user.email=t@example.test",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "tag.gpgsign=false",
          ...args,
        ],
        {
          cwd: temporary,
          encoding: "utf8",
          env: {
            ...process.env,
            GIT_COMMITTER_DATE: "2026-11-09T12:00:00Z",
            GIT_AUTHOR_DATE: "2026-11-09T12:00:00Z",
          },
        },
      );
    git("init", "-q");
    for (const { subject, tag } of commits) {
      git("commit", "-q", "--allow-empty", "-m", subject);
      if (tag !== undefined) {
        git("tag", tag);
      }
    }
  }
  const run = (env = {}) =>
    execFileSync(process.execPath, ["scripts/package/stage.mjs", "--whats-new", "page.md"], {
      cwd: temporary,
      encoding: "utf8",
      env: { ...process.env, REQSEQ_DOCS_RELEASES: "", ...env },
    });

  it("writes the notes of each release tag, newest first, and of the commits since the last one", async () => {
    await repository([
      { subject: "feat: first function (#1)", tag: "v1.0" },
      { subject: "fix(core): a fix (#2)" },
      { subject: "test: more tests (#3)", tag: "v1.0.1" },
      { subject: "docs: a page (#4)", tag: "v1.1.0-rc1" },
      { subject: "spec: SR-1 refined (#5)" },
    ]);
    run();
    const page = await fs.readFile(path.join(temporary, "page.md"), "utf8");
    expect(page.slice(page.indexOf("## "))).toBe(
      [
        "## Not released yet",
        "",
        "### Specification",
        "",
        "- spec: SR-1 refined (#5)",
        "",
        "## 1.0.1",
        "",
        "Released 2026-11-09.",
        "",
        "### Fixes",
        "",
        "- fix(core): a fix (#2)",
        "",
        "## 1.0",
        "",
        "Released 2026-11-09.",
        "",
        "### New",
        "",
        "- feat: first function (#1)",
        "",
      ].join("\n"),
    );
  });

  it("has no section for unreleased work on a release tag, and refuses a history without one when asked", async () => {
    await repository([{ subject: "feat: first function (#1)" }]);
    run();
    expect(await fs.readFile(path.join(temporary, "page.md"), "utf8")).toContain(
      "The history this documentation was built from holds no release.",
    );
    expect(() => run({ REQSEQ_DOCS_RELEASES: "1" })).toThrow(/no release tag or a shallow history/);
    execFileSync("git", ["tag", "v1.0"], { cwd: temporary });
    run({ REQSEQ_DOCS_RELEASES: "1" });
    const page = await fs.readFile(path.join(temporary, "page.md"), "utf8");
    expect(page).toContain("## 1.0");
    expect(page).not.toContain("Not released yet");
    // A shallow clone of the tag has the tag but not the history before it.
    execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "fix: x"], {
      cwd: temporary,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "T",
        GIT_AUTHOR_EMAIL: "t@example.test",
        GIT_COMMITTER_NAME: "T",
        GIT_COMMITTER_EMAIL: "t@example.test",
      },
    });
    execFileSync("git", ["tag", "v1.1"], { cwd: temporary });
    const clone = path.join(temporary, "clone");
    execFileSync("git", ["clone", "-q", "--depth", "1", "--branch", "v1.1", `file://${temporary}`, clone]);
    await fs.cp(path.join(temporary, "scripts"), path.join(clone, "scripts"), { recursive: true });
    await fs.cp(path.join(temporary, "toolchain"), path.join(clone, "toolchain"), { recursive: true });
    await fs.cp(path.join(temporary, "package.json"), path.join(clone, "package.json"));
    expect(() =>
      execFileSync(process.execPath, ["scripts/package/stage.mjs", "--whats-new", "page.md"], {
        cwd: clone,
        encoding: "utf8",
        env: { ...process.env, REQSEQ_DOCS_RELEASES: "1" },
      }),
    ).toThrow(/a shallow history/);
  });

  it("shows the summary of a release from docs/releases", async () => {
    await repository([{ subject: "feat: first function (#1)", tag: "v1.0" }]);
    await fs.mkdir(path.join(temporary, "docs", "releases"), { recursive: true });
    await fs.writeFile(path.join(temporary, "docs", "releases", "1.0.0.md"), "**First.**\n\n- It works.\n");
    run();
    const page = await fs.readFile(path.join(temporary, "page.md"), "utf8");
    expect(page.slice(page.indexOf("## "))).toBe(
      "## 1.0\n\nReleased 2026-11-09.\n\n**First.**\n\n- It works.\n",
    );
  });

  it("writes the release text of a tag and of a commit, and refuses one without its summary", async () => {
    await repository([
      { subject: "feat: first function (#1)", tag: "v1.0" },
      { subject: "fix(core): a fix (#2)", tag: "v1.0.1" },
      { subject: "feat: next (#3)" },
    ]);
    await fs.mkdir(path.join(temporary, "docs", "releases"), { recursive: true });
    await fs.writeFile(path.join(temporary, "docs", "releases", "1.0.1.md"), "**Fixed.**\n");
    await fs.writeFile(path.join(temporary, "delivery.md"), "Download it.\n");
    const body = (ref) =>
      execFileSync(process.execPath, ["scripts/package/stage.mjs", "--release-body", ref, "delivery.md"], {
        cwd: temporary,
        encoding: "utf8",
        env: { ...process.env, GITHUB_SERVER_URL: "https://example.test", GITHUB_REPOSITORY: "o/r" },
      });
    expect(body("v1.0.1")).toBe(
      [
        "**Fixed.**",
        "",
        "<!-- delivery -->",
        "Download it.",
        "<!-- /delivery -->",
        "",
        "<details><summary>Technical changes since v1.0</summary>",
        "",
        "### Fixes",
        "",
        "- fix(core): a fix (#2)",
        "",
        "Full list: https://example.test/o/r/compare/v1.0...v1.0.1",
        "",
        "</details>",
        "",
      ].join("\n"),
    );
    // Any other ref is a commit of the root version, 1.1.0, which has no summary yet.
    expect(() => body("HEAD")).toThrow(/no summary of version 1\.1\.0: write docs\/releases\/1\.1\.0\.md/);
    await fs.writeFile(path.join(temporary, "docs", "releases", "1.1.0.md"), "**Next.**\n");
    expect(body("HEAD")).toMatch(/^\*\*Next\.\*\*\n[\s\S]*- feat: next \(#3\)/);
  });
});

describe("stage.mjs --mcpb", () => {
  const VERSION = "1.2.3";
  const RUNTIME = { mac: "node", win: "node.exe" };
  /** The files next to bin/ in each archive that the bundle takes (SR-269 AK3). */
  const taken = (system) => ({
    [`runtime/${RUNTIME[system]}`]: { text: `${system} node binary`, mode: 0o755 },
    "lib/package.json": {
      text: JSON.stringify({ name: "@reqseq/cli", bin: { reqseq: "./dist/bin.js" } }),
      mode: 0o644,
    },
    "lib/dist/bin.js": { text: "#!/usr/bin/env node\nconsole.log('cli');\n", mode: 0o644 },
    "lib/node_modules/dep/index.js": { text: "module.exports = 1;\n", mode: 0o644 },
    LICENSE: { text: "Apache-2.0 text\n", mode: 0o644 },
    NOTICE: { text: "Copyright notice\n", mode: 0o644 },
    "THIRD_PARTY_NOTICES.txt": { text: `notices ${system}\n`, mode: 0o644 },
  });
  /** What each archive holds besides: the launcher, the example, the shell, and on macOS the app's own files. */
  const left = (system) =>
    system === "mac"
      ? ["bin/reqseq", "examples/junit/README.md", "icon.icns", "../MacOS/ReqSeq", "../Info.plist"]
      : ["bin/reqseq.cmd", "examples/junit/README.md", "ReqSeq.exe"];
  const home = (system) =>
    system === "mac"
      ? `ReqSeq-${VERSION}-mac-arm64/ReqSeq.app/Contents/Resources`
      : `ReqSeq-${VERSION}-win-x64`;

  /**
   * A copy of stage.mjs with the macOS and Windows archives in delivery/, as the release workflow has them before
   * --mcpb; runs --mcpb and gives the entries of each bundle by system.
   */
  async function bundles() {
    // The real path: on macOS the temporary folder is a link (/var to /private/var), and stage.mjs prints real paths.
    temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mcpb-")));
    await fs.cp(path.join(root, "scripts", "package"), path.join(temporary, "scripts", "package"), {
      recursive: true,
      filter: (source) => !source.endsWith(".test.mjs"),
    });
    await fs.cp(path.join(root, "scripts", "licenses"), path.join(temporary, "scripts", "licenses"), {
      recursive: true,
      filter: (source) => !source.includes("node_modules") && !source.endsWith(".test.mjs"),
    });
    await fs.cp(
      path.join(root, "toolchain", "packaging", "names.json"),
      path.join(temporary, "toolchain", "packaging", "names.json"),
    );
    await fs.writeFile(
      path.join(temporary, "package.json"),
      JSON.stringify({
        version: VERSION,
        description: "Requirements for agents.",
        author: "A. Author",
        type: "module",
        engines: { node: ">=22.12" },
      }),
    );
    await fs.mkdir(path.join(temporary, "delivery"));
    for (const [system, artifact] of [
      ["mac", `ReqSeq-${VERSION}-mac-arm64.zip`],
      ["win", `ReqSeq-${VERSION}-win-x64.zip`],
    ]) {
      const entries = [
        ...Object.entries(taken(system)).map(([file, { text, mode }]) => ({
          path: `${home(system)}/${file}`,
          mode,
          data: Buffer.from(text),
        })),
        ...left(system).map((file) => ({
          path: path.posix.normalize(`${home(system)}/${file}`),
          mode: 0o755,
          data: Buffer.from(file),
        })),
      ];
      await fs.writeFile(path.join(temporary, "delivery", artifact), zipArchive(entries));
    }
    const output = execFileSync(process.execPath, ["scripts/package/stage.mjs", "--mcpb"], {
      cwd: temporary,
      encoding: "utf8",
    });
    const targets = {
      mac: path.join(temporary, "delivery", `ReqSeq-${VERSION}-mac-arm64.mcpb`),
      win: path.join(temporary, "delivery", `ReqSeq-${VERSION}-win-x64.mcpb`),
    };
    expect(output.trim().split(/\r?\n/)).toEqual([targets.mac, targets.win]);
    return {
      mac: zipEntries(await fs.readFile(targets.mac)),
      win: zipEntries(await fs.readFile(targets.win)),
    };
  }

  it("[SR-269/AK-z45b] writes ReqSeq-<version>-mac-arm64.mcpb and ReqSeq-<version>-win-x64.mcpb, each with a manifest.json at its root that is valid against the MCP bundle manifest schema 0.3 and starts the bundle's own runtime", async () => {
    const written = await bundles();
    expect(
      (await fs.readdir(path.join(temporary, "delivery"))).filter((f) => f.endsWith(".mcpb")).sort(),
    ).toEqual([`ReqSeq-${VERSION}-mac-arm64.mcpb`, `ReqSeq-${VERSION}-win-x64.mcpb`]);
    const schema = JSON.parse(
      await fs.readFile(
        path.join(root, "toolchain", "packaging", "mcpb", "manifest-v0.3.schema.json"),
        "utf8",
      ),
    );
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    for (const [system, platform] of [
      ["mac", "darwin"],
      ["win", "win32"],
    ]) {
      const entries = written[system];
      const manifest = JSON.parse(
        entries.find((e) => e.path === "manifest.json")?.data.toString("utf8") ?? "",
      );
      expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
      expect(manifest).toEqual({
        manifest_version: "0.3",
        name: "reqseq",
        display_name: "ReqSeq",
        version: VERSION,
        description: "Requirements for agents.",
        author: { name: "A. Author" },
        server: {
          type: "binary",
          entry_point: `runtime/${RUNTIME[system]}`,
          mcp_config: {
            command: "${__dirname}/runtime/node",
            args: ["${__dirname}/lib/dist/bin.js", "mcp", "--recent"],
          },
        },
        compatibility: { platforms: [platform] },
      });
      expect(entries.map((e) => e.path)).toContain(manifest.server.entry_point);
    }
  });

  it("[SR-269/AK-vqnr] each bundle holds the runtime, lib/, licence and notices next to bin/ in the archive of its system and nothing else, the macOS runtime executable", async () => {
    const written = await bundles();
    for (const system of ["mac", "win"]) {
      const files = written[system].filter((e) => e.path !== "manifest.json");
      expect(files.map((e) => e.path).sort()).toEqual(Object.keys(taken(system)).sort());
      for (const { path: file, mode, data } of files) {
        expect(data.toString("utf8"), file).toBe(taken(system)[file].text);
        expect(mode, file).toBe(taken(system)[file].mode);
      }
    }
    expect(written.mac.find((e) => e.path === "runtime/node")?.mode).toBe(0o755);
  });
});
