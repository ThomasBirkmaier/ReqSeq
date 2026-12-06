// Delivery tests of the command line and the MCP server (ADR-0020, ADR-0011, #2308): they install the built
// artifacts (unpack them) and inspect and run them. Only the release workflow runs them (`pnpm test:delivery`,
// REQSEQ_DELIVERY_DIR = the folder with the artifacts); on Linux inside a network namespace with loopback only,
// as a non-root user. A test that cannot run here is skipped with its reason, never left out.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { commandPagePath } from "@reqseq/core/docs-site";
import { LineTransport } from "@reqseq/mcp";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import MiniSearch from "minisearch";
import type { DeliveryNames, DeliverySystem, FixtureWorkspace } from "@reqseq/testkit";
import {
  DELIVERY_SYSTEMS,
  DELIVERY_TARGET,
  cliTarballName,
  connectProbe,
  createFixtureWorkspace,
  deliveryArtifactName,
  deliveryFolderName,
  deliveryLayout,
  developerIdProblems,
  inspectDelivery,
  installDelivery,
  MCPB_SYSTEMS,
  mcpbName,
  offlineProblems,
  WINDOWS_TAR,
} from "@reqseq/testkit";
import { Client } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const names = JSON.parse(
  readFileSync(path.join(repo, "toolchain", "packaging", "names.json"), "utf8"),
) as DeliveryNames;
const rootPackage = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8")) as {
  version: string;
  description: string;
  author: string;
};
const { version } = rootPackage;
const deliveryDir = process.env["REQSEQ_DELIVERY_DIR"] ?? path.join(repo, "delivery");
const node = JSON.parse(readFileSync(path.join(repo, "toolchain", "packaging", "node.json"), "utf8")) as {
  version: string;
};
/** ADR-0020: the web UI bundles KaTeX and the IBM Plex fonts, and the archives ship Node, so the notices name them. */
const REQUIRED_NOTICES = ["katex", "@fontsource/ibm-plex-sans", "@fontsource/ibm-plex-mono", "Node.js"];

/**
 * The tests without network (SR-078 AK2) run on Linux, in the network namespace with loopback only that
 * scripts/package/delivery-tests.sh makes and marks with REQSEQ_DELIVERY_OFFLINE=1. Without it they fail
 * instead of being skipped, and with it the namespace is checked first. macOS and Windows have no namespace.
 */
const NO_NAMESPACE = "no network namespace on this system (installation without network is tested on Linux)";
const assertOffline = async (): Promise<void> => {
  expect(
    process.env["REQSEQ_DELIVERY_OFFLINE"],
    "REQSEQ_DELIVERY_OFFLINE is not set: run the suite with scripts/package/delivery-tests.sh",
  ).toBe("1");
  expect(offlineProblems(Object.keys(os.networkInterfaces()), await connectProbe("1.1.1.1", 443))).toEqual(
    [],
  );
};

const temps: string[] = [];
const fixtures: FixtureWorkspace[] = [];
const children: ChildProcessWithoutNullStreams[] = [];

const tempFolder = async (): Promise<string> => {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "delivery-")));
  temps.push(folder);
  return folder;
};

afterEach(async () => {
  // `stop` ends the whole tree, as a server started through `cmd /c` or a `.cmd` launcher runs below a shell.
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      await stop(child);
    }
  }
  await Promise.all(fixtures.splice(0).map((f) => f.cleanup()));
});

afterAll(async () => {
  await Promise.all(temps.splice(0).map((f) => fs.rm(f, { recursive: true, force: true, maxRetries: 3 })));
});

const exited = (child: ChildProcessWithoutNullStreams): Promise<number | null> =>
  new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode);
    }
    child.on("exit", (code) => {
      resolve(code);
    });
  });

/** The launcher of an installed delivery with `args`, the OS cache folder inside the fixture. */
const launch = (
  launcher: string,
  args: readonly string[],
  ws: FixtureWorkspace,
  env: Record<string, string> = {},
): ChildProcessWithoutNullStreams => {
  const home = ws.path("home");
  const shell = process.platform === "win32";
  // A .cmd file starts only through a shell, which gets the command unquoted: a path with a space needs quotes (#2127).
  const child = spawn(shell ? `"${launcher}"` : launcher, args, {
    cwd: ws.root,
    stdio: "pipe",
    shell,
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CACHE_HOME: home, LOCALAPPDATA: home, ...env },
  });
  children.push(child);
  return child;
};

/** The command line gives the workspace status (with `env`), and the MCP server answers with the catalog's tools. */
const runCommandLineAndMcp = async (launcher: string, env: Record<string, string> = {}): Promise<void> => {
  const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository", git: true });
  fixtures.push(ws);
  const status = launch(launcher, ["workspace", "status", "--json"], ws, env);
  let stdout = "";
  status.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
  expect(await exited(status)).toBe(0);
  expect(JSON.parse(stdout)).toMatchObject({ name: "Weather station", readOnly: false });

  const mcp = launch(launcher, ["mcp"], ws);
  const client = new Client({ name: "delivery", version: "1" });
  await client.connect(new LineTransport(mcp.stdout, { write: (text) => mcp.stdin.write(text) }));
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toContain("workspace_status");
  const result = await client.callTool({ name: "workspace_status", arguments: {} });
  expect(result.structuredContent).toMatchObject({ name: "Weather station" });
  mcp.stdin.end();
  expect(await exited(mcp)).toBe(0);
  await client.close();
};

/** Stops a launched server: a `.cmd` launcher runs through a shell on Windows, so its whole tree is ended. */
const stop = async (child: ChildProcessWithoutNullStreams): Promise<void> => {
  if (child.exitCode === null) {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)]);
    } else {
      child.kill();
    }
  }
  await exited(child);
};

/** The address `serve docs` prints once it listens. */
const docsAddress = (child: ChildProcessWithoutNullStreams): Promise<string> =>
  new Promise((resolve, reject) => {
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      const match = /documentation on (http:\/\/127\.0\.0\.1:\d+\/)/.exec(stdout);
      if (match?.[1] !== undefined) {
        resolve(match[1]);
      }
    });
    child.on("exit", (code) => {
      reject(new Error(`serve docs exited with ${String(code)}: ${stdout}`));
    });
  });

/** The search index of the site, as packages/docs/src/search-index.ts writes it. */
interface SearchIndexFile {
  readonly fields: string[];
  readonly storeFields: string[];
  readonly searchOptions: { prefix: boolean; fuzzy: number; boost: Record<string, number> };
  readonly index: unknown;
}

/** The `<title>` of an HTML page. */
const titleOf = (html: string): string | undefined => /<title>([^<]*)<\/title>/.exec(html)?.[1];

/**
 * The documentation of an installed delivery (SR-141 AK1): `serve docs` of its launcher serves the start page and a
 * command page with the version of `tool info` in their titles, with the CSP and nosniff, and its search index,
 * searched with MiniSearch as the site's search box does, finds pages that the server then serves.
 */
const serveDocsAndSearch = async (launcher: string, docs: string): Promise<void> => {
  const info = await toolInfo(launcher);
  const title = `${names.productName} ${String(info["versions"]?.["cli"])}`;
  expect(info["versions"]?.["cli"]).toBe(version);
  const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
  fixtures.push(ws);
  const server = launch(launcher, ["serve", "docs"], ws);
  try {
    const url = await docsAddress(server);
    for (const page of ["", commandPagePath("element.get")]) {
      const response = await fetch(new URL(page, url));
      expect(response.status).toBe(200);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
      expect(titleOf(await response.text())?.endsWith(`| ${title}`)).toBe(true);
    }
    // The search box's own steps (site/src/components/Search.astro): fetch the index from the site, load it with
    // MiniSearch and its options from the file, search.
    const index = await fetch(new URL("search-index.json", url));
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toBe("application/json; charset=utf-8");
    // The served index is the delivered file.
    const file = (await index.json()) as SearchIndexFile;
    expect(file).toEqual(JSON.parse(readFileSync(path.join(docs, "search-index.json"), "utf8")));
    const search = MiniSearch.loadJS(file.index as Parameters<typeof MiniSearch.loadJS>[0], {
      fields: file.fields,
      storeFields: file.storeFields,
    });
    const results = search.search("baseline", file.searchOptions);
    expect(results.length).toBeGreaterThan(0);
    const hit = new URL(String(results[0]?.["url"]), url).href;
    expect(hit.startsWith(url)).toBe(true);
    const page = await fetch(hit);
    expect(page.status).toBe(200);
    const text = await page.text();
    expect(titleOf(text)).toContain(title);
    expect(text.toLowerCase()).toContain("baseline");
  } finally {
    await stop(server);
  }
};

/** `tool info --json` of an installed delivery: the info of this delivery (SR-161). */
const toolInfo = async (launcher: string): Promise<Record<string, Record<string, unknown>>> => {
  const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository", git: true });
  fixtures.push(ws);
  const info = launch(launcher, ["tool", "info", "--json"], ws);
  let stdout = "";
  info.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
  expect(await exited(info)).toBe(0);
  return JSON.parse(stdout) as Record<string, Record<string, unknown>>;
};

/** The practices in the repository, which every delivery ships (SR-270): path in the folder → text. */
const SHIPPED_PRACTICES = (
  JSON.parse(
    readFileSync(
      path.join(repo, "packages", "core", "src", "commands", "workspace", "init", "practices-shipped.json"),
      "utf8",
    ),
  ) as { files: Record<string, string> }
).files;

const sha256 = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");

/**
 * `workspace init --practices` of a delivery in a Git repository (SR-270 AK1): each shipped file, written into
 * `reqseq-practices` at the Git root, has the SHA-256 of the repository's file, not of the delivery's own copy.
 */
const initPractices = async (launcher: string): Promise<void> => {
  const ws = await createFixtureWorkspace({ files: { "README.md": "# Repository\n" }, git: true });
  fixtures.push(ws);
  const init = launch(launcher, ["workspace", "init", "spec", "Spec", "--no-skill", "--practices"], ws);
  expect(await exited(init)).toBe(0);
  const files = Object.entries(SHIPPED_PRACTICES);
  expect(files).toHaveLength(27);
  for (const [file, text] of files) {
    expect(sha256(await fs.readFile(ws.path(`reqseq-practices/${file}`))), file).toBe(sha256(text));
  }
};

/**
 * The setup "Connect AI agent" gives for an installed delivery or tarball (SR-227 AK3, AK5): its server, started as
 * a client starts it, answers `initialize`, and its `tool_info` names the workspace of the setup.
 */
const connectAndStart = async (
  launcher: string,
): Promise<{
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Record<string, string>;
}> => {
  const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository", git: true });
  fixtures.push(ws);
  const run = launch(launcher, ["workspace", "connect-agent", "--client", "other", "--json"], ws);
  let stdout = "";
  run.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
  expect(await exited(run)).toBe(0);
  const { server } = JSON.parse(stdout) as {
    server: { command: string; args: string[]; env: Record<string, string> };
  };
  const child = spawn(server.command, server.args, { stdio: "pipe", env: { ...process.env, ...server.env } });
  children.push(child);
  const client = new Client({ name: "delivery", version: "1" });
  await client.connect(new LineTransport(child.stdout, { write: (text) => child.stdin.write(text) }));
  const result = await client.callTool({ name: "tool_info", arguments: {} });
  expect((result.structuredContent as { workspace: { path: string } }).workspace.path).toBe(ws.root);
  child.stdin.end();
  expect(await exited(child)).toBe(0);
  await client.close();
  return server;
};

describe.each(DELIVERY_SYSTEMS)("the %s delivery", (system: DeliverySystem) => {
  const target = DELIVERY_TARGET[system];
  const artifact = path.join(deliveryDir, deliveryArtifactName(names, system, version));
  const built = existsSync(artifact);
  const notBuilt = `not built: ${path.basename(artifact)}`;
  const runnable = built && process.platform === target.platform && process.arch === target.cpu;
  const notRunnable = built ? `needs ${target.platform} on ${target.cpu}` : notBuilt;
  const layout = deliveryLayout(names, system);
  let installed = "";

  beforeAll(async () => {
    if (built) {
      installed = await installDelivery(artifact, await tempFolder());
    }
  });

  it(`[SR-249/AK-m4f9] the ${system} delivery contains the command line, the MCP server, the web UI and Node, and no Electron`, async (ctx) => {
    if (!built) {
      ctx.skip(notBuilt);
    }
    expect(path.basename(installed)).toBe(deliveryFolderName(names, system, version));
    const findings = await inspectDelivery(installed, names, system, REQUIRED_NOTICES);
    expect(findings, findings.join("\n")).toEqual([]);
    if (system === "mac" && process.platform === "darwin") {
      // Node is signed again with the bundle (ADR-0021, Signing).
      const verify = spawnSync("codesign", ["--verify", "--strict", path.join(installed, layout.runtime)], {
        encoding: "utf8",
      });
      expect(verify.stderr).toBe("");
      expect(verify.status).toBe(0);
      // The downloaded bundle carries a valid Developer ID seal (ADR-0021, Signing; SR-146 has its own tests).
      const app = path.join(installed, "ReqSeq.app");
      const seal = spawnSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app], {
        encoding: "utf8",
      });
      expect(seal.status, seal.stderr).toBe(0);
      const details = spawnSync("codesign", ["-dv", "--verbose=2", app], { encoding: "utf8" });
      expect(developerIdProblems(details.stderr)).toEqual([]);
    }
  });

  it(`[SR-249/AK-ys5r] the ${system} delivery holds the desktop shell and the launcher at their places, and the launcher gives the version without an installed runtime`, async (ctx) => {
    if (!built) {
      ctx.skip(notBuilt);
    }
    // The places SR-249 AK3 names, written out rather than taken from the layout.
    const places = {
      mac: [
        ["ReqSeq.app", "Contents", "MacOS", "ReqSeq"],
        ["ReqSeq.app", "Contents", "Resources", "bin", "reqseq"],
      ],
      win: [["ReqSeq.exe"], ["bin", "reqseq.cmd"]],
      linux: [["ReqSeq"], ["bin", "reqseq"]],
    }[system];
    for (const place of places) {
      expect((await fs.stat(path.join(installed, ...place))).isFile(), place.join("/")).toBe(true);
    }
    expect(path.join(...(places[1] ?? []))).toBe(layout.launcher);
    // The shell is the release build: no e2e driver, built for its own pages (ADR-0021).
    const shellFindings = (await inspectDelivery(installed, names, system, REQUIRED_NOTICES)).filter((f) =>
      f.includes(layout.shellBinary),
    );
    expect(shellFindings, shellFindings.join("\n")).toEqual([]);
    if (!runnable) {
      ctx.skip(notRunnable);
    }
    // No runtime on the PATH: only `dirname`, which the POSIX launcher calls; the Windows launcher needs none.
    const bin = await tempFolder();
    if (process.platform !== "win32") {
      await fs.symlink("/usr/bin/dirname", path.join(bin, "dirname"));
    }
    const env: Record<string, string> = { PATH: bin };
    for (const name of ["SystemRoot", "ComSpec", "TEMP", "TMP"]) {
      const value = process.env[name];
      if (value !== undefined) {
        env[name] = value;
      }
    }
    const launcher = path.join(installed, layout.launcher);
    const run = spawnSync(process.platform === "win32" ? `"${launcher}"` : launcher, ["--version"], {
      encoding: "utf8",
      env,
      shell: process.platform === "win32",
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe(version);
  });

  it(`[SR-249/AK-m4f9] the launcher of the ${system} delivery runs the command line and the MCP server on its Node`, async (ctx) => {
    if (!runnable) {
      ctx.skip(notRunnable);
    }
    // An option in NODE_OPTIONS that would stop Node does not reach the program: the launcher unsets it (ADR-0020).
    await runCommandLineAndMcp(path.join(installed, layout.launcher), {
      NODE_OPTIONS: "--require ./no-such-module.cjs",
    });
  });

  it(`[SR-270/AK-vv1p] workspace init of the ${system} delivery writes the shipped practices byte for byte`, async (ctx) => {
    if (!runnable) {
      ctx.skip(notRunnable);
    }
    // The desktop shell and the MCP bundles run the lib/ of this archive (SR-269 AK-vqnr), so this covers them.
    await initPractices(path.join(installed, layout.launcher));
  });

  it(`[SR-161/AK-x2b3] tool info of the ${system} delivery shows the version and the commit of this delivery`, async (ctx) => {
    if (!runnable) {
      ctx.skip(notRunnable);
    }
    const info = await toolInfo(path.join(installed, layout.launcher));
    expect(info["versions"]).toEqual({ cli: version, mcp: version });
    expect(info["build"]?.["development"]).toBeUndefined();
    expect(info["build"]?.["commit"]).toMatch(/^[0-9a-f]{40}$/);
    if (process.env["GITHUB_SHA"] !== undefined) {
      expect(info["build"]?.["commit"]).toBe(process.env["GITHUB_SHA"]);
    }
    // The command line runs on the Node of the delivery (ADR-0020).
    expect(info["runtime"]).toEqual({ node: node.version });
  });

  it(`[SR-227/AK-qxzf] the setup of the ${system} delivery starts its MCP server, and a second copy gives its own paths`, async (ctx) => {
    if (!runnable) {
      ctx.skip(notRunnable);
    }
    // A second copy in a folder with a space: two installations give different paths (AK3).
    const folder = path.join(await tempFolder(), "Re Seq");
    await fs.mkdir(folder);
    const copy = await installDelivery(artifact, folder);
    for (const root of [installed, copy]) {
      const server = await connectAndStart(path.join(root, layout.launcher));
      if (process.platform === "win32") {
        // The Windows form (AK3, as #2352 assumes): the shipped node.exe and bin.js.
        expect(server.command).toBe(path.join(root, layout.runtime));
        expect(server.args[0]).toBe(path.join(root, layout.lib, "dist", "bin.js"));
        expect(server.env).toEqual({});
      } else {
        expect(server.command).toBe(await fs.realpath(path.join(root, layout.launcher)));
        expect(server.env).toEqual({});
      }
    }
    const [first, second] = await Promise.all(
      [installed, copy].map((root) => connectAndStart(path.join(root, layout.launcher))),
    );
    expect(first?.command).not.toBe(second?.command);
  });

  it(`[SR-227/AK-qxzf] the .mcp.json entry of the ${system} delivery starts its MCP server in its folder, with the launcher as reqseq on the PATH`, async (ctx) => {
    if (!runnable) {
      ctx.skip(notRunnable);
    }
    const launcher = path.join(installed, layout.launcher);
    const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository", git: true });
    fixtures.push(ws);
    const run = launch(launcher, ["workspace", "connect-agent", "--client", "claude-code", "--json"], ws);
    let stdout = "";
    run.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    expect(await exited(run)).toBe(0);
    const { mcpJson } = JSON.parse(stdout) as {
      mcpJson: { folder: string; entries: { systems: string; text: string }[] };
    };
    const systems = process.platform === "win32" ? "windows" : "macos-linux";
    const entry = mcpJson.entries.find((candidate) => candidate.systems === systems);
    const { command, args } = (
      JSON.parse(entry?.text ?? "") as { mcpServers: { reqseq: { command: string; args: string[] } } }
    ).mcpServers.reqseq;
    // The folder of the launcher first on the PATH, so `reqseq` (`reqseq.cmd` on Windows) is this delivery's.
    const env: NodeJS.ProcessEnv = { ...process.env };
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
    env[pathKey] = `${path.dirname(launcher)}${path.delimiter}${env[pathKey] ?? ""}`;
    const child = spawn(command, args, { cwd: mcpJson.folder, stdio: "pipe", env });
    children.push(child);
    const client = new Client({ name: "delivery", version: "1" });
    await client.connect(new LineTransport(child.stdout, { write: (text) => child.stdin.write(text) }));
    const result = await client.callTool({ name: "tool_info", arguments: {} });
    const info = result.structuredContent as { workspace: { path: string }; versions: { cli: string } };
    expect(info.workspace.path).toBe(ws.root);
    expect(info.versions.cli).toBe(version);
    child.stdin.end();
    expect(await exited(child)).toBe(0);
    await client.close();
  });

  it(`[SR-078/AK-n50j] the ${system} delivery installs without network and its command line and MCP server run`, async (ctx) => {
    if (!runnable) {
      ctx.skip(notRunnable);
    }
    if (process.platform !== "linux") {
      ctx.skip(NO_NAMESPACE);
    }
    await assertOffline();
    // The installation happens here, inside the namespace without network.
    const fresh = await installDelivery(artifact, await tempFolder());
    await runCommandLineAndMcp(path.join(fresh, layout.launcher));
  });

  it(`[SR-141/AK-k4fs] the ${system} delivery serves its documentation without network: pages and search hits of its version`, async (ctx) => {
    if (!runnable) {
      ctx.skip(notRunnable);
    }
    // Linux checks the namespace with loopback only; macOS and Windows have none and run it as it is.
    if (process.platform === "linux") {
      await assertOffline();
    }
    await serveDocsAndSearch(path.join(installed, layout.launcher), path.join(installed, layout.docs));
  });
});

describe("the CLI tarball", () => {
  const tarball = path.join(deliveryDir, cliTarballName(names, version));

  /** Installs the tarball without network into a new prefix (npm never asks the registry); gives the prefix. */
  const installTarball = async (): Promise<string> => {
    const prefix = await tempFolder();
    await promisify(execFile)("npm", [
      "install",
      "--global",
      "--offline",
      "--no-audit",
      "--no-fund",
      "--cache",
      path.join(prefix, "cache"),
      "--prefix",
      prefix,
      tarball,
    ]);
    return prefix;
  };

  it("the CLI tarball ships the licence of ReqSeq and its notice", async (ctx) => {
    if (!existsSync(tarball)) {
      ctx.skip(`not built: ${path.basename(tarball)}`);
    }
    // Git Bash's GNU tar, which may come first on the PATH on Windows, reads `D:` as a host (#2855).
    const tar = process.platform === "win32" ? WINDOWS_TAR : "tar";
    const { stdout } = await promisify(execFile)(tar, ["-tzf", tarball]);
    const entries = stdout.split(/\r?\n/);
    expect(entries).toContain("package/LICENSE");
    expect(entries).toContain("package/NOTICE");
  });

  it("[SR-078/AK-n50j] the CLI tarball installs without network and runs on Node", async (ctx) => {
    if (!existsSync(tarball)) {
      ctx.skip(`not built: ${path.basename(tarball)}`);
    }
    if (process.platform !== "linux") {
      ctx.skip(NO_NAMESPACE);
    }
    await assertOffline();
    // The dependencies are inside the tarball.
    const prefix = await installTarball();
    await runCommandLineAndMcp(path.join(prefix, "bin", names.launcher));
  });

  it("[SR-270/AK-vv1p] workspace init of the CLI tarball writes the shipped practices byte for byte", async (ctx) => {
    if (!existsSync(tarball)) {
      ctx.skip(`not built: ${path.basename(tarball)}`);
    }
    if (process.platform !== "linux") {
      ctx.skip(NO_NAMESPACE);
    }
    await assertOffline();
    const prefix = await installTarball();
    await initPractices(path.join(prefix, "bin", names.launcher));
  });

  it("[SR-227/AK-qxzf] the setup of the CLI tarball starts its MCP server on Node", async (ctx) => {
    if (!existsSync(tarball)) {
      ctx.skip(`not built: ${path.basename(tarball)}`);
    }
    if (process.platform !== "linux") {
      ctx.skip(NO_NAMESPACE);
    }
    await assertOffline();
    const prefix = await installTarball();
    const server = await connectAndStart(path.join(prefix, "bin", names.launcher));
    // Node and the command line's bin.js: the tarball has no launcher of a delivery.
    expect(path.basename(server.args[0] ?? "")).toBe("bin.js");
    expect(server.env).toEqual({});
  });

  it("[SR-141/AK-k4fs] the CLI tarball serves its documentation without network: pages and search hits of its version", async (ctx) => {
    if (!existsSync(tarball)) {
      ctx.skip(`not built: ${path.basename(tarball)}`);
    }
    if (process.platform !== "linux") {
      ctx.skip(NO_NAMESPACE);
    }
    await assertOffline();
    const prefix = await installTarball();
    const docs = path.join(prefix, "lib", "node_modules", ...`${names.packageScope}cli`.split("/"), "docs");
    await serveDocsAndSearch(path.join(prefix, "bin", names.launcher), docs);
  });
});

describe("the MCP bundles", () => {
  const bundleOf = (system: DeliverySystem): string =>
    path.join(deliveryDir, mcpbName(names, system, version));
  const built = MCPB_SYSTEMS.every((system) => existsSync(bundleOf(system)));
  const notBuilt = `not built: ${MCPB_SYSTEMS.map((system) => path.basename(bundleOf(system))).join(", ")}`;
  /** The folder of each unpacked bundle. */
  const unpacked: Partial<Record<DeliverySystem, string>> = {};
  const folderOf = (system: DeliverySystem): string => unpacked[system] ?? "";

  beforeAll(async () => {
    if (built) {
      for (const system of MCPB_SYSTEMS) {
        // Unpacked by the system's own tool (unzip, ditto, bsdtar), as for the archives.
        unpacked[system] = await installDelivery(bundleOf(system), await tempFolder());
      }
    }
  });

  /** The files below `folder`, as paths with `/` after `prefix`, sorted, each with the SHA-256 of its content. */
  const filesOf = async (folder: string, prefix = ""): Promise<[string, string][]> => {
    const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true });
    const files = await Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(async (entry): Promise<[string, string]> => {
          const file = path.join(entry.parentPath, entry.name);
          const hash = createHash("sha256")
            .update(await fs.readFile(file))
            .digest("hex");
          return [prefix + path.relative(folder, file).split(path.sep).join("/"), hash];
        }),
    );
    return files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  };

  /** The manifest of the unpacked bundle of `system`. */
  const manifestOf = async (system: DeliverySystem): Promise<unknown> =>
    JSON.parse(await fs.readFile(path.join(folderOf(system), "manifest.json"), "utf8")) as unknown;

  it("[SR-269/AK-z45b] the release has exactly two MCP bundles, ReqSeq-<version>-mac-arm64.mcpb and ReqSeq-<version>-win-x64.mcpb, whose manifest.json is valid against the manifest schema 0.3 and starts the bundle's own runtime with the command line and mcp --recent", async (ctx) => {
    if (!built) {
      ctx.skip(notBuilt);
    }
    expect((await fs.readdir(deliveryDir)).filter((file) => file.endsWith(".mcpb")).sort()).toEqual([
      `ReqSeq-${version}-mac-arm64.mcpb`,
      `ReqSeq-${version}-win-x64.mcpb`,
    ]);
    const schema = JSON.parse(
      readFileSync(path.join(repo, "toolchain", "packaging", "mcpb", "manifest-v0.3.schema.json"), "utf8"),
    ) as object;
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats.default(ajv);
    const validate = ajv.compile(schema);
    for (const [system, platform, runtime] of [
      ["mac", "darwin", "node"],
      ["win", "win32", "node.exe"],
    ] as const) {
      const manifest = await manifestOf(system);
      expect(validate(manifest), `${system}: ${JSON.stringify(validate.errors)}`).toBe(true);
      // The start script of the command line: the bin of the CLI package in lib/ of the bundle.
      const cli = JSON.parse(
        await fs.readFile(path.join(folderOf(system), "lib", "package.json"), "utf8"),
      ) as {
        bin: Record<string, string>;
      };
      expect(path.posix.normalize(cli.bin["reqseq"] ?? "")).toBe("dist/bin.js");
      expect((await fs.stat(path.join(folderOf(system), "lib", "dist", "bin.js"))).isFile()).toBe(true);
      expect((await fs.stat(path.join(folderOf(system), "runtime", runtime))).isFile()).toBe(true);
      expect(manifest, system).toEqual({
        manifest_version: "0.3",
        name: "reqseq",
        display_name: "ReqSeq",
        version,
        description: rootPackage.description,
        author: { name: rootPackage.author },
        server: {
          type: "binary",
          entry_point: `runtime/${runtime}`,
          mcp_config: {
            command: "${__dirname}/runtime/node",
            args: ["${__dirname}/lib/dist/bin.js", "mcp", "--recent"],
          },
        },
        compatibility: { platforms: [platform] },
      });
    }
  });

  it("[SR-269/AK-vqnr] each MCP bundle holds exactly the runtime, lib/, licence and notices next to bin/ in the archive of its system and version, and its macOS runtime keeps the executable bit", async (ctx) => {
    const archives = MCPB_SYSTEMS.map((system) =>
      path.join(deliveryDir, deliveryArtifactName(names, system, version)),
    );
    const missing = archives.find((archive) => !existsSync(archive));
    if (!built || missing !== undefined) {
      ctx.skip(built ? `not built: ${path.basename(missing ?? "")}` : notBuilt);
    }
    for (const system of MCPB_SYSTEMS) {
      const installed = await installDelivery(
        path.join(deliveryDir, deliveryArtifactName(names, system, version)),
        await tempFolder(),
      );
      expect(path.basename(installed)).toBe(deliveryFolderName(names, system, version));
      const home = path.join(installed, deliveryLayout(names, system).root);
      const expected = [
        ...(await filesOf(path.join(home, "runtime"), "runtime/")),
        ...(await filesOf(path.join(home, "lib"), "lib/")),
        ...(await Promise.all(
          ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.txt"].map(async (file): Promise<[string, string]> => [
            file,
            createHash("sha256")
              .update(await fs.readFile(path.join(home, file)))
              .digest("hex"),
          ]),
        )),
      ].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const files = (await filesOf(folderOf(system))).filter(([file]) => file !== "manifest.json");
      expect(files, system).toEqual(expected);
    }
    // The unpacked file has the bit the zip entry carries; Windows keeps no executable bit.
    if (process.platform !== "win32") {
      expect((await fs.stat(path.join(folderOf("mac"), "runtime", "node"))).mode & 0o111).toBe(0o111);
    }
  });

  it("[SR-269/AK-d01r] the start of the manifest runs the bundle of this system with its own runtime, without Node.js on the search path, and answers initialize and tools/list as reqseq mcp of the delivery", async (ctx) => {
    if (!built) {
      ctx.skip(notBuilt);
    }
    const system = MCPB_SYSTEMS.find(
      (s) => DELIVERY_TARGET[s].platform === process.platform && DELIVERY_TARGET[s].cpu === process.arch,
    );
    const artifact =
      system === undefined ? undefined : path.join(deliveryDir, deliveryArtifactName(names, system, version));
    if (system === undefined || artifact === undefined || !existsSync(artifact)) {
      ctx.skip(
        `no MCP bundle and delivery for ${process.platform} on ${process.arch} (macOS on arm64 and Windows only)`,
      );
    }
    const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository", git: true });
    fixtures.push(ws);
    const home = ws.path("home");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CACHE_HOME: home,
      LOCALAPPDATA: home,
    };
    // The search path without every folder that holds a Node.js, so only the bundle's own runtime can start it.
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
    const withoutNode = {
      ...env,
      [pathKey]: (env[pathKey] ?? "")
        .split(path.delimiter)
        .filter((dir) => dir !== "" && !["node", "node.exe"].some((file) => existsSync(path.join(dir, file))))
        .join(path.delimiter),
    };
    const cwd = await tempFolder();
    expect(spawnSync("node", ["--version"], { cwd, env: withoutNode }).error).toMatchObject({
      code: "ENOENT",
    });
    /** initialize and tools/list of a started server: its server info and its tools. */
    const answers = async (child: ChildProcessWithoutNullStreams): Promise<unknown> => {
      children.push(child);
      const client = new Client({ name: "delivery", version: "1" });
      await client.connect(new LineTransport(child.stdout, { write: (text) => child.stdin.write(text) }));
      const { tools } = await client.listTools();
      const server = client.getServerVersion();
      child.stdin.end();
      expect(await exited(child)).toBe(0);
      await client.close();
      return { server, tools };
    };
    // The start of the manifest, with the bundle's folder for ${__dirname}, from a folder that is no workspace and
    // with a home that has no list of recently opened workspaces.
    const bundle = folderOf(system ?? "mac");
    const { mcp_config: start } = (
      JSON.parse(await fs.readFile(path.join(bundle, "manifest.json"), "utf8")) as {
        server: { mcp_config: { command: string; args: string[] } };
      }
    ).server;
    const fromBundle = await answers(
      spawn(
        start.command.replaceAll("${__dirname}", bundle),
        start.args.map((arg) => arg.replaceAll("${__dirname}", bundle)),
        { cwd, stdio: "pipe", env: withoutNode },
      ),
    );
    const installed = await installDelivery(artifact ?? "", await tempFolder());
    const fromDelivery = await answers(
      launch(path.join(installed, deliveryLayout(names, system ?? "mac").launcher), ["mcp"], ws),
    );
    expect(fromBundle).toEqual(fromDelivery);
    expect(fromBundle).toMatchObject({ server: { version } });
  });
});
