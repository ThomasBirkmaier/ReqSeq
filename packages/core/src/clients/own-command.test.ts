import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FakeBehaviour } from "@reqseq/testkit";
import { FAKE_ERROR_OUTPUT, fakeCalls, fakeClientCommand } from "@reqseq/testkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addToClients, removeFromClients, surveyClients } from "./clients.js";
import { CLIENT_ENTRIES_FILE, decisionsFolder, readDecisions } from "./decisions.js";
import { expectedProgram } from "./expected.js";
import { findClient } from "./find.js";
import { CLAUDE_CODE_FOLDER_ENTRIES, addByOwnCommand, removeByOwnCommand } from "./own-command.js";
import type { TestSystem } from "./system.test-helper.js";
import { fakeFiles, testSystem } from "./system.test-helper.js";
import type { ClientSystem } from "./system.js";
import { PROCESS_FILES } from "./system.js";

let made: TestSystem;
beforeEach(async () => {
  await rm(decisionsFolder(), { recursive: true, force: true });
  made = await testSystem({ platform: process.platform === "win32" ? "win32" : "linux" });
  await mkdir(path.join(made.home, ".claude"));
  await mkdir(path.join(made.home, ".codex"));
});
afterEach(async () => {
  await made.cleanup();
  await rm(decisionsFolder(), { recursive: true, force: true });
});

const bin = (): string => path.join(made.root, "path-bin");
const claudeFile = (): string => path.join(made.home, ".claude.json");
const codexFile = (): string => path.join(made.home, ".codex", "config.toml");
const fakes = (behaviour: { add?: FakeBehaviour; remove?: FakeBehaviour } = {}) => ({
  claude: fakeClientCommand(bin(), "claude", behaviour),
  codex: fakeClientCommand(bin(), "codex", behaviour),
});
const expected = (client: "claude-code" | "codex-cli") => {
  const program = expectedProgram(client, made.system);
  if (program === undefined) {
    throw new Error("no installation");
  }
  return program;
};

/** An entry of another program in both files, and another server in Codex CLI's. */
const otherEntries = async (): Promise<void> => {
  await writeFile(
    claudeFile(),
    JSON.stringify({ mcpServers: { reqseq: { command: "/old/node", args: ["/old/bin.js", "mcp"] } } }),
  );
  await writeFile(
    codexFile(),
    '[mcp_servers.weather]\ncommand = "/opt/weather"\n\n[mcp_servers.reqseq]\ncommand = "reqseq"\nargs = ["mcp"]\n',
  );
};

describe("adding through the client's own command", () => {
  it("[SR-265/AK-p2yt] starts each client's command in the home folder with its arguments, and nothing for an exact entry", async () => {
    const { claude, codex } = fakes();
    const results = await addToClients(["claude-code", "codex-cli"], { system: made.system });
    expect(results).toEqual([
      { client: "claude-code", done: true, changed: true, next: "Start a new Claude Code session." },
      { client: "codex-cli", done: true, changed: true, next: "Start a new Codex CLI session." },
    ]);
    const code = expected("claude-code");
    const cli = expected("codex-cli");
    expect(fakeCalls(claude).map(({ argv, cwd }) => [argv, cwd])).toEqual([
      [
        ["mcp", "add", "--transport", "stdio", "--scope", "user", "reqseq", "--", code.command, ...code.args],
        made.home,
      ],
    ]);
    expect(code.args.slice(-3)).toEqual(["mcp", "--search-from-env", "CLAUDE_PROJECT_DIR"]);
    expect(fakeCalls(codex).map(({ argv, cwd }) => [argv, cwd])).toEqual([
      [["mcp", "add", "reqseq", "--", cli.command, ...cli.args], made.home],
    ]);
    expect(cli.args.slice(-2)).toEqual(["mcp", "--search"]);
    const survey = await surveyClients(["claude-code", "codex-cli"], { system: made.system });
    expect(survey.clients.map((client) => [client.entry?.kind, client.decision])).toEqual([
      ["this-installation", "agreed"],
      ["this-installation", "agreed"],
    ]);
    // Exactly this entry: nothing is started.
    expect(await addToClients(["claude-code", "codex-cli"], { system: made.system })).toEqual([
      { client: "claude-code", done: true, changed: false },
      { client: "codex-cli", done: true, changed: false },
    ]);
    expect([fakeCalls(claude).length, fakeCalls(codex).length]).toEqual([1, 1]);
  });

  it("[SR-265/AK-rqvr] starts the command with no input and the folder it was found in first in the search path", async () => {
    const { claude } = fakes();
    await addToClients(["claude-code"], { system: made.system });
    const [call] = fakeCalls(claude);
    expect([0, "EOF", "EISDIR"]).toContain(call?.stdin);
    expect(call?.path.split(path.delimiter)[0]).toBe(bin());
  });

  it("[SR-265/AK-p2yt] removes an entry of another program first and names it", async () => {
    await otherEntries();
    const { claude, codex } = fakes();
    const results = await addToClients(["claude-code", "codex-cli"], { system: made.system });
    expect(results).toEqual([
      {
        client: "claude-code",
        done: true,
        changed: true,
        next: "Start a new Claude Code session.",
        previous: { command: "/old/node", args: ["/old/bin.js", "mcp"] },
      },
      {
        client: "codex-cli",
        done: true,
        changed: true,
        next: "Start a new Codex CLI session.",
        previous: { command: "reqseq", args: ["mcp"] },
      },
    ]);
    expect(fakeCalls(claude).map(({ argv }) => argv.slice(0, 2))).toEqual([
      ["mcp", "remove"],
      ["mcp", "add"],
    ]);
    expect(fakeCalls(claude)[0]?.argv).toEqual(["mcp", "remove", "--scope", "user", "reqseq"]);
    expect(fakeCalls(codex)[0]?.argv).toEqual(["mcp", "remove", "reqseq"]);
    expect(await readFile(codexFile(), "utf8")).toContain("[mcp_servers.weather]");
  });

  it("[SR-265/AK-p2yt] starts nothing when the command is not found or the file cannot be read", async () => {
    expect(await addToClients(["claude-code", "codex-cli"], { system: made.system })).toEqual([
      { client: "claude-code", done: false, reason: "The command claude of Claude Code was not found" },
      { client: "codex-cli", done: false, reason: "The command codex of Codex CLI was not found" },
    ]);
    const { claude } = fakes();
    await writeFile(claudeFile(), "{");
    expect(await addToClients(["claude-code"], { system: made.system })).toEqual([
      {
        client: "claude-code",
        done: false,
        reason: `The file ${claudeFile()} is no JSON (line 1, column 2)`,
      },
    ]);
    expect(await removeFromClients(["claude-code"], { system: made.system })).toEqual([
      {
        client: "claude-code",
        done: false,
        reason: `The file ${claudeFile()} is no JSON (line 1, column 2)`,
      },
    ]);
    expect(fakeCalls(claude)).toEqual([]);
  });

  it("[SR-265/AK-p2yt] names the reason and the last 2,000 characters of the error output of the command that failed", async () => {
    fakes({ add: "fail" });
    const tail = Array.from(FAKE_ERROR_OUTPUT).slice(-2_000).join("");
    expect(await addToClients(["claude-code"], { system: made.system })).toEqual([
      {
        client: "claude-code",
        done: false,
        reason: "The command claude mcp add ended with exit code 1",
        errorOutput: tail,
      },
    ]);
    // With an earlier entry: whether it is still there.
    await otherEntries();
    expect(await addToClients(["claude-code", "codex-cli"], { system: made.system })).toMatchObject([
      {
        done: false,
        previous: { command: "/old/node" },
        reason: "The command claude mcp add ended with exit code 1; the earlier entry is gone",
        errorOutput: tail,
      },
      { done: false, reason: "The command codex mcp add ended with exit code 1; the earlier entry is gone" },
    ]);
    await otherEntries();
    fakes({ remove: "fail" });
    expect(await addToClients(["codex-cli"], { system: made.system })).toEqual([
      {
        client: "codex-cli",
        done: false,
        previous: { command: "reqseq", args: ["mcp"] },
        reason: "The command codex mcp remove ended with exit code 1; the earlier entry is still there",
        errorOutput: tail,
      },
    ]);
    // Every command exits with 0, but nothing changed: the add's error output, here none, is named.
    fakes({ add: "silent" });
    await rm(claudeFile());
    expect(await addToClients(["claude-code"], { system: made.system })).toEqual([
      {
        client: "claude-code",
        done: false,
        reason:
          "The command claude mcp add exited with 0, but the entry reqseq is not the one of this installation afterwards",
      },
    ]);
  });

  it("[SR-265/AK-p2yt] names a file that cannot be read after a failed step", async () => {
    await otherEntries();
    fakes({ remove: "fail" });
    const place = await findClient("claude-code", made.system);
    let reads = 0;
    const system: ClientSystem = {
      ...made.system,
      files: {
        ...PROCESS_FILES,
        read: (file, max, noLink) => {
          reads += 1;
          return reads === 1 ? PROCESS_FILES.read(file, max, noLink) : Promise.resolve(Buffer.from("{"));
        },
      },
    };
    expect(await addByOwnCommand("claude-code", place, system, expected("claude-code"))).toMatchObject({
      done: false,
      reason: `The command claude mcp remove ended with exit code 1; the file ${claudeFile()} is no JSON (line 1, column 2) afterwards`,
    });
    reads = 0;
    expect(await removeByOwnCommand("claude-code", place, system, undefined)).toMatchObject({
      done: false,
      reason: `The command claude mcp remove ended with exit code 1; the file ${claudeFile()} is no JSON (line 1, column 2) afterwards`,
    });
  });

  it("[SR-265/AK-p2yt] says what is there after a failed add: this installation's entry or another one", async () => {
    await otherEntries();
    fakes({ add: "fail" });
    const place = await findClient("claude-code", made.system);
    const program = expected("claude-code");
    for (const [after, said] of [
      [{ command: program.command, args: program.args }, "the entry is now the one of this installation"],
      [{ command: "/third/node", args: [] }, "another entry is there now"],
      [{ command: "/old/node", args: ["/old/bin.js", "mcp"] }, "the earlier entry is still there"],
    ] as const) {
      await otherEntries();
      let reads = 0;
      const system: ClientSystem = {
        ...made.system,
        files: {
          ...PROCESS_FILES,
          read: (file, max, noLink) => {
            reads += 1;
            return reads === 1
              ? PROCESS_FILES.read(file, max, noLink)
              : Promise.resolve(Buffer.from(JSON.stringify({ mcpServers: { reqseq: after } })));
          },
        },
      };
      expect(await addByOwnCommand("claude-code", place, system, program)).toMatchObject({
        done: false,
        reason: `The command claude mcp add ended with exit code 1; ${said}`,
      });
    }
  });

  it("[SR-265/AK-p2yt] starts no command in a home folder on another computer or one that does not exist", async () => {
    const { claude } = fakes();
    const place = await findClient("claude-code", made.system);
    const program = expected("claude-code");
    const network = made.system.platform === "win32" ? "\\\\server\\home" : "//server/home";
    expect(await addByOwnCommand("claude-code", place, { ...made.system, home: network }, program)).toEqual({
      client: "claude-code",
      done: false,
      reason: `The home folder ${network} lies on another computer (it starts with // or \\\\), so ReqSeq starts no command there`,
    });
    const gone = path.join(made.root, "gone");
    expect(await addByOwnCommand("claude-code", place, { ...made.system, home: gone }, program)).toEqual({
      client: "claude-code",
      done: false,
      reason: `The home folder ${gone} does not exist, so ReqSeq starts no command`,
    });
    // A home folder that does not answer in time.
    const slow: ClientSystem = {
      ...made.system,
      timeoutMs: 50,
      files: {
        ...PROCESS_FILES,
        stat: (file) => (file === made.home ? new Promise(() => undefined) : PROCESS_FILES.stat(file)),
      },
    };
    expect(await addByOwnCommand("claude-code", place, slow, program)).toEqual({
      client: "claude-code",
      done: false,
      reason: `The home folder ${made.home} did not answer within 1 s, so ReqSeq starts no command`,
    });
    expect(fakeCalls(claude)).toEqual([]);
  });
});

describe("starting on Windows", () => {
  it("[SR-265/AK-rqvr] starts nothing when cmd.exe cannot be found for a .cmd, and says why", async () => {
    const system: ClientSystem = {
      ...made.system,
      platform: "win32",
      home: "C:\\Users\\a",
      env: { PATH: "C:\\npm" },
      files: fakeFiles({
        "C:\\Users\\a": { kind: "folder" },
        "C:\\Users\\a\\.claude": { kind: "folder" },
        "C:\\npm\\claude.cmd": { kind: "file", text: "" },
      }),
      start: () => {
        throw new Error("nothing may start");
      },
    };
    const place = await findClient("claude-code", system);
    expect(
      await addByOwnCommand("claude-code", place, system, { command: "C:\\R\\node.exe", args: [] }),
    ).toEqual({
      client: "claude-code",
      done: false,
      reason:
        "SystemRoot does not name an absolute path on this computer, so ReqSeq does not start cmd.exe or taskkill.exe",
    });
  });
});

describe("removing through the client's own command", () => {
  it("[SR-265/AK-qgq8] records declined first, then removes the entry of each client whatever program it names", async () => {
    await otherEntries();
    const desktop =
      made.system.platform === "win32"
        ? path.join(made.home, "AppData", "Roaming", "Claude")
        : path.join(made.home, ".config", "Claude");
    await mkdir(desktop, { recursive: true });
    await writeFile(
      path.join(desktop, "claude_desktop_config.json"),
      JSON.stringify({ mcpServers: { reqseq: { command: "/x" } } }),
    );
    const { claude, codex } = fakes();
    const removed = await removeFromClients(["claude-desktop", "claude-code", "codex-cli"], {
      system: made.system,
    });
    expect(removed).toMatchObject([
      { client: "claude-desktop", done: true, changed: true },
      {
        client: "claude-code",
        done: true,
        changed: true,
        next: `Start a new Claude Code session. ${CLAUDE_CODE_FOLDER_ENTRIES}`,
        previous: { command: "/old/node", args: ["/old/bin.js", "mcp"] },
      },
      {
        client: "codex-cli",
        done: true,
        changed: true,
        next: "Start a new Codex CLI session.",
        previous: { command: "reqseq", args: ["mcp"] },
      },
    ]);
    expect(CLAUDE_CODE_FOLDER_ENTRIES).toBe(
      "Only the entry for the user is removed; the entries Claude Code keeps for single folders stay.",
    );
    expect(await readDecisions()).toMatchObject({
      decisions: {
        "claude-desktop": { decision: "declined" },
        "claude-code": { decision: "declined" },
        "codex-cli": { decision: "declined" },
      },
    });
    expect(await readFile(codexFile(), "utf8")).not.toContain("reqseq");
    // Nothing left: done without a change and without a command; Claude Code still says what stays.
    expect(
      await removeFromClients(["claude-desktop", "claude-code", "codex-cli"], { system: made.system }),
    ).toEqual([
      { client: "claude-desktop", done: true, changed: false },
      { client: "claude-code", done: true, changed: false, next: CLAUDE_CODE_FOLDER_ENTRIES },
      { client: "codex-cli", done: true, changed: false },
    ]);
    expect([fakeCalls(claude).length, fakeCalls(codex).length]).toEqual([1, 1]);
    // A client that is not found: nothing changes, and no error.
    await rm(path.join(made.home, ".codex"), { recursive: true });
    await rm(path.join(made.home, ".claude"), { recursive: true });
    expect(await removeFromClients(["claude-code", "codex-cli"], { system: made.system })).toEqual([
      { client: "claude-code", done: true, changed: false, next: CLAUDE_CODE_FOLDER_ENTRIES },
      { client: "codex-cli", done: true, changed: false },
    ]);
  });

  it("[SR-265/AK-qgq8] names an earlier entry without a program or arguments as it is", async () => {
    await writeFile(claudeFile(), JSON.stringify({ mcpServers: { reqseq: { url: "http://127.0.0.1:1" } } }));
    await writeFile(codexFile(), '[mcp_servers.reqseq]\ncommand = "reqseq"\n');
    fakes();
    expect(
      (await removeFromClients(["claude-code", "codex-cli"], { system: made.system })) as unknown[],
    ).toMatchObject([
      { done: true, changed: true, previous: {} },
      { done: true, changed: true, previous: { command: "reqseq" } },
    ]);
  });

  it("[SR-265/AK-qgq8] is done only when no entry is left, and names the command that failed", async () => {
    await otherEntries();
    fakes({ remove: "fail" });
    expect(await removeFromClients(["codex-cli"], { system: made.system })).toEqual([
      {
        client: "codex-cli",
        done: false,
        previous: { command: "reqseq", args: ["mcp"] },
        reason: "The command codex mcp remove ended with exit code 1; the entry reqseq is still there",
        errorOutput: Array.from(FAKE_ERROR_OUTPUT).slice(-2_000).join(""),
      },
    ]);
    fakes({ remove: "silent" });
    expect(await removeFromClients(["claude-code"], { system: made.system })).toEqual([
      {
        client: "claude-code",
        done: false,
        previous: { command: "/old/node", args: ["/old/bin.js", "mcp"] },
        reason: "The command claude mcp remove exited with 0, but the entry reqseq is still there",
      },
    ]);
    // The command is not found.
    await rm(bin(), { recursive: true });
    expect(await removeFromClients(["claude-code"], { system: made.system })).toEqual([
      { client: "claude-code", done: false, reason: "The command claude of Claude Code was not found" },
    ]);
  });

  it("[SR-265/AK-qgq8] starts nothing when declined cannot be recorded", async () => {
    await otherEntries();
    const { claude } = fakes();
    await mkdir(decisionsFolder(), { recursive: true });
    await writeFile(path.join(decisionsFolder(), CLIENT_ENTRIES_FILE), "[]");
    expect(await removeFromClients(["claude-code"], { system: made.system })).toEqual({
      refused: "unreadable",
    });
    expect(fakeCalls(claude)).toEqual([]);
  });
});
