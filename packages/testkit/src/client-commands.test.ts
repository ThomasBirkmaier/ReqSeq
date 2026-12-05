import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeCalls, fakeClientCommand, guardClientCommands, startedGuards } from "./client-commands.js";

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "reqseq-fake-commands-")));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Runs a command the way the client commands do: a .cmd through cmd.exe. */
const run = (command: string, args: readonly string[], env: NodeJS.ProcessEnv) =>
  process.platform === "win32"
    ? spawnSync(
        path.join(String(process.env["SystemRoot"]), "System32", "cmd.exe"),
        ["/d", "/s", "/c", `""${command}" ${args.map((arg) => `"${arg}"`).join(" ")}"`],
        { env, windowsVerbatimArguments: true, encoding: "utf8" },
      )
    : spawnSync(command, args, { env, encoding: "utf8" });

describe("the fake client commands", () => {
  it("writes a shell script, or a .cmd for Windows, that runs the fake with Node", async () => {
    const posix = fakeClientCommand(path.join(root, "posix"), "codex", {}, "linux");
    const windows = fakeClientCommand(path.join(root, "windows"), "claude", { add: "fail" }, "win32");
    expect([path.basename(posix.command), path.basename(windows.command)]).toEqual(["codex", "claude.cmd"]);
    expect(await readFile(posix.command, "utf8")).toMatch(
      /^#!\/bin\/sh\nexec '.+' '.+codex\.fake\.cjs' "\$@"\n$/,
    );
    expect(await readFile(windows.command, "utf8")).toMatch(/^@".+" ".+claude\.fake\.cjs" %\*\r\n$/);
    expect(fakeCalls(posix)).toEqual([]);
  });

  it("adds and removes the entry as the client does, logs each call, and refuses a home outside the temporary folder", () => {
    const fake = fakeClientCommand(path.join(root, "bin"), "codex");
    const home = path.join(root, "home");
    const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, ".codex") };
    expect(run(fake.command, ["mcp", "add", "reqseq", "--", "/x/node", "mcp"], env).status).toBe(0);
    expect(run(fake.command, ["mcp", "remove", "reqseq"], env).status).toBe(0);
    expect(run(fake.command, ["mcp", "remove", "reqseq"], env).status).toBe(1);
    expect(fakeCalls(fake).map((call) => call.argv[1])).toEqual(["add", "remove", "remove"]);
    const outside = { ...env, CODEX_HOME: path.parse(root).root };
    expect(run(fake.command, ["mcp", "add", "reqseq", "--", "x"], outside).status).toBe(99);
  });
});

describe("the guards", () => {
  it("leave a mark and exit with 97 when started", async () => {
    guardClientCommands(path.join(root, "windows"), "win32");
    expect(await readFile(path.join(root, "windows", "claude.cmd"), "utf8")).toContain("@exit /b 97");
    const guards = path.join(root, "guards");
    guardClientCommands(guards);
    expect(startedGuards(guards)).toEqual([]);
    const command = path.join(guards, process.platform === "win32" ? "claude.cmd" : "claude");
    expect(run(command, ["mcp"], process.env).status).toBe(97);
    expect(startedGuards(guards)).toEqual(["claude"]);
    expect(startedGuards(path.join(root, "none"))).toEqual([]);
  });
});
