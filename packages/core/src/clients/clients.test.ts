import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lockCacheFile } from "../workspace/cache.js";
import { addToClients, declineClients, removeFromClients, surveyClients } from "./clients.js";
import { CLIENT_ENTRIES_FILE, decisionsFolder, readDecisions } from "./decisions.js";
import { expectedProgram } from "./expected.js";
import { CLIENT_NAMES } from "./find.js";
import type { TestSystem } from "./system.test-helper.js";
import { fakeFiles, testSystem } from "./system.test-helper.js";

let made: TestSystem;
beforeEach(async () => {
  await rm(decisionsFolder(), { recursive: true, force: true });
  made = await testSystem({ platform: process.platform === "win32" ? "win32" : "linux" });
});
afterEach(async () => {
  await made.cleanup();
  await rm(decisionsFolder(), { recursive: true, force: true });
});

const desktopFolder = (): string =>
  process.platform === "win32"
    ? path.join(made.home, "AppData", "Roaming", "Claude")
    : path.join(made.home, ".config", "Claude");
const desktopFile = (): string => path.join(desktopFolder(), "claude_desktop_config.json");

describe("the client commands", () => {
  it("[SR-265/AK-y59q] say for each client what the desktop shell does at its start", async () => {
    await mkdir(desktopFolder(), { recursive: true });
    await mkdir(path.join(made.home, ".claude"));
    await writeFile(path.join(made.home, ".claude.json"), "{");
    await mkdir(path.join(made.home, ".codex"));
    const survey = await surveyClients(CLIENT_NAMES, { system: made.system });
    expect(survey.clients.map(({ client, entry, onStart }) => [client, entry?.kind, onStart])).toEqual([
      ["claude-desktop", "none", { action: "offer" }],
      [
        "claude-code",
        "unreadable",
        {
          action: "explain",
          reason: `The file ${path.join(made.home, ".claude.json")} is no JSON (line 1, column 2)`,
        },
      ],
      ["codex-cli", "none", { action: "explain", reason: "The command codex of Codex CLI was not found" }],
    ]);
    expect(survey.clients[2]?.clientCommand).toEqual({ name: "codex", found: false });
    // A command on the search path is named with its place.
    const claude = path.join(made.root, "path-bin", process.platform === "win32" ? "claude.exe" : "claude");
    await mkdir(path.dirname(claude), { recursive: true });
    await writeFile(claude, "");
    const withCommand = await surveyClients(["claude-code"], { system: made.system });
    expect(withCommand.clients[0]?.clientCommand).toEqual({ name: "claude", found: true, path: claude });
    // The decisions cannot be read: nothing for every client, and the reason.
    await mkdir(decisionsFolder(), { recursive: true });
    await writeFile(path.join(decisionsFolder(), CLIENT_ENTRIES_FILE), "not json");
    const unreadable = await surveyClients(CLIENT_NAMES, { system: made.system });
    expect(unreadable.clients.map(({ onStart, decision }) => [onStart.action, decision])).toEqual([
      ["nothing", "none"],
      ["nothing", "none"],
      ["nothing", "none"],
    ]);
    expect(unreadable.decisionsUnreadable).toContain("client-entries.json");
  });

  it("[SR-265/AK-y59q] says nothing for every client, and what SR-227 AK4 says, when the app runs from a temporary place", async () => {
    await mkdir(desktopFolder(), { recursive: true });
    const translocated = {
      ...made.system,
      platform: "darwin" as const,
      installation: { runtime: "/private/var/AppTranslocation/X/d/ReqSeq.app/node", entry: "/x/bin.js" },
    };
    const survey = await surveyClients(["claude-desktop"], { system: translocated });
    expect(survey.translocated).toContain("Move ReqSeq.app to /Applications");
    expect(survey.clients[0]?.onStart).toEqual({ action: "nothing" });
    const added = await addToClients(["claude-desktop"], { system: translocated });
    expect(added).toEqual([{ client: "claude-desktop", done: false, reason: survey.translocated }]);
  });

  it("[SR-265/AK-dtsb] adds for one client and not for another, naming the next step, the backup and the previous entry", async () => {
    await mkdir(desktopFolder(), { recursive: true });
    await writeFile(desktopFile(), JSON.stringify({ mcpServers: { reqseq: { command: "/old", args: [] } } }));
    const results = await addToClients(["claude-desktop", "codex-cli", "claude-code"], {
      system: made.system,
    });
    expect(results).toEqual([
      {
        client: "claude-desktop",
        done: true,
        changed: true,
        next: "Quit Claude Desktop and open it again.",
        backup: `${desktopFile()}.reqseq-backup`,
        previous: { command: "/old", args: [] },
      },
      {
        client: "codex-cli",
        done: false,
        reason: `Codex CLI was not found: The folder ${path.join(made.home, ".codex")} does not exist`,
      },
      {
        client: "claude-code",
        done: false,
        reason: `Claude Code was not found: The folder ${path.join(made.home, ".claude")} does not exist`,
      },
    ]);
    // A client that is not found gets no folder.
    await expect(readFile(path.join(made.home, ".codex"))).rejects.toThrow();
    const survey = await surveyClients(["claude-desktop"], { system: made.system });
    expect(survey.clients[0]).toMatchObject({
      entry: { kind: "this-installation", ...expectedProgram("claude-desktop", made.system) },
      decision: "agreed",
      onStart: { action: "nothing" },
    });
    // Again: the exact entry is not written, and counts as done.
    expect(await addToClients(["claude-desktop"], { system: made.system })).toEqual([
      { client: "claude-desktop", done: true, changed: false },
    ]);
  });

  it("[SR-265/AK-dtsb] refuses Claude Code and Codex CLI with what to do instead, and an installation without bin.js", async () => {
    await mkdir(path.join(made.home, ".claude"));
    await mkdir(path.join(made.home, ".codex"));
    await mkdir(desktopFolder(), { recursive: true });
    // The command to run gives the entry of this installation; a word with a blank is quoted.
    const installation = { runtime: "/opt/re seq/node", entry: "/opt/re seq/cli/dist/bin.js" };
    const added = await addToClients(["claude-code", "codex-cli"], {
      system: { ...made.system, installation, platform: "linux" },
    });
    expect(added.map((result) => result.reason)).toEqual([
      'ReqSeq does not add itself to Claude Code yet; run claude mcp add --scope user reqseq -- "/opt/re seq/node" "/opt/re seq/cli/dist/bin.js" mcp --search-from-env CLAUDE_PROJECT_DIR in a terminal instead',
      'ReqSeq does not add itself to Codex CLI yet; run codex mcp add reqseq -- "/opt/re seq/node" "/opt/re seq/cli/dist/bin.js" mcp --search in a terminal instead',
    ]);
    expect(
      await addToClients(["claude-desktop"], { system: { ...made.system, installation: undefined } }),
    ).toEqual([
      {
        client: "claude-desktop",
        done: false,
        reason: "The command line of this installation (its bin.js) is missing, so no client could start it",
      },
    ]);
    const removed = await removeFromClients(["codex-cli", "claude-code", "claude-desktop"], {
      system: made.system,
    });
    expect(removed).toEqual([
      {
        client: "codex-cli",
        done: false,
        reason:
          "ReqSeq does not remove itself from Codex CLI yet; run codex mcp remove reqseq in a terminal instead",
      },
      {
        client: "claude-code",
        done: false,
        reason:
          "ReqSeq does not remove itself from Claude Code yet; run claude mcp remove --scope user reqseq in a terminal instead",
      },
      { client: "claude-desktop", done: true, changed: false },
    ]);
    // Nothing is recorded for a client that was refused before.
    expect(await readDecisions()).toMatchObject({
      decisions: { "claude-desktop": { decision: "declined" } },
    });
    expect(await readDecisions()).not.toHaveProperty("decisions.codex-cli");
  });

  it("[SR-265/AK-jqyr] records agreed after adding with a warning when it cannot, and refuses to remove or decline then", async () => {
    await mkdir(desktopFolder(), { recursive: true });
    await mkdir(decisionsFolder(), { recursive: true });
    const lock = await lockCacheFile(decisionsFolder(), CLIENT_ENTRIES_FILE);
    try {
      const added = await addToClients(["claude-desktop"], { system: made.system });
      expect<unknown>(added[0]).toMatchObject({
        done: true,
        warning: expect.stringContaining("another process") as unknown,
      });
      expect(await readFile(desktopFile(), "utf8")).toContain("--recent");
      expect(await removeFromClients(["claude-desktop"], { system: made.system })).toEqual({
        refused: "locked",
      });
      expect(await declineClients(["claude-code"], { system: made.system })).toEqual({ refused: "locked" });
      // The entry stays: removing refused before it changed anything.
      expect(await readFile(desktopFile(), "utf8")).toContain("--recent");
    } finally {
      await lock?.release();
    }
    expect(await declineClients(["claude-code", "codex-cli"], { system: made.system })).toEqual([
      { client: "claude-code", done: true, changed: false },
      { client: "codex-cli", done: true, changed: false },
    ]);
    expect(await removeFromClients(["claude-desktop"], { system: made.system })).toMatchObject([
      { done: true, changed: true },
    ]);
    const decided = await readDecisions();
    expect(decided).toMatchObject({
      decisions: {
        "claude-desktop": { decision: "declined" },
        "claude-code": { decision: "declined" },
        "codex-cli": { decision: "declined" },
      },
    });
  });

  it("[SR-265/AK-jqyr] records the decisions of two clients in one call, and of two calls at once, without refusing", async () => {
    await mkdir(desktopFolder(), { recursive: true });
    const calls = await Promise.all([
      declineClients(["claude-code", "codex-cli"], { system: made.system }),
      declineClients(["claude-desktop"], { system: made.system }),
      addToClients(["claude-desktop"], { system: made.system }),
    ]);
    expect(
      calls.flatMap((call): unknown[] => ("refused" in call ? [call] : call.map((result) => result.done))),
    ).toEqual([true, true, true, true]);
    expect(Object.keys((await readDecisions()) as object)).toEqual(["decisions"]);
    // A refused call does not stop the next one.
    expect(
      await declineClients(["claude-code"], { system: made.system, writable: () => Promise.resolve(false) }),
    ).toEqual({ refused: "inside-repository" });
    expect(await declineClients(["claude-code"], { system: made.system })).toHaveLength(1);
  });

  it("keeps a removed entry's place unchanged when Claude Desktop is not found or its file cannot be changed", async () => {
    expect(await removeFromClients(["claude-desktop"], { system: made.system })).toEqual([
      { client: "claude-desktop", done: true, changed: false },
    ]);
    await mkdir(desktopFolder(), { recursive: true });
    await writeFile(desktopFile(), "[]");
    expect(await removeFromClients(["claude-desktop"], { system: made.system })).toEqual([
      { client: "claude-desktop", done: false, reason: `The file ${desktopFile()} holds no JSON object` },
    ]);
    expect(await addToClients(["claude-desktop"], { system: made.system })).toEqual([
      { client: "claude-desktop", done: false, reason: `The file ${desktopFile()} holds no JSON object` },
    ]);
  });

  it("[SR-265/AK-bd4g] reads the clients of Windows by their places there, and names a client without a folder", async () => {
    const windows = {
      ...made.system,
      platform: "win32" as const,
      home: "C:\\Users\\a",
      env: { APPDATA: "C:\\Users\\a\\AppData\\Roaming", CODEX_HOME: "codex" },
      installation: { runtime: "C:\\R\\runtime\\node.exe", entry: "C:\\R\\lib\\dist\\bin.js" },
      files: fakeFiles({
        "C:\\Users\\a\\AppData\\Roaming\\Claude": { kind: "folder" },
        "C:\\Users\\a\\AppData\\Roaming\\Claude\\claude_desktop_config.json": {
          kind: "file",
          text: JSON.stringify({
            mcpServers: {
              reqseq: {
                command: "c:\\r\\runtime\\NODE.EXE",
                args: ["C:/R/lib/dist/bin.js", "mcp", "--recent"],
              },
            },
          }),
        },
        "C:\\Users\\a\\.claude": { kind: "folder" },
        "C:\\Users\\a\\.claude.json": { kind: "file", text: "[]" },
      }),
    };
    const survey = await surveyClients(CLIENT_NAMES, { system: windows });
    expect(survey.clients.map(({ entry, onStart, folder }) => [entry?.kind, onStart, folder])).toEqual([
      ["this-installation", { action: "nothing" }, "C:\\Users\\a\\AppData\\Roaming\\Claude"],
      [
        "unreadable",
        { action: "explain", reason: "The file C:\\Users\\a\\.claude.json holds no JSON object" },
        "C:\\Users\\a\\.claude",
      ],
      [undefined, { action: "nothing" }, undefined],
    ]);
    // Without bin.js no entry is this installation's; its program is not on the (empty) disk.
    const without = await surveyClients(["claude-desktop"], {
      system: { ...windows, installation: undefined },
    });
    expect(without.clients[0]?.entry?.kind).toBe("program-missing");
  });

  it("[SR-265/AK-jqyr] warns only on the clients it added when the decision cannot be recorded", async () => {
    await mkdir(desktopFolder(), { recursive: true });
    const added = await addToClients(["claude-desktop", "codex-cli"], {
      system: made.system,
      writable: () => Promise.resolve(false),
    });
    expect(added.map((result) => [result.client, result.done, result.warning !== undefined])).toEqual([
      ["claude-desktop", true, true],
      ["codex-cli", false, false],
    ]);
  });
});
