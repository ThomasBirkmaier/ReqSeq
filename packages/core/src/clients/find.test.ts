import { mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { commandFolders, findClient, findClients, findCommand } from "./find.js";
import type { TestSystem } from "./system.test-helper.js";
import { fakeFiles, testSystem } from "./system.test-helper.js";

let made: TestSystem | undefined;
const make = async (...args: Parameters<typeof testSystem>): Promise<TestSystem> => {
  made = await testSystem(...args);
  return made;
};
afterEach(async () => {
  await made?.cleanup();
  made = undefined;
});

/** Every entry below `folder`, to see that nothing was created or changed. */
const tree = async (folder: string): Promise<string[]> => (await readdir(folder, { recursive: true })).sort();

describe("finding the clients", () => {
  it("[SR-265/AK-bbhg] finds a client by its folder and gives the reason of each one not found, creating nothing", async () => {
    const { home, system, root, inside } = await make();
    // Claude Desktop's folder on this OS, from the places of the test system.
    const desktop =
      process.platform === "darwin"
        ? path.join(home, "Library", "Application Support", "Claude")
        : path.join(
            String(system.env[process.platform === "win32" ? "APPDATA" : "XDG_CONFIG_HOME"]),
            "Claude",
          );
    await mkdir(desktop, { recursive: true });
    await mkdir(path.join(home, ".claude"));
    const before = await tree(root);
    const places = await findClients(["claude-desktop", "claude-code", "codex-cli"], system);
    expect(places.map(({ client, found }) => [client, found])).toEqual([
      ["claude-desktop", true],
      ["claude-code", true],
      ["codex-cli", false],
    ]);
    expect(places[0]?.file).toBe(path.join(desktop, "claude_desktop_config.json"));
    expect(places[1]?.file).toBe(path.join(home, ".claude.json"));
    expect(places[2]?.reason).toBe(`The folder ${path.join(home, ".codex")} does not exist`);
    places.forEach((place) => {
      inside(place.file);
    });
    expect(await tree(root)).toEqual(before);
  });

  it("[SR-265/AK-bbhg] takes Codex CLI's folder from CODEX_HOME and refuses one that is not absolute", async () => {
    const { root, system } = await make();
    await mkdir(path.join(root, "codex-home"));
    const found = await findClient("codex-cli", {
      ...system,
      env: { CODEX_HOME: path.join(root, "codex-home") },
    });
    expect(found).toMatchObject({ found: true, file: path.join(root, "codex-home", "config.toml") });
    const relative = await findClient("codex-cli", { ...system, env: { CODEX_HOME: "codex-home" } });
    expect(relative).toEqual({
      client: "codex-cli",
      found: false,
      reason: "CODEX_HOME does not name an absolute path, so ReqSeq does not look for Codex CLI",
      file: "config.toml",
    });
    // Empty counts as not set.
    expect((await findClient("codex-cli", { ...system, env: { CODEX_HOME: "" } })).folder).toBe(
      path.join(system.home, ".codex"),
    );
  });

  it("[SR-265/AK-bbhg] never looks at a folder on another computer, and counts a folder that hangs as not found", async () => {
    const { system } = await make();
    const looked: string[] = [];
    const share = await findClient("codex-cli", {
      ...system,
      env: { CODEX_HOME: "//server/share/codex" },
      files: {
        ...system.files,
        stat: async (file) => {
          looked.push(file);
          return system.files.stat(file);
        },
      },
    });
    expect(share).toMatchObject({ found: false, folder: "//server/share/codex" });
    expect(share.reason).toContain("lies on another computer");
    expect(looked).toEqual([]);
    const unc = await findClient("claude-code", { ...system, platform: "win32", home: "\\\\server\\home" });
    expect(unc.found).toBe(false);
    // On Windows any two of / and \ start a network path too; on other systems /\ is a local folder.
    for (const codexHome of ["/\\server\\share", "\\/server/share"]) {
      const mixed = await findClient("codex-cli", {
        ...system,
        platform: "win32",
        env: { CODEX_HOME: codexHome },
        files: {
          ...system.files,
          stat: (file) => {
            looked.push(file);
            return system.files.stat(file);
          },
        },
      });
      expect([codexHome, mixed.found, mixed.reason]).toEqual([
        codexHome,
        false,
        expect.stringContaining("lies on another computer"),
      ]);
    }
    expect(looked).toEqual([]);
    const hanging = await findClient("claude-code", {
      ...system,
      timeoutMs: 20,
      files: { ...system.files, stat: () => new Promise(() => undefined) },
    });
    expect(hanging).toMatchObject({
      found: false,
      reason: `The folder ${path.join(system.home, ".claude")} did not answer within 1 s`,
    });
  });

  it("[SR-265/AK-bbhg] names Claude Desktop's folder on each system, a file in its place being no folder", async () => {
    const { system } = await make();
    const files = fakeFiles({});
    const mac = await findClient("claude-desktop", {
      ...system,
      platform: "darwin",
      home: "/Users/a",
      files,
    });
    expect(mac.folder).toBe("/Users/a/Library/Application Support/Claude");
    const windows = await findClient("claude-desktop", {
      ...system,
      platform: "win32",
      home: "C:\\Users\\a",
      env: { appdata: "C:\\Users\\a\\AppData\\Roaming" },
      files: fakeFiles({ "C:\\Users\\a\\AppData\\Roaming\\Claude": { kind: "file", text: "" } }),
    });
    expect(windows).toMatchObject({ found: false, folder: "C:\\Users\\a\\AppData\\Roaming\\Claude" });
    const linux = await findClient("claude-desktop", {
      ...system,
      platform: "linux",
      home: "/home/a",
      env: {},
      files,
    });
    expect(linux.file).toBe("/home/a/.config/Claude/claude_desktop_config.json");
  });
});

describe("finding the clients' commands", () => {
  // With real files, so on macOS and Linux only; the Windows rule is the next test, on files in memory.
  it.skipIf(process.platform === "win32")(
    "[SR-265/AK-dd1t] searches the absolute folders of the search path first, then the fixed folders, in order",
    async () => {
      const { root, home, system } = await make();
      const first = path.join(root, "first");
      const second = path.join(root, "second");
      await mkdir(first);
      await mkdir(second);
      await writeFile(path.join(second, "codex"), "");
      // A folder named like the command is no command.
      await mkdir(path.join(first, "codex"));
      const env = { PATH: ["relative/bin", "", "//server/bin", first, second].join(path.posix.delimiter) };
      const posix = { ...system, platform: "linux" as const, env };
      expect(await findCommand("codex", posix)).toBe(path.join(second, "codex"));
      expect(commandFolders("claude", posix)).toEqual([
        first,
        second,
        path.join(home, ".local", "bin"),
        path.join(home, ".claude", "local"),
        path.join(home, ".npm-global", "bin"),
        ...system.systemFolders,
      ]);
      expect(commandFolders("codex", posix)).not.toContain(path.join(home, ".claude", "local"));
      // A link to a file counts, in the fixed folders after the search path.
      const target = path.join(root, "claude-target");
      await writeFile(target, "");
      await mkdir(path.join(home, ".claude", "local"), { recursive: true });
      await symlink(target, path.join(home, ".claude", "local", "claude"));
      expect(await findCommand("claude", posix)).toBe(path.join(home, ".claude", "local", "claude"));
      expect(await findCommand("claude", { ...posix, env: {} })).toBe(
        path.join(home, ".claude", "local", "claude"),
      );
    },
  );

  it("[SR-265/AK-dd1t] on Windows looks for .exe, then .cmd, in each folder before the next (assumption of #2832)", async () => {
    const { system } = await make();
    const windows = {
      ...system,
      platform: "win32" as const,
      home: "C:\\Users\\a",
      env: { Path: "C:\\one;\\\\server\\bin;C:\\two", APPDATA: "C:\\Users\\a\\AppData\\Roaming" },
    };
    const files = fakeFiles({
      "C:\\one\\claude.cmd": { kind: "file", text: "" },
      "C:\\two\\claude.exe": { kind: "file", text: "" },
      "C:\\Users\\a\\AppData\\Roaming\\npm\\codex.cmd": { kind: "file", text: "" },
    });
    expect(await findCommand("claude", { ...windows, files })).toBe("C:\\one\\claude.cmd");
    expect(commandFolders("codex", windows)).toEqual([
      "C:\\one",
      "C:\\two",
      "C:\\Users\\a\\.local\\bin",
      "C:\\Users\\a\\AppData\\Roaming\\npm",
    ]);
    expect(await findCommand("codex", { ...windows, files })).toBe(
      "C:\\Users\\a\\AppData\\Roaming\\npm\\codex.cmd",
    );
    expect(commandFolders("codex", { ...windows, env: {} }).at(-1)).toBe(
      "C:\\Users\\a\\AppData\\Roaming\\npm",
    );
    // A folder on another computer is never looked at, also when the home folder or APPDATA names one, and on
    // Windows also when it starts with any two of / and \ (SR-078).
    expect(
      commandFolders("codex", { ...windows, env: { Path: "/\\server\\bin;\\/server/bin;C:\\one" } }).at(0),
    ).toBe("C:\\one");
    expect(
      commandFolders("codex", { ...windows, env: { Path: "C:\\one", APPDATA: "\\\\server\\profiles\\a" } }),
    ).toEqual(["C:\\one", "C:\\Users\\a\\.local\\bin"]);
    expect(await findCommand("missing", { ...windows, files })).toBeUndefined();
  });
});
