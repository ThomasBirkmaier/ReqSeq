import { mkdir, open, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EntryReading, Program } from "./entry.js";
import { isExpected, kindOfEntry, readEntry, samePath } from "./entry.js";
import { NOT_A_FILE } from "./system.js";
import type { ClientName, ClientPlace } from "./find.js";
import type { TestSystem } from "./system.test-helper.js";
import { fakeFiles, testSystem } from "./system.test-helper.js";

let made: TestSystem | undefined;
afterEach(async () => {
  await made?.cleanup();
  made = undefined;
});

const SECRET = "sk-live-SECRET-TOKEN-0123456789";

/** A found client whose file is `<root>/<name>`, with `content` written there unless undefined. */
const placeWith = async (
  client: ClientName,
  content: string | Uint8Array | undefined,
): Promise<{ place: ClientPlace; made: TestSystem }> => {
  made = await testSystem();
  const file = path.join(made.root, client === "codex-cli" ? "config.toml" : "config.json");
  if (content !== undefined) {
    await writeFile(file, content);
  }
  return { place: { client, folder: made.root, found: true, file }, made };
};

const read = async (
  client: ClientName,
  content: string | Uint8Array | undefined,
  expected?: Program,
): Promise<EntryReading> => {
  const { place, made: m } = await placeWith(client, content);
  return readEntry(place, m.system, expected);
};

const desktop = (servers: unknown): string => JSON.stringify({ other: SECRET, mcpServers: servers }, null, 2);

describe("the entry reqseq of a client", () => {
  it("[SR-265/AK-bd4g] names no entry for a missing file, and for Claude Desktop an empty or blank one", async () => {
    expect(await read("claude-desktop", undefined)).toEqual({ kind: "none" });
    expect(await read("claude-desktop", "")).toEqual({ kind: "none" });
    expect(await read("claude-desktop", " \n\t\r\n")).toEqual({ kind: "none" });
    expect(await read("claude-desktop", desktop({ weather: { command: "w" } }))).toEqual({ kind: "none" });
    expect(await read("claude-desktop", JSON.stringify({ a: 1 }))).toEqual({ kind: "none" });
    expect(await read("claude-code", "")).toMatchObject({
      kind: "unreadable",
      reason: "is no JSON",
      line: 1,
    });
    expect(await read("codex-cli", undefined)).toEqual({ kind: "none" });
    expect(await read("codex-cli", "")).toEqual({ kind: "none" });
  });

  it("[SR-265/AK-bd4g] tells the entry of this installation, a missing program and another entry", async () => {
    made = await testSystem();
    const { system, root } = made;
    const expected = { command: path.join(root, "install", "node"), args: ["bin.js", "mcp", "--recent"] };
    expect(await kindOfEntry(system, expected, expected)).toEqual({ kind: "this-installation", ...expected });
    const gone = { command: path.join(root, "gone", "node"), args: ["mcp"] };
    expect(await kindOfEntry(system, gone, expected)).toEqual({ kind: "program-missing", ...gone });
    const there = { command: system.installation?.runtime, args: ["other"] };
    expect(await kindOfEntry(system, there, expected)).toEqual({ kind: "other", ...there });
    expect(await kindOfEntry(system, { command: "npx", args: ["reqseq"] }, expected)).toEqual({
      kind: "other",
      command: "npx",
      args: ["reqseq"],
    });
    // On another computer the program is not looked at.
    expect(await kindOfEntry(system, { command: "//server/node" }, expected)).toEqual({
      kind: "other",
      command: "//server/node",
    });
    // On Windows, any two of / and \ start a network path too; the program there is not looked at either (SR-078).
    const looked: string[] = [];
    const windows = {
      ...system,
      platform: "win32" as const,
      files: {
        ...fakeFiles({}),
        stat: (file: string) => {
          looked.push(file);
          return Promise.reject(Object.assign(new Error("gone"), { code: "ENOENT" }));
        },
      },
    };
    for (const command of ["/\\server\\node.exe", "\\/server/node.exe"]) {
      expect(await kindOfEntry(windows, { command }, undefined)).toEqual({ kind: "other", command });
    }
    expect(looked).toEqual([]);
    // Without a program, or with one that is no text, it is another entry; args that are not texts are left out.
    expect(await kindOfEntry(system, { args: ["mcp"] }, expected)).toEqual({ kind: "other", args: ["mcp"] });
    expect(await kindOfEntry(system, "reqseq", expected)).toEqual({ kind: "other" });
    expect(await kindOfEntry(system, { command: 1, args: [1] }, expected)).toEqual({ kind: "other" });
    expect(await kindOfEntry(system, expected, undefined)).toMatchObject({ kind: "other" });
    const hanging = {
      ...system,
      timeoutMs: 20,
      files: { ...system.files, stat: () => new Promise<never>(() => undefined) },
    };
    expect((await kindOfEntry(hanging, gone, expected)).kind).toBe("program-missing");
  });

  it("[SR-265/AK-bd4g] reads each client's place of the entry and names nothing else of the file", async () => {
    const entry = { command: "/opt/reqseq/bin/reqseq", args: ["mcp", "--recent"], env: { TOKEN: SECRET } };
    const desk = await read("claude-desktop", desktop({ other: { env: { KEY: SECRET } }, reqseq: entry }));
    const code = await read(
      "claude-code",
      JSON.stringify({
        projects: { "/x": { mcpServers: { reqseq: { command: "x" } } } },
        mcpServers: { reqseq: entry },
        token: SECRET,
      }),
    );
    const codex = await read(
      "codex-cli",
      `api_key = "${SECRET}"\n[mcp_servers.reqseq]\ncommand = "/opt/reqseq/bin/reqseq"\nargs = ["mcp", "--recent"]\nenabled = false\n[mcp_servers.reqseq.env]\nTOKEN = "${SECRET}"\n`,
    );
    for (const reading of [desk, code, codex]) {
      expect(reading).toEqual({ kind: "program-missing", command: entry.command, args: entry.args });
      expect(JSON.stringify(reading)).not.toContain("SECRET");
    }
  });

  it("[SR-265/AK-bd4g] names an unreadable file with a fixed reason and its line, never with a secret of the faulty line", async () => {
    const json = `{\n  "token": "${SECRET}" "x": 1\n}`;
    for (const client of ["claude-desktop", "claude-code"] as const) {
      const reading = await read(client, json);
      expect(reading).toEqual({
        kind: "unreadable",
        reason: "is no JSON",
        line: 2,
        column: 15 + SECRET.length,
      });
      expect(JSON.stringify(reading)).not.toContain("SECRET");
    }
    const toml = await read("codex-cli", `[mcp_servers.reqseq]\ncommand = "${SECRET}\n`);
    expect(toml).toMatchObject({ kind: "unreadable", reason: "is no valid TOML", line: 2 });
    expect(JSON.stringify(toml)).not.toContain("SECRET");
    expect(await read("codex-cli", "a = 1\na = 2\n")).toMatchObject({ kind: "unreadable", line: 2 });
  });

  it("[SR-265/AK-bd4g] names Claude Desktop's file unreadable when it does not meet the conditions of adding", async () => {
    const reasons = async (content: string | Uint8Array): Promise<unknown> => {
      const reading = await read("claude-desktop", content);
      return [reading.kind, reading.reason];
    };
    expect(await reasons("\uFEFF{}")).toEqual(["unreadable", "starts with a byte order mark"]);
    expect(await reasons('{"a": 1, "a": 2}')).toEqual(["unreadable", "has a key twice in one object"]);
    expect(await reasons('{"n": 1e400}')).toEqual([
      "unreadable",
      "has a number that cannot be read without loss",
    ]);
    expect(await reasons("[]")).toEqual(["unreadable", "holds no JSON object"]);
    expect(await reasons('{"mcpServers": []}')).toEqual(["unreadable", "has mcpServers that is no object"]);
    expect(await reasons(new Uint8Array([0x7b, 0xff, 0x7d]))).toEqual(["unreadable", "is no UTF-8 text"]);
    expect(await read("claude-code", "[1]")).toMatchObject({
      kind: "unreadable",
      reason: "holds no JSON object",
    });
    expect(await read("claude-code", new Uint8Array([0xff]))).toMatchObject({ reason: "is no UTF-8 text" });
    expect(await read("codex-cli", new Uint8Array([0xff]))).toMatchObject({ reason: "is no UTF-8 text" });
    expect(await read("codex-cli", "mcp_servers = 1\n")).toMatchObject({
      reason: "has mcp_servers that is no table",
    });
  });

  it("[SR-265/AK-bd4g] names a link or a folder at Claude Desktop's file, and a file over the bound, unreadable", async () => {
    const { place, made: m } = await placeWith("claude-desktop", undefined);
    await mkdir(place.file);
    expect(await readEntry(place, m.system, undefined)).toEqual({ kind: "unreadable", reason: "is no file" });
    const linked = { ...place, file: path.join(m.root, "linked.json") };
    await writeFile(path.join(m.root, "target.json"), "{}");
    await symlink(path.join(m.root, "target.json"), linked.file);
    expect(await readEntry(linked, m.system, undefined)).toEqual({
      kind: "unreadable",
      reason: "is a symbolic link; ReqSeq changes only a file",
    });
    // Claude Code's file is read through a link.
    expect(await readEntry({ ...linked, client: "claude-code" }, m.system, undefined)).toEqual({
      kind: "none",
    });
    const big = { ...place, file: path.join(m.root, "big.json") };
    await writeFile(big.file, `{"a": "${"x".repeat(1024 * 1024)}"}`);
    expect(await readEntry(big, m.system, undefined)).toEqual({
      kind: "unreadable",
      reason: "is larger than 1 MiB",
    });
    expect(await readEntry({ ...big, client: "claude-code" }, m.system, undefined)).toEqual({ kind: "none" });
    // Over 64 MiB through a sparse file, which takes no room.
    const sparse = { ...place, client: "claude-code" as const, file: path.join(m.root, "sparse.json") };
    const handle = await open(sparse.file, "w");
    await handle.truncate(64 * 1024 * 1024 + 1);
    await handle.close();
    expect(await readEntry(sparse, m.system, undefined)).toEqual({
      kind: "unreadable",
      reason: "is larger than 64 MiB",
    });
  });

  it("[SR-265/AK-bd4g] names a file not read within 1 s, or not read at all, unreadable", async () => {
    const { place, made: m } = await placeWith("codex-cli", "");
    const slow = {
      ...m.system,
      timeoutMs: 20,
      files: { ...m.system.files, read: () => new Promise<never>(() => undefined) },
    };
    expect(await readEntry(place, slow, undefined)).toEqual({
      kind: "unreadable",
      reason: "was not read within 1 s",
    });
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    const refusing = { ...m.system, files: { ...m.system.files, read: () => Promise.reject(denied) } };
    expect(await readEntry(place, refusing, undefined)).toEqual({
      kind: "unreadable",
      reason: "cannot be read (EACCES)",
    });
    const statRefusing = { ...m.system, files: { ...m.system.files, stat: () => Promise.reject(denied) } };
    expect(await readEntry(place, statRefusing, undefined)).toEqual({
      kind: "unreadable",
      reason: "cannot be read (EACCES)",
    });
    const gone = Object.assign(new Error("gone"), { code: "ENOENT" });
    const vanishing = { ...m.system, files: { ...m.system.files, read: () => Promise.reject(gone) } };
    expect(await readEntry(place, vanishing, undefined)).toEqual({ kind: "none" });
    // What the open finds after the stat: a link swapped in, or no file (a FIFO).
    for (const [code, reason] of [
      ["ELOOP", "is a symbolic link; ReqSeq changes only a file"],
      [NOT_A_FILE, "is no file"],
    ] as const) {
      const swapped = Object.assign(new Error("swapped"), { code });
      const reading = { ...m.system, files: { ...m.system.files, read: () => Promise.reject(swapped) } };
      expect(await readEntry(place, reading, undefined)).toEqual({ kind: "unreadable", reason });
    }
  });

  it("compares paths as each system does", async () => {
    made = await testSystem();
    expect(samePath({ platform: "win32" }, "C:\\A\\node.exe", "c:/a/NODE.exe")).toBe(true);
    expect(samePath({ platform: "darwin" }, "/A/node", "/a/node")).toBe(true);
    expect(samePath({ platform: "linux" }, "/A/node", "/a/node")).toBe(false);
    const windows = { ...made.system, platform: "win32" as const, files: fakeFiles({}) };
    const expected = {
      command: "C:\\R\\runtime\\node.exe",
      args: ["C:\\R\\lib\\dist\\bin.js", "mcp", "--recent"],
    };
    expect(
      isExpected(
        windows,
        { command: "c:\\r\\runtime\\NODE.EXE", args: ["c:/r/lib/dist/bin.js", "mcp", "--recent"] },
        expected,
      ),
    ).toBe(true);
    expect(
      isExpected(
        windows,
        { command: expected.command, args: ["C:\\R\\lib\\dist\\bin.js", "MCP", "--recent"] },
        expected,
      ),
    ).toBe(false);
    expect(isExpected(windows, { command: expected.command, args: ["mcp"] }, expected)).toBe(false);
  });
});
