// `reqseq serve api` and `reqseq mcp` in-process (ADR-0009); the built binaries are in test/e2e/servers.test.ts.
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { isDeepStrictEqual } from "node:util";
import type { CommandRuntime } from "@reqseq/core";
import {
  RECENT_WORKSPACES_FILE,
  cacheFolder,
  lockCacheFile,
  recentWorkspacesFolder,
  rememberWorkspace,
  createCommandRuntime,
  defineTestCommand,
  defineWorkspaceState,
  getCommandRuntime,
  loadContracts,
  Workspace,
} from "@reqseq/core";
import { LineTransport } from "@reqseq/mcp";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace, untilWatching } from "@reqseq/testkit";
import { Client } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { RunCliOptions } from "./main.js";
import { DOCS_FOLDER, EXIT, runCli, webFolder } from "./main.js";

const entry = (name: string) => ({
  name,
  title: "Test command",
  summary: `Test command ${name}.`,
  effect: "read",
  stage: 1,
  implements: ["SR-080"],
  arguments: [],
  input: { type: "object" },
  output: { type: "object" },
});

const failingState = defineWorkspaceState("fails-on-close", () => 1, {
  dispose: () => {
    throw new Error("dispose failed at /secret/path");
  },
});

const runtimeFor = (names: readonly string[]): CommandRuntime =>
  createCommandRuntime({
    contracts: loadContracts({ catalog: { "reqseq-catalog": 1, commands: names.map(entry) } }),
    validateOutput: true,
    commands: [
      defineTestCommand({ name: "test.root", run: (ctx) => Promise.resolve({ root: ctx.workspace.root }) }),
      // The MCP server sends the output of tool.guide with instructions as its instructions (SR-229).
      defineTestCommand({ name: "tool.guide", run: () => Promise.resolve({ guide: "Test guide" }) }),
      defineTestCommand({
        name: "test.closeFails",
        run: (ctx) => Promise.resolve({ state: ctx.workspace.get(failingState) }),
      }),
    ].filter((c) => names.includes(c.name)),
  });

const runtime = runtimeFor(["test.root", "test.closeFails", "tool.guide"]);

class Sink {
  text = "";
  write(text: string): boolean {
    this.text += text;
    return true;
  }
}

let fixture: FixtureWorkspace;

beforeEach(async () => {
  fixture = await createFixtureWorkspace({ files: { "reqseq-workspace.yaml": "reqseq-workspace: 1\n" } });
  // The cache folder of the OS user lands in the fixture on every OS.
  for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
    vi.stubEnv(name, fixture.path("home"));
  }
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fixture.cleanup();
});

interface Run extends RunCliOptions {
  /** Standard output, unless `stdout` was given. */
  readonly out: Sink;
  readonly err: Sink;
}

const options = (argv: string[], extra: Partial<RunCliOptions> = {}): Run => {
  const out = new Sink();
  const err = new Sink();
  return {
    argv,
    cwd: fixture.root,
    stdin: Readable.from([]),
    stdout: out,
    stderr: err,
    runtime,
    ...extra,
    out,
    err,
  };
};

const post = (
  port: number,
  token: string,
  name: string,
): Promise<{ status: number | undefined; body: unknown }> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: `/v1/commands/${name}`,
        headers: { authorization: `Bearer ${token}` },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });

/** Wait until the server has written its start lines. */
const started = async (sink: Sink): Promise<void> => {
  while (!sink.text.includes("Stop with Ctrl-C.")) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe("reqseq serve api", () => {
  it("serves the workspace of the current folder until the signal aborts, then exits 0", async () => {
    const controller = new AbortController();
    const opts = options(["serve", "api"], { signal: controller.signal });
    const exit = runCli(opts);
    await started(opts.out);
    const file = path.join(cacheFolder(fixture.root), "api.json");
    expect(opts.out.text).toMatch(/^ReqSeq API on http:\/\/127\.0\.0\.1:(\d+)/);
    expect(opts.out.text).toContain(`Port and token: ${file}\n`);
    const endpoint = JSON.parse(await fs.readFile(file, "utf8")) as { port: number; token: string };
    expect(await post(endpoint.port, endpoint.token, "test.root")).toEqual({
      status: 200,
      body: { root: fixture.root },
    });
    controller.abort();
    expect(await exit).toBe(EXIT.ok);
    // The API listens once the workspace is loaded (SR-082); the line says why it takes a while.
    expect(opts.err.text).toBe("Loading the workspace...\n");
  });

  it("takes --port and --workspace", async () => {
    await fs.mkdir(fixture.path("other"));
    const controller = new AbortController();
    const opts = options(["serve", "api", "--port", "0", "--workspace", "other"], {
      signal: controller.signal,
    });
    const exit = runCli(opts);
    await started(opts.out);
    controller.abort();
    expect(await exit).toBe(EXIT.ok);
    expect(opts.out.text).toContain(cacheFolder(fixture.path("other")));
  });

  it("stops without listening when it is stopped while the workspace loads (SR-082)", async () => {
    const controller = new AbortController();
    controller.abort();
    const opts = options(["serve", "api"], { signal: controller.signal });
    expect(await runCli(opts)).toBe(EXIT.ok);
    expect(opts.out.text).toBe("");
    await expect(fs.stat(path.join(cacheFolder(fixture.root), "api.json"))).rejects.toThrow();
  });

  it("refuses a second API before it loads the workspace (ADR-0009)", async () => {
    const lock = await lockCacheFile(cacheFolder(fixture.root), "api.json");
    const opts = options(["serve", "api"]);
    expect(await runCli(opts)).toBe(EXIT.usage);
    expect(opts.err.text).toMatch(
      /^error input\.invalid: A ReqSeq API for this working copy runs already or is starting/,
    );
    await lock?.release();
  });

  it("keeps its workspace current with files changed outside the tool (SR-007)", async () => {
    const changed = await createFixtureWorkspace({ fixture: "SR-007/external-changes" });
    try {
      const controller = new AbortController();
      const opts = options(["serve", "api"], {
        cwd: changed.root,
        signal: controller.signal,
        runtime: getCommandRuntime(),
      });
      const exit = runCli(opts);
      await started(opts.out);
      const endpoint = JSON.parse(
        await fs.readFile(path.join(cacheFolder(changed.root), "api.json"), "utf8"),
      ) as {
        port: number;
        token: string;
      };
      const statuses = async (): Promise<readonly string[]> =>
        (
          (await post(endpoint.port, endpoint.token, "metamodel.get")).body as { statuses: { key: string }[] }
        ).statuses.map((s) => s.key);
      expect(await statuses()).toEqual(["draft", "approved"]);
      const model = changed.path("metamodel/model.yaml");
      const original = await fs.readFile(model, "utf8");
      const withStatus = (key: string): string =>
        original.replace(
          "  - { key: approved, name: Approved }\n",
          `  - { key: approved, name: Approved }\n  - { key: ${key}, name: ${key} }\n`,
        );
      // A probe first: FSEvents (macOS) starts asynchronously and may miss the first change.
      await untilWatching({
        probe: () => fs.writeFile(model, withStatus("probe")),
        seen: async () => (await statuses()).includes("probe"),
      });
      await fs.writeFile(model, withStatus("rejected"));
      // Poll until the server shows the new file; how soon events arrive differs between systems.
      const start = performance.now();
      while (!(await statuses()).includes("rejected") && performance.now() - start < 10_000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(await statuses()).toEqual(["draft", "approved", "rejected"]);
      controller.abort();
      expect(await exit).toBe(EXIT.ok);
    } finally {
      await changed.cleanup();
    }
  });

  it("refuses a port that is not a number from 0 to 65535 (exit 2)", async () => {
    for (const port of ["abc", "-1", "70000", ""]) {
      const opts = options(["serve", "api", "--port", port]);
      expect(await runCli(opts)).toBe(EXIT.usage);
      // Refused before the workspace loads.
      expect(opts.err.text).toMatch(/^error input\.invalid: Port must be a whole number/);
    }
  });

  it("[SR-079/AK-yvqq] offers no option to listen on another address", async () => {
    const opts = options(["serve", "api", "--help"]);
    expect(await runCli(opts)).toBe(EXIT.ok);
    const flags = opts.out.text.match(/--[a-z-]+/g);
    expect([...new Set(flags)].sort()).toEqual(["--help", "--port", "--workspace"]);
    const mcp = options(["mcp", "--help"]);
    expect(await runCli(mcp)).toBe(EXIT.ok);
    expect([...new Set(mcp.out.text.match(/--[a-z-]+/g))].sort()).toEqual([
      "--help",
      "--recent",
      "--search",
      "--search-from-env",
      "--workspace",
    ]);
  });
});

/** The body of GET `target` on the docs server at `port`. */
const fetchDocs = (port: number, target: string): Promise<{ status: number | undefined; body: string }> =>
  new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: target, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.on("error", reject);
  });

describe("reqseq serve docs", () => {
  it("[SR-141/AK-dbrz] serves the documentation site without a workspace, prints its address, and stops with the signal", async () => {
    await fs.mkdir(fixture.path("site"));
    await fs.writeFile(fixture.path("site/index.html"), "<title>ReqSeq</title>");
    const controller = new AbortController();
    // No workspace anywhere upwards of the folder it runs in.
    const opts = options(["serve", "docs", "--port", "0"], {
      cwd: fixture.path("site"),
      docsFolder: fixture.path("site"),
      signal: controller.signal,
    });
    const exit = runCli(opts);
    await started(opts.out);
    const port = Number(
      /^ReqSeq documentation on http:\/\/127\.0\.0\.1:(\d+)\/\nStop with Ctrl-C\.\n$/.exec(
        opts.out.text,
      )?.[1],
    );
    expect(await fetchDocs(port, "/")).toEqual({ status: 200, body: "<title>ReqSeq</title>" });
    controller.abort();
    expect(await exit).toBe(EXIT.ok);
    expect(opts.err.text).toBe("");
  });

  it("exits with an error when the installation has no documentation", async () => {
    const opts = options(["serve", "docs"], { docsFolder: fixture.path("missing") });
    expect(await runCli(opts)).toBe(EXIT.usage);
    expect(opts.err.text).toContain("error file.folder-missing: No documentation in ");
  });

  it("looks for the site in the docs folder of the CLI package", () => {
    expect(DOCS_FOLDER).toBe(path.resolve(import.meta.dirname, "..", "docs"));
  });

  it("refuses a port that is no number", async () => {
    const opts = options(["serve", "docs", "--port", "x"]);
    expect(await runCli(opts)).toBe(EXIT.usage);
    expect(opts.err.text).toMatch(/^error input\.invalid: Port must be a whole number/);
  });
});

describe("reqseq mcp", () => {
  const session = async (signal?: AbortSignal, rt: CommandRuntime = runtime, cwd = fixture.root) => {
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const opts = options(["mcp"], {
      cwd,
      stdin: toServer,
      stdout: { write: (text: string) => toClient.write(text) },
      runtime: rt,
      ...(signal === undefined ? {} : { signal }),
    });
    const exit = runCli(opts);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new LineTransport(toClient, { write: (text) => toServer.write(text) }));
    return { client, exit, end: () => toServer.end(), stderr: opts.err };
  };

  it("serves MCP on standard input and output until the input ends, then exits 0", async () => {
    const { client, exit, end, stderr } = await session();
    const result = await client.callTool({ name: "test_root", arguments: {} });
    expect(result.structuredContent).toEqual({ root: fixture.root });
    end();
    expect(await exit).toBe(EXIT.ok);
    expect(stderr.text).toBe("");
    await client.close();
  });

  // Folders the workspace cannot be read from: none, a faulty workspace file, a metamodel that cannot be read.
  const unreadable: Record<string, Record<string, string>> = {
    "without a workspace": {},
    "with a faulty workspace file": { "reqseq-workspace.yaml": "reqseq-workspace: 2\n" },
    "with a metamodel that cannot be read": {
      "reqseq-workspace.yaml":
        'reqseq-workspace: 1\nname: Station\nrepositories:\n  - { name: main, url: "", main: true }\nmetamodel: { repository: main, path: metamodel }\n',
      "metamodel/broken.yaml": "reqseq-metamodel: 1\ntypes: [ {\n",
    },
  };

  it.each(Object.entries(unreadable))(
    "[SR-229/AK-gzbz] starts in a folder %s, with the MCP server instructions of tool.guide",
    async (_, files) => {
      // Outside the fixture, whose workspace file the command line would find above the folder.
      const empty = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-mcp-empty-"));
      onTestFinished(() => fs.rm(empty, { recursive: true, force: true }));
      for (const [file, text] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(empty, file)), { recursive: true });
        await fs.writeFile(path.join(empty, file), text);
      }
      const product = getCommandRuntime();
      const toServer = new PassThrough();
      const toClient = new PassThrough();
      const opts = options(["mcp"], {
        cwd: empty,
        stdin: toServer,
        stdout: { write: (text: string) => toClient.write(text) },
        runtime: product,
      });
      const exit = runCli(opts);
      const client = new Client({ name: "test", version: "1" });
      await client.connect(new LineTransport(toClient, { write: (text) => toServer.write(text) }));
      const instructions = client.getInstructions() ?? "";
      toServer.end();
      expect(await exit).toBe(EXIT.ok);
      await client.close();
      const folder = new Workspace(empty);
      onTestFinished(() => folder.close());
      const expected = await product.invoke("tool.guide", { instructions: true }, { workspace: folder });
      expect(instructions).toBe((expected as { guide: string }).guide);
      expect(instructions).toContain('`tool_guide` with `{"names":"mcp"}`');
      expect(instructions).not.toContain("Station");
    },
  );

  it("[SR-007/AK-p27v] has search, relations and status of 1,000 files changed by a pull current within 10 seconds", async () => {
    const count = 1000;
    const uuid = (n: number): string => `0f1e2d3c-4b5a-4968-8776-${n.toString(16).padStart(12, "0")}`;
    const need = uuid(count + 1);
    const files = (title: string, status: string): Record<string, string> =>
      Object.fromEntries(
        Array.from({ length: count }, (_, i) => [
          `pulled/SR-${uuid(i + 1).slice(-12)}.md`,
          `---\nid: ${uuid(i + 1)}\ntype: system-requirement\nstatus: ${status}\ntitle: ${title} ${String(i + 1)}\nderives-from:\n  - { id: ${need}, version: "n1:dfd74d650df581e5" }\n---\n`,
        ]),
      );
    const changed = await createFixtureWorkspace({ fixture: "SR-007/external-changes", git: true });
    // Registered first, so the folder goes after the server that watches it stopped.
    onTestFinished(() => changed.cleanup());
    const before = await changed.commitFiles(files("Before", "draft"));
    const upstream = await changed.commitFiles(
      {
        ...files("Pulled", "approved"),
        [`needs/N-${need.slice(-12)}.md`]: `---\nid: ${need}\ntype: need\nstatus: draft\ntitle: Gusts\n---\n`,
      },
      { parent: before, message: "upstream" },
    );
    await changed.git(["reset", "--quiet", "--hard", before]);
    const open = () => session(undefined, getCommandRuntime(), changed.root);
    let server = await open();
    const stop = async (): Promise<void> => {
      server.end();
      await server.exit;
      await server.client.close();
    };
    onTestFinished(stop);
    const total = async (name: string, input: Record<string, unknown>): Promise<unknown> =>
      (
        (await server.client.callTool({ name, arguments: { ...input, limit: 1 } })).structuredContent as
          { total?: number } | undefined
      )?.total;
    const approved = { selection: { where: { status: ["approved"] } } };
    const old = await total("element_list", approved);
    expect(await total("element_search", { query: "pulled" })).toBe(0);
    // A probe first: FSEvents (macOS) starts asynchronously and may miss the first change.
    // Each probe has a word of its own, since a server started anew reads the last one without its watch.
    let probe = "";
    await untilWatching({
      probe: async (attempt) => {
        probe = `probe${String(attempt)}`;
        await changed.write(
          "needs/N-0f1e2d3c4b5a.md",
          `---\nid: 0f1e2d3c-4b5a-4968-8776-0f1e2d3c4b5a\ntype: need\nstatus: draft\ntitle: ${probe}\n---\n`,
        );
      },
      seen: async () => (await total("element_search", { query: probe })) === 1,
      // A recursive watch on macOS can stay silent for good (#2906): only a new server hears changes again.
      restart: async () => {
        await stop();
        server = await open();
        await total("element_search", { query: "pulled" });
      },
    });

    await changed.git(["merge", "--quiet", "--ff-only", upstream]);
    const start = performance.now();
    const current = async (): Promise<unknown[]> => [
      await total("element_search", { query: "pulled" }),
      // Without the need, the relations have no target.
      await total("trace_related", { direction: "children", refs: [need] }),
      await total("element_list", approved),
    ];
    const expected = [count, count, Number(old) + count];
    let seen = await current();
    let elapsed = performance.now() - start;
    while (!isDeepStrictEqual(seen, expected) && elapsed <= 10_000) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      seen = await current();
      elapsed = performance.now() - start;
    }
    expect(seen).toEqual(expected);
    expect(elapsed).toBeLessThanOrEqual(10_000);
  }, 60_000);

  it("stops at the signal", async () => {
    const controller = new AbortController();
    const { client, exit } = await session(controller.signal);
    controller.abort();
    expect(await exit).toBe(EXIT.ok);
    await client.close();
  });

  it("exits 3 when the workspace cannot be closed, with its cause and without absolute paths", async () => {
    const { client, exit, end, stderr } = await session();
    await client.callTool({ name: "test_closeFails", arguments: {} });
    end();
    expect(await exit).toBe(EXIT.internal);
    expect(stderr.text).toBe(
      "error internal: Internal error in the command line\ncause: AggregateError: disposing workspace state failed\n",
    );
    expect(stderr.text).not.toContain("secret");
    await client.close();
  });
});

describe("reqseq mcp without a fixed workspace (SR-266)", () => {
  /** A folder outside the fixture, whose workspace file the search would find above it. */
  const outside = async (folders: Record<string, boolean> = {}): Promise<string> => {
    const top = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-mcp-find-")));
    onTestFinished(() => fs.rm(top, { recursive: true, force: true, maxRetries: 3 }));
    for (const [name, workspace] of Object.entries(folders)) {
      await fs.mkdir(path.join(top, name), { recursive: true });
      if (workspace) {
        await fs.writeFile(path.join(top, name, "reqseq-workspace.yaml"), "reqseq-workspace: 1\n");
      }
    }
    return top;
  };

  /** `reqseq mcp <args>` in `cwd` with a connected client; `close` ends the session and returns the exit code. */
  const connect = async (args: string[], cwd: string, rt: CommandRuntime = runtime) => {
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const opts = options(["mcp", ...args], {
      cwd,
      stdin: toServer,
      stdout: { write: (text: string) => toClient.write(text) },
      runtime: rt,
    });
    const exit = runCli(opts);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new LineTransport(toClient, { write: (text) => toServer.write(text) }));
    const root = async (): Promise<unknown> => {
      const result = await client.callTool({ name: "test_root", arguments: {} });
      return result.isError === true
        ? JSON.parse((result.content as { text: string }[])[0]?.text ?? "")
        : (result.structuredContent as { root: string }).root;
    };
    const close = async (): Promise<number> => {
      toServer.end();
      const code = await exit;
      await client.close();
      return code;
    };
    return { client, root, close, stderr: opts.err };
  };

  it("[SR-266/AK-tzmn] --search finds the workspace upwards, else the one folder directly below", async () => {
    const top = await outside({
      repo: false,
      "repo/spec": true,
      "repo/reqseq-practices": true,
      "repo/src/deep": false,
    });
    const below = await connect(["--search"], path.join(top, "repo"));
    expect(await below.root()).toBe(path.join(top, "repo", "spec"));
    expect(await below.close()).toBe(EXIT.ok);
    await fs.writeFile(path.join(top, "repo", "reqseq-workspace.yaml"), "reqseq-workspace: 1\n");
    const above = await connect(["--search"], path.join(top, "repo", "src", "deep"));
    expect(await above.root()).toBe(path.join(top, "repo"));
    expect(await above.close()).toBe(EXIT.ok);
  });

  it("[SR-266/AK-tzmn] --search-from-env starts in the folder the variable names, else in the working folder", async () => {
    const top = await outside({ project: false, "project/spec": true, cwd: false, "cwd/model": true });
    vi.stubEnv("REQSEQ_TEST_PROJECT", path.join(top, "project"));
    const named = await connect(["--search-from-env", "REQSEQ_TEST_PROJECT"], path.join(top, "cwd"));
    expect(await named.root()).toBe(path.join(top, "project", "spec"));
    expect(await named.close()).toBe(EXIT.ok);
    vi.stubEnv("REQSEQ_TEST_PROJECT", "project");
    const relative = await connect(["--search-from-env", "REQSEQ_TEST_PROJECT"], path.join(top, "cwd"));
    expect(await relative.root()).toBe(path.join(top, "cwd", "model"));
    expect(await relative.close()).toBe(EXIT.ok);
  });

  it("[SR-266/AK-tzmn] --search takes none of several below and names them when a command needs one", async () => {
    const top = await outside({ a: true, b: true });
    const session = await connect(["--search"], top);
    expect(await session.root()).toEqual({
      code: "workspace.not-found",
      message: `No workspace taken: several folders directly below ${top} hold reqseq-workspace.yaml: a, b; name one with --workspace`,
      details: { file: "reqseq-workspace.yaml", below: ["a", "b"] },
    });
    expect(await session.close()).toBe(EXIT.ok);
  });

  it("[SR-266/AK-tzmn] --search without a workspace found counts the start as a folder without --workspace", async () => {
    const top = await outside();
    const session = await connect(["--search"], top);
    expect(await session.root()).toBe(top);
    expect(await session.close()).toBe(EXIT.ok);
  });

  const listText = async (): Promise<string | undefined> =>
    fs.readFile(path.join(recentWorkspacesFolder(), RECENT_WORKSPACES_FILE), "utf8").catch(() => undefined);

  it("[SR-266/AK-f5jx] --recent takes the first entry of the list and no other, and leaves the list as it is", async () => {
    const top = await outside({ older: true, newer: true });
    await rememberWorkspace(path.join(top, "older"), { now: new Date(Date.UTC(2026, 0, 1)) });
    await rememberWorkspace(path.join(top, "newer"), { now: new Date(Date.UTC(2026, 0, 2)) });
    const before = await listText();
    const session = await connect(["--recent"], fixture.root);
    expect(await session.root()).toBe(path.join(top, "newer"));
    expect(await session.close()).toBe(EXIT.ok);
    await fs.rm(path.join(top, "newer", "reqseq-workspace.yaml"));
    const none = await connect(["--recent"], fixture.root);
    expect(await none.root()).toEqual({
      code: "workspace.not-found",
      message: `No workspace is open: ${path.join(top, "newer")}, the first entry of the list of recently opened workspaces, holds no reqseq-workspace.yaml; open or create a workspace in the web UI, then call again`,
      details: { file: "reqseq-workspace.yaml" },
    });
    expect(await none.close()).toBe(EXIT.ok);
    expect(await listText()).toBe(before);
  });

  it("[SR-266/AK-f5jx] --recent without an entry looks again at each command, then keeps the workspace it takes and records the connection", async () => {
    const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
    onTestFinished(() => ws.cleanup());
    const session = await connect(["--recent"], fixture.root, getCommandRuntime());
    const call = (name: string) => session.client.callTool({ name, arguments: {} });
    const refused = await call("workspace_agents");
    expect(refused.isError).toBe(true);
    expect(JSON.parse((refused.content as { text: string }[])[0]?.text ?? "")).toEqual({
      code: "workspace.not-found",
      message:
        "No workspace is open: the list of recently opened workspaces has no entry or cannot be read; open or create a workspace in the web UI, then call again",
    });
    // workspace.recent needs no workspace and does not look.
    expect((await call("workspace_recent")).structuredContent).toMatchObject({ workspaces: [] });
    await rememberWorkspace(ws.root);
    const takenAt = Date.now();
    interface Agents {
      connected: { client: string; since: string }[];
    }
    let agents = (await call("workspace_agents")).structuredContent as Agents;
    // The recording is written in the background; SR-228 AK1 asks from 1 s after the connection on.
    for (let tries = 0; agents.connected.length === 0 && tries < 100; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      agents = (await call("workspace_agents")).structuredContent as Agents;
    }
    expect(agents.connected).toHaveLength(1);
    expect(agents.connected[0]?.client).toBe("test");
    expect(Date.parse(agents.connected[0]?.since ?? "")).toBeGreaterThanOrEqual(takenAt - 1000);
    // Kept while the process runs, even when the list changes.
    const other = await outside({ other: true });
    await rememberWorkspace(path.join(other, "other"));
    const status = (await call("workspace_status")).structuredContent as Record<string, unknown>;
    expect(JSON.stringify(status)).not.toContain(other);
    expect(await session.close()).toBe(EXIT.ok);
  });

  it("[SR-229/AK-hyqj] --recent without a workspace gives the guide with its reason and the web UI as the next step, and looks again", async () => {
    // The working folder holds a workspace, which --recent does not take (SR-266 AK2).
    const top = await outside({ here: true });
    const session = await connect(["--recent"], path.join(top, "here"), getCommandRuntime());
    const guide = async (): Promise<string> => {
      const result = await session.client.callTool({ name: "tool_guide", arguments: { names: "mcp" } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      return (result.structuredContent as { guide: string }).guide;
    };
    const values = "come from the files of this workspace";
    const without = await guide();
    expect(without).toContain(
      "Reason: No workspace is open: the list of recently opened workspaces has no entry or cannot be read; open or create a workspace in the web UI, then call again.\nNext step: open or create a workspace in the web UI.\n",
    );
    expect(without).not.toContain("workspace_init");
    expect(without).not.toContain(values);
    const write = await session.client.callTool({
      name: "tool_guide",
      arguments: { skill: true, write: true },
    });
    expect(write.isError).toBe(true);
    expect(JSON.parse((write.content as { text: string }[])[0]?.text ?? "")).toMatchObject({
      code: "workspace.not-found",
    });
    await expect(fs.readdir(path.join(top, "here"))).resolves.toEqual(["reqseq-workspace.yaml"]);
    const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
    onTestFinished(() => ws.cleanup());
    await rememberWorkspace(ws.root);
    expect(await guide()).toContain(values);
    expect(await session.close()).toBe(EXIT.ok);
  });

  it("[SR-229/AK-hyqj] --search that takes none of several workspaces gives the guide with its reason and no call that creates one", async () => {
    const top = await outside({ a: true, b: true });
    const session = await connect(["--search"], top, getCommandRuntime());
    const result = await session.client.callTool({ name: "tool_guide", arguments: { names: "mcp" } });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    const { guide } = result.structuredContent as { guide: string };
    // The path stands escaped for Markdown (guideValue), so only the text around it is compared.
    expect(guide).toContain("Reason: No workspace taken: several folders directly below ");
    expect(guide).toContain(" hold reqseq-workspace.yaml: a, b; name one with --workspace.\n");
    expect(guide).not.toContain("workspace_init");
    expect(guide).not.toContain("Next step");
    expect(guide).not.toContain("come from the files of this workspace");
    expect(await session.close()).toBe(EXIT.ok);
  });

  it("[SR-256/AK-mh43] --recent without a workspace takes an entry off the list", async () => {
    const top = await outside({ gone: true });
    const session = await connect(["--recent"], top, getCommandRuntime());
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await session.client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      return result.structuredContent as Record<string, unknown>;
    };
    const gone = path.join(top, "gone");
    await rememberWorkspace(gone);
    await fs.rm(path.join(gone, "reqseq-workspace.yaml"));
    // The first entry holds no workspace, so the server still has none.
    expect(await call("workspace_forget", { roots: [gone] })).toMatchObject({ removed: [gone] });
    expect(await call("workspace_recent", {})).toMatchObject({ workspaces: [] });
    expect(await session.close()).toBe(EXIT.ok);
  });

  it.each([
    ["--recent", [] as string[]],
    ["--search", ["a", "b"]],
  ])(
    "[SR-266/AK-pgmb] %s without a workspace answers initialize with its instructions",
    async (flag, folders) => {
      const top = await outside(Object.fromEntries(folders.map((name) => [name, true])));
      const session = await connect([flag], top);
      expect(session.client.getInstructions()).toBe("Test guide");
      expect(await session.close()).toBe(EXIT.ok);
    },
  );

  it("[SR-266/AK-tzny] refuses two of --workspace, --search, --search-from-env and --recent, one twice, or no name", async () => {
    const lines: [string[], string][] = [
      [
        ["--search", "--recent"],
        "error: --search and --recent both given; give one of --workspace, --search, --search-from-env and --recent",
      ],
      [
        ["--workspace", ".", "--search"],
        "error: --workspace and --search both given; give one of --workspace, --search, --search-from-env and --recent",
      ],
      [
        ["--recent", "--search-from-env", "X"],
        "error: --recent and --search-from-env both given; give one of --workspace, --search, --search-from-env and --recent",
      ],
      [["--recent", "--recent"], "error: --recent given twice; give it once"],
      [["--search", "--search"], "error: --search given twice; give it once"],
      [["--workspace", ".", "--workspace", "."], "error: --workspace given twice; give it once"],
      [
        ["--search-from-env", "X", "--search-from-env", "X"],
        "error: --search-from-env given twice; give it once",
      ],
      [
        ["--search-from-env", "X", "--search-from-env", "Y"],
        "error: --search-from-env takes one value, given twice: X and Y; give it once",
      ],
      [["--search-from-env", ""], "error: --search-from-env needs the name of an environment variable"],
      [
        ["--search-from-env", "--recent"],
        "error: --search-from-env needs the name of an environment variable",
      ],
      [["--search-from-env"], "error: option '--search-from-env <name>' argument missing"],
    ];
    for (const [args, message] of lines) {
      const opts = options(["mcp", ...args]);
      expect(await runCli(opts), args.join(" ")).toBe(EXIT.usage);
      expect(opts.err.text, args.join(" ")).toBe(`${message}\n`);
      expect(opts.out.text, args.join(" ")).toBe("");
    }
  });
  describe("workspace_switch (SR-271)", () => {
    /** A copy of the fixture workspace "Weather station", closed after the test. */
    const station = async (): Promise<string> => {
      const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
      onTestFinished(() => ws.cleanup());
      return ws.root;
    };

    /** `reqseq mcp <args>` with the product runtime, and a call that gives the output or the error object. */
    const product = async (args: string[], cwd = fixture.root) => {
      const session = await connect(args, cwd, getCommandRuntime());
      const call = async (name: string, input: Record<string, unknown> = {}): Promise<unknown> => {
        const result = await session.client.callTool({ name, arguments: input });
        return result.isError === true
          ? JSON.parse((result.content as { text: string }[])[0]?.text ?? "")
          : result.structuredContent;
      };
      const root = async (): Promise<unknown> =>
        ((await call("tool_info")) as { workspace: { path: string } }).workspace.path;
      /**
       * Waits until the server runs on `expected`: at the start it takes the first entry only when the bounded
       * check of the process answers within 1 s, and else looks again at the next command.
       */
      const ready = async (expected: string): Promise<void> => {
        for (let tries = 0; tries < 50; tries += 1) {
          const info = (await call("tool_info")) as { workspace?: { path: string } };
          if (info.workspace?.path === expected) {
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error(`The server did not take ${expected}`);
      };
      /** `workspace_switch`, again while the entry did not answer within 1 s, as on a loaded machine. */
      const switchTo = async (input: Record<string, unknown> = {}): Promise<unknown> => {
        let answer = await call("workspace_switch", input);
        for (
          let tries = 0;
          tries < 5 && String((answer as { message?: unknown }).message).includes("did not answer within");
          tries += 1
        ) {
          answer = await call("workspace_switch", input);
        }
        return answer;
      };
      return { ...session, call, root, ready, switchTo };
    };

    interface Agents {
      readonly connected: { client: string; since: string }[];
      readonly last: { client: string; at: string } | null;
    }

    it("[SR-271/AK-ppqk] [SR-266/AK-f5jx] --recent switches to the first entry without a restart, from a workspace and from none, and keeps it until the next switch", async () => {
      const a = await station();
      const b = await station();
      await rememberWorkspace(a);
      const session = await product(["--recent"]);
      await session.ready(a);
      await rememberWorkspace(b);
      // Kept while the list changes, until a switch.
      expect(await session.root()).toBe(a);
      expect(await session.switchTo()).toEqual({
        answer: `Switched from ${a} (Weather station) to ${b} (Weather station). Read the agent guide again with tool_guide.`,
        switched: true,
        workspace: { path: b, name: "Weather station" },
        previous: { path: a, name: "Weather station" },
      });
      expect(await session.root()).toBe(b);
      expect(await session.close()).toBe(EXIT.ok);

      // From none: the first entry holds no workspace at the start. A metamodel that cannot be read does not stop
      // the switch; commands report it as always.
      const broken = await station();
      await fs.writeFile(path.join(broken, "metamodel", "standard-model.yaml"), "types: [\n");
      const empty = await outside({ empty: false });
      await rememberWorkspace(broken);
      await rememberWorkspace(path.join(empty, "empty"));
      const none = await product(["--recent"]);
      expect(await none.switchTo({ path: broken })).toMatchObject({
        switched: true,
        workspace: { path: broken, name: "Weather station" },
        previous: null,
      });
      expect(await none.call("workspace_status")).not.toMatchObject({ code: "workspace.not-found" });
      expect(await none.close()).toBe(EXIT.ok);
    });

    it("[SR-271/AK-ppqk] switches to a workspace whose further repository is missing, which its status names", async () => {
      const ws = await createFixtureWorkspace({ fixture: "SR-004/three-repositories" });
      onTestFinished(() => ws.cleanup());
      const system = ws.path("system");
      await fs.rm(ws.path("sensor"), { recursive: true });
      const a = await station();
      await rememberWorkspace(a);
      const session = await product(["--recent"]);
      await session.ready(a);
      await rememberWorkspace(system);
      expect(await session.switchTo()).toMatchObject({
        switched: true,
        workspace: { path: system, name: "Weather station" },
        previous: { path: a },
      });
      const status = (await session.call("workspace_status")) as {
        repositories: { name: string; available: boolean }[];
      };
      expect(status.repositories.map(({ name, available }) => [name, available])).toEqual([
        ["system", true],
        ["product", true],
        ["sensor", false],
      ]);
      expect(await session.close()).toBe(EXIT.ok);
    });

    it("[SR-271/AK-pjjd] takes the entry a path names, with a separator at the end too", async () => {
      const a = await station();
      const b = await station();
      await rememberWorkspace(b);
      await rememberWorkspace(a);
      const session = await product(["--recent"]);
      expect(await session.switchTo({ path: `${b}${path.sep}` })).toMatchObject({
        switched: true,
        workspace: { path: b },
      });
      expect(await session.root()).toBe(b);
      expect(await session.close()).toBe(EXIT.ok);
    });

    it("[SR-271/AK-b0fs] refuses without a list, a relative path and a path that names no entry, names the next step, and stays on its workspace", async () => {
      const a = await station();
      // No list yet: a workspace that was never opened, such as a fresh clone.
      const fresh = await product(["--recent"]);
      expect(await fresh.call("workspace_switch", { path: a })).toEqual({
        code: "workspace.not-found",
        message: `Not switched: ${a}: the list of recently opened workspaces has no entry or cannot be read; open the folder once in the ReqSeq web UI, which records it as opened, then call workspace_switch again`,
        details: { path: a },
      });
      expect(await fresh.close()).toBe(EXIT.ok);
      await rememberWorkspace(a);
      const session = await product(["--recent"]);
      await session.ready(a);
      expect(await session.call("workspace_switch", { path: "spec" })).toEqual({
        code: "input.invalid",
        message: "Not switched: spec is not absolute; name an entry as workspace_recent gives it",
        details: { field: "path", reason: "not-absolute", path: "spec" },
      });
      const other = path.join(a, "requirements");
      expect(await session.call("workspace_switch", { path: other })).toEqual({
        code: "workspace.not-found",
        message: `Not switched: ${other} names no entry of the list of recently opened workspaces; name one as workspace_recent gives it, or open the folder once in the ReqSeq web UI, which records it as opened, then call workspace_switch again`,
        details: { path: other },
      });
      expect(await session.root()).toBe(a);
      expect(await session.close()).toBe(EXIT.ok);
    });

    it("[SR-271/AK-bqg4] answers that it already runs on the chosen workspace, and its connection keeps its start", async () => {
      const a = await station();
      await rememberWorkspace(a);
      const session = await product(["--recent"]);
      await session.ready(a);
      let agents = (await session.call("workspace_agents")) as Agents;
      for (let tries = 0; agents.connected.length === 0 && tries < 100; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        agents = (await session.call("workspace_agents")) as Agents;
      }
      expect(await session.switchTo()).toEqual({
        answer: `The server already runs on ${a} (Weather station).`,
        switched: false,
        workspace: { path: a, name: "Weather station" },
      });
      expect(((await session.call("workspace_agents")) as Agents).connected).toEqual(agents.connected);
      expect(await session.close()).toBe(EXIT.ok);
    });

    it("[SR-271/AK-wyc1] refuses on a server started with --workspace, --search, --search-from-env or none of them, also with a relative path, and names how", async () => {
      const a = await station();
      await rememberWorkspace(a);
      vi.stubEnv("REQSEQ_TEST_PROJECT", a);
      const starts: [string[], string, string][] = [
        [["--workspace", a], "started with --workspace", "workspace"],
        [["--search"], "started with --search", "search"],
        [["--search-from-env", "REQSEQ_TEST_PROJECT"], "started with --search-from-env", "search-from-env"],
        [[], "started without --workspace, --search, --search-from-env or --recent", "folder"],
      ];
      for (const [args, why, start] of starts) {
        const session = await product(args, a);
        for (const input of [{}, { path: "relative" }]) {
          expect(await session.call("workspace_switch", input)).toEqual({
            code: "workspace.fixed",
            message: `Not switched: this MCP server was ${why}; only a server started with --recent switches its workspace`,
            details: { start },
          });
        }
        expect(await session.root()).toBe(a);
        expect(await session.close()).toBe(EXIT.ok);
      }
    });

    it("[SR-271/AK-vk8h] counts the connection for the new workspace from the switch, and for the old one as ended then", async () => {
      const a = await station();
      const b = await station();
      await rememberWorkspace(a);
      const session = await product(["--recent"]);
      await session.ready(a);
      let agents = (await session.call("workspace_agents")) as Agents;
      for (let tries = 0; agents.connected.length === 0 && tries < 100; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        agents = (await session.call("workspace_agents")) as Agents;
      }
      expect(agents.connected).toHaveLength(1);
      await rememberWorkspace(b);
      const before = Date.now();
      expect(await session.switchTo()).toMatchObject({ switched: true });
      const after = Date.now();
      // From 1 s after the switch on: B names the connection since the switch (SR-228 AK1).
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const onB = (await session.call("workspace_agents")) as Agents;
      expect(onB.connected.map(({ client }) => client)).toEqual(["test"]);
      const since = Date.parse(onB.connected[0]?.since ?? "");
      expect(since).toBeGreaterThanOrEqual(before - 1000);
      expect(since).toBeLessThanOrEqual(after + 1000);
      // From 5 s after the switch on, on the command line: A names it as last connected at the switch (SR-228 AK2).
      await new Promise((resolve) => setTimeout(resolve, 4000));
      const cli = options(["workspace", "agents", "--workspace", a, "--json"], {
        runtime: getCommandRuntime(),
      });
      expect(await runCli(cli)).toBe(EXIT.ok);
      const onA = JSON.parse(cli.out.text) as Agents;
      expect(onA.connected).toEqual([]);
      expect(onA.last?.client).toBe("test");
      const at = Date.parse(onA.last?.at ?? "");
      expect(at).toBeGreaterThanOrEqual(before - 1000);
      // The end is written once the beat stopped, which may take AGENT_STOP_MS (2 s) of core, plus 1 s.
      expect(at).toBeLessThanOrEqual(after + 3000);
      expect(await session.close()).toBe(EXIT.ok);
    });

    it("[SR-271/AK-wngh] leaves the list of recently opened workspaces as it was, after a switch and after a refusal", async () => {
      const a = await station();
      const b = await station();
      await rememberWorkspace(a, { now: new Date(Date.UTC(2026, 0, 1)) });
      await rememberWorkspace(b, { now: new Date(Date.UTC(2026, 0, 2)) });
      const session = await product(["--recent"]);
      await session.ready(b);
      const before = await session.call("workspace_recent");
      const text = await listText();
      expect(await session.switchTo({ path: a })).toMatchObject({ switched: true });
      expect(await session.call("workspace_switch", { path: path.join(a, "x") })).toMatchObject({
        code: "workspace.not-found",
      });
      expect(await session.call("workspace_recent")).toEqual(before);
      expect(await listText()).toBe(text);
      expect(await session.close()).toBe(EXIT.ok);
    });

    describe("the origin in About ReqSeq (SR-161 AK5)", () => {
      /** The origin `tool_info` names. */
      const originOf = async (session: Awaited<ReturnType<typeof product>>): Promise<unknown> =>
        ((await session.call("tool_info")) as { workspace: { origin?: unknown } }).workspace.origin;

      /** `{ kind, at }` with `at` checked to lie between `before` and `after` (ms). */
      const timed = (origin: unknown, before: number, after: number): unknown => {
        const { at, ...rest } = origin as { at?: string };
        const time = Date.parse(at ?? "");
        expect([at, time >= before && time <= after]).toEqual([at, true]);
        return rest;
      };

      it("[SR-161/AK-gdzf] names a workspace named with --workspace, without a time", async () => {
        const a = await station();
        const session = await product(["--workspace", a], fixture.root);
        expect(await originOf(session)).toEqual({ kind: "workspace-option" });
        expect(await session.close()).toBe(EXIT.ok);
      });

      it("[SR-161/AK-gdzf] names a workspace found from the working folder without any of the four options", async () => {
        const a = await station();
        const session = await product([], path.join(a, "requirements"));
        expect(await session.root()).toBe(a);
        expect(await originOf(session)).toEqual({ kind: "working-folder" });
        expect(await session.close()).toBe(EXIT.ok);
      });

      it("[SR-161/AK-gdzf] names a workspace searched with --search", async () => {
        const a = await station();
        const session = await product(["--search"], a);
        expect(await originOf(session)).toEqual({ kind: "search" });
        expect(await session.close()).toBe(EXIT.ok);
      });

      it("[SR-161/AK-gdzf] names a workspace searched with --search-from-env", async () => {
        const a = await station();
        vi.stubEnv("REQSEQ_TEST_PROJECT", a);
        const session = await product(["--search-from-env", "REQSEQ_TEST_PROJECT"], fixture.root);
        expect(await session.root()).toBe(a);
        expect(await originOf(session)).toEqual({ kind: "search-from-env" });
        expect(await session.close()).toBe(EXIT.ok);
      });

      it("[SR-161/AK-gdzf] names a workspace taken from the list at the start with --recent, without a time", async () => {
        const a = await station();
        await rememberWorkspace(a);
        const session = await product(["--recent"]);
        expect(await session.root()).toBe(a);
        expect(await originOf(session)).toEqual({ kind: "recent-at-start" });
        expect(await session.close()).toBe(EXIT.ok);
      });

      it("[SR-161/AK-gdzf] names a workspace taken from the list after the start with --recent, with the time", async () => {
        const a = await station();
        const session = await product(["--recent"]);
        expect(await session.call("tool_info")).toMatchObject({ code: "workspace.not-found" });
        await rememberWorkspace(a);
        const before = Date.now();
        const origin = await originOf(session);
        const after = Date.now();
        expect(timed(origin, before, after)).toEqual({ kind: "recent-after-start" });
        expect(await session.root()).toBe(a);
        expect(await session.close()).toBe(EXIT.ok);
      });

      it("[SR-161/AK-gdzf] names a switched workspace with the time of the last switch that took one, from none or from another", async () => {
        const a = await station();
        const b = await station();
        // No entry at the start: the server has none until the switch.
        const session = await product(["--recent"]);
        await rememberWorkspace(a);
        const before = Date.now();
        expect(await session.switchTo()).toMatchObject({ switched: true, previous: null });
        const fromNone = await originOf(session);
        expect(timed(fromNone, before, Date.now())).toEqual({ kind: "switched" });
        // From A to B: a new time.
        await rememberWorkspace(b);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const beforeB = Date.now();
        expect(await session.switchTo()).toMatchObject({ switched: true, previous: { path: a } });
        const afterB = Date.now();
        const toB = await originOf(session);
        expect(timed(toB, beforeB, afterB)).toEqual({ kind: "switched" });
        expect(toB).not.toEqual(fromNone);
        // A switch to the workspace it runs on changes neither the origin nor its time.
        expect(await session.switchTo({ path: b })).toMatchObject({ switched: false });
        expect(await originOf(session)).toEqual(toB);
        expect(await session.close()).toBe(EXIT.ok);
      });
    });
  });
});

describe("reqseq ui", () => {
  /** A folder of page files: the UI server needs an index.html. */
  const pages = async (): Promise<string> => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-ui-pages-"));
    onTestFinished(() => fs.rm(folder, { recursive: true, force: true }));
    await fs.writeFile(path.join(folder, "index.html"), "<!doctype html><title>ReqSeq</title>");
    return folder;
  };

  /** A workspace the product's runtime reads. */
  const station = async (): Promise<string> => {
    const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
    onTestFinished(() => ws.cleanup());
    return ws.root;
  };

  /** Waits until `sink` holds `text`. */
  const until = async (sink: Sink, text: string): Promise<void> => {
    for (let waited = 0; !sink.text.includes(text); waited += 10) {
      if (waited > 15_000) {
        throw new Error(`Not seen: ${text}; seen: ${sink.text}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };

  const get = (url: string): Promise<number | undefined> =>
    new Promise((resolve, reject) => {
      http
        .get(url, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on("error", reject);
    });

  it("[SR-161/AK-gdzf] About ReqSeq names no origin of the workspace on the command line, the API and the web UI", async () => {
    const root = await station();
    const cli = options(["tool", "info", "--workspace", root, "--json"], { runtime: getCommandRuntime() });
    expect(await runCli(cli)).toBe(EXIT.ok);
    const fromCli = (JSON.parse(cli.out.text) as { workspace: object }).workspace;

    const stopApi = new AbortController();
    const api = options(["serve", "api", "--port", "0", "--workspace", root], {
      runtime: getCommandRuntime(),
      signal: stopApi.signal,
    });
    const apiExit = runCli(api);
    await started(api.out);
    const endpoint = JSON.parse(await fs.readFile(path.join(cacheFolder(root), "api.json"), "utf8")) as {
      port: number;
      token: string;
    };
    const fromApi = (await post(endpoint.port, endpoint.token, "tool.info")).body as { workspace: object };
    stopApi.abort();
    expect(await apiExit).toBe(EXIT.ok);

    const stopUi = new AbortController();
    const ui = options(["ui", "--no-open"], {
      cwd: root,
      runtime: getCommandRuntime(),
      webFolder: await pages(),
      signal: stopUi.signal,
    });
    const uiExit = runCli(ui);
    await until(ui.out, "Stop with Ctrl-C.\n");
    const url = new URL(/^ReqSeq UI on (\S+)$/m.exec(ui.out.text)?.[1] ?? "");
    const token = url.hash.replace("#token=", "");
    const fromUi = await new Promise<{ workspace: object }>((resolve, reject) => {
      const sent = http.request(
        {
          host: "127.0.0.1",
          port: Number(url.port),
          method: "POST",
          path: "/api/tool.info",
          agent: false,
          headers: { authorization: `Bearer ${token}`, "x-reqseq-workspace": "1" },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as { workspace: object });
          });
        },
      );
      sent.on("error", reject);
      sent.end("{}");
    });
    stopUi.abort();
    expect(await uiExit).toBe(EXIT.ok);

    for (const workspace of [fromCli, fromApi.workspace, fromUi.workspace]) {
      expect(workspace).toMatchObject({ path: root, name: "Weather station" });
      expect(workspace).not.toHaveProperty("origin");
    }
  });

  it("serves the workspace it finds, prints the address, opens it and stops at the signal", async () => {
    const controller = new AbortController();
    const opened: string[] = [];
    const opts = options(["ui"], {
      cwd: await station(),
      runtime: getCommandRuntime(),
      webFolder: await pages(),
      signal: controller.signal,
      openAddress: (url) => {
        opened.push(url);
        return Promise.resolve();
      },
    });
    const exit = runCli(opts);
    await until(opts.out, "Stop with Ctrl-C.\n");
    const url = /^ReqSeq UI on (\S+)$/m.exec(opts.out.text)?.[1] ?? "";
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]{43}$/);
    expect(opened).toEqual([url]);
    expect(await get(url)).toBe(200);
    controller.abort();
    expect(await exit).toBe(EXIT.ok);
    expect(opts.err.text).toBe("");
    await expect(get(url)).rejects.toThrow();
  });

  it("starts without a workspace where none is found, opens nothing with --no-open, and says when the opener fails", async () => {
    const empty = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-ui-empty-"));
    onTestFinished(() => fs.rm(empty, { recursive: true, force: true }));
    const controller = new AbortController();
    const opened: string[] = [];
    const quiet = options(["ui", "--no-open"], {
      cwd: empty,
      runtime: getCommandRuntime(),
      webFolder: await pages(),
      signal: controller.signal,
      openAddress: (url) => {
        opened.push(url);
        return Promise.resolve();
      },
    });
    const exit = runCli(quiet);
    await until(quiet.out, "Stop with Ctrl-C.\n");
    expect(quiet.err.text).toBe("No workspace found here: open or create one in the UI.\n");
    controller.abort();
    expect(await exit).toBe(EXIT.ok);
    expect(opened).toEqual([]);
    for (const failure of [new Error("xdg-open could not be started: ENOENT"), "gone"]) {
      const stop = new AbortController();
      const failing = options(["ui", "--workspace", await station()], {
        runtime: getCommandRuntime(),
        cwd: empty,
        webFolder: await pages(),
        signal: stop.signal,
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a reason that is no Error is named too
        openAddress: () => Promise.reject(failure),
      });
      const running = runCli(failing);
      await until(failing.err, "Open the address above yourself.\n");
      expect(failing.err.text).toContain(
        `No browser was opened (${failure instanceof Error ? failure.message : failure}). Open the address above yourself.\n`,
      );
      stop.abort();
      expect(await running).toBe(EXIT.ok);
    }
  });

  it("stops when the input it was given ends, as the desktop shell asks", async () => {
    let end = (): void => undefined;
    const ended = new Promise<void>((resolve) => (end = resolve));
    let asked = 0;
    const opts = options(["ui", "--no-open"], {
      cwd: await station(),
      runtime: getCommandRuntime(),
      webFolder: await pages(),
      inputEnded: () => {
        asked += 1;
        return ended;
      },
    });
    const exit = runCli(opts);
    await until(opts.out, "Stop with Ctrl-C.\n");
    const url = /^ReqSeq UI on (\S+)$/m.exec(opts.out.text)?.[1] ?? "";
    expect(await get(url)).toBe(200);
    expect(asked).toBe(1);
    end();
    expect(await exit).toBe(EXIT.ok);
    await expect(get(url)).rejects.toThrow();
  });

  it("does not start on an invalid port or a workspace that is missing", async () => {
    for (const argv of [
      ["ui", "--no-open", "--port", "x"],
      ["ui", "--no-open", "--port", "0"],
      ["ui", "--no-open", "--workspace", "gone"],
    ]) {
      const opts = options(argv, { webFolder: await pages() });
      expect([argv, await runCli(opts)]).toEqual([argv, EXIT.usage]);
      expect(opts.out.text).toBe("");
      expect(opts.err.text).toMatch(/^error (input\.invalid|workspace\.not-found)/);
    }
  });

  it("takes the pages of the delivery, else those of the checkout", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-ui-layout-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    const dist = path.join(root, "cli", "dist");
    const delivery = path.join(root, "cli", "web");
    const checkout = path.join(root, "web", "dist");
    expect(webFolder(dist)).toBe(delivery);
    await fs.mkdir(checkout, { recursive: true });
    await fs.writeFile(path.join(checkout, "index.html"), "");
    expect(webFolder(dist)).toBe(checkout);
    await fs.mkdir(delivery, { recursive: true });
    await fs.writeFile(path.join(delivery, "index.html"), "");
    expect(webFolder(dist)).toBe(delivery);
    // This checkout: its pages after `pnpm build`, else the delivery's folder, which is missing then.
    expect([
      path.join(import.meta.dirname, "..", "..", "web", "dist"),
      path.join(import.meta.dirname, "..", "web"),
    ]).toContain(webFolder());
  });
});

describe("server commands and the catalog", () => {
  it("refuses a catalog group named like a server command", async () => {
    const opts = options(["--help"], { runtime: runtimeFor(["serve.files"]) });
    expect(await runCli(opts)).toBe(EXIT.internal);
    expect(opts.err.text).toBe(
      "error internal: Internal error in the command line\ncause: Error: catalog group serve clashes with a command of the CLI\n",
    );
  });

  it("reports a server that cannot start on stderr (port in use: exit 2)", async () => {
    const blocker = http.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const { port } = blocker.address() as { port: number };
    const opts = options(["serve", "api", "--port", String(port)]);
    expect(await runCli(opts)).toBe(EXIT.usage);
    expect(opts.err.text).toMatch(
      /^Loading the workspace\.\.\.\nerror input\.invalid: Cannot listen on 127\.0\.0\.1 port \d+ \(EADDRINUSE\)/,
    );
    await new Promise((resolve) => blocker.close(resolve));
  });
});
