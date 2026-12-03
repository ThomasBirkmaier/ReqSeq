import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { stripVTControlCharacters, styleText } from "node:util";
import type { CommandRuntime } from "@reqseq/core";
import {
  PRODUCT_VERSION,
  CommandError,
  createCommandRuntime,
  defineTestCommand,
  defineWorkspaceState,
  loadContracts,
} from "@reqseq/core";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunCliOptions } from "./main.js";
import { argvFor } from "./argv.js";
import { EXIT, exitCodeFor, runCli, writePieces } from "./main.js";
import { buildProgram, unknownCommandHint, unknownOptionHint } from "./program.js";
import { Command } from "commander";
import { YAML_OPTIONS } from "./render.js";
import { stringify } from "yaml";

// Test-only catalog: every field form the CLI knows, findings, errors and an unimplemented command.
const entry = (name: string, input: Record<string, unknown>, summary = `Test command ${name}.`) => ({
  name,
  title: "Test command",
  summary,
  effect: "read",
  stage: 1,
  implements: ["SR-080"],
  arguments: [],
  input: { type: "object", additionalProperties: false, ...input },
  output: { type: "object" },
});

const catalog = {
  "reqseq-catalog": 1,
  commands: [
    {
      ...entry("test.echo", {
        properties: {
          ref: { $ref: "../common.schema.json#/$defs/elementRef", description: "Element to echo." },
          name: { type: "string" },
          count: {
            type: "integer",
            minimum: 0,
            description: "At most maxDepth; the output `maxDepth`, not input.maxDepth.",
          },
          maxDepth: { type: "integer" },
          verbose: { type: "boolean" },
          version: { type: "string" },
          tags: { type: "array", items: { type: "string" } },
          checks: { type: "array", items: { type: "boolean" } },
          level: { enum: ["low", "high"], default: "low" },
          selection: { $ref: "../common.schema.json#/$defs/selection" },
          sort: { type: "array", items: { $ref: "../filter.schema.json#/$defs/sortKey" } },
          meta: { type: "object", properties: { a: { type: "string" } } },
          file: { $ref: "../common.schema.json#/$defs/localPath" },
          note: { type: ["string", "null"] },
          props: { type: "object", additionalProperties: {} },
          body: { type: "string", contentMediaType: "text/markdown", description: "Body text." },
        },
        required: ["ref", "name"],
      }),
      // `props` is given as `--set key=value` (#171).
      arguments: [{ field: "props", complete: "json", flag: "set" }],
    },
    entry("test.findings", { properties: { mode: { enum: ["clean", "warning", "error", "failed"] } } }),
    entry("test.fail", { properties: { code: { type: "string" } }, required: ["code"] }),
    entry("test.root", { properties: {} }),
    entry("test.closeFails", { properties: { fail: { type: "boolean" } } }),
    entry("test.wait", { properties: {} }),
    entry("test.toggle", { properties: { on: { type: "boolean" } }, required: ["on"] }),
    entry("test.large", { properties: {} }),
    entry("test.setStatus", { properties: {} }, "Planned, never implemented in this test."),
    entry("other.ping", { properties: {} }),
    {
      ...entry("test.rows", { properties: { fail: { type: "boolean" } } }),
      jsonLines: { items: "rows", fields: ["mark", "missing"] },
    },
  ],
};

const failingState = defineWorkspaceState("fails-on-close", () => 1, {
  dispose: () => {
    throw new Error("dispose failed at /secret/path");
  },
});

const findings: Record<string, unknown> = {
  clean: { ok: true, problems: [] },
  warning: {
    ok: true,
    problems: [{ code: "file.yaml-warning", severity: "warning", message: "Größe", file: "a.md" }],
  },
  error: {
    ok: false,
    problems: [{ code: "file.invalid-yaml", severity: "error", message: "bad", file: "b.md", line: 2 }],
  },
  failed: { ok: false, problems: [] },
};

/** About 3 MB of JSON (#277): more than one chunk. */
const LARGE = {
  items: Array.from({ length: 30_000 }, (_, n) => ({ n, text: `Größe ${"x".repeat(60)}`, tags: ["a"] })),
};

const testCommands = [
  defineTestCommand({ name: "test.large", run: () => Promise.resolve(LARGE) }),
  defineTestCommand({ name: "test.toggle", run: (_ctx, input) => Promise.resolve({ input }) }),
  defineTestCommand({
    name: "test.echo",
    run: (_ctx, input: Record<string, unknown>) => Promise.resolve({ input }),
  }),
  defineTestCommand({
    name: "test.findings",
    run: (_ctx, input: { mode?: string }) => Promise.resolve(findings[input.mode ?? "clean"]),
  }),
  defineTestCommand({
    name: "test.fail",
    run: (_ctx, input: { code: string }) => {
      if (input.code === "crash") {
        throw new Error("crash with /secret/path");
      }
      throw new CommandError(input.code as "element.not-found", `Failed with ${input.code}`, {
        code: input.code,
      });
    },
  }),
  defineTestCommand({ name: "test.root", run: (ctx) => Promise.resolve({ root: ctx.workspace.root }) }),
  defineTestCommand({
    name: "test.closeFails",
    run: (ctx, input: { fail?: boolean }) => {
      const state = ctx.workspace.get(failingState);
      return input.fail === true
        ? Promise.reject(new CommandError("element.read-only", "The command's own error"))
        : Promise.resolve({ state });
    },
  }),
  defineTestCommand({
    name: "test.wait",
    // Called with an aborted signal only: stops at once, like a command checking its signal.
    run: (ctx) => {
      ctx.signal.throwIfAborted();
      return Promise.resolve({});
    },
  }),
  defineTestCommand({ name: "other.ping", run: () => Promise.resolve({}) }),
  defineTestCommand({
    name: "test.rows",
    run: (_ctx, input: { fail?: boolean }) =>
      input.fail === true
        ? Promise.reject(new CommandError("input.invalid", "No rows"))
        : Promise.resolve({ mark: 2, other: "not in the lines", rows: [{ a: 1 }, { a: "Größe" }] }),
  }),
];

const runtime = createCommandRuntime({
  contracts: loadContracts({ catalog }),
  commands: testCommands,
  validateOutput: true,
});

class Sink {
  text = "";
  write(text: string): boolean {
    this.text += text;
    return true;
  }
}

interface Result {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

// The OS cache folder (the model cache of every CLI command, SR-082) lies in a temporary folder on every OS.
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
  await fs.rm(cacheHome, { recursive: true, force: true });
});

const fixtures: FixtureWorkspace[] = [];
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((f) => f.cleanup()));
});

const fixture = async (files: Record<string, string> = {}): Promise<FixtureWorkspace> => {
  const ws = await createFixtureWorkspace({ files });
  fixtures.push(ws);
  return ws;
};

/** Run with the test runtime, or with the runtime of the process when `processRuntime` is set. */
const run = async (
  argv: string[],
  options: Partial<RunCliOptions> & { readonly processRuntime?: boolean } = {},
): Promise<Result> => {
  const stdout = new Sink();
  const stderr = new Sink();
  const { processRuntime = false, ...rest } = options;
  const base = { argv, cwd: options.cwd ?? (await fixture()).root, stdin: Readable.from([]), stdout, stderr };
  const code = await runCli(processRuntime ? { ...base, ...rest } : { ...base, runtime, ...rest });
  return { code, stdout: stdout.text, stderr: stderr.text };
};

const ref = "SR-46fb54";

describe("reqseq help and version", () => {
  it("prints the product version", async () => {
    const result = await run(["--version"]);
    expect(result).toEqual({ code: EXIT.ok, stdout: `${PRODUCT_VERSION}\n`, stderr: "" });
  });

  it("lists the groups of the catalog", async () => {
    const result = await run(["--help"]);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain("Usage: reqseq [options] [command]");
    // A group without a name for people (`catalogGroupName`) is shown by its key.
    expect(result.stdout).toMatch(/test <action> \[options\]\s+test\n/);
    expect(result.stdout).toMatch(/other <action> \[options\]\s+other\n/);
  });

  it("lists the commands of a group in kebab-case, unimplemented ones marked", async () => {
    const result = await run(["test", "--help"]);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toMatch(/echo <ref> <name> \[options\]\s+Test command test\.echo\.\n/);
    expect(result.stdout).toMatch(/close-fails \[options\]/);
    expect(result.stdout).toContain("set-status [options]");
    expect(result.stdout).toMatch(/Planned, never implemented in this test\. \(not\s+implemented yet\)/);
  });

  it("shows the arguments and options of a command", async () => {
    const result = await run(["test", "echo", "--help"]);
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain("Usage: reqseq test echo <ref> <name> [options]");
    expect(result.stdout).toMatch(/ref\s+Element to echo\./);
    // Field names in help as the command line spells them (#148).
    expect(result.stdout).toMatch(
      /--count <number>\s+At most --max-depth; the output `maxDepth`, not\s+input\.maxDepth\./,
    );
    expect(result.stdout).toMatch(/--verbose\s/);
    expect(result.stdout).toMatch(/--no-verbose\s+set verbose to false/);
    expect(result.stdout).toMatch(/--tags <value>\s+repeatable/);
    expect(result.stdout).toMatch(/--level <value>\s+one of: low, high; default: "low"/);
    expect(result.stdout).toMatch(/--note <value>\s+null only via --input/);
    // How a value is read is said once under the options, not in each option (#2529).
    expect(result.stdout).toMatch(/--set <key=value>\s+repeatable\n/);
    expect(result.stdout).toMatch(/--body <text\|@file\|->\s+Body text\.\n/);
    expect(result.stdout).toMatch(
      /\n {2}-h, --help\s+show help\n\nOption values:\n {2}<key=value> {5}Read as JSON when it parses/,
    );
    expect(result.stdout).toMatch(
      /'version="1\.10"'\s+for\s+text\.\s+A\s+key\s+given\s+again\s+keeps\s+its\s+last\s+value\./,
    );
    expect(result.stdout).toMatch(/<text\|@file\|-> {2}@file or - reads the text from a file/);
    expect(result.stdout.match(/when it parses/g)).toHaveLength(1);
    expect(result.stdout).toMatch(/--input <json\|@file\|->/);
    expect(result.stdout).toMatch(/--workspace <path>/);
    expect(result.stdout).toMatch(/--json\s/);
    expect(result.stdout).toMatch(/--ids <value>\s+repeatable; sets selection.ids, replacing the list/);
    expect(result.stdout).toMatch(/--where <json\|@file\|->\s+a condition as JSON/);
    expect(result.stdout).toMatch(/--where-type <key>\s+Type keys;/);
    expect(result.stdout).toMatch(/--sort <by\[:asc\|desc\]>\s+<by>\[:asc\|desc\], repeatable/);
    expect(result.stdout).toContain("Only via --input: meta");
    const plain = await run(["test", "root", "--help"]);
    expect(plain.stdout).not.toContain("Only via --input");
    expect(plain.stdout).not.toContain("Option values:");
  });

  it("says once what a key given again does, with relations by kind adding their targets (#2529)", () => {
    const helpOf = (properties: Record<string, unknown>): string => {
      let out = "";
      const program = buildProgram({
        runtime: createCommandRuntime({
          contracts: loadContracts({
            catalog: { "reqseq-catalog": 1, commands: [entry("test.keys", { properties })] },
          }),
          commands: [],
        }),
        version: "0",
        writeOut: (text) => {
          out += text;
        },
        writeErr: () => undefined,
        jsonErrors: false,
        run: () => Promise.resolve(),
        serve: () => Promise.resolve(),
      });
      expect(() => program.parse(["test", "keys", "--help"], { from: "user" })).toThrow();
      return out.replace(/\s+/g, " ");
    };
    const props = { type: "object", additionalProperties: {} };
    const relations = { $ref: "../common.schema.json#/$defs/relationRefs" };
    const both = helpOf({ props, relations });
    expect(both).toContain("--relations <key=value> repeatable; a kind given again adds its targets");
    expect(both).toContain("A key given again keeps its last value, unless its option says otherwise.");
    const lists = helpOf({ relations });
    expect(lists).toContain("Option values: <key=value> Read as JSON when it parses");
    expect(lists).not.toContain("A key given again");
    expect(lists).not.toContain("<text|@file|->");
  });

  it("refuses a catalog in which two fields derive the same flag (#149)", () => {
    const programOf = (properties: Record<string, unknown>) => () =>
      buildProgram({
        runtime: createCommandRuntime({
          contracts: loadContracts({
            catalog: { "reqseq-catalog": 1, commands: [entry("test.clash", { properties })] },
          }),
          commands: [],
        }),
        version: "0",
        writeOut: () => undefined,
        writeErr: () => undefined,
        jsonErrors: false,
        run: () => Promise.resolve(),
        serve: () => Promise.resolve(),
      });
    const selection = { $ref: "../common.schema.json#/$defs/selection" };
    expect(programOf({ selection, ids: { type: "string" } })).toThrow(
      "test.clash: the flag --ids is derived twice",
    );
    expect(programOf({ on: { type: "boolean" }, noOn: { type: "string" } })).toThrow("--no-on");
    expect(programOf({ selection })).not.toThrow();
  });

  it("treats a missing or unknown command or option as usage error", async () => {
    for (const argv of [
      [],
      ["test"],
      ["nope"],
      ["test", "nope"],
      ["test", "root", "--nope"],
      ["test", "root", "x"],
    ]) {
      const result = await run(argv);
      expect(result.code, argv.join(" ")).toBe(EXIT.usage);
      expect(result.stdout, argv.join(" ")).toBe("");
      expect(result.stderr, argv.join(" ")).not.toBe("");
    }
  });

  it("refuses too many arguments with core's input error, naming what the command takes (#449)", async () => {
    const result = await run(["test", "echo", ref, "n", "extra"]);
    expect(result.code).toBe(EXIT.usage);
    expect(result.stderr).toBe(
      "error input.invalid: Unexpected argument extra: test echo takes <ref> <name>; the form is reqseq test echo <ref> <name> [options] (reqseq test echo --help)\n",
    );
  });

  it("names the form of the call for a missing argument, and that --workspace gives no path (#2574)", async () => {
    const ws = await fixture();
    const init = await run(["workspace", "init", "--workspace", ws.root], { processRuntime: true });
    expect([init.code, init.stdout, init.stderr]).toEqual([
      EXIT.usage,
      "",
      "error input.invalid: Invalid input for workspace.init: <path> is required; <name> is required; " +
        "the form is reqseq workspace init <path> <name> [options]; --workspace does not give <path> (reqseq workspace init --help)\n",
    ]);
    // Without --workspace, or with only a field missing that is no path, the form alone.
    const name = await run(["workspace", "init", ws.root, "--workspace", ws.root], { processRuntime: true });
    expect(name.stderr).toBe(
      "error input.invalid: Invalid input for workspace.init: <name> is required; " +
        "the form is reqseq workspace init <path> <name> [options] (reqseq workspace init --help)\n",
    );
    // A violation that misses no argument gets no form; --json keeps core's error object.
    const flag = await run(["test", "echo", ref, "n", "--count", "-1"]);
    expect(flag.stderr).toBe(
      "error input.invalid: Invalid input for test.echo: --count must be >= 0, not -1\n",
    );
    const json = await run(["workspace", "init", "--json"], { processRuntime: true });
    expect(JSON.parse(json.stderr)).toMatchObject({
      message: "Invalid input for workspace.init: path is required; name is required",
    });
  });

  it("[SR-227/AK-c8jg] exits with 0 when workspace init keeps an existing .mcp.json with a warning", async () => {
    const ws = await fixture({ ".mcp.json": "{}\n" });
    const result = await run(["workspace", "init", ws.root, "W", "--mcp-json", "--no-skill"], {
      processRuntime: true,
    });
    expect(result.code).toBe(EXIT.ok);
    expect(result.stdout).toContain("warning  workspace.mcp-json-not-written  Not written: .mcp.json:");
    expect(await fs.readFile(ws.path(".mcp.json"), "utf8")).toBe("{}\n");
  });

  it("names in the short help of evidence status what it lists without a selection (#2574)", async () => {
    const help = await run(["evidence", "status", "--help"], { processRuntime: true });
    expect(help.code).toBe(EXIT.ok);
    expect(help.stdout.replaceAll(/\s+/g, " ")).toContain(
      "Verification status of a selection per view (without one: the requirements and needs),",
    );
  });

  it("takes program options only before the command", async () => {
    expect((await run(["--json", "test", "root"])).code).toBe(EXIT.usage);
  });
});

describe("reqseq <group> <action>", () => {
  it("passes positional arguments and flags as command input", async () => {
    const result = await run([
      "test",
      "echo",
      ref,
      "Größe 測試",
      "--count",
      "3",
      "--verbose",
      "--tags",
      "a",
      "--tags",
      "b",
      "--version",
      "n1:0123456789abcdef",
      "--level",
      "high",
      "--json",
    ]);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(EXIT.ok);
    expect(JSON.parse(result.stdout)).toEqual({
      input: {
        ref,
        name: "Größe 測試",
        count: 3,
        verbose: true,
        version: "n1:0123456789abcdef",
        tags: ["a", "b"],
        level: "high",
      },
    });
  });

  it("passes its access to core, which records no command-line call (SR-117, ThomasBirkmaier/ReqSeq-archive#481)", async () => {
    const spy = vi.spyOn(runtime, "invoke");
    try {
      await run(["test", "echo", ref, "n", "--json"]);
      expect(spy.mock.calls.at(-1)?.[2]).toMatchObject({ access: "cli" });
    } finally {
      spy.mockRestore();
    }
  });

  it("fills defaults and false booleans through core", async () => {
    const result = await run(["test", "echo", ref, "n", "--no-verbose", "--json"]);
    expect(JSON.parse(result.stdout)).toEqual({ input: { ref, name: "n", verbose: false, level: "low" } });
  });

  it("takes complex fields from --input; positional values fill the fields it does not give", async () => {
    const ws = await fixture({
      "in.json": JSON.stringify({ ref: "SR-111111", selection: { ids: [ref] }, count: 1 }),
    });
    const result = await run(
      ["test", "echo", "from argument", "--count", "2", "--input", "@in.json", "--json"],
      {
        cwd: ws.root,
      },
    );
    expect(JSON.parse(result.stdout)).toEqual({
      input: { ref: "SR-111111", name: "from argument", selection: { ids: [ref] }, count: 2, level: "low" },
    });
    const stdin = await run(["test", "echo", "--input", "-", "--json"], {
      stdin: Readable.from([JSON.stringify({ ref, name: "from stdin" })]),
    });
    expect(JSON.parse(stdin.stdout)).toEqual({ input: { ref, name: "from stdin", level: "low" } });
  });

  it("takes --set key=value over the entries of --input, and a text from @file or - (#171)", async () => {
    const ws = await fixture({ "body.md": "Absatz „eins“.\n\nAbsatz zwei.\n" });
    const result = await run(
      [
        ...["test", "echo", ref, "n", "--input", '{"props":{"kept":true,"spec-id":"old"}}'],
        ...["--set", "spec-id=D-064", "--set", 'tags=["a",1]', "--body", "@body.md", "--json"],
      ],
      { cwd: ws.root },
    );
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      input: {
        ref,
        name: "n",
        level: "low",
        props: { kept: true, "spec-id": "D-064", tags: ["a", 1] },
        body: "Absatz „eins“.\n\nAbsatz zwei.\n",
      },
    });
    const stdin = await run(["test", "echo", ref, "n", "--body", "-", "--json"], {
      stdin: Readable.from(["from stdin\n"]),
    });
    expect(JSON.parse(stdin.stdout)).toMatchObject({ input: { body: "from stdin\n" } });
    const bad = await run(["test", "echo", ref, "n", "--set", "novalue"]);
    expect(bad.code).toBe(EXIT.usage);
    expect(bad.stderr).toBe("error input.invalid: --set expects key=value, not novalue\n");
  });

  it('sends --set key=3 as a number and key=.5 or key="3" as text, which core refuses for a number property (#614)', async () => {
    const result = await run([
      ...[
        "test",
        "echo",
        ref,
        "n",
        "--set",
        "a=3",
        "--set",
        "b=2.5",
        "--set",
        "c=.5",
        "--set",
        'd="3"',
        "--json",
      ],
    ]);
    expect(JSON.parse(result.stdout)).toMatchObject({ input: { props: { a: 3, b: 2.5, c: ".5", d: "3" } } });
  });

  it("renders the output for people by default", async () => {
    const result = await run(["test", "echo", ref, "n"]);
    expect(result).toEqual({
      code: EXIT.ok,
      stdout: `input:\n  ref: ${ref}\n  name: n\n  level: low\n`,
      stderr: "",
    });
  });

  it("styles the lines for people on a terminal only, never --json or --yaml (#988)", async () => {
    const terminal = { columns: 80, colors: true };
    const styled = await run(["test", "findings", "--mode", "warning"], { terminal });
    expect(styled.stdout).toContain(styleText("yellow", "warning", { validateStream: false }));
    expect(stripVTControlCharacters(styled.stdout)).toBe(
      "ok: true\nwarning  file.yaml-warning  Größe  a.md\n",
    );
    // A terminal without colours (NO_COLOR, FORCE_COLOR=0): the layout without escape codes.
    const colourless = await run(["test", "findings", "--mode", "warning"], {
      terminal: { columns: 80, colors: false },
    });
    expect(colourless.stdout).toBe("ok: true\nwarning  file.yaml-warning  Größe  a.md\n");
    expect((await run(["test", "findings", "--mode", "warning", "--yaml"], { terminal })).stdout).toBe(
      "ok: true\nwarning  file.yaml-warning  Größe  a.md\n",
    );
    expect((await run(["test", "findings", "--mode", "warning", "--json"], { terminal })).stdout).toBe(
      (await run(["test", "findings", "--mode", "warning", "--json"])).stdout,
    );
  });

  it("prints the whole output as YAML with --yaml, and refuses --yaml with --json", async () => {
    const yaml = await run(["test", "findings", "--mode", "warning", "--yaml"]);
    expect(yaml).toEqual({
      code: EXIT.ok,
      stdout: "ok: true\nwarning  file.yaml-warning  Größe  a.md\n",
      stderr: "",
    });
    const both = await run(["test", "findings", "--yaml", "--json"]);
    expect(both.code).toBe(EXIT.usage);
    expect(JSON.parse(both.stderr)).toMatchObject({ code: "input.invalid" });
  });

  it("[SR-061/AK-h1db] prints one line per item with --jsonl, where the catalog offers JSON Lines (#319)", async () => {
    expect(await run(["test", "rows", "--jsonl"])).toEqual({
      code: EXIT.ok,
      stdout: '{"mark":2,"a":1}\n{"mark":2,"a":"Größe"}\n',
      stderr: "",
    });
    expect((await run(["test", "rows", "--help"])).stdout).toContain("--jsonl");
    const failed = await run(["test", "rows", "--fail", "--jsonl"]);
    expect([failed.code, failed.stdout, JSON.parse(failed.stderr)]).toEqual([
      EXIT.usage,
      "",
      { code: "input.invalid", message: "No rows" },
    ]);
    // Usage errors come as the error object too.
    for (const argv of [
      ["test", "rows", "--jsonl", "--json"],
      ["test", "rows", "--jsonl", "--yaml"],
      ["test", "findings", "--jsonl"],
    ]) {
      const refused = await run(argv);
      expect([argv, refused.code, refused.stdout]).toEqual([argv, EXIT.usage, ""]);
      expect(JSON.parse(refused.stderr)).toMatchObject({ code: "input.invalid" });
    }
    expect((await run(["test", "findings", "--help"])).stdout).not.toContain("--jsonl");
  });

  it("takes a positional field as a flag too, and fills the other positional fields with the arguments (ThomasBirkmaier/ReqSeq-archive#310)", async () => {
    const help = await run(["test", "echo", "--help"]);
    expect(help.stdout).toMatch(/--name <value>\s+instead of the argument <name>/);
    const flagged = await run(["test", "echo", ref, "--name", "from flag", "--json"]);
    expect(JSON.parse(flagged.stdout)).toEqual({ input: { ref, name: "from flag", level: "low" } });
    const first = await run(["test", "echo", "--ref", ref, "second", "--json"]);
    expect(JSON.parse(first.stdout)).toEqual({ input: { ref, name: "second", level: "low" } });
  });

  it("refuses a single-value option given twice with different values, and --x with --no-x (#1828)", async () => {
    const long = "x".repeat(80);
    const lines: [string[], string][] = [
      [
        ["test", "echo", "--name", "n", "--ref", "N-001", "--ref", "SR-142"],
        "--ref takes one value, given twice: N-001 and SR-142; give it once",
      ],
      [
        ["test", "echo", ref, "n", "--count", "1", "--count", "2"],
        "--count takes one value, given twice: 1 and 2; give it once",
      ],
      [
        ["test", "echo", ref, "n", "--body", "a", "--body", long],
        `--body takes one value, given twice: a and ${"x".repeat(59)}…; give it once`,
      ],
      [
        ["test", "echo", ref, "n", "--where", "{}", "--where", "[]"],
        "--where takes one value, given twice: {} and []; give it once",
      ],
      [
        ["test", "echo", ref, "n", "--input", "{}", "--input", "[]"],
        "--input takes one value, given twice: {} and []; give it once",
      ],
      [
        ["test", "echo", ref, "n", "--workspace", "a", "--workspace", "b"],
        "--workspace takes one value, given twice: a and b; give it once",
      ],
      [
        ["test", "echo", ref, "n", "--verbose", "--no-verbose"],
        "--verbose and --no-verbose both given; give one",
      ],
      [
        ["test", "echo", ref, "n", "--no-verbose", "--verbose"],
        "--verbose and --no-verbose both given; give one",
      ],
      [
        ["serve", "api", "--port", "1", "--port", "2"],
        "--port takes one value, given twice: 1 and 2; give it once",
      ],
      [
        ["serve", "api", "--workspace", "a", "--workspace", "b"],
        "--workspace takes one value, given twice: a and b; give it once",
      ],
      [
        ["serve", "docs", "--port", "1", "--port", "2"],
        "--port takes one value, given twice: 1 and 2; give it once",
      ],
      [
        ["mcp", "--workspace", "a", "--workspace", "b"],
        "--workspace takes one value, given twice: a and b; give it once",
      ],
    ];
    for (const [argv, message] of lines) {
      const result = await run([...argv, "--json"]);
      expect(result.code, argv.join(" ")).toBe(EXIT.usage);
      expect(result.stdout, argv.join(" ")).toBe("");
      expect(JSON.parse(result.stderr), argv.join(" ")).toEqual({ code: "input.invalid", message });
    }
    const plain = await run(["test", "echo", ref, "n", "--count", "1", "--count", "2"]);
    expect(plain).toEqual({
      code: EXIT.usage,
      stdout: "",
      stderr: "error: --count takes one value, given twice: 1 and 2; give it once\n",
    });
    // The same value twice loses nothing; repeatable flags collect, and a repeated boolean stays true.
    const ws = await fixture();
    const kept = await run([
      "test",
      "echo",
      ref,
      "n",
      "--workspace",
      ws.root,
      "--workspace",
      ws.root,
      "--tags",
      "a",
      "--tags",
      "b",
      "--ids",
      ref,
      "--ids",
      "SR-111111",
      "--verbose",
      "--verbose",
      "--json",
    ]);
    expect(kept.stderr).toBe("");
    expect(JSON.parse(kept.stdout)).toEqual({
      input: {
        ref,
        name: "n",
        tags: ["a", "b"],
        selection: { ids: [ref, "SR-111111"] },
        verbose: true,
        level: "low",
      },
    });
  });

  it("exits 0 without error findings and 1 with them or with ok: false", async () => {
    const clean = await run(["test", "findings", "--mode", "clean"]);
    expect(clean).toEqual({ code: EXIT.ok, stdout: "ok: true\nNo problems.\n", stderr: "" });
    const warning = await run(["test", "findings", "--mode", "warning"]);
    expect(warning).toEqual({
      code: EXIT.ok,
      stdout: "ok: true\nwarning  file.yaml-warning  Größe  a.md\n",
      stderr: "",
    });
    const error = await run(["test", "findings", "--mode", "error"]);
    expect(error).toEqual({
      code: EXIT.findings,
      stdout: "ok: false\nerror  file.invalid-yaml  bad  b.md:2\n",
      stderr: "",
    });
    const failed = await run(["test", "findings", "--mode", "failed", "--json"]);
    expect(failed.code).toBe(EXIT.findings);
    expect(JSON.parse(failed.stdout)).toEqual({ ok: false, problems: [] });
  });

  it("maps invalid input to exit code 2 with the error on stderr", async () => {
    const missing = await run(["test", "echo", ref]);
    expect(missing.code).toBe(EXIT.usage);
    expect(missing.stdout).toBe("");
    expect(missing.stderr).toBe(
      "error input.invalid: Invalid input for test.echo: <name> is required; the form is reqseq test echo <ref> <name> [options] (reqseq test echo --help)\n",
    );
    const json = await run(["test", "echo", " not a ref", "n", "--count", "x", "--json"]);
    expect(json.code).toBe(EXIT.usage);
    const error = JSON.parse(json.stderr) as { code: string; details: { errors: { path: string }[] } };
    expect(error.code).toBe("input.invalid");
    expect(error.details.errors.map((e) => e.path)).toEqual(expect.arrayContaining(["/ref", "/count"]));
    const badInput = await run(["test", "echo", "--input", "{", "--json"]);
    expect(badInput.code).toBe(EXIT.usage);
    expect(JSON.parse(badInput.stderr)).toEqual({
      code: "input.invalid",
      message:
        "Input from --input is not valid JSON (if the shell removed the quotes, as PowerShell and cmd.exe do, use --input @file or --input -)",
    });
  });

  it("names a missing required boolean flag as --x or --no-x (#2680)", async () => {
    const missing = await run(["test", "toggle"]);
    expect(missing.code).toBe(EXIT.usage);
    expect(missing.stderr).toBe(
      "error input.invalid: Invalid input for test.toggle: --on or --no-on is required\n",
    );
    expect((await run(["test", "toggle", "--no-on"])).code).toBe(0);
  });

  it("names each field of an invalid input as it is typed: <argument>, --flag, or its input name (ThomasBirkmaier/ReqSeq-archive#309)", async () => {
    const human = await run(["test", "echo", " SR-036", "--count", "-1", "--level", "mid"]);
    expect(human.code).toBe(EXIT.usage);
    expect(human.stderr).toBe(
      "error input.invalid: Invalid input for test.echo: " +
        "<name> is required; " +
        '<ref> " SR-036" is not a reference to an element (a UUID, a short ID such as SR-3c90b0 or an identifier such as SR-036; at most 256 characters, without control characters or spaces at either end); ' +
        '--count must be >= 0, not -1; --level "mid" is not one of: low, high; ' +
        "the form is reqseq test echo <ref> <name> [options] (reqseq test echo --help)\n",
    );
    expect(human.stderr).not.toMatch(/\(root\)|\^\[/);
    // A field only --input carries keeps its input name; a field of a list item keeps its index.
    const nested = await run(["test", "echo", ref, "n", "--tags", "a", "--input", '{"meta":{"a":1}}']);
    expect(nested.stderr).toBe(
      "error input.invalid: Invalid input for test.echo: meta.a must be text, not 1\n",
    );
    // A part flag names the part (#149); a violation of the whole selection keeps its input name.
    const part = await run(["test", "echo", ref, "n", "--ids", " x"]);
    expect(part.stderr).toBe(
      "error input.invalid: Invalid input for test.echo: " +
        '--ids[0] " x" is not a reference to an element (a UUID, a short ID such as SR-3c90b0 or an identifier such as SR-036; at most 256 characters, without control characters or spaces at either end)\n',
    );
    const item = await run(["test", "echo", ref, "n", "--input", '{"tags":[1]}']);
    expect(item.stderr).toBe(
      "error input.invalid: Invalid input for test.echo: --tags[0] must be text, not 1\n",
    );
    // Rebuilt, never replaced: `$&`, `$$` and `$'` in a value stay as typed.
    const dollars = await run(["test", "echo", "a$&b$$c$'d ", "n"]);
    expect(dollars.stderr).toBe(
      "error input.invalid: Invalid input for test.echo: " +
        `<ref> "a$&b$$c$'d " is not a reference to an element (a UUID, a short ID such as SR-3c90b0 or an identifier such as SR-036; at most 256 characters, without control characters or spaces at either end)\n`,
    );
    // --json gives core's error object unchanged.
    const json = await run(["test", "echo", ref, "--json"]);
    expect(JSON.parse(json.stderr)).toMatchObject({
      code: "input.invalid",
      message: "Invalid input for test.echo: name is required",
      details: { errors: [{ path: "", field: "name", keyword: "required", message: "name is required" }] },
    });
  });

  it("maps every error class except internal to exit code 2", async () => {
    for (const code of ["element.not-found", "ref.ambiguous", "workspace.read-only", "git.unavailable"]) {
      const result = await run(["test", "fail", code]);
      expect(result.code, code).toBe(EXIT.usage);
      expect(result.stderr).toBe(`error ${code}: Failed with ${code}\n`);
    }
  });

  it("maps internal errors to exit code 3 with their cause, without absolute paths (#1794)", async () => {
    const human = await run(["test", "fail", "crash"]);
    expect(human).toEqual({
      code: EXIT.internal,
      stdout: "",
      stderr: "error internal: Internal error in test.fail\ncause: Error: crash with <path>\n",
    });
    const json = await run(["test", "fail", "crash", "--json"]);
    expect(JSON.parse(json.stderr)).toEqual({
      code: "internal",
      message: "Internal error in test.fail",
      details: { command: "test.fail", cause: { name: "Error", message: "crash with <path>" } },
    });
    expect(json.stderr).not.toContain("secret");
    const closing = await run(["test", "close-fails"]);
    expect(closing.code).toBe(EXIT.internal);
    expect(closing.stderr).toBe(
      "error internal: Internal error in the command line\ncause: AggregateError: disposing workspace state failed\n",
    );
    expect(closing.stderr).not.toContain("secret");
  });

  it("reports a command of the catalog without implementation as command.not-implemented, exit 2", async () => {
    const result = await run(["test", "set-status"]);
    expect(result).toEqual({
      code: EXIT.usage,
      stdout: "",
      stderr: "error command.not-implemented: Command test.setStatus is not implemented yet\n",
    });
  });

  it("treats anything but a CommandError from the runtime as internal", async () => {
    const broken: CommandRuntime = { ...runtime, invoke: () => Promise.reject(new Error("boom /secret")) };
    const result = await run(["other", "ping"], { runtime: broken });
    expect(result).toEqual({
      code: EXIT.internal,
      stdout: "",
      stderr: "error internal: Internal error in the command line\ncause: Error: boom <path>\n",
    });
  });

  it("exits 3 when the output cannot be written, even without stderr", async () => {
    const throwing = {
      write: (): never => {
        throw new Error("EPIPE /secret");
      },
    };
    const stderr = new Sink();
    const code = await runCli({
      argv: ["other", "ping"],
      cwd: (await fixture()).root,
      stdin: Readable.from([]),
      stdout: throwing,
      stderr,
      runtime,
    });
    expect(code).toBe(EXIT.internal);
    expect(stderr.text).toBe(
      "error internal: Internal error in the command line\ncause: Error: EPIPE <path>\n",
    );
    const silent = await runCli({
      argv: ["other", "ping"],
      cwd: (await fixture()).root,
      stdin: Readable.from([]),
      stdout: throwing,
      stderr: throwing,
      runtime,
    });
    expect(silent).toBe(EXIT.internal);
  });

  it("names the cause of a failure while the output is written, e.g. a RangeError (#1794)", async () => {
    const stderr = new Sink();
    const code = await runCli({
      argv: ["other", "ping"],
      cwd: (await fixture()).root,
      stdin: Readable.from([]),
      stdout: {
        write: (): never => {
          throw new RangeError("Invalid string length");
        },
      },
      stderr,
      runtime,
    });
    expect([code, stderr.text]).toEqual([
      EXIT.internal,
      "error internal: Internal error in the command line\ncause: RangeError: Invalid string length\n",
    ]);
  });

  it("uses the runtime of the process by default", async () => {
    const help = await run(["--help"], { processRuntime: true });
    expect(help.stdout).toContain("workspace <action> [options]");
    // Every command of the product catalog is implemented now (reqif.export was the last, SR-052);
    // command.not-implemented is shown with the test catalog above.
  });

  it("never hides the command's own error behind a failing close", async () => {
    const result = await run(["test", "close-fails", "--fail"]);
    expect(result).toEqual({
      code: EXIT.usage,
      stdout: "",
      stderr: "error element.read-only: The command's own error\n",
    });
  });

  it("exits 130 when the call is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await run(["test", "wait"], { signal: controller.signal });
    expect(result).toEqual({
      code: EXIT.aborted,
      stdout: "",
      stderr: "error internal: test.wait was aborted\n",
    });
  });

  it("exits 130 whenever the signal is aborted when the command finishes", async () => {
    const controller = new AbortController();
    controller.abort();
    const failed = await run(["test", "close-fails", "--fail"], { signal: controller.signal });
    expect(failed).toEqual({
      code: EXIT.aborted,
      stdout: "",
      stderr: "error element.read-only: The command's own error\n",
    });
    const finished = await run(["other", "ping"], { signal: controller.signal });
    expect(finished.code).toBe(EXIT.aborted);
  });

  it("prints usage errors as an error object with --json", async () => {
    const result = await run(["test", "nope", "--json"]);
    expect(result.code).toBe(EXIT.usage);
    expect(JSON.parse(result.stderr)).toEqual({ code: "input.invalid", message: "unknown command 'nope'" });
    const option = await run(["test", "root", "--json", "--nope"]);
    expect(JSON.parse(option.stderr)).toEqual({ code: "input.invalid", message: "unknown option '--nope'" });
  });

  it("names the flag a common wrong option means (#1831)", async () => {
    const where = await run(["test", "echo", "--type", "SR"]);
    expect(where).toMatchObject({
      code: EXIT.usage,
      stderr: "error: unknown option '--type'\n(Did you mean --where-type?)\n",
    });
    const status = await run(["test", "echo", "--status=draft", "--json"]);
    expect(JSON.parse(status.stderr)).toEqual({
      code: "input.invalid",
      message: "unknown option '--status=draft'\n(Did you mean --where-status?)",
    });
    // Commander's own suggestion (--sort) gives way to the output flags the command has.
    const format = await run(["test", "echo", "--format", "json"]);
    expect(format.stderr).toBe(
      "error: unknown option '--format'\n(Did you mean one of --json, --yaml? Without them, the output is the readable form.)\n",
    );
    const output = await run(["test", "rows", "--output", "json"]);
    expect(output.stderr).toBe(
      "error: unknown option '--output'\n(Did you mean one of --json, --jsonl, --yaml? Without them, the output is the readable form.)\n",
    );
    // No --where-type on test.root: commander's message as it is.
    expect((await run(["test", "root", "--type", "SR"])).stderr).toBe("error: unknown option '--type'\n");
  });

  it("names the flag a plural, paging or relation option means, as far as the command has it (#2427)", () => {
    const command = new Command("x")
      .option("--where-type <key>")
      .option("--limit <number>")
      .option("--offset <number>")
      .option("--add-relations <key=value>")
      .option("--remove-relations <key=value>");
    expect(unknownOptionHint("--types", command)).toBe("(Did you mean --where-type?)");
    expect(unknownOptionHint("--page-size=40", command)).toBe("(Did you mean --limit?)");
    expect(unknownOptionHint("--skip", command)).toBe("(Did you mean --offset?)");
    expect(unknownOptionHint("--relation", command)).toBe(
      "(Did you mean --add-relations or --remove-relations?)",
    );
    expect(unknownOptionHint("--relations", new Command("y").option("--add-relations <x>"))).toBe(
      "(Did you mean --add-relations?)",
    );
    // Without the flag, and for an inherited name, no hint.
    expect(unknownOptionHint("--page-size", new Command("z"))).toBeUndefined();
    expect(unknownOptionHint("--constructor", command)).toBeUndefined();
  });

  it("names the group of an action given without one (#2427)", async () => {
    const result = await run(["ping"]);
    expect(result).toMatchObject({
      code: EXIT.usage,
      stderr: "error: unknown command 'ping'\n(Did you mean reqseq other ping?)\n",
    });
    // Inside a group no action of another one (`element delete`, SR-099); every group that has the action.
    expect((await run(["other", "echo"])).stderr).toBe("error: unknown command 'echo'\n");
    const two = new Command("reqseq");
    two.command("a").command("list");
    two.command("b").command("list");
    expect(unknownCommandHint("list", two)).toBe("(Did you mean one of reqseq a list, reqseq b list?)");
    // No group has it: commander's own message stays.
    expect((await run(["nope"])).stderr).toBe("error: unknown command 'nope'\n");
  });

  it("says that a flag of every command goes after the command (#2427)", async () => {
    const json = await run(["--json", "test", "root"]);
    expect(json.code).toBe(EXIT.usage);
    expect(JSON.parse(json.stderr)).toEqual({
      code: "input.invalid",
      message: "unknown option '--json'\n(--json goes after the command: reqseq <group> <action> --json)",
    });
    expect((await run(["test", "--workspace", "x", "root"])).stderr).toBe(
      "error: unknown option '--workspace'\n(--workspace goes after the command: reqseq test <action> --workspace <path>)\n",
    );
    expect((await run(["--nope", "test", "root"])).stderr).toBe("error: unknown option '--nope'\n");
  });

  it("names output flags only as far as the command has them (#1831)", () => {
    expect(unknownOptionHint("--format", new Command("x"))).toBeUndefined();
    expect(unknownOptionHint("--format", new Command("x").option("--json"))).toBe(
      "(Did you mean --json? Without it, the output is the readable form.)",
    );
  });

  it("names the command line form of a sort key that --input gave wrong (#1831)", async () => {
    const result = await run(["test", "echo", ref, "n", "--input", '{"sort":[{"by":"title","order":"up"}]}']);
    expect(result.stderr).toBe(
      'error input.invalid: Invalid input for test.echo: --sort[0].order "up" is not one of: asc, desc (on the command line --sort <by>[:asc|desc])\n',
    );
    // A wrong key of the --sort flag itself gets no form it was already typed in.
    const flag = await run(["test", "echo", ref, "n", "--sort", ":up"]);
    expect(flag.stderr).toMatch(/^error input\.invalid: Invalid input for test\.echo: --sort\[0\]/);
    expect(flag.stderr).not.toContain("on the command line");
  });

  it("keeps the input name of a key=value flag whose whole value --input gave wrong (#1831)", async () => {
    // The flag (--set) always gives an object: the core message, with an example, fits --input only.
    const result = await run(["test", "echo", ref, "n", "--input", '{"props":["x"]}']);
    expect(result.stderr).toBe(
      "error input.invalid: Invalid input for test.echo: props must be an object, not a list\n",
    );
  });

  it("points to --input @<file> when the inline text looks like a file path (#1831)", async () => {
    const said = async (value: string): Promise<string> =>
      (await run(["test", "echo", "--input", value])).stderr;
    const hint = (word: string): string =>
      `error input.invalid: Input from --input is not valid JSON (to read a JSON file, give --input @${word})\n`;
    expect(await said("input.json")).toBe(hint("input.json"));
    expect(await said("/tmp/x.json")).toBe(hint("/tmp/x.json"));
    expect(await said("./in")).toBe(hint("./in"));
    expect(await said("C:\\in.txt")).toBe(hint("C:\\in.txt"));
    expect(await said("~/my input's.json")).toBe(hint("'~/my input'\\''s.json'"));
    // Nothing that only might be a file: a YAML file is no input, a bare word gets the shell hint.
    for (const value of ["in.yaml", "input.txt", "{a:1}"]) {
      expect(await said(value)).toBe(
        "error input.invalid: Input from --input is not valid JSON (if the shell removed the quotes, as PowerShell and cmd.exe do, use --input @file or --input -)\n",
      );
    }
  });

  it("makes local path fields absolute against the current folder", async () => {
    const ws = await fixture({ "sub/.keep": "" });
    const result = await run(["test", "echo", ref, "n", "--file", "../results.xml", "--json"], {
      cwd: ws.path("sub"),
    });
    expect(JSON.parse(result.stdout)).toMatchObject({ input: { file: ws.path("results.xml") } });
  });

  it("gives back the input with argvFor", async () => {
    const echo = runtime.contracts.entry("test.echo");
    expect(echo).toBeDefined();
    if (echo === undefined) {
      return;
    }
    const ws = await fixture();
    const inputs: Record<string, unknown>[] = [
      {
        ref,
        name: "plain",
        count: 3,
        verbose: false,
        tags: ["a", "b"],
        checks: [true, false],
        file: ws.path("f.xml"),
      },
      { ref, name: "-starts with a dash", verbose: true, count: 0, selection: { ids: [ref] } },
      { ref, name: "empty list", tags: [], level: "low" },
      { ref, name: "n", version: "n1:0123456789abcdef" },
      {
        ref,
        name: "entries",
        props: { a: "D-064", b: "12", c: 12, d: [1, { id: ref }], e: null },
        body: "x\n",
      },
      { ref, name: "via input", props: { "a=b": 1 }, body: "@not a file" },
      { ref, name: "dash", body: "-" },
      { ref, name: "empty", props: {} },
      {
        ref,
        name: "parts",
        selection: {
          ids: [ref, "SR-2"],
          filter: "f",
          package: "P-1",
          view: "core",
          where: { type: ["requirement"] },
        },
        sort: [
          { by: "status", order: "desc" },
          { by: "title", order: "asc" },
        ],
      },
      { ref, name: "where json", selection: { where: { all: [{ invalid: true }] } } },
      { ref, name: "via input", selection: { ids: ["-x"] } },
      { ref, name: "empty selection", selection: {}, sort: [] },
    ];
    for (const input of inputs) {
      const argv = argvFor(echo, input, runtime.contracts.schemas);
      const result = await run([...argv, "--json"], { cwd: ws.root });
      expect(result.stderr, argv.join(" ")).toBe("");
      expect(JSON.parse(result.stdout), argv.join(" ")).toEqual({ input: { level: "low", ...input } });
    }
    expect(argvFor(echo, { ref, name: "x", count: 2, tags: ["a"] })).toEqual([
      "test",
      "echo",
      ref,
      "x",
      "--count",
      "2",
      "--tags",
      "a",
    ]);
    expect(
      argvFor(echo, {
        ref,
        name: "p",
        selection: { baseline: "r1", where: { status: ["draft"] } },
        sort: [{ by: "id", order: "asc" }],
      }),
    ).toEqual([
      ...["test", "echo", ref, "p"],
      ...["--baseline", "r1", "--where-status", "draft", "--sort", "id:asc"],
    ]);
    // A sort key the parser would read otherwise, or with more than by and order, needs --input.
    for (const sort of [
      [{ by: "a:asc" }],
      [{ by: "a", order: "asc", x: 1 }],
      [{ by: "a", order: "up" }],
      [3],
    ]) {
      expect(argvFor(echo, { ref, name: "q", sort })).toEqual([
        ...["test", "echo", ref, "q"],
        ...["--input", JSON.stringify({ sort })],
      ]);
    }
    const odd = { ref: 5, name: "x", tags: ["ok", 3], count: -1, verbose: "yes" };
    expect(argvFor(echo, odd)).toEqual(["test", "echo", "--input", JSON.stringify(odd)]);
    expect(argvFor(echo, { ref, name: "s", props: { id: "D-1", n: 1 } })).toEqual([
      ...["test", "echo", ref, "s"],
      ...["--set", 'id="D-1"', "--set", "n=1"],
    ]);
    expect(argvFor(echo, { ref, name: "z", props: ["x"] })).toEqual([
      ...["test", "echo", ref, "z"],
      ...["--input", '{"props":["x"]}'],
    ]);
    expect(argvFor(echo, { ref, name: "y", tags: "single" })).toEqual([
      "test",
      "echo",
      ref,
      "y",
      "--input",
      '{"tags":"single"}',
    ]);
  });

  it("maps error codes by code first, then by class", () => {
    const error = new CommandError("file.faulty", "faulty");
    expect(exitCodeFor(error)).toBe(EXIT.usage);
    expect(exitCodeFor(error, { "file.faulty": EXIT.findings })).toBe(EXIT.findings);
    expect(exitCodeFor(new CommandError("internal", "x"))).toBe(EXIT.internal);
    expect(exitCodeFor(new CommandError("internal", "x", { aborted: true }))).toBe(EXIT.aborted);
  });

  it("[SR-092/AK-fh11] ends with exit code 4 of its own for a commit that is not available locally", () => {
    expect(exitCodeFor(new CommandError("git.commit-not-found", "no commit"))).toBe(4);
    expect(EXIT.commitNotFound).toBe(4);
    // Every other code keeps the exit code of its class.
    expect(exitCodeFor(new CommandError("git.unavailable", "no git"))).toBe(EXIT.usage);
  });
});

describe("workspace discovery", () => {
  it("finds the nearest folder upwards with reqseq-workspace.yaml", async () => {
    const ws = await fixture({ "reqseq-workspace.yaml": "reqseq-workspace: 1\n", "product/deep/x.md": "x" });
    const result = await run(["test", "root", "--json"], { cwd: ws.path("product/deep") });
    expect(JSON.parse(result.stdout)).toEqual({ root: ws.root });
  });

  it("takes --workspace relative to the current folder", async () => {
    const ws = await fixture({ "reqseq-workspace.yaml": "reqseq-workspace: 1\n", "other/x.md": "x" });
    const result = await run(["test", "root", "--workspace", "other", "--json"], { cwd: ws.root });
    expect(JSON.parse(result.stdout)).toEqual({ root: ws.path("other") });
    const absolute = await run(["test", "root", "--workspace", ws.root, "--json"], {
      cwd: path.parse(ws.root).root,
    });
    expect(JSON.parse(absolute.stdout)).toEqual({ root: ws.root });
  });

  it("falls back to the current folder (workspace init)", async () => {
    const ws = await fixture({ "empty/.keep": "" });
    const result = await run(["test", "root", "--json"], { cwd: ws.path("empty") });
    expect(JSON.parse(result.stdout)).toEqual({ root: ws.path("empty") });
  });
});

describe("large outputs in pieces with back-pressure (#277)", () => {
  /**
   * A sink that pushes back on every second write; `drained` runs `onDrain` and resolves its answer
   * on the next turn of the event loop. `setImmediate`, not a timer: Windows rounds a 1 ms timer up to
   * about 15 ms, which made the 30,000 YAML pieces of `LARGE` take minutes there (#277).
   */
  class SlowSink {
    readonly pieces: string[] = [];
    private readonly onDrain: () => boolean;
    constructor(onDrain: () => boolean = () => true) {
      this.onDrain = onDrain;
    }
    write(text: string): boolean {
      this.pieces.push(text);
      return this.pieces.length % 2 === 1;
    }
    drained(): Promise<boolean> {
      return new Promise((resolve) =>
        setImmediate(() => {
          resolve(this.onDrain());
        }),
      );
    }
  }

  it("writes --json and --yaml in pieces, byte for byte the whole text, waiting for the sink", async () => {
    const json = new SlowSink();
    expect(await run(["test", "large", "--json"], { stdout: json })).toMatchObject({ code: EXIT.ok });
    expect(json.pieces.length).toBeGreaterThan(2);
    expect(json.pieces.join("")).toBe(`${JSON.stringify(LARGE, null, 2)}\n`);
    const yaml = new SlowSink();
    expect(await run(["test", "large", "--yaml"], { stdout: yaml })).toMatchObject({ code: EXIT.ok });
    expect(yaml.pieces.length).toBeGreaterThan(2);
    expect(yaml.pieces.join("")).toBe(stringify(LARGE, YAML_OPTIONS));
  });

  it("stops writing when the sink is closed (EPIPE), keeping the exit code", async () => {
    const closed = new SlowSink(() => false);
    expect(await run(["test", "large", "--json"], { stdout: closed })).toMatchObject({ code: EXIT.ok });
    expect(closed.pieces).toHaveLength(2);
  });

  it("stops writing on Ctrl-C while a large output is written, with exit code 130", async () => {
    const controller = new AbortController();
    const sink = new SlowSink(() => {
      controller.abort();
      return true;
    });
    const result = await run(["test", "large", "--json"], { stdout: sink, signal: controller.signal });
    expect(result.code).toBe(EXIT.aborted);
    expect(sink.pieces).toHaveLength(2);
  });

  it("stops at Ctrl-C while it waits for a sink that does not drain", async () => {
    const pieces: string[] = [];
    const stuck = {
      write: (text: string): boolean => {
        pieces.push(text);
        return false;
      },
      drained: (): Promise<boolean> => new Promise<boolean>(() => undefined),
    };
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 5);
    await writePieces(stuck, ["a", "b"], controller.signal);
    expect(pieces).toEqual(["a"]);
    await writePieces(stuck, ["c", "d"], controller.signal);
    expect(pieces).toEqual(["a", "c"]);
  });

  it("writes to a sink without drained as fast as it takes", async () => {
    const pieces: string[] = [];
    await writePieces({ write: (text) => (pieces.push(text), false) }, ["a", "b", "c"]);
    expect(pieces).toEqual(["a", "b", "c"]);
  });
});
