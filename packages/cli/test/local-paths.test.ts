// SR-142 on the local API, the MCP server and the command line: through API and MCP a command takes
// only local paths inside the repositories of the workspace (AK1, AK2); the command line takes the
// same path outside (AK3). The fixture SR-061/export has the Git repositories `system` (the workspace
// root) and `sensor`; `outside/` next to them belongs to no repository.
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { startApiServer } from "@reqseq/api";
import { Workspace, cacheFolder, createCommandRuntime } from "@reqseq/core";
import { LineTransport, serveMcp } from "@reqseq/mcp";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { Client } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EXIT, runCli } from "../src/index.js";

const runtime = createCommandRuntime();

/** A pytest-style JUnit file whose one test case names SR-0000b2 (system; it applies in the core) or SR-0000e1 (sensor). */
const junit = (shortId: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites><testsuite name="s" tests="1"><testcase classname="c" name="[${shortId}] works" time="0"/></testsuite></testsuites>\n`;

// The OS cache folder (the cache folder of every copy, ADR-0008) lies in a temporary folder on every OS.
let cacheHome = "";
beforeAll(async () => {
  cacheHome = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-cache-home-"));
  for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
    vi.stubEnv(name, cacheHome);
  }
});
// The setting unstubEnvs undoes every stub before each test (#2707): each test sets the folder again.
beforeEach(() => {
  for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
    vi.stubEnv(name, cacheHome);
  }
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fs.rm(cacheHome, { recursive: true, force: true, maxRetries: 3 });
});

const fixtures: FixtureWorkspace[] = [];
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((f) => f.cleanup()));
});

/** A Git copy of the fixture with `outside/delivery.xml`, `system/evidence/ci/run.xml` and `sensor/run.xml`. */
const fixture = async (): Promise<FixtureWorkspace> => {
  const ws = await createFixtureWorkspace({
    fixture: "SR-061/export",
    git: ["system", "sensor"],
    files: {
      "outside/delivery.xml": junit("SR-0000b2"),
      "system/evidence/ci/run.xml": junit("SR-0000b2"),
      "sensor/run.xml": junit("SR-0000e1"),
    },
  });
  fixtures.push(ws);
  return ws;
};

/** The files of `outside/` with their text, and the Git status of both repositories: what a refused call must leave. */
const state = async (ws: FixtureWorkspace): Promise<unknown> => {
  const files = await fs.readdir(ws.path("outside"), { recursive: true });
  const outside = await Promise.all(
    files.sort().map(async (f) => [f, await fs.readFile(ws.path(`outside/${f}`), "utf8").catch(() => "")]),
  );
  return {
    outside,
    system: await ws.git(["status", "--porcelain", "--untracked-files=all"], "system"),
    sensor: await ws.git(["status", "--porcelain", "--untracked-files=all"], "sensor"),
  };
};

class Sink {
  text = "";
  write(text: string): boolean {
    this.text += text;
    return true;
  }
}

/** `reqseq <argv>` in `system`, in this process. */
const cli = async (
  ws: FixtureWorkspace,
  argv: readonly string[],
  at = "system",
): Promise<{ code: number; out: string }> => {
  const stdout = new Sink();
  const stderr = new Sink();
  const code = await runCli({
    argv: [...argv],
    cwd: ws.path(at),
    stdin: Readable.from([]),
    stdout,
    stderr,
    runtime,
  });
  return { code, out: stdout.text + stderr.text };
};

type ApiCall = (
  command: string,
  input: unknown,
) => Promise<{ status: number | undefined; body: Record<string, unknown> }>;

/** An API server on the workspace `system` for `use`, which calls its commands. */
const withApi = async (
  ws: FixtureWorkspace,
  use: (call: ApiCall) => Promise<void>,
  at = "system",
): Promise<void> => {
  const folder = cacheFolder(ws.path(at));
  const workspace = new Workspace(ws.path(at), { cacheFolder: folder });
  const server = await startApiServer({ workspace, runtime, cacheFolder: folder });
  try {
    const { token } = JSON.parse(await fs.readFile(server.endpointFile, "utf8")) as { token: string };
    const call: ApiCall = (command, input) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port: server.port,
            method: "POST",
            path: `/v1/commands/${command}`,
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              resolve({
                status: res.statusCode,
                body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>,
              });
            });
          },
        );
        req.on("error", reject);
        req.end(JSON.stringify(input));
      });
    await use(call);
  } finally {
    await server.close();
    await workspace.close();
  }
};

/** Calls the MCP tool of `command` on the workspace `system`: the error object, or the output. */
const mcp = async (
  ws: FixtureWorkspace,
  command: string,
  input: Record<string, unknown>,
  at = "system",
): Promise<{ isError: boolean; body: Record<string, unknown> }> => {
  const workspace = new Workspace(ws.path(at), { cacheFolder: cacheFolder(ws.path(at)) });
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const served = serveMcp({
    runtime,
    workspace,
    input: toServer,
    output: { write: (t) => toClient.write(t) },
  });
  const client = new Client({ name: "local-paths", version: "1" });
  await client.connect(new LineTransport(toClient, { write: (t) => toServer.write(t) }));
  try {
    const result = await client.callTool({ name: command.replace(".", "_"), arguments: input });
    if (result.isError === true) {
      const [content] = result.content as { text: string }[];
      return { isError: true, body: JSON.parse(String(content?.text)) as Record<string, unknown> };
    }
    return { isError: false, body: result.structuredContent as Record<string, unknown> };
  } finally {
    toServer.end();
    await served;
    await client.close();
    await workspace.close();
  }
};

const refusedFor = (fields: readonly string[]): unknown => ({
  code: "input.invalid",
  message: expect.stringContaining("only local paths inside the repositories of the workspace") as unknown,
  details: expect.objectContaining({ reason: "outside-repositories", fields }) as unknown,
});

describe("local paths through API and MCP only inside the repositories (SR-142)", () => {
  it("[SR-142/AK-dx5g] the MCP server refuses an absolute path outside the repositories and reads and writes nothing", async () => {
    const ws = await fixture();
    const before = await state(ws);
    const reply = await mcp(ws, "evidence.enrichJunit", {
      file: ws.path("outside/delivery.xml"),
      item: "b1",
    });
    expect(reply).toEqual({ isError: true, body: refusedFor(["file"]) });
    expect(JSON.stringify(reply.body)).not.toContain(ws.root);
    // The same with a target inside: the source outside is not read.
    const into = await mcp(ws, "evidence.enrichJunit", {
      file: ws.path("outside/delivery.xml"),
      output: "evidence/ci/copy.xml",
      item: "b1",
    });
    expect(into.body).toEqual(refusedFor(["file"]));
    expect(await state(ws)).toEqual(before);
  });

  it("[SR-142/AK-dx5g] the API refuses a path that leaves the repositories through ..", async () => {
    const ws = await fixture();
    const before = await state(ws);
    await withApi(ws, async (api) => {
      const store = await api("data.store", { folder: "../outside" });
      expect([store.status, store.body]).toEqual([400, refusedFor(["folder"])]);
      const image = await api("element.addAttachment", {
        ref: "SR-0000b1",
        sourcePath: "../outside/delivery.xml",
      });
      expect([image.status, image.body]).toEqual([400, refusedFor(["sourcePath"])]);
      const check = await api("workspace.check", {
        changedFiles: ["requirements/SR-0000000000b1.md", "../outside/x.md"],
      });
      expect([check.status, check.body]).toEqual([400, refusedFor(["changedFiles[1]"])]);
    });
    expect(await state(ws)).toEqual(before);
  });

  it("[SR-142/AK-dx5g] the API and the MCP server refuse a path through a link inside a repository that leads out", async () => {
    const ws = await fixture();
    await fs.symlink(ws.path("outside"), ws.path("system/out"), "junction");
    const before = await state(ws);
    await withApi(ws, async (api) => {
      const store = await api("data.store", { folder: "out" });
      expect([store.status, store.body]).toEqual([400, refusedFor(["folder"])]);
      // A write target that does not exist yet is judged by its nearest existing folder.
      const output = await api("evidence.enrichJunit", {
        file: "evidence/ci/run.xml",
        output: "out/new/run.xml",
        item: "b1",
      });
      expect([output.status, output.body]).toEqual([400, refusedFor(["output"])]);
    });
    const reply = await mcp(ws, "evidence.enrichJunit", { file: "out/delivery.xml", item: "b1" });
    expect(reply).toEqual({ isError: true, body: refusedFor(["file"]) });
    expect(await state(ws)).toEqual(before);
  });

  it("[SR-142/AK-dx5g] reqif.import over MCP refuses ~/Downloads/lieferung.reqif and a path outside, reqif.export over the API an output outside", async () => {
    const ws = await fixture();
    // A real delivery in the home folder (`~`, stubbed above) and outside the repositories.
    const delivery = await fs.readFile(
      new URL("../../../fixtures/SR-053/delivery/lieferung.reqif", import.meta.url),
    );
    const downloads = path.join(cacheHome, "Downloads");
    await fs.mkdir(downloads, { recursive: true });
    await fs.writeFile(path.join(downloads, "lieferung.reqif"), delivery);
    await fs.writeFile(ws.path("outside/lieferung.reqif"), delivery);
    const home = async (): Promise<string[]> => (await fs.readdir(downloads)).sort();
    const before = { ws: await state(ws), home: await home() };

    const tilde = await mcp(ws, "reqif.import", { file: "~/Downloads/lieferung.reqif", delivery: "D1" });
    expect(tilde).toEqual({ isError: true, body: refusedFor(["file"]) });
    expect(String(tilde.body["message"])).toContain("~ is not expanded");
    const absolute = await mcp(ws, "reqif.import", {
      file: ws.path("outside/lieferung.reqif"),
      delivery: "D1",
    });
    expect(absolute).toEqual({ isError: true, body: refusedFor(["file"]) });
    expect(JSON.stringify([tilde.body, absolute.body])).not.toContain(ws.root);

    await withApi(ws, async (api) => {
      const exported = await api("reqif.export", { output: ws.path("outside/export.reqif") });
      expect([exported.status, exported.body]).toEqual([400, refusedFor(["output"])]);
    });
    expect({ ws: await state(ws), home: await home() }).toEqual(before);
  });

  it("[SR-142/AK-dx5g] workspace.listFolder lists a folder outside the repositories on the command line only", async () => {
    const ws = await fixture();
    await fs.mkdir(path.join(cacheHome, "projects"), { recursive: true });
    for (const input of [{ path: "../outside/" }, { path: "~/", absolute: true }]) {
      await withApi(ws, async (api) => {
        const listed = await api("workspace.listFolder", input);
        expect([listed.status, listed.body]).toEqual([400, refusedFor(["path"])]);
      });
      expect(await mcp(ws, "workspace.listFolder", input)).toEqual({
        isError: true,
        body: refusedFor(["path"]),
      });
    }
    const inside = await mcp(ws, "workspace.listFolder", { path: "../sensor/", files: true });
    expect([inside.isError, (inside.body["entries"] as unknown[]).length > 0]).toEqual([false, true]);
    const listed = await cli(ws, ["workspace", "list-folder", "../outside/", "--files", "--json"]);
    expect(listed.code, listed.out).toBe(EXIT.ok);
    expect(JSON.parse(listed.out)).toMatchObject({ entries: [{ name: "delivery.xml", kind: "file" }] });
  });

  it("[SR-142/AK-y4s6] the API and the MCP server run a command on a path inside a repository", async () => {
    const ws = await fixture();
    await withApi(ws, async (api) => {
      const viaApi = await api("evidence.enrichJunit", { file: "evidence/ci/run.xml", item: "b1" });
      expect([viaApi.status, viaApi.body["files"]]).toEqual([200, ["evidence/ci/run.xml"]]);
    });
    expect(await fs.readFile(ws.path("system/evidence/ci/run.xml"), "utf8")).toContain("reqseq:element");
    const viaMcp = await mcp(ws, "evidence.enrichJunit", { file: "../sensor/run.xml", item: "e1" });
    expect([viaMcp.isError, viaMcp.body["files"]]).toEqual([false, ["../sensor/run.xml"]]);
    expect(await fs.readFile(ws.path("sensor/run.xml"), "utf8")).toContain("reqseq:element");
    const stored = await mcp(ws, "data.store", { folder: ws.path("sensor/states") });
    expect(stored.isError).toBe(false);
    expect(await fs.readdir(ws.path("sensor/states"))).toHaveLength(1);
  });

  it("[SR-142/AK-x2rz] the command line accepts the same path outside the repositories", async () => {
    const ws = await fixture();
    const enrich = await cli(ws, ["evidence", "enrich-junit", ws.path("outside/delivery.xml"), "b1"]);
    expect(enrich.code, enrich.out).toBe(EXIT.ok);
    expect(await fs.readFile(ws.path("outside/delivery.xml"), "utf8")).toContain("reqseq:element");
    const store = await cli(ws, ["data", "store", "../outside"]);
    expect(store.code, store.out).toBe(EXIT.ok);
    expect((await fs.readdir(ws.path("outside"))).filter((f) => f.endsWith(".jsonl"))).toHaveLength(1);
  });
});

describe("the skill files through API and MCP only inside the repositories (SR-229 AK8, SR-142)", () => {
  /** A Git repository whose workspace lies in `spec/`, so the skill files belong above it, at the Git root. */
  const below = async (): Promise<FixtureWorkspace> => {
    const ws = await createFixtureWorkspace({ files: { "README.md": "# Repository\n" }, git: true });
    fixtures.push(ws);
    await fs.access(ws.path(".git/HEAD"));
    await fs.mkdir(ws.path("spec"));
    const init = new Workspace(ws.path("spec"));
    // Without the skill files, which is what the test writes (SR-229 AK9 is init.test.ts in core).
    await runtime.invoke(
      "workspace.init",
      { path: ws.path("spec"), name: "Station", skill: false },
      { workspace: init },
    );
    await init.close();
    return ws;
  };
  const SKILL = ".claude/skills/managing-requirements/SKILL.md";
  const AGENTS = ".agents/skills/managing-requirements/SKILL.md";
  /** The places of D-079, in its order. */
  const PLACES = [
    SKILL,
    AGENTS,
    ".claude/skills/following-practices/SKILL.md",
    ".agents/skills/following-practices/SKILL.md",
  ];
  /** The refusal of one place outside the repositories, which names the place and the command line. */
  const outside = (file: string): { message: string; details: Record<string, unknown> } => ({
    message: `Not written: the skill file ../${file} lies outside the repositories of the workspace, and through the API and the MCP server ReqSeq writes only inside them; run \`reqseq tool guide --skill --write\` in the workspace folder`,
    details: {
      command: "tool.guide",
      reason: "outside-repositories",
      field: "skill file",
      path: `../${file}`,
    },
  });
  /** The error of tool.guide with write: each place with its result (SR-229 AK8). */
  const refused = {
    code: "input.invalid",
    // The reason is the same at every place, so it is given once.
    message: `Not written at every place of the skill files: ../${SKILL}: not written: ${outside(SKILL).message.replace(/^Not written: /, "")}; ${PLACES.slice(
      1,
    )
      .map((file) => `../${file}: not written, for the same reason`)
      .join("; ")}`,
    details: {
      command: "tool.guide",
      places: PLACES.map((file) => ({
        path: `../${file}`,
        error: { code: "input.invalid", ...outside(file) },
      })),
    },
  };

  it("[SR-229/AK-x7d8] workspace init through the MCP server and the API creates the workspace below a Git root and warns that the skill files lie outside, also when ReqSeq's own file is there", async () => {
    // The place is checked before anything is read there (SR-142), so ReqSeq's own unchanged file gets the same warning.
    const none = new Workspace(os.tmpdir());
    const own = (
      (await runtime.invoke("tool.guide", { skill: true }, { workspace: none })) as { guide: string }
    ).guide;
    await none.close();
    for (const access of ["mcp", "api"] as const) {
      for (const present of [undefined, own]) {
        const ws = await createFixtureWorkspace({ files: { "README.md": "# Repository\n" }, git: true });
        fixtures.push(ws);
        await fs.mkdir(ws.path("spec"));
        if (present !== undefined) {
          await fs.mkdir(path.dirname(ws.path(SKILL)), { recursive: true });
          await fs.writeFile(ws.path(SKILL), present);
        }
        const input = { path: ".", name: "Station" };
        let body: unknown;
        if (access === "mcp") {
          body = (await mcp(ws, "workspace.init", input, "spec")).body;
        } else {
          await withApi(ws, async (api) => void (body = (await api("workspace.init", input)).body), "spec");
        }
        expect(body).toMatchObject({
          files: [
            "metamodel/standard-model.yaml",
            "reqseq-workspace.yaml",
            "evidence/.gitkeep",
            ".gitignore",
          ],
          // One warning per place, each with the place and the reason.
          problems: PLACES.map((file) => ({
            code: "workspace.skill-not-written",
            severity: "warning",
            message: outside(file).message,
            file: `../${file}`,
          })),
        });
        for (const file of PLACES.slice(1)) {
          await expect(fs.access(ws.path(file))).rejects.toMatchObject({ code: "ENOENT" });
        }
        if (present === undefined) {
          await expect(fs.access(ws.path(SKILL))).rejects.toMatchObject({ code: "ENOENT" });
        } else {
          expect(await fs.readFile(ws.path(SKILL), "utf8")).toBe(present);
        }
      }
    }
  });

  it("[SR-229/AK-x7d8] the command line exits from workspace init with the same code with and without the warning", async () => {
    const ws = await createFixtureWorkspace({ files: { "README.md": "# Repository\n" }, git: true });
    fixtures.push(ws);
    const plain = await cli(ws, ["workspace", "init", "a", "A"], ".");
    expect(plain.out).not.toContain("workspace.skill-not-written");
    await fs.writeFile(ws.path(SKILL), "my own skill\n");
    const warned = await cli(ws, ["workspace", "init", "b", "B"], ".");
    expect(warned.out).toContain("warning  workspace.skill-not-written");
    expect([plain.code, warned.code]).toEqual([EXIT.ok, EXIT.ok]);
  });

  it("[SR-270/AK-tg2w] [SR-270/AK-cwqr] [SR-142/AK-dx5g] workspace init through the MCP server and the API writes no practices at a Git root outside the repositories; the command line writes them, with the same exit code as without", async () => {
    for (const access of ["mcp", "api"] as const) {
      const ws = await createFixtureWorkspace({ files: { "README.md": "# Repository\n" }, git: true });
      fixtures.push(ws);
      await fs.mkdir(ws.path("spec"));
      const input = { path: ".", name: "Station", skill: false, practices: true };
      let body: unknown;
      if (access === "mcp") {
        body = (await mcp(ws, "workspace.init", input, "spec")).body;
      } else {
        await withApi(ws, async (api) => void (body = (await api("workspace.init", input)).body), "spec");
      }
      expect(body).toMatchObject({
        files: ["metamodel/standard-model.yaml", "reqseq-workspace.yaml", "evidence/.gitkeep", ".gitignore"],
        problems: [
          {
            code: "workspace.practices-not-written",
            severity: "warning",
            message:
              "The practices were not written: ../reqseq-practices: it lies outside the repositories of the workspace, and through the API and the MCP server ReqSeq writes only inside them",
            file: "../reqseq-practices",
          },
        ],
      });
      await expect(fs.lstat(ws.path("reqseq-practices"))).rejects.toMatchObject({ code: "ENOENT" });
      expect((await fs.readdir(ws.root)).filter((name) => name.startsWith("reqseq-practices"))).toEqual([]);
    }
    const ws = await createFixtureWorkspace({ files: { "README.md": "# Repository\n" }, git: true });
    fixtures.push(ws);
    const plain = await cli(ws, ["workspace", "init", "a", "A", "--no-skill"], ".");
    // A workspace file in the Git root that does not leave the folder out is named, and not changed (AK6).
    await fs.writeFile(ws.path("reqseq-workspace.yaml"), "reqseq-workspace: [\n");
    const written = await cli(ws, ["workspace", "init", "b", "B", "--no-skill", "--practices"], ".");
    expect(written.out).toContain("../reqseq-practices/reqseq-workspace.yaml");
    expect(written.out).toContain("warning  workspace.practices-not-ignored");
    const warned = await cli(ws, ["workspace", "init", "c", "C", "--no-skill", "--practices"], ".");
    expect(warned.out).toContain("warning  workspace.practices-not-written");
    expect([plain.code, written.code, warned.code]).toEqual([EXIT.ok, EXIT.ok, EXIT.ok]);
  });

  it("[SR-230/AK-x4g5] the command line exits from workspace init with the same code when the evidence folder cannot be created", async () => {
    const ws = await createFixtureWorkspace({ files: { "README.md": "# Repository\n" } });
    fixtures.push(ws);
    const plain = await cli(ws, ["workspace", "init", "a", "A"], ".");
    expect(plain.out).toContain("evidence/.gitkeep");
    // The metamodel folder takes the path of `.gitkeep`, so the file cannot be created there.
    const input = JSON.stringify({ path: "b", name: "B", metamodel: { path: "evidence/.gitkeep" } });
    const warned = await cli(ws, ["workspace", "init", "--input", input], ".");
    expect(warned.out).toContain(
      "warning  workspace.evidence-folder-not-created  evidence/.gitkeep was not created: something is already at evidence/.gitkeep",
    );
    expect([plain.code, warned.code]).toEqual([EXIT.ok, EXIT.ok]);
  });

  it("[SR-229/AK-v09f] the API and the MCP server write at no place at a Git root above the workspace, fail naming each and the command line; the command line writes each", async () => {
    const ws = await below();
    const reply = await mcp(ws, "tool.guide", { skill: true, write: true }, "spec");
    expect(reply).toEqual({ isError: true, body: refused });
    expect(JSON.stringify(reply.body)).not.toContain(ws.root);
    await withApi(
      ws,
      async (api) => {
        const answer = await api("tool.guide", { skill: true, write: true });
        expect([answer.status, answer.body]).toEqual([400, refused]);
      },
      "spec",
    );
    for (const file of PLACES) {
      await expect(fs.access(ws.path(file))).rejects.toMatchObject({ code: "ENOENT" });
    }
    const written = await cli(ws, ["tool", "guide", "--skill", "--write"], "spec");
    expect(written.code).toBe(EXIT.ok);
    // Standard output is the skill file alone; standard error names each place with its result.
    expect(written.out.startsWith("---\nname: managing-requirements\n")).toBe(true);
    expect(
      written.out.endsWith(
        `${PLACES.map((file) => `created the skill file ../${file}`)
          .join(", and ")
          .replace(/^c/, "C")}.\n`,
      ),
    ).toBe(true);
    for (const file of PLACES) {
      expect(await fs.readFile(ws.path(file), "utf8")).toMatch(
        file.includes("following-practices")
          ? /^---\nname: following-practices\n/
          : /^---\nname: managing-requirements\n/,
      );
    }
  });
});
