// The client commands of SR-265 through core `invoke`: the places come from the environment of the process, which
// the test setup puts into a temporary folder (scripts/test-support/user-places.mjs) and each test stubs again. The
// rules in detail: clients/*.test.ts; through every access: the cross-access scenarios of `tool`.
import type * as ChildProcess from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { InvokedOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { CLIENT_ENTRIES_FILE, decisionsFolder } from "../../clients/decisions.js";
import { userPlacesIn } from "../../clients/places.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { WORKSPACE_FREE_COMMANDS, WorkspaceSource } from "../../workspace/server-workspace.js";

const spawned = vi.hoisted(() => ({ calls: 0 }));
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof ChildProcess>();
  const counted =
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      spawned.calls += 1;
      return fn(...args);
    };
  return {
    ...real,
    spawn: counted(real.spawn),
    execFile: counted(real.execFile),
    exec: counted(real.exec),
    fork: counted(real.fork),
    spawnSync: counted(real.spawnSync),
    execFileSync: counted(real.execFileSync),
  };
});

let home = "";
beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-tool-clients-")));
  for (const [name, value] of Object.entries(userPlacesIn(home))) {
    vi.stubEnv(name, value);
  }
  spawned.calls = 0;
});
afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true, maxRetries: 3 });
});

const desktopFolder = (): string =>
  process.platform === "darwin"
    ? path.join(home, "Library", "Application Support", "Claude")
    : path.join(
        process.platform === "win32" ? path.join(home, "AppData", "Roaming") : path.join(home, ".config"),
        "Claude",
      );

/** A workspace object on a folder without a workspace file, as the servers run these commands without one. */
const noWorkspace = async (): Promise<Workspace> => {
  const folder = path.join(home, "no-workspace");
  await fs.mkdir(folder, { recursive: true });
  return new Workspace(folder);
};

describe("the client commands through core", () => {
  it("[SR-265/AK-bbhg] names each client found by its folder, starts no program and creates nothing", async () => {
    await fs.mkdir(path.join(home, ".claude"));
    const workspace = await noWorkspace();
    const before = await fs.readdir(home, { recursive: true });
    try {
      const output = (await invoke("tool.clients", {}, { workspace })) as InvokedOutput<"tool.clients">;
      expect(output.clients.map(({ client, found }) => [client, found])).toEqual([
        ["claude-desktop", false],
        ["claude-code", true],
        ["codex-cli", false],
      ]);
      expect(output.answer).toBe("Found 1 client of 3; ReqSeq's entry of this installation in 0 clients.");
    } finally {
      await workspace.close();
    }
    expect(await fs.readdir(home, { recursive: true })).toEqual(before);
    expect(spawned.calls).toBe(0);
  });

  it("[SR-265/AK-dtsb] refuses a wrong, missing or doubled client before it reads or changes anything", async () => {
    await fs.mkdir(desktopFolder(), { recursive: true });
    const workspace = await noWorkspace();
    try {
      for (const name of ["tool.addToClients", "tool.removeFromClients", "tool.declineClients"] as const) {
        for (const clients of [["cursor"], [], ["claude-desktop", "claude-desktop"]]) {
          await expect(invoke(name, { clients }, { workspace })).rejects.toMatchObject({
            code: "input.invalid",
          });
        }
        await expect(invoke(name, {}, { workspace })).rejects.toMatchObject({
          code: "input.invalid",
        });
      }
    } finally {
      await workspace.close();
    }
    expect(await fs.readdir(desktopFolder())).toEqual([]);
    await expect(fs.stat(path.join(decisionsFolder(), CLIENT_ENTRIES_FILE))).rejects.toThrow();
  });

  it("[SR-265/AK-dtsb] works for the other clients when one fails, and fails as a whole naming each", async () => {
    await fs.mkdir(desktopFolder(), { recursive: true });
    const workspace = await noWorkspace();
    try {
      const error = await invoke(
        "tool.addToClients",
        { clients: ["claude-desktop", "codex-cli"] },
        { workspace },
      ).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(CommandError);
      const file = path.join(desktopFolder(), "claude_desktop_config.json");
      expect(error).toMatchObject({
        code: "clients.not-done",
        message: `Not done for 1 client. Claude Desktop: added. Quit Claude Desktop and open it again. Codex CLI: not done. Codex CLI was not found: The folder ${path.join(home, ".codex")} does not exist.`,
        details: {
          command: "tool.addToClients",
          clients: [
            {
              client: "claude-desktop",
              done: true,
              changed: true,
              next: "Quit Claude Desktop and open it again.",
            },
            { client: "codex-cli", done: false },
          ],
        },
      });
      expect(await fs.readFile(file, "utf8")).toContain("--recent");
      const removed = await invoke("tool.removeFromClients", { clients: ["claude-desktop"] }, { workspace });
      expect(removed).toMatchObject({
        answer: "Took ReqSeq out of 1 client.",
        clients: [{ client: "claude-desktop", done: true, changed: true, backup: `${file}.reqseq-backup` }],
      });
      const declined = (await invoke(
        "tool.declineClients",
        { clients: ["codex-cli"] },
        { workspace },
      )) as InvokedOutput<"tool.declineClients">;
      expect(declined.answer).toBe("Recorded the decline of 1 client.");
      const survey = (await invoke("tool.clients", {}, { workspace })) as InvokedOutput<"tool.clients">;
      expect(survey.clients.map((client) => client.decision)).toEqual(["declined", "none", "declined"]);
    } finally {
      await workspace.close();
    }
    expect(spawned.calls).toBe(0);
  });

  it("refuses to remove or decline when the decisions cannot be written, changing nothing", async () => {
    await fs.mkdir(decisionsFolder(), { recursive: true });
    await fs.writeFile(path.join(decisionsFolder(), CLIENT_ENTRIES_FILE), "[]");
    const workspace = await noWorkspace();
    try {
      await expect(
        invoke("tool.declineClients", { clients: ["codex-cli"] }, { workspace }),
      ).rejects.toMatchObject({
        code: "file.faulty",
        details: { reason: "unreadable" },
      });
      await expect(
        invoke("tool.removeFromClients", { clients: ["claude-desktop"] }, { workspace }),
      ).rejects.toMatchObject({ code: "file.faulty" });
    } finally {
      await workspace.close();
    }
  });

  it("[SR-265/AK-tn56] run without a workspace, on a read-only one, and while a write on the workspace runs", async () => {
    expect(WORKSPACE_FREE_COMMANDS).toEqual(
      expect.arrayContaining([
        "tool.clients",
        "tool.addToClients",
        "tool.removeFromClients",
        "tool.declineClients",
      ]),
    );
    // The MCP server without a workspace runs them on its placeholder.
    const placeholder = await noWorkspace();
    const source = new WorkspaceSource({
      refusal: new CommandError("workspace.not-found", "none"),
      placeholder,
    });
    expect(await source.forCommand("tool.declineClients")).toBe(placeholder);
    await source.close();
    // A workspace whose metamodel cannot be read is read-only (SR-011 AK3).
    const fixture = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
    onTestFinished(() => fixture.cleanup());
    await fs.rm(path.join(fixture.root, "metamodel"), { recursive: true });
    const workspace = new Workspace(fixture.root);
    let release: () => void = () => undefined;
    const blocking = workspace.runCommand(() => new Promise<void>((resolve) => (release = resolve)), {
      writes: true,
    });
    try {
      expect(
        ((await invoke("workspace.status", {}, { workspace })) as InvokedOutput<"workspace.status">).readOnly,
      ).toBe(true);
      await fs.mkdir(desktopFolder(), { recursive: true });
      for (const [name, input] of [
        ["tool.clients", {}],
        ["tool.addToClients", { clients: ["claude-desktop"] }],
        ["tool.removeFromClients", { clients: ["claude-desktop"] }],
        ["tool.declineClients", { clients: ["codex-cli"] }],
      ] as const) {
        const output = await invoke(name, input, { workspace, access: "mcp" });
        expect([name, typeof (output as { answer: unknown }).answer]).toEqual([name, "string"]);
      }
    } finally {
      release();
      await blocking;
      await workspace.close();
    }
  });
});
