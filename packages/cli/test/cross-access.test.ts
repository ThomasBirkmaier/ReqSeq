// Cross-access test (ADR-0002 rule 8, ADR-0011, SR-080): every catalog command runs through core `invoke`,
// the CLI, the local API and the MCP server on the same fixture workspace, and all four give the same
// result: the same output or the same error object, and the same files on disk afterwards, and none of them
// tries to reach another machine (SR-078 AK1). New catalog
// commands join automatically with a default scenario (input `{}`); when a command is implemented, add its
// explicit scenarios in a module of its own, cross-access/scenarios/<group>/<command>.ts (#527). Fixtures
// that more than one command uses are in cross-access/fixtures.ts.
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { createUiServer, startApiServer } from "@reqseq/api";
import type { CatalogEntry, CommandName, CommandRuntime } from "@reqseq/core";
import {
  CommandError,
  RECENT_WORKSPACES_FILE,
  WORKSPACE_SWITCH_TOOL,
  Workspace,
  createCommandRuntime,
  defineTestCommand,
  jsonChunks,
  jsonLines,
  loadContracts,
  recentWorkspacesFolder,
  rememberWorkspace,
} from "@reqseq/core";
import { LineTransport, serveMcp, toolName } from "@reqseq/mcp";
import type { FixtureOptions, FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { stringify } from "yaml";
import { EXIT, argvFor, runCli } from "../src/index.js";
import { YAML_OPTIONS, outcomeExitCode, renderProblem, yamlPieces } from "../src/render.js";
import { EXPORT, ONE_REPOSITORY } from "./cross-access/fixtures.js";
import type { Copy, Outcome, Result, Scenario } from "./cross-access/scenario.js";
import { SCENARIOS, TEMPLATE_SETUPS } from "./cross-access/scenario.js";

/** The product catalog and implementations; outputs are checked against the catalog (vitest.config.ts). */
const runtime = createCommandRuntime();

/** Vite's `import.meta.glob`, which Vitest compiles to static imports; this package has no Vite types. */
interface GlobImportMeta {
  glob(pattern: string, options: { readonly eager: true }): Record<string, unknown>;
}
// Each module cross-access/scenarios/<group>/<command>.ts registers the explicit scenarios of one command
// with `scenariosOf` (and the setup of its own fixtures with `templateSetup`). The glob finds them, so a new
// command adds a file and edits no shared one (#527); as the imports are static, `vitest related` finds this
// test from a scenario module. trace-check reads the tags of the same files, exactly one folder deep.
// Vite turns `Object.keys(import.meta.glob(...))` into the keys alone, without importing the modules, so
// the glob gets a variable of its own.
const loaded = (import.meta as unknown as GlobImportMeta).glob("./cross-access/scenarios/*/*.ts", {
  eager: true,
});
const SCENARIO_MODULES = Object.keys(loaded);

const errorOf = (error: unknown): unknown => (error instanceof CommandError ? error.toJSON() : error);

/**
 * #277: the pieces the CLI (`--json`, `--yaml`) and the API stream join to the whole text, on every
 * output of the suite: `jsonChunks` to `JSON.stringify` (small chunk lengths, so the walk descends),
 * `yamlPieces` to `stringify` with the same options.
 */
const expectWholeText = (name: string, output: unknown): void => {
  const value = output ?? null;
  for (const [indent, chunkLength] of [
    [0, 64],
    [2, 64],
    [2, 4096],
  ] as const) {
    const whole = indent === 0 ? JSON.stringify(value) : JSON.stringify(value, null, 2);
    expect([name, indent, chunkLength, [...jsonChunks(value, { indent, chunkLength })].join("")]).toEqual([
      name,
      indent,
      chunkLength,
      whole,
    ]);
  }
  expect([name, [...yamlPieces(output)].join("")]).toEqual([name, stringify(output, YAML_OPTIONS)]);
};

const viaCore = async (
  root: string,
  entry: CatalogEntry,
  input: object,
  rt: CommandRuntime = runtime,
): Promise<Outcome> => {
  const workspace = new Workspace(root);
  try {
    const output = await rt.invoke(entry.name, input, { workspace });
    expectWholeText(entry.name, output);
    return { output };
  } catch (error) {
    return { error: errorOf(error) };
  } finally {
    await workspace.close();
  }
};

class Sink {
  text = "";
  write(text: string): boolean {
    this.text += text;
    return true;
  }
}

const viaCli = async (
  root: string,
  entry: CatalogEntry,
  input: Record<string, unknown>,
  rt: CommandRuntime = runtime,
): Promise<Outcome> => {
  const stdout = new Sink();
  const stderr = new Sink();
  const argv = [...argvFor(entry, input, rt.contracts.schemas), "--json", "--workspace", root];
  const code = await runCli({ argv, cwd: root, stdin: Readable.from([]), stdout, stderr, runtime: rt });
  return code === EXIT.ok || code === EXIT.findings
    ? { output: JSON.parse(stdout.text) as unknown }
    : { error: JSON.parse(stderr.text) as unknown };
};

const viaApi = async (
  root: string,
  entry: CatalogEntry,
  input: object,
  cache: string,
  rt: CommandRuntime = runtime,
): Promise<Outcome> => {
  const workspace = new Workspace(root);
  const server = await startApiServer({ workspace, runtime: rt, cacheFolder: cache });
  try {
    const { token } = JSON.parse(await fs.readFile(server.endpointFile, "utf8")) as { token: string };
    const reply = await new Promise<{ status: number | undefined; body: unknown }>((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: server.port,
          method: "POST",
          path: `/v1/commands/${entry.name}`,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
          });
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify(input));
    });
    return reply.status === 200 ? { output: reply.body } : { error: reply.body };
  } finally {
    await server.close();
    await workspace.close();
  }
};

const viaMcp = async (
  root: string,
  entry: CatalogEntry,
  input: Record<string, unknown>,
  rt: CommandRuntime = runtime,
): Promise<Outcome> => {
  const workspace = new Workspace(root);
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const served = serveMcp({
    runtime: rt,
    workspace,
    input: toServer,
    output: { write: (t) => toClient.write(t) },
  });
  const client = new Client({ name: "cross-access", version: "1" });
  try {
    await client.connect(new LineTransport(toClient, { write: (t) => toServer.write(t) }));
    const result = await client.callTool({ name: toolName(entry.name), arguments: input });
    if (result.isError !== true) {
      return { output: result.structuredContent };
    }
    // A tool error carries the error object as JSON text only (no structuredContent).
    const [content] = result.content as { type: string; text: string }[];
    return { error: JSON.parse(content?.text ?? "") as unknown };
  } finally {
    toServer.end();
    await served;
    await client.close();
    await workspace.close();
  }
};

/** Absolute paths in the copy of the fixture as `<copy>/...`, so results of separate copies compare equal. */
const normalized = (value: unknown, top: string): unknown => {
  const text = JSON.stringify(value);
  const escaped = JSON.stringify(top).slice(1, -1);
  return JSON.parse(text.split(escaped).join("<copy>")) as unknown;
};

/**
 * What an access left on disk: every file of a copy except Git's own, as a path relative to the copy (with
 * `/`) and its text. Compared between the accesses, so a write must change the same files in the same way.
 */
const filesOf = async (top: string): Promise<Record<string, string>> => {
  const entries = await fs.readdir(top, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(top, path.join(e.parentPath, e.name)))
    .filter((relative) => !relative.split(path.sep).includes(".git"))
    .sort();
  return Object.fromEntries(
    await Promise.all(
      files.map(async (relative) => [
        relative.split(path.sep).join("/"),
        await fs.readFile(path.join(top, relative), "utf8"),
      ]),
    ),
  ) as Record<string, string>;
};

/** The files that differ between two snapshots of a copy, except the tool's own under any `.reqseq/` folder. */
const changedBetween = (before: Record<string, string>, after: Record<string, string>): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((file) => !file.split("/").includes(".reqseq") && before[file] !== after[file])
    .sort();

/**
 * Every fixture a scenario uses, each once: building one spawns `git` several times, and many scenarios
 * share a fixture (a list with repeats built over a hundred, which ran past the hook timeout on Windows, #304).
 */
const FIXTURES: readonly FixtureOptions[] = [
  ...new Set([
    ONE_REPOSITORY,
    ...[...SCENARIOS.values()].flatMap((list) =>
      list.flatMap((s) => (s.fixture === undefined ? [] : [s.fixture])),
    ),
  ]),
];
const templates = new Map<FixtureOptions, FixtureWorkspace>();
const copies: string[] = [];
let cache: string;

// Building the templates spawns `git` three times per repository. On Windows runners that can take seconds.
// The OS cache folder (the model cache of every CLI command, SR-082) lies in a temporary folder on every OS.
// The list of recent workspaces lies there too, with one entry from the start, so a command that
// replaced or created it would be seen (SR-250 AK4, `listText`).
let cacheHome = "";
beforeAll(async () => {
  cacheHome = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-cache-home-"));
  for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
    vi.stubEnv(name, cacheHome);
  }
  await rememberWorkspace(path.join(cacheHome, "opened-before"), { now: new Date(Date.UTC(2026, 9, 27, 9)) });
});
// The setting unstubEnvs undoes every stub before each test (#2707): each test sets the folder again.
beforeEach(() => {
  for (const name of ["HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"]) {
    vi.stubEnv(name, cacheHome);
  }
  vi.stubEnv("REQSEQ_NETWORK_LOG", networkLog());
});

/** Where `block-network.mjs` writes each attempt to reach another machine, also one the code under test caught. */
const networkLog = (): string => path.join(cacheHome, "network-attempts.log");

/** The attempts written since the last call. */
const networkAttempts = async (): Promise<string> => {
  const attempts = await fs.readFile(networkLog(), "utf8").catch(() => "");
  await fs.rm(networkLog(), { force: true });
  return attempts;
};

/** The command that marks a workspace in the list of recent workspaces (SR-250). */
const MARK_OPENED = "workspace.markOpened";

/** The only commands that change the list of recent workspaces (SR-250 AK4): marking and forgetting (SR-256). */
const LIST_WRITERS: ReadonlySet<string> = new Set([MARK_OPENED, "workspace.forget"]);

/** The text of the list of recent workspaces of this process, undefined when there is none. */
const listText = async (): Promise<string | undefined> =>
  fs.readFile(path.join(recentWorkspacesFolder(), RECENT_WORKSPACES_FILE), "utf8").catch(() => undefined);
afterAll(async () => {
  vi.unstubAllEnvs();
  await fs.rm(cacheHome, { recursive: true, force: true });
});

/**
 * Templates built at the same time. Each one waits mostly for `git` to start; one after the other, the 70 of
 * them took over 120 s on a loaded windows-2025 runner (#423).
 */
const BUILD_CONCURRENCY = 8;

beforeAll(async () => {
  cache = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-cross-access-"));
  const queue = FIXTURES.values();
  const worker = async (): Promise<void> => {
    for (const options of queue) {
      const template = await createFixtureWorkspace(options);
      templates.set(options, template);
      await TEMPLATE_SETUPS.get(options)?.(template);
    }
  };
  await Promise.all(Array.from({ length: BUILD_CONCURRENCY }, worker));
}, 120_000);

// Removes the templates and the copies the tests left, after the removals `release` started. With all
// copies left to this hook, about 1,900 Git work trees, it ran past 120 s on Windows (#304, #1862).
afterAll(async () => {
  await Promise.all(releasing.splice(0));
  await Promise.all([...templates.values()].map((f) => f.cleanup()));
  templates.clear();
  await Promise.all(
    [cache, ...copies.splice(0)].map((folder) =>
      fs.rm(folder, { recursive: true, force: true, maxRetries: 3 }),
    ),
  );
}, 120_000);

/**
 * A fresh copy of the scenario's fixture, Git repositories included. Copying the files is much cheaper
 * than building the fixture again with `git`. The copy has the same commits, so every access starts from
 * the same state.
 */
const copy = async (scenario: Scenario): Promise<Copy> => {
  const template = templates.get(scenario.fixture ?? ONE_REPOSITORY);
  if (template === undefined) {
    throw new Error(`No template for scenario ${scenario.name}`);
  }
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-cross-access-copy-")));
  copies.push(base);
  const top = path.join(base, "workspace");
  // The templates have no sample hooks: the testkit runs `git init` without its template folder.
  await fs.cp(template.root, top, { recursive: true });
  return { top, root: scenario.root === undefined ? top : path.join(top, ...scenario.root.split("/")) };
};

/** The removals `release` started; `afterAll` waits for them. */
const releasing: Promise<void>[] = [];

/**
 * Starts removing a copy made by `copy` that no access needs any more, while the tests go on, so neither a
 * test nor the `afterAll` hook waits for it (#1862). A removal that fails (EBUSY or EPERM on Windows) leaves
 * the copy to `afterAll`.
 */
const release = ({ top }: Copy): void => {
  const base = path.dirname(top);
  releasing.push(
    fs.rm(base, { recursive: true, force: true, maxRetries: 3 }).then(
      () => {
        const index = copies.indexOf(base);
        if (index >= 0) {
          copies.splice(index, 1);
        }
      },
      () => undefined,
    ),
  );
};

/** The folders of a copy except Git's, as paths relative to the copy: an empty one is no file of `filesOf`. */
const foldersOf = async (top: string): Promise<string[]> =>
  (await fs.readdir(top, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => path.relative(top, path.join(e.parentPath, e.name)))
    .filter((relative) => !relative.split(path.sep).includes(".git"))
    .sort();

/**
 * A test runs one command through all four accesses. A write command gets up to four copies. Each access may
 * read Git through a child process. On Linux and macOS a test takes well under a second. Process starts on
 * Windows runners vary from 0.1 s to more than 1 s, so the default limit of 5 s is too tight there. This
 * limit only catches a hang. On the Windows runner of CI it is 60 s, as for every other test there
 * (vitest.config.ts, #701): a stall of 30 s timed out one test here in 158 Windows runs (#720).
 */
const TEST_TIMEOUT = process.platform === "win32" && process.env["CI"] === "true" ? 60_000 : 30_000;

const ACCESSES = ["core", "cli", "api", "mcp"] as const;

/**
 * Commands whose output has the time of the call at the top (`generated`, data-export.schema.json): it is
 * checked to lie within the call of each access and then replaced by `<generated>`, every other field compared.
 */
const GENERATED_AT_TOP: ReadonlySet<string> = new Set(["data.export"]);

/** `outcome` with its top-level `generated` replaced, after checking it lies between `start` and `end` (ms). */
const withoutGenerated = (access: string, outcome: Outcome, start: number, end: number): Outcome => {
  if (!("output" in outcome)) {
    return outcome;
  }
  const { generated, ...rest } = outcome.output as { generated?: unknown };
  expect([access, generated]).toEqual([access, expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)]);
  const time = Date.parse(String(generated));
  expect([access, time >= Math.floor(start / 1000) * 1000 && time <= end]).toEqual([access, true]);
  return { output: { ...rest, generated: "<generated>" } };
};

/**
 * Commands whose output says whether the copy has a usable cache folder (`recorded`, SR-228). Here only
 * the CLI opens the copy with its cache folder (as `reqseq` does), the other accesses without one, so
 * `recorded` is checked per access and then replaced, with the answer that says it, and the rest is compared. The same command with the
 * cache folder on every access, where an MCP session is itself a connection: agent-connections.test.ts.
 */
const CACHE_FOLDER_STATE: ReadonlySet<string> = new Set(["workspace.agents"]);

/** `outcome` with its `recorded` replaced, after checking it is true for the CLI alone. */
const withoutRecorded = (access: string, outcome: Outcome): Outcome => {
  if (!("output" in outcome)) {
    return outcome;
  }
  const { recorded, ...rest } = outcome.output as { recorded?: unknown };
  expect([access, recorded]).toEqual([access, access === "cli"]);
  return { output: { ...rest, answer: "<answer>", recorded: "<recorded>" } };
};

/**
 * `outcome` of workspace.markOpened with its `opened` replaced, after checking it lies within the call
 * (ms): the time of the mark (SR-250 AK1).
 */
const withoutOpened = (access: string, outcome: Outcome, start: number, end: number): Outcome => {
  if (!("output" in outcome)) {
    return outcome;
  }
  const { opened, ...rest } = outcome.output as { opened?: unknown };
  const time = Date.parse(String(opened));
  expect([access, time >= start && time <= end]).toEqual([access, true]);
  return { output: { ...rest, opened: "<opened>" } };
};

/**
 * `outcome` of tool.info without the origin of its workspace (SR-161 AK4), after checking that the MCP server
 * names exactly one and every other access none (AK5). `viaMcp` gives the server a bare workspace, which its
 * `sourceOf` counts as found from the working folder (the default start of `WorkspaceSource`): `working-folder`.
 */
const withoutOrigin = (access: string, outcome: Outcome): Outcome => {
  if (!("output" in outcome)) {
    return outcome;
  }
  const output = outcome.output as { workspace: { origin?: unknown } };
  const { origin, ...workspace } = output.workspace;
  expect([access, origin]).toEqual([access, access === "mcp" ? { kind: "working-folder" } : undefined]);
  return { output: { ...output, workspace } };
};

/**
 * `called` of command `name` with what differs by call or access replaced (`GENERATED_AT_TOP`,
 * `CACHE_FOLDER_STATE`, `MARK_OPENED`, the origin of tool.info).
 */
const comparable = (access: string, name: string, called: Outcome, start: number, end: number): Outcome =>
  name === "tool.info"
    ? withoutOrigin(access, called)
    : GENERATED_AT_TOP.has(name)
      ? withoutGenerated(access, called, start, end)
      : CACHE_FOLDER_STATE.has(name)
        ? withoutRecorded(access, called)
        : name === MARK_OPENED
          ? withoutOpened(access, called, start, end)
          : called;

/**
 * `result` of baseline.create with the date of the baseline (output and file) replaced by `<date>`, after
 * checking it lies between `start` and `end` (ms); an error is left as it is.
 */
const withoutDate = (access: string, name: string, result: Result, start: number, end: number): Result => {
  if (name !== "baseline.create") {
    // baseline.changes and baseline.prepare name the date of a baseline file, written before the call.
    return result;
  }
  const date = (result.outcome as { output?: { baseline?: { date?: string } } }).output?.baseline?.date;
  if (date === undefined) {
    return result;
  }
  const time = Date.parse(date);
  expect([access, time >= Math.floor(start / 1000) * 1000 && time <= end]).toEqual([access, true]);
  return JSON.parse(JSON.stringify(result).split(date).join("<date>")) as Result;
};

/** The outcome of `entry` with `input` on the workspace at `root` through `access`. */
const via = (
  access: (typeof ACCESSES)[number],
  root: string,
  entry: CatalogEntry,
  input: Record<string, unknown>,
): Promise<Outcome> =>
  access === "core"
    ? viaCore(root, entry, input)
    : access === "cli"
      ? viaCli(root, entry, input)
      : access === "api"
        ? viaApi(root, entry, input, cache)
        : viaMcp(root, entry, input);

/** A fresh copy of the scenario's fixture, prepared. */
const preparedCopy = async (scenario: Scenario): Promise<Copy> => {
  const made = await copy(scenario);
  await scenario.prepare?.(made);
  return made;
};

/**
 * Run a scenario through all four accesses. A write command gets a fresh copy per access, so each one starts
 * from the same files; an access that left its copy as it found it (an error, mostly) hands it to the next
 * one, when the scenario has no `prepare` (it may not be repeatable on the same copy). A read command, and a
 * command without an implementation (it cannot write), share one copy. Either way, the files of the copy
 * are compared after each access. Each copy is removed once no access needs it (#1862).
 */
const runAll = async (
  entry: CatalogEntry,
  scenario: Scenario,
  accesses: readonly (typeof ACCESSES)[number][],
): Promise<Record<string, Result>> => {
  const unchanging = entry.effect === "read" || !runtime.commands.has(entry.name);
  const shared = unchanging ? await preparedCopy(scenario) : undefined;
  // The files of the prepared template: a read changes none of them, not even the same way on every access.
  const untouched = shared === undefined ? undefined : normalized(await filesOf(shared.top), shared.top);
  const results: Record<string, Result> = {};
  // The copy of the running access, and one the last access left unchanged; both released at the end.
  let current: Copy | undefined;
  let unchanged: Copy | undefined;
  try {
    for (const access of accesses) {
      results[access] = await runAccess(access);
    }
  } finally {
    for (const each of new Set([shared, current, unchanged])) {
      if (each !== undefined) {
        release(each);
      }
    }
  }
  return results;

  async function runAccess(access: (typeof ACCESSES)[number]): Promise<Result> {
    const made = shared ?? unchanged ?? (await copy(scenario));
    current = shared === undefined ? made : undefined;
    unchanged = undefined;
    const { top, root } = made;
    await scenario.prepare?.({ top, root });
    const before = await filesOf(top);
    const foldersBefore = shared === undefined ? await foldersOf(top) : [];
    const input = { ...scenario.input };
    const list = await listText();
    const start = Date.now();
    const called = await via(access, root, entry, input);
    const end = Date.now();
    expect([access, entry.name, await networkAttempts()]).toEqual([access, entry.name, ""]);
    if (!LIST_WRITERS.has(entry.name)) {
      expect([access, entry.name, await listText()]).toEqual([access, entry.name, list]);
    }
    await scenario.after?.(made, access);
    const outcome = comparable(access, entry.name, called, start, end);
    // A data file of data.store holds no time of the call (#319): its bytes are compared as they are.
    const files = await filesOf(top);
    const changed = changedBetween(before, files);
    const result = withoutDate(
      access,
      entry.name,
      normalized({ outcome, files, changed }, top) as Result,
      start,
      end,
    );
    if (untouched !== undefined) {
      expect([access, result.files]).toEqual([access, untouched]);
    }
    if (shared === undefined) {
      const same =
        scenario.prepare === undefined &&
        JSON.stringify(files) === JSON.stringify(before) &&
        JSON.stringify(await foldersOf(top)) === JSON.stringify(foldersBefore);
      current = undefined;
      if (same) {
        unchanged = made;
      } else {
        release(made);
      }
    }
    const masked = masks(result, scenario.masks ?? []);
    const named = scenario.newElement === true ? maskNewElement(masked) : masked;
    // Sorted again: the order of new files followed their random UUIDs before the mask.
    return { ...named, changed: [...named.changed].sort() };
  }
};

/** `result` with each match of `patterns` replaced by `<masked>` (see `Scenario.masks`). */
const masks = (result: Result, patterns: readonly RegExp[]): Result =>
  patterns.length === 0
    ? result
    : (JSON.parse(
        patterns.reduce((text, pattern) => text.replace(pattern, "<masked>"), JSON.stringify(result)),
      ) as Result);

/** The id of the new element in `result` replaced everywhere by placeholders (see `Scenario.newElement`). */
const maskNewElement = (result: Result): Result => {
  const output = (
    result.outcome as {
      output?: { element?: { id?: string; version?: string }; created?: readonly { id?: string }[] };
    }
  ).output;
  if (output?.created !== undefined) {
    // Versions first: a random id tail can also occur inside a version hash.
    let text = JSON.stringify(result).replace(/n[12]:[0-9a-f]{16}/g, "<version>");
    for (const [index, { id = "" }] of output.created.entries()) {
      const tail = id.replaceAll("-", "");
      text = maskTail(
        maskTail(text.split(id).join(`<id${String(index)}>`), tail.slice(-12), `<tail12-${String(index)}>`),
        tail.slice(-6),
        `<tail6-${String(index)}>`,
      );
    }
    return JSON.parse(text) as Result;
  }
  const element = output?.element;
  if (element?.id === undefined || element.version === undefined) {
    return result;
  }
  const digits = element.id.replaceAll("-", "");
  const text = JSON.stringify(result).split(element.id).join("<id>").split(element.version).join("<version>");
  return JSON.parse(
    maskTail(maskTail(text, digits.slice(-12), "<tail12>"), digits.slice(-6), "<tail6>"),
  ) as Result;
};

/**
 * `text` with `tail` replaced by `placeholder` where it ends a short ID or a file name: after a dash and not
 * followed by another hex digit (`SR-<tail>`, D-017, D-056). The same digits elsewhere, such as in the text of an
 * imported file, stay (#1654).
 */
const maskTail = (text: string, tail: string, placeholder: string): string =>
  text.replace(new RegExp(`(?<=-)${tail}(?![0-9a-f])`, "g"), placeholder);

const DEFAULT: Scenario = { name: "default input {}", input: {}, expect: "output" };

/**
 * The scenario that shows the answer of a command (SR-224): its first explicit one that gives an
 * output, else the default one.
 */
const answerScenario = (name: string): Scenario =>
  (SCENARIOS.get(name as CommandName) ?? []).find((s) => s.expect === "output") ?? DEFAULT;

/** Words that name a time relative to reading the sentence, which an answer never has (SR-224 AK1). */
const RELATIVE_TIME =
  /\b(now|today|yesterday|tomorrow|ago|recently|currently|just|soon|still|yet|anymore|meanwhile)\b/i;

/** The answer of an outcome; undefined for an error. */
const answerOf = (outcome: Outcome | undefined): unknown =>
  outcome !== undefined && "output" in outcome
    ? (outcome.output as Readonly<Record<string, unknown>>)["answer"]
    : undefined;

describe("cross-access: same result through core, CLI, API and MCP", { timeout: TEST_TIMEOUT }, () => {
  for (const entry of runtime.contracts.commands) {
    const explicit = SCENARIOS.get(entry.name as CommandName) ?? [];
    for (const scenario of [DEFAULT, ...explicit]) {
      // Every call but those of workspace.markOpened and workspace.forget also shows that the list of recent
      // workspaces stays as it is (`runAccess`, SR-250 AK4).
      it(`${scenario.tag ?? "[SR-080/AK-bb1t]"}${LIST_WRITERS.has(entry.name) ? "" : " [SR-250/AK-vp6h]"} [SR-078/AK-tnbh] ${entry.name}, ${scenario.name}`, async () => {
        const results = await runAll(entry, scenario, ACCESSES);
        const core = results["core"];
        if (scenario !== DEFAULT) {
          expect(Object.keys(core?.outcome ?? {})).toEqual([scenario.expect]);
        }
        expect(Object.keys(core?.files ?? {}).length).toBeGreaterThan(0);
        expect(results).toEqual({ core, cli: core, api: core, mcp: core });
        scenario.check?.(results);
      });
    }
  }

  it("has scenarios only for catalog commands", () => {
    const names = new Set(runtime.contracts.commands.map((e) => e.name));
    expect([...SCENARIOS.keys()].filter((name) => !names.has(name))).toEqual([]);
    // Each module registers the command its path names, so none is loaded without scenarios.
    const byPath = SCENARIO_MODULES.map((file) =>
      file.replace(/^\.\/cross-access\/scenarios\/([^/]+)\/([^/]+)\.ts$/, "$1.$2"),
    );
    expect([...SCENARIOS.keys()].sort()).toEqual(byPath.sort());
  });
});

describe("every catalog command on every access", { timeout: TEST_TIMEOUT }, () => {
  it("[SR-080/AK-wxtg] is a CLI subcommand, an API route and, once implemented, an MCP tool; MCP adds only workspace_switch", async () => {
    const { root } = await copy(DEFAULT);
    const names = runtime.contracts.commands.map((e) => e.name);
    for (const entry of runtime.contracts.commands) {
      const [group = "", action = ""] = argvFor(entry, {});
      const stdout = new Sink();
      const code = await runCli({
        argv: [group, action, "--help"],
        cwd: root,
        stdin: Readable.from([]),
        stdout,
        stderr: new Sink(),
        runtime,
      });
      expect([entry.name, code, stdout.text]).toEqual([
        entry.name,
        EXIT.ok,
        expect.stringContaining(`Usage: reqseq ${group} ${action} `),
      ]);
    }
    const workspace = new Workspace(root);
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const served = serveMcp({
      runtime,
      workspace,
      input: toServer,
      output: { write: (t) => toClient.write(t) },
    });
    const client = new Client({ name: "cross-access", version: "1" });
    await client.connect(new LineTransport(toClient, { write: (t) => toServer.write(t) }));
    // MCP lists only the implemented commands (ThomasBirkmaier/ReqSeq-archive#303): an agent puts the whole list into its context. A call to
    // one that is not listed still gives command.not-implemented, as every access (the scenarios above).
    const { tools } = await client.listTools();
    // Switching the workspace of a running MCP server is no function in this sense (SR-080 AK1, SR-271): the one
    // tool outside the catalog, whose name no catalog command takes.
    expect(tools.map((t) => t.name)).toEqual([
      ...names.filter((n) => runtime.commands.has(n)).map(toolName),
      WORKSPACE_SWITCH_TOOL.name,
    ]);
    expect(names.map(toolName)).not.toContain(WORKSPACE_SWITCH_TOOL.name);
    toServer.end();
    await served;
    await client.close();
    const server = await startApiServer({ workspace, runtime, cacheFolder: cache });
    const { token } = JSON.parse(await fs.readFile(server.endpointFile, "utf8")) as { token: string };
    const listed = await new Promise<unknown>((resolve, reject) => {
      http
        .get(
          {
            host: "127.0.0.1",
            port: server.port,
            path: "/v1/commands",
            headers: { authorization: `Bearer ${token}` },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            });
          },
        )
        .on("error", reject);
    });
    expect((listed as { commands: { name: string }[] }).commands.map((c) => c.name)).toEqual(names);
    await server.close();
    await workspace.close();
  });

  it("[SR-080/AK-wxtg] has no top-level CLI command outside the catalog but those that start a server", async () => {
    // Starting an access, the web UI or the documentation service is no function (SR-080 AK1): `serve` (`api`,
    // `docs`), `mcp` and `ui` (SR-247) are the only CLI commands without a catalog entry, besides commander's
    // `help`.
    const stdout = new Sink();
    const code = await runCli({
      argv: ["--help"],
      cwd: os.tmpdir(),
      stdin: Readable.from([]),
      stdout,
      stderr: new Sink(),
      runtime,
    });
    expect(code).toBe(EXIT.ok);
    const listed = (stdout.text.split("\nCommands:\n")[1] ?? "")
      .split("\n")
      .flatMap((line) => /^ {2}([a-z][\w-]*)/.exec(line)?.[1] ?? []);
    const groups = new Set(runtime.contracts.commands.map((entry) => argvFor(entry, {})[0] ?? ""));
    expect(listed.filter((name) => !groups.has(name))).toEqual(["serve", "mcp", "ui", "help"]);
    expect([...groups].filter((group) => !listed.includes(group))).toEqual([]);
  });
});

describe("switching the workspace of a running MCP server", { timeout: TEST_TIMEOUT }, () => {
  it("[SR-271/AK-p3nw] is unknown to the command line, the API and the server of the web UI, which answer as for any unknown command", async () => {
    const { root } = await copy(DEFAULT);
    const cli = async (argv: string[]): Promise<[number, string]> => {
      const stderr = new Sink();
      const code = await runCli({
        argv,
        cwd: root,
        stdin: Readable.from([]),
        stdout: new Sink(),
        stderr,
        runtime,
      });
      return [code, stderr.text];
    };
    const [code, text] = await cli(["workspace", "switch"]);
    const [otherCode, otherText] = await cli(["workspace", "nonsense"]);
    expect([code, text.replace("switch", "<name>")]).toEqual([
      otherCode,
      otherText.replace("nonsense", "<name>"),
    ]);
    expect(code).not.toBe(EXIT.ok);
    const switched = await apiText(root, "workspace.switch", {}, "application/json");
    const other = await apiText(root, "workspace.nonsense", {}, "application/json");
    expect(switched.text.replaceAll("workspace.switch", "<name>")).toBe(
      other.text.replaceAll("workspace.nonsense", "<name>"),
    );
    // The server of the web UI: `POST /api/workspace.switch` as `POST /api/workspace.nonsense`.
    const pages = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-ui-pages-"));
    await fs.writeFile(path.join(pages, "index.html"), "<!doctype html><title>ReqSeq</title>");
    const ui = await createUiServer({ pages, port: 0, cwd: root, workspace: root, runner: runtime });
    const post = (name: string): Promise<{ status: number | undefined; text: string }> =>
      new Promise((resolve, reject) => {
        const sent = http.request(
          {
            host: "127.0.0.1",
            port: ui.port,
            method: "POST",
            path: `/api/${name}`,
            agent: false,
            headers: { authorization: `Bearer ${ui.token}`, "x-reqseq-workspace": "1" },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") });
            });
          },
        );
        sent.on("error", reject);
        sent.end("{}");
      });
    try {
      const fromUi = await post("workspace.switch");
      const otherFromUi = await post("workspace.nonsense");
      expect({ ...fromUi, text: fromUi.text.replaceAll("workspace.switch", "<name>") }).toEqual({
        ...otherFromUi,
        text: otherFromUi.text.replaceAll("workspace.nonsense", "<name>"),
      });
      expect(fromUi.status).toBe(400);
    } finally {
      await ui.close();
      await fs.rm(pages, { recursive: true, force: true });
    }
  });
});

/** The text of a POST to the API of `root` with an `Accept` header, and its content type. */
const apiText = async (
  root: string,
  name: string,
  input: object,
  accept: string,
): Promise<{ readonly type: string | undefined; readonly text: string }> => {
  const workspace = new Workspace(root);
  const server = await startApiServer({ workspace, runtime, cacheFolder: cache });
  try {
    const { token } = JSON.parse(await fs.readFile(server.endpointFile, "utf8")) as { token: string };
    return await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: server.port,
          method: "POST",
          path: `/v1/commands/${name}`,
          headers: { authorization: `Bearer ${token}`, accept },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            resolve({ type: res.headers["content-type"], text: Buffer.concat(chunks).toString("utf8") });
          });
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify(input));
    });
  } finally {
    await server.close();
    await workspace.close();
  }
};

describe("cross-access: JSON Lines (#319)", { timeout: TEST_TIMEOUT }, () => {
  it("[SR-061/AK-h1db] the CLI with --jsonl and the API with application/x-ndjson give the same lines, those of the core output", async () => {
    const lined = runtime.contracts.commands.filter((e) => e.jsonLines !== undefined);
    expect(lined.map((e) => e.name)).toEqual(["data.export"]);
    for (const entry of lined) {
      const spec = entry.jsonLines;
      if (spec === undefined) {
        continue;
      }
      for (const input of [{}, { selection: { package: "PKG-0000d1" } }]) {
        const { root } = await copy({
          name: "lines",
          fixture: EXPORT,
          root: "system",
          input,
          expect: "output",
        });
        const core = await viaCore(root, entry, input);
        const expected = [...jsonLines((core as { output: unknown }).output, spec)].join("");
        const items = ((core as { output: Record<string, unknown[]> }).output[spec.items] ?? []).length;
        expect([input, expected.split("\n").length - 1]).toEqual([input, items]);
        const stdout = new Sink();
        const stderr = new Sink();
        const argv = [...argvFor(entry, input, runtime.contracts.schemas), "--jsonl", "--workspace", root];
        const code = await runCli({ argv, cwd: root, stdin: Readable.from([]), stdout, stderr, runtime });
        expect([input, code, stderr.text, stdout.text]).toEqual([input, EXIT.ok, "", expected]);
        const api = await apiText(root, entry.name, input, "application/x-ndjson");
        expect([input, api]).toEqual([
          input,
          { type: "application/x-ndjson; charset=utf-8", text: expected },
        ]);
      }
    }
  });
});

describe("cross-access: text output (SR-151)", { timeout: TEST_TIMEOUT }, () => {
  it("[SR-151/AK-c801] the CLI without options prints exactly the text of core, API and MCP, and the problems only on stderr, after the answer of an output with more than the text", async () => {
    const texts = runtime.contracts.commands.filter((e) => e.textOutput !== undefined);
    expect(texts.map((e) => e.name).sort()).toEqual(["metamodel.mermaid", "tool.guide", "trace.mermaid"]);
    for (const entry of texts) {
      const field = entry.textOutput ?? "";
      for (const scenario of (SCENARIOS.get(entry.name as CommandName) ?? []).filter(
        (each) => each.expect === "output",
      )) {
        const { root } = await copy(scenario);
        const core = (await viaCore(root, entry, scenario.input)) as { output: Record<string, unknown> };
        const text = core.output[field];
        // tool.guide has no problems (SR-229): the guide itself names why it lacks facts.
        const problems = ((core.output["problems"] ?? []) as unknown[]).map((problem) =>
          renderProblem(problem),
        );
        const stdout = new Sink();
        const stderr = new Sink();
        const argv = [...argvFor(entry, scenario.input, runtime.contracts.schemas), "--workspace", root];
        const code = await runCli({ argv, cwd: root, stdin: Readable.from([]), stdout, stderr, runtime });
        // An output with more than the text, such as the places of the skill file (SR-229 AK8), also gives its
        // answer on stderr, first: the answer of core on the copy as the CLI finds it, after core wrote there.
        const more = Object.keys(core.output).some((key) => ![field, "answer", "problems"].includes(key));
        const answer = more
          ? `${String(((await viaCore(root, entry, scenario.input)) as { output: Record<string, unknown> }).output["answer"])}\n`
          : "";
        expect([scenario.name, code, stdout.text, stderr.text]).toEqual([
          scenario.name,
          outcomeExitCode(core.output),
          text,
          `${answer}${problems.join("")}`,
        ]);
        for (const outcome of [
          await viaApi(root, entry, scenario.input, cache),
          await viaMcp(root, entry, scenario.input),
        ]) {
          expect([scenario.name, (outcome as { output: Record<string, unknown> }).output[field]]).toEqual([
            scenario.name,
            text,
          ]);
        }
      }
    }
  });
});

describe("cross-access: the answer (SR-224 AK1)", { timeout: TEST_TIMEOUT }, () => {
  // The answer of `CACHE_FOLDER_STATE` says `recorded`, which differs here by access: agent-connections.test.ts.
  for (const entry of runtime.contracts.commands.filter(({ name }) => !CACHE_FOLDER_STATE.has(name))) {
    it(`[SR-224/AK-cw40] ${entry.name} gives the same answer through core, the CLI, the API and MCP`, async () => {
      const results = await runAll(entry, answerScenario(entry.name), ["core", "cli", "api", "mcp"]);
      const core = results["core"]?.outcome;
      // One English sentence first in the output, the same characters through every access.
      const answer = answerOf(core);
      expect(Object.keys((core as { output?: object } | undefined)?.output ?? {})[0]).toBe("answer");
      expect([answer, typeof answer === "string" && /^\S[^\n\r]*\.$/.test(answer)]).toEqual([answer, true]);
      expect(String(answer)).not.toMatch(RELATIVE_TIME);
      expect(["cli", "api", "mcp"].map((access) => answerOf(results[access]?.outcome))).toEqual([
        answer,
        answer,
        answer,
      ]);
    });
  }
});

describe("cross-access: the answer in the text output (SR-224 AK2)", { timeout: TEST_TIMEOUT }, () => {
  it("[SR-224/AK-tjmm] the CLI without options prints the answer of core as its first line, except for a format", async () => {
    let shown = 0;
    for (const entry of runtime.contracts.commands) {
      const scenario = answerScenario(entry.name);
      const { top, root } = await copy(scenario);
      await scenario.prepare?.({ top, root });
      // The output core gave this very call, so a new element's random UUID is the same on both sides.
      const outputs: unknown[] = [];
      const recording: CommandRuntime = {
        ...runtime,
        invoke: async (name, input, context) => {
          const output = await runtime.invoke(name, input, context);
          outputs.push(output);
          return output;
        },
      };
      const stdout = new Sink();
      const stderr = new Sink();
      const argv = [...argvFor(entry, { ...scenario.input }, runtime.contracts.schemas), "--workspace", root];
      await runCli({ argv, cwd: root, stdin: Readable.from([]), stdout, stderr, runtime: recording });
      const [output] = outputs as Readonly<Record<string, unknown>>[];
      if (output === undefined) {
        continue;
      }
      const answer = output["answer"];
      expect([entry.name, typeof answer]).toEqual([entry.name, "string"]);
      if (entry.textOutput === undefined) {
        expect([entry.name, stdout.text.split("\n")[0]]).toEqual([entry.name, answer]);
      } else {
        // A format such as Mermaid stays the text alone (SR-151 AK4).
        expect([entry.name, stdout.text]).toEqual([entry.name, output[entry.textOutput]]);
        expect(stdout.text).not.toContain(String(answer));
      }
      shown++;
    }
    expect(shown).toBe(runtime.contracts.commands.length);
  });
});

/** The system requirement of SR-004/one-repository and its file. */
const WIND = "e8df96ea-a168-4d90-8d65-6328cee88fb3";
const WIND_FILE = "requirements/SR-6328cee88fb3.md";

/** Calls at the same time, as many as an MCP client sends in one turn (#686). */
const PARALLEL_CALLS = 8;

/** A copy of SR-004/one-repository with `count` new needs, created one after the other; their IDs. */
const withNeeds = async (count: number): Promise<{ readonly root: string; readonly needs: string[] }> => {
  const { root } = await copy({ name: "parallel", input: {}, expect: "output" });
  const workspace = new Workspace(root);
  const needs: string[] = [];
  try {
    for (let i = 0; i < count; i++) {
      const created = (await runtime.invoke(
        "element.create",
        { type: "need", title: `Need ${String(i)}` },
        { workspace },
      )) as {
        element: { id: string };
      };
      needs.push(created.element.id);
    }
  } finally {
    await workspace.close();
  }
  return { root, needs };
};

describe("cross-access: write calls at the same time (SR-166)", { timeout: TEST_TIMEOUT }, () => {
  it("[SR-166/AK-p44g] the API and the MCP server keep every relation that eight relation.add calls at once report", async () => {
    // The API: eight requests at once.
    {
      const { root, needs } = await withNeeds(PARALLEL_CALLS);
      const workspace = new Workspace(root);
      const server = await startApiServer({ workspace, runtime, cacheFolder: cache });
      try {
        const { token } = JSON.parse(await fs.readFile(server.endpointFile, "utf8")) as { token: string };
        const statuses = await Promise.all(
          needs.map(
            (target) =>
              new Promise<number | undefined>((resolve, reject) => {
                const req = http.request(
                  {
                    host: "127.0.0.1",
                    port: server.port,
                    method: "POST",
                    path: "/v1/commands/relation.add",
                    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
                  },
                  (res) => {
                    res.resume();
                    res.on("end", () => {
                      resolve(res.statusCode);
                    });
                  },
                );
                req.on("error", reject);
                req.end(JSON.stringify({ source: WIND, kind: "derives-from", target }));
              }),
          ),
        );
        expect(statuses).toEqual(needs.map(() => 200));
      } finally {
        await server.close();
        await workspace.close();
      }
      const file = await fs.readFile(path.join(root, WIND_FILE), "utf8");
      expect(needs.filter((id) => !file.includes(id))).toEqual([]);
    }
    // The MCP server: eight tool calls at once.
    {
      const { root, needs } = await withNeeds(PARALLEL_CALLS);
      const workspace = new Workspace(root);
      const toServer = new PassThrough();
      const toClient = new PassThrough();
      const served = serveMcp({
        runtime,
        workspace,
        input: toServer,
        output: { write: (t) => toClient.write(t) },
      });
      const client = new Client({ name: "cross-access", version: "1" });
      try {
        await client.connect(new LineTransport(toClient, { write: (t) => toServer.write(t) }));
        const results = await Promise.all(
          needs.map((target) =>
            client.callTool({
              name: toolName("relation.add"),
              arguments: { source: WIND, kind: "derives-from", target },
            }),
          ),
        );
        expect(results.map((result) => result.isError === true)).toEqual(needs.map(() => false));
      } finally {
        toServer.end();
        await served;
        await client.close();
        await workspace.close();
      }
      const file = await fs.readFile(path.join(root, WIND_FILE), "utf8");
      expect(needs.filter((id) => !file.includes(id))).toEqual([]);
    }
  });
});

/** A runtime with one test command that fails with an error that is no CommandError, as `fs` throws it. */
const crashing = createCommandRuntime({
  contracts: loadContracts({
    catalog: {
      "reqseq-catalog": 1,
      commands: [
        {
          name: "test.crash",
          title: "Test command",
          summary: "Fails with a file system error (test only).",
          effect: "read",
          stage: 1,
          implements: ["SR-080"],
          arguments: [],
          input: { type: "object", additionalProperties: false },
          output: { type: "object" },
        },
        // The MCP server takes its instructions from tool.guide before it serves (SR-229).
        {
          name: "tool.guide",
          title: "Agent guide",
          summary: "The guide for an agent (test only).",
          effect: "read",
          stage: 1,
          implements: ["SR-229"],
          arguments: [],
          input: { type: "object" },
          output: { type: "object" },
        },
      ],
    },
  }),
  commands: [
    defineTestCommand({ name: "tool.guide", run: () => Promise.resolve({ guide: "Test guide" }) }),
    defineTestCommand<Record<string, never>, unknown>({
      name: "test.crash",
      run: (ctx) => {
        const missing = path.join(ctx.workspace.root, "gone", "file.yaml");
        return Promise.reject(
          Object.assign(new Error(`ENOENT: no such file or directory, open '${missing}'\n    at open`), {
            code: "ENOENT",
            path: missing,
          }),
        );
      },
    }),
  ],
});

describe("cross-access: the cause of an internal error (#1794)", { timeout: TEST_TIMEOUT }, () => {
  it("is the same error object through core, CLI, API and MCP, without absolute paths", async () => {
    const { root } = await copy(DEFAULT);
    const [entry] = crashing.contracts.commands;
    if (entry === undefined) {
      throw new Error("no test command");
    }
    const outcomes = {
      core: await viaCore(root, entry, {}, crashing),
      cli: await viaCli(root, entry, {}, crashing),
      api: await viaApi(root, entry, {}, cache, crashing),
      mcp: await viaMcp(root, entry, {}, crashing),
    };
    const error = {
      code: "internal",
      message: "Internal error in test.crash",
      details: {
        command: "test.crash",
        cause: {
          name: "Error",
          code: "ENOENT",
          message: "ENOENT: no such file or directory, open '<workspace>/gone/file.yaml'",
        },
      },
    };
    expect(outcomes).toEqual({
      core: { error },
      cli: { error },
      api: { error },
      mcp: { error },
    });
  });
});

describe("cross-access: masking a new element (#1654)", () => {
  it("masks the tails of a short ID and a file name, not the same digits in the text of a file", () => {
    const id = "12345678-1234-4123-8123-abcdef011040";
    const namespace = "http://www.omg.org/spec/ReqIF/20110401/reqif.xsd";
    const result: Result = {
      outcome: { output: { created: [{ id, shortId: "SR-011040" }] } },
      files: { "SR/SR-abcdef011040.md": `id: ${id}\n`, "in/all.reqif": `<REQ-IF xmlns="${namespace}"/>` },
      changed: ["SR/SR-abcdef011040.md"],
    };
    expect(maskNewElement(result)).toEqual({
      outcome: { output: { created: [{ id: "<id0>", shortId: "SR-<tail6-0>" }] } },
      files: { "SR/SR-<tail12-0>.md": "id: <id0>\n", "in/all.reqif": `<REQ-IF xmlns="${namespace}"/>` },
      changed: ["SR/SR-<tail12-0>.md"],
    });
  });
});
