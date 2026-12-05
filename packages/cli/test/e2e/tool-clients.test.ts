// End-to-end test of the client commands (SR-265 AK13): the built command line refuses a client name that is wrong,
// missing or given twice before it changes anything, and a call that fails for one client ends with an exit code
// other than 0 and names, for each client, what was done and what to do next. Every user place lies in a temporary
// home folder of this file (`userPlacesIn` of core).
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { userPlacesIn } from "@reqseq/core";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { reqseq, requireBuiltCli } from "../support/reqseq.js";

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
  onTestFinished(() => fs.rm(made, { recursive: true, force: true }));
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
