// The agent guide (SR-229, tool.guide) on this command line: printed as Markdown, and its calls parse: each command-line call of
// the guide with `names: cli` gives the command the same input as the same call of the guide with
// `names: mcp`, which shows that input as JSON. Core writes both forms from one call (commands/tool/guide/calls.ts there).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { CommandName, CommandOutput, CommandRuntime } from "@reqseq/core";
import {
  Workspace,
  createCommandRuntime,
  defineTestCommand,
  getCommandRuntime,
  loadContracts,
} from "@reqseq/core";
import { describe, expect, it, onTestFinished } from "vitest";
import { runCli } from "./main.js";

const guideOf = async (root: string, names: "cli" | "mcp"): Promise<string> => {
  const workspace = new Workspace(root);
  onTestFinished(() => workspace.close());
  const output = await getCommandRuntime().invoke("tool.guide", { names }, { workspace });
  return (output as { guide: string }).guide;
};

/** The words of a shell command line in single quotes or without quotes, as the guide writes them. */
const shellWords = (line: string): string[] =>
  [...line.matchAll(/'((?:[^']|'\\'')*)'|(\S+)/g)].map((m) =>
    m[1] === undefined ? (m[2] ?? "") : m[1].replaceAll("'\\''", "'"),
  );

const sink = (): { write: (text: string) => boolean } => ({ write: () => true });

/**
 * Runs each command-line call of `cli` on this command line and each call of `mcp` through the runtime, with
 * commands that only record their input, and expects the same commands with the same inputs.
 */
const sameCalls = async (
  root: string,
  cli: readonly string[],
  mcp: readonly { command: CommandName; input: object }[],
): Promise<void> => {
  const received: { command: string; input: unknown }[] = [];
  const contracts = loadContracts();
  const runtime = createCommandRuntime({
    contracts,
    validateOutput: false,
    commands: [...new Set(mcp.map((call) => call.command))].map((name) =>
      defineTestCommand({
        name,
        run: (_ctx, input: unknown) => {
          received.push({ command: name, input });
          return Promise.resolve({});
        },
      }),
    ),
  });
  for (const line of cli) {
    await runCli({
      argv: shellWords(line).slice(1),
      cwd: root,
      stdin: Readable.from([]),
      stdout: sink(),
      stderr: sink(),
      runtime,
    });
  }
  const fromCli = received.splice(0);
  const workspace = new Workspace(root);
  onTestFinished(() => workspace.close());
  for (const call of mcp) {
    await runtime.invoke(call.command, call.input, { workspace, access: "mcp" });
  }
  // The command line passes a local path absolute, resolved against its current folder (ADR-0009).
  const absolute = (value: unknown): unknown =>
    Object.fromEntries(
      Object.entries(value as object).map(([key, item]) => [
        key,
        typeof item === "string" && /<junit\.xml>|<run>\.xml/.test(item) ? path.resolve(root, item) : item,
      ]),
    );
  expect(fromCli).toEqual(received.map((call) => ({ command: call.command, input: absolute(call.input) })));
};

describe("the command-line calls of the agent guide", () => {
  it("give each command the input that the MCP form of the guide names", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-guide-cli-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    const init = new Workspace(root);
    await getCommandRuntime().invoke("workspace.init", { path: root, name: "Station" }, { workspace: init });
    // workspace.init names the evidence location `evidence` (SR-230 AK4), which the guide's steps name.
    await init.close();
    // A real criterion key for its placeholder, which the input schema of evidence.record refuses.
    const steps = (text: string): string =>
      text
        .slice(0, text.indexOf("## In a pipeline"))
        .replaceAll('"<criterion key>"', '"k7f3"')
        .replaceAll("'<criterion key>'", "k7f3");
    const cli = [...steps(await guideOf(root, "cli")).matchAll(/`(reqseq [^`]+)`/g)].map((m) => m[1] ?? "");
    const mcp = [
      ...steps(await guideOf(root, "mcp")).matchAll(/`([a-z]+)_([A-Za-z]+)`(?: with `([^`]+)`)?/g),
    ].map((m) => ({
      command: `${m[1] ?? ""}.${m[2] ?? ""}` as CommandName,
      input: JSON.parse(m[3] ?? "{}") as object,
    }));
    expect(cli.length).toBe(mcp.length);
    expect(cli.length).toBeGreaterThan(8);
    // The metamodel section names the commands that change the metamodel without input (SR-229 AK15): a
    // name, not a call, so the agent gives each the input its schema asks for. Only calls are run here.
    const required = (command: CommandName): boolean => {
      const input = loadContracts().entry(command)?.input;
      return Array.isArray(input?.["required"]) && input["required"].length > 0;
    };
    const isCall = mcp.map((call) => Object.keys(call.input).length > 0 || !required(call.command));
    const names = mcp.filter((_, i) => isCall[i] !== true).map((call) => call.command);
    expect(names).toHaveLength(12);
    expect(names.every((name) => /^metamodel\.(add|change|remove)[A-Z]/.test(name))).toBe(true);
    expect(cli.filter((_, i) => isCall[i] !== true)).toEqual(
      names.map(
        (name) => `reqseq metamodel ${name.slice(10).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
      ),
    );

    await sameCalls(
      root,
      cli.filter((_, i) => isCall[i] === true),
      mcp.filter((_, i) => isCall[i] === true),
    );
  });

  it("[SR-229/AK-qk2t] of the guide and the skill record a check of one criterion, which leaves the failed test of another one in place", async () => {
    const runtime = getCommandRuntime();
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-guide-record-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    const init = new Workspace(root);
    await runtime.invoke("workspace.init", { path: root, name: "Station" }, { workspace: init });
    const { guide: skill } = (await runtime.invoke(
      "tool.guide",
      { skill: true },
      { workspace: init },
    )) as CommandOutput<"tool.guide">;
    await init.close();
    const texts = [await guideOf(root, "cli"), await guideOf(root, "mcp"), skill];
    const cli = texts.flatMap((text) => [
      ...text.matchAll(/`(reqseq evidence record '<requirement>' [^`]+)`/g),
    ]);
    const mcp = texts.flatMap((text) => [
      ...text.matchAll(/`evidence_record` with `(\{"ref":"<requirement>"[^`]+)`/g),
    ]);
    // Each form once in the guide and once in the skill.
    expect([cli.length, mcp.length]).toEqual([2, 2]);

    for (const [index, call] of [...cli, ...mcp].entries()) {
      const workspace = new Workspace(root);
      onTestFinished(() => workspace.close());
      const run = async <C extends CommandName>(name: C, input: object): Promise<CommandOutput<C>> =>
        (await runtime.invoke(name, input, { workspace, access: "mcp" })) as CommandOutput<C>;
      const {
        element: { id },
      } = await run("element.create", {
        type: "system-requirement",
        title: `Requirement ${String(index)}`,
        properties: {
          "acceptance-criteria": [
            { text: "Given wind, then it shows." },
            { text: "Given rain, then it rusts not." },
          ],
        },
      });
      const { criterionReferences } = await run("element.get", { ref: id });
      const [tested, inspected] = criterionReferences?.criteria ?? [];
      await fs.writeFile(
        path.join(root, "junit.xml"),
        `<testsuites><testsuite name="s" timestamp="2026-11-02T10:00:00Z"><testcase classname="c" name="${String(tested?.reference)}"><failure/></testcase></testsuite></testsuites>`,
      );
      await run("evidence.enrichJunit", {
        file: "junit.xml",
        item: "build-1",
        output: `evidence/${String(index)}.xml`,
      });
      const values: Readonly<Record<string, string>> = {
        "<requirement>": id,
        "<result>": "passed",
        "<method>": "inspection",
        "<item>": "build-1",
        "<criterion key>": String(inspected?.key),
      };
      const text = (call[1] ?? "").replace(/<[a-z ]+>/g, (placeholder) => values[placeholder] ?? placeholder);
      if (index < cli.length) {
        const code = await runCli({
          argv: shellWords(text).slice(1),
          cwd: root,
          stdin: Readable.from([]),
          stdout: sink(),
          stderr: sink(),
          runtime,
        });
        expect([text, code]).toEqual([text, 0]);
      } else {
        await run("evidence.record", JSON.parse(text) as object);
      }
      const after = new Workspace(root);
      onTestFinished(() => after.close());
      const got = (await runtime.invoke(
        "element.get",
        { ref: id },
        { workspace: after },
      )) as CommandOutput<"element.get">;
      // The inspected criterion is verified; the requirement stays failed for the tested one.
      expect([text, got.element.verification]).toMatchObject([
        text,
        [{ status: "failed", criteria: { verified: 1, total: 2, notVerified: [{ key: tested?.key }] } }],
      ]);
    }
  });

  it("[SR-229/AK-j7mz] give each command of the skill file the input its MCP form names", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-skill-cli-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    const workspace = new Workspace(root);
    onTestFinished(() => workspace.close());
    const output = await getCommandRuntime().invoke("tool.guide", { skill: true }, { workspace });
    const skill = (output as { guide: string }).guide;
    const pairs = [...skill.matchAll(/`([a-z]+)_([A-Za-z]+)`(?: with `([^`]+)`)? or `(reqseq [^`]+)`/g)];
    expect(pairs.length).toBeGreaterThan(15);
    // The skill names no metamodel, so its calls hold placeholders such as `<type>` that no input schema
    // takes: the command line only parses them here, into a runtime that records each input unchecked.
    const received: { command: string; input: unknown }[] = [];
    const recording = {
      ...getCommandRuntime(),
      invoke: (command: string, input: unknown) => {
        received.push({ command, input });
        return Promise.resolve({});
      },
    } as CommandRuntime;
    for (const m of pairs) {
      await runCli({
        argv: shellWords(m[4] ?? "").slice(1),
        cwd: root,
        stdin: Readable.from([]),
        stdout: sink(),
        stderr: sink(),
        runtime: recording,
      });
    }
    const absolute = (input: object): object =>
      Object.fromEntries(
        Object.entries(input).map(([key, item]) => [
          key,
          typeof item === "string" && /<junit\.xml>|<run>\.xml/.test(item) ? path.resolve(root, item) : item,
        ]),
      );
    expect(received).toEqual(
      pairs.map((m) => ({
        command: `${m[1] ?? ""}.${m[2] ?? ""}`,
        input: absolute(JSON.parse(m[3] ?? "{}") as object),
      })),
    );
  });

  it("[SR-229/AK-j7mz] give each command of the skill file following-practices its input on the workspace reqseq-practices", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-practices-cli-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    // workspace.init writes the skill files (SR-229 AK9).
    const init = new Workspace(root);
    await getCommandRuntime().invoke("workspace.init", { path: root, name: "Station" }, { workspace: init });
    await init.close();
    await fs.mkdir(path.join(root, "reqseq-practices"));
    const skill = await fs.readFile(
      path.join(root, ".claude", "skills", "following-practices", "SKILL.md"),
      "utf8",
    );
    const calls = [...skill.matchAll(/`(reqseq [^`]+)`/g)].map((m) => m[1] ?? "");
    const received: { command: string; input: unknown; workspace: string }[] = [];
    const recording = {
      ...getCommandRuntime(),
      invoke: (command: string, input: unknown, context: { workspace: Workspace }) => {
        received.push({ command, input, workspace: path.basename(context.workspace.root) });
        return Promise.resolve({});
      },
    } as CommandRuntime;
    for (const call of calls) {
      await runCli({
        argv: shellWords(call).slice(1),
        cwd: root,
        stdin: Readable.from([]),
        stdout: sink(),
        stderr: sink(),
        runtime: recording,
      });
    }
    expect(received).toEqual([
      {
        command: "element.list",
        input: { selection: { where: { type: ["moment"] } } },
        workspace: "reqseq-practices",
      },
      {
        command: "trace.related",
        input: { direction: "children", refs: ["<moment>"] },
        workspace: "reqseq-practices",
      },
      { command: "element.get", input: { ref: "<rule>" }, workspace: "reqseq-practices" },
    ]);
  });

  it("[SR-229/AK-j7mz] give each command of the MCP server instructions an input its schema takes, only commands of the catalog", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-instructions-cli-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    // The commands that change elements need a workspace to run in.
    const init = new Workspace(root);
    await getCommandRuntime().invoke("workspace.init", { path: root, name: "Station" }, { workspace: init });
    await init.close();
    const workspace = new Workspace(root);
    onTestFinished(() => workspace.close());
    const output = await getCommandRuntime().invoke("tool.guide", { instructions: true }, { workspace });
    const text = (output as { guide: string }).guide;
    const calls = [...text.matchAll(/`([a-z]+)_([A-Za-z]+)`(?: with `([^`]+)`)?/g)].map((m) => ({
      command: `${m[1] ?? ""}.${m[2] ?? ""}` as CommandName,
      input: JSON.parse(m[3] ?? "{}") as object,
    }));
    expect(calls.map((call) => call.command)).toEqual([
      "tool.guide",
      "element.update",
      "element.setStatus",
      "element.supersede",
    ]);
    expect(calls.filter((call) => !getCommandRuntime().commands.has(call.command))).toEqual([]);
    // A runtime of the catalog checks each input against its schema before the recording command runs.
    const received: string[] = [];
    const runtime = createCommandRuntime({
      contracts: loadContracts(),
      validateOutput: false,
      commands: [...new Set(calls.map((call) => call.command))].map((name) =>
        defineTestCommand({
          name,
          run: () => {
            received.push(name);
            return Promise.resolve({});
          },
        }),
      ),
    });
    for (const call of calls) {
      await runtime.invoke(call.command, call.input, { workspace, access: "mcp" });
    }
    expect(received).toEqual(calls.map((call) => call.command));
  });

  it("[SR-229/AK-gzbz] prints the MCP server instructions with --instructions, as --json and the MCP server give them", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-instructions-text-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    let text = "";
    await runCli({
      argv: ["tool", "guide", "--instructions", "--names", "cli"],
      cwd: root,
      stdin: Readable.from([]),
      stdout: { write: (chunk: string) => ((text += chunk), true) },
      stderr: sink(),
    });
    const workspace = new Workspace(root);
    onTestFinished(() => workspace.close());
    const output = await getCommandRuntime().invoke("tool.guide", { instructions: true }, { workspace });
    expect(text).toBe((output as { guide: string }).guide);
    expect(text).toContain('`tool_guide` with `{"names":"mcp"}`');
  });

  it("prints the guide as Markdown, unchanged, as --json gives it", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-guide-text-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    const run = async (argv: string[]): Promise<string> => {
      let text = "";
      await runCli({
        argv,
        cwd: root,
        stdin: Readable.from([]),
        stdout: { write: (chunk: string) => ((text += chunk), true) },
        stderr: sink(),
      });
      return text;
    };
    const json = JSON.parse(await run(["tool", "guide", "--json"])) as { guide: string };
    expect(json.guide.startsWith("# Working with ReqSeq\n")).toBe(true);
    expect(await run(["tool", "guide"])).toBe(json.guide);
  });
});
