// End-to-end test of the client commands (SR-265 AK8, AK10, AK11, AK13): the built command line refuses a client
// name that is wrong, missing or given twice before it changes anything, and a call that fails for one client ends
// with an exit code other than 0 and names, for each client, what was done and what to do next. It adds and removes
// the entry of all three clients, Claude Code and Codex CLI through fakes of their commands (testkit), and starts
// each entry it wrote or passed on as a client would. Every user place lies in a temporary home folder of this file
// (`userPlacesIn` of core).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { rememberWorkspace, userPlacesIn } from "@reqseq/core";
import { LineTransport } from "@reqseq/mcp";
import type { FakeBehaviour, FakeClientCommand } from "@reqseq/testkit";
import { createFixtureWorkspace, fakeCalls, fakeClientCommand } from "@reqseq/testkit";
import { Client } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { blockNetwork, cliEnv, reqseq, requireBuiltCli } from "../support/reqseq.js";

let home = "";
let env: Record<string, string> = {};

const desktopFolder = (): string =>
  process.platform === "darwin"
    ? path.join(home, "Library", "Application Support", "Claude")
    : path.join(env[process.platform === "win32" ? "APPDATA" : "XDG_CONFIG_HOME"] ?? "", "Claude");

// Each test has a home folder of its own, so the order of the tests (the e2e run shuffles them) does not matter.
beforeEach(async () => {
  requireBuiltCli("pnpm test:e2e");
  const made = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-clients-e2e-")));
  onTestFinished(() => fs.rm(made, { recursive: true, force: true, maxRetries: 3 }));
  home = made;
  env = userPlacesIn(home);
});

describe("reqseq tool add-to-clients", () => {
  it("[SR-265/AK-dtsb] refuses wrong, missing and repeated client names before it changes anything", async () => {
    await fs.mkdir(desktopFolder(), { recursive: true });
    for (const args of [
      ["--clients", "claude-desktop", "--clients", "claude-desktop"],
      ["--clients", "cursor"],
      ["--input", '{"clients": []}'],
    ]) {
      const run = await reqseq(["tool", "add-to-clients", ...args], { cwd: home, env });
      expect([args, run.code, run.stderr]).toEqual([args, 2, expect.stringContaining("error input.invalid")]);
    }
    expect(existsSync(path.join(desktopFolder(), "claude_desktop_config.json"))).toBe(false);
  });

  it("[SR-265/AK-dtsb] ends with an error when one client fails, naming what was done and what to do next", async () => {
    await fs.mkdir(desktopFolder(), { recursive: true });
    const run = await reqseq(
      ["tool", "add-to-clients", "--clients", "claude-desktop", "--clients", "codex-cli"],
      {
        cwd: home,
        env,
      },
    );
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("error clients.not-done: Not done for 1 client.");
    expect(run.stderr).toContain("Claude Desktop: added. Quit Claude Desktop and open it again.");
    expect(run.stderr).toContain("Codex CLI: not done. Codex CLI was not found");
    // The client that was done keeps its change.
    const file = JSON.parse(
      await fs.readFile(path.join(desktopFolder(), "claude_desktop_config.json"), "utf8"),
    ) as { mcpServers: Record<string, unknown> };
    expect(Object.keys(file.mcpServers)).toEqual(["reqseq"]);
  });
});

/** The environment of `cliEnv(home)` with `bin` first in the search path, and the user places of this test. */
const withBin = (bin: string): Record<string, string> => {
  const base = cliEnv(home);
  const key = Object.keys(base).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  return {
    ...env,
    XDG_CACHE_HOME: home,
    LOCALAPPDATA: home,
    [key]: `${bin}${path.delimiter}${String(base[key])}`,
  };
};

/** Every client found, with fakes of `behaviour` for `claude` and `codex` in a folder of their own. */
const allClients = async (
  behaviour: { add?: FakeBehaviour; remove?: FakeBehaviour } = {},
): Promise<{ claude: FakeClientCommand; codex: FakeClientCommand; env: Record<string, string> }> => {
  await fs.mkdir(desktopFolder(), { recursive: true });
  await fs.mkdir(path.join(home, ".claude"), { recursive: true });
  await fs.mkdir(String(env["CODEX_HOME"]), { recursive: true });
  const bin = path.join(home, "fake-bin");
  return {
    claude: fakeClientCommand(bin, "claude", behaviour),
    codex: fakeClientCommand(bin, "codex", behaviour),
    env: withBin(bin),
  };
};

const ALL = ["--clients", "claude-desktop", "--clients", "claude-code", "--clients", "codex-cli"];

/** The program and arguments a fake was given after `--`. */
const passedOn = (fake: FakeClientCommand): { command: string; args: string[] } => {
  const argv = [...(fakeCalls(fake).at(-1)?.argv ?? [])];
  const [command = "", ...args] = argv.slice(argv.indexOf("--") + 1);
  return { command, args };
};

/**
 * Starts `command` with `args` in `cwd` as a client does, with the network block of the suite through
 * `NODE_OPTIONS`, so the arguments stay exactly as given; returns the absolute path of the first repository of the
 * workspace the server works on.
 */
const serverWorksOn = async (
  command: string,
  args: readonly string[],
  cwd: string,
  extra: Readonly<Record<string, string>> = {},
): Promise<{ initialized: boolean; repository: unknown }> => {
  const child = spawn(command, [...args], {
    cwd,
    stdio: "pipe",
    env: { ...cliEnv(home), ...extra, NODE_OPTIONS: `--import ${blockNetwork}` },
  });
  onTestFinished(() => {
    child.kill();
  });
  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(new LineTransport(child.stdout, { write: (text) => child.stdin.write(text) }));
  const initialized = client.getServerVersion() !== undefined;
  const status = (await client.callTool({ name: "workspace_status", arguments: {} })).structuredContent as {
    repositories?: { absolutePath?: string }[];
  };
  // The server ends with its input, and is waited for, so it writes no cache file while the home folder is removed.
  const ended = new Promise((resolve) => child.once("close", resolve));
  await client.close();
  child.stdin.end();
  await ended;
  return { initialized, repository: status.repositories?.[0]?.absolutePath };
};

describe("the entries through the clients' own commands", () => {
  it("[SR-265/AK-tfrt] starts the MCP server on the expected workspace from each entry it wrote or passed on", async () => {
    const { claude, codex, env: withFakes } = await allClients();
    const added = await reqseq(["tool", "add-to-clients", ...ALL], { cwd: home, env: withFakes });
    expect([added.code, added.stderr]).toEqual([0, ""]);
    const fixture = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
    onTestFinished(() => fixture.cleanup());
    const root = await fs.realpath(fixture.root);
    // Claude Desktop: the workspace first in the list of the recently opened ones.
    await rememberWorkspace(root, {
      environment: { platform: process.platform, env: { XDG_CACHE_HOME: home, LOCALAPPDATA: home }, home },
    });
    const desktop = (
      JSON.parse(await fs.readFile(path.join(desktopFolder(), "claude_desktop_config.json"), "utf8")) as {
        mcpServers: { reqseq: { command: string; args: string[] } };
      }
    ).mcpServers.reqseq;
    const elsewhere = path.join(home, "elsewhere");
    await fs.mkdir(elsewhere);
    // Codex CLI: started in the folder that holds the workspace one level below.
    const above = path.dirname(root);
    // Claude Code: that folder in CLAUDE_PROJECT_DIR, started in another folder.
    const code = passedOn(claude);
    const cli = passedOn(codex);
    expect([code.args.slice(-3), cli.args.slice(-2)]).toEqual([
      ["mcp", "--search-from-env", "CLAUDE_PROJECT_DIR"],
      ["mcp", "--search"],
    ]);
    const started = [
      await serverWorksOn(desktop.command, desktop.args, elsewhere),
      await serverWorksOn(cli.command, cli.args, above),
      await serverWorksOn(code.command, code.args, elsewhere, { CLAUDE_PROJECT_DIR: above }),
    ];
    expect(started).toEqual([
      { initialized: true, repository: root },
      { initialized: true, repository: root },
      { initialized: true, repository: root },
    ]);
  });

  it("[SR-265/AK-qgq8] removes the entry of all three clients and says what stays in Claude Code", async () => {
    const { claude, codex, env: withFakes } = await allClients();
    expect((await reqseq(["tool", "add-to-clients", ...ALL], { cwd: home, env: withFakes })).code).toBe(0);
    const removed = await reqseq(["tool", "remove-from-clients", ...ALL, "--json"], {
      cwd: home,
      env: withFakes,
    });
    expect([removed.code, removed.stderr]).toEqual([0, ""]);
    expect(
      (JSON.parse(removed.stdout) as { clients: { client: string; done: boolean; next?: string }[] }).clients,
    ).toMatchObject([
      { client: "claude-desktop", done: true },
      {
        client: "claude-code",
        done: true,
        next: "Start a new Claude Code session. Only the entry for the user is removed; the entries Claude Code keeps for single folders stay.",
      },
      { client: "codex-cli", done: true },
    ]);
    expect(fakeCalls(claude).map((call) => call.argv.slice(0, 2))).toEqual([
      ["mcp", "add"],
      ["mcp", "remove"],
    ]);
    expect(fakeCalls(codex).at(-1)?.argv).toEqual(["mcp", "remove", "reqseq"]);
    expect(await fs.readFile(path.join(home, ".claude.json"), "utf8")).not.toContain("reqseq");
  });

  it("[SR-265/AK-p2yt] prints the error output of a failed command below the error, escaped", async () => {
    const { env: withFakes } = await allClients({ add: "fail" });
    const run = await reqseq(["tool", "add-to-clients", "--clients", "claude-code"], {
      cwd: home,
      env: withFakes,
    });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain(
      "error clients.not-done: Not done for 1 client. Claude Code: not done. The command claude mcp add ended with exit code 1.",
    );
    expect(run.stderr).toContain("error output of claude-code:\n");
    expect(run.stderr).toContain("x \\x1b[31mend of the error output\\x1b[0m\n");
    expect(run.stderr).not.toContain("start x");
    expect(run.stderr.includes("\u001b")).toBe(false);
  });
});
