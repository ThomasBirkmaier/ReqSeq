import { chmod, mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../catalog.js";
import * as files from "../files/index.js";
import { BACKUP_SUFFIX, changeDesktopFile } from "./desktop-file.js";
import type { ClientPlace } from "./find.js";
import type { TestSystem } from "./system.test-helper.js";
import { testSystem } from "./system.test-helper.js";

let made: TestSystem | undefined;
afterEach(async () => {
  await made?.cleanup();
  made = undefined;
});

const EXPECTED = { command: "/opt/reqseq/bin/reqseq", args: ["mcp", "--recent"] };
/** POSIX permission bits are kept; Windows has only the read-only flag. */
const posix = process.platform !== "win32";

const setup = async (
  content?: string | Uint8Array,
  mode?: number,
): Promise<{ place: ClientPlace; m: TestSystem }> => {
  made = await testSystem();
  const folder = path.join(made.home, ".config", "Claude");
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, "claude_desktop_config.json");
  if (content !== undefined) {
    await writeFile(file, content);
    if (mode !== undefined) {
      await chmod(file, mode);
    }
  }
  return { place: { client: "claude-desktop", folder, found: true, file }, m: made };
};

const json = (text: string): unknown => JSON.parse(text);

describe("Claude Desktop's file", () => {
  it("[SR-265/AK-dr9f] is created with only the entry when it is missing, empty or blank, without a backup for a missing one", async () => {
    const { place, m } = await setup();
    expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toEqual({
      done: true,
      changed: true,
    });
    expect(json(await readFile(place.file, "utf8"))).toEqual({ mcpServers: { reqseq: EXPECTED } });
    await expect(stat(`${place.file}${BACKUP_SUFFIX}`)).rejects.toThrow();
    for (const blank of ["", "  \n"]) {
      await writeFile(place.file, blank);
      expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toMatchObject({
        done: true,
        changed: true,
      });
      expect(json(await readFile(place.file, "utf8"))).toEqual({ mcpServers: { reqseq: EXPECTED } });
      // An empty file gets a backup of its bytes, over the earlier one (AK6 as written).
      expect(await readFile(`${place.file}${BACKUP_SUFFIX}`, "utf8")).toBe(blank);
    }
    m.inside(place.file);
  });

  it("[SR-265/AK-dr9f] is left as it is, with the reason, when it does not meet the conditions", async () => {
    const cases: readonly (readonly [string, string])[] = [
      ["﻿{}", "starts with a byte order mark"],
      ['{"a": 1, "b": {"a": 1, "a": 2}}', "has a key twice in one object (line 1, column 24)"],
      ['{"n": 12345678901234567890}', "has a number that cannot be read without loss (line 1, column 7)"],
      ["[]", "holds no JSON object"],
      ["{", "is no JSON (line 1, column 2)"],
      ['{"mcpServers": "x"}', "has mcpServers that is no object"],
      [`{"a": "${"x".repeat(1024 * 1024)}"}`, "is larger than 1 MiB"],
    ];
    for (const [content, reason] of cases) {
      const { place, m } = await setup(content);
      expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toEqual({
        done: false,
        reason: `The file ${place.file} ${reason}`,
      });
      expect(await readFile(place.file, "utf8")).toBe(content);
      await expect(stat(`${place.file}${BACKUP_SUFFIX}`)).rejects.toThrow();
      await m.cleanup();
    }
  });

  it("[SR-265/AK-dr9f] is left as it is when it is a link or a folder, and is not written again for the exact entry", async () => {
    const { place, m } = await setup();
    const target = path.join(m.root, "target.json");
    await writeFile(target, "{}");
    await symlink(target, place.file);
    expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toEqual({
      done: false,
      reason: `The file ${place.file} is a symbolic link; ReqSeq changes only a file`,
    });
    expect(await readFile(target, "utf8")).toBe("{}");
    const folder = { ...place, file: path.join(place.folder ?? "", "folder.json") };
    await mkdir(folder.file);
    expect<unknown>(await changeDesktopFile(folder, m.system, EXPECTED)).toMatchObject({ done: false });
    const exact = { ...place, file: path.join(place.folder ?? "", "exact.json") };
    const text = `{ "mcpServers": { "reqseq": { "args": ["mcp", "--recent"], "command": "/opt/reqseq/bin/reqseq" } } }`;
    await writeFile(exact.file, text);
    expect<unknown>(await changeDesktopFile(exact, m.system, EXPECTED)).toEqual({
      done: true,
      changed: false,
    });
    expect(await readFile(exact.file, "utf8")).toBe(text);
  });

  it("[SR-265/AK-h6x3] writes the bytes to the backup with the file's permissions first, over an earlier backup", async () => {
    const before = '{"mcpServers": {"weather": {"command": "w"}}, "n": 1.0}\n';
    const { place, m } = await setup(before, 0o640);
    const backup = `${place.file}${BACKUP_SUFFIX}`;
    await writeFile(backup, "an earlier backup");
    await chmod(backup, 0o600);
    expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toEqual({
      done: true,
      changed: true,
      backup,
    });
    expect(await readFile(backup, "utf8")).toBe(before);
    if (posix) {
      expect((await stat(backup)).mode & 0o777).toBe(0o640);
    }
  });

  it("[SR-265/AK-h6x3] changes nothing when a link or a folder is at the backup, or the backup cannot be written", async () => {
    const before = '{"mcpServers": {}}';
    const { place, m } = await setup(before);
    const backup = `${place.file}${BACKUP_SUFFIX}`;
    await mkdir(backup);
    expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toEqual({
      done: false,
      reason: `The file ${place.file} was left as it is: the backup ${backup} is a symbolic link or no file`,
    });
    await m.cleanup();
    const second = await setup(before);
    const linked = `${second.place.file}${BACKUP_SUFFIX}`;
    await writeFile(path.join(second.m.root, "elsewhere"), "x");
    await symlink(path.join(second.m.root, "elsewhere"), linked);
    expect<unknown>(await changeDesktopFile(second.place, second.m.system, EXPECTED)).toMatchObject({
      done: false,
    });
    expect(await readFile(path.join(second.m.root, "elsewhere"), "utf8")).toBe("x");
    expect(await readFile(second.place.file, "utf8")).toBe(before);
    await second.m.cleanup();
    const third = await setup(before);
    const real = files.writeFileAtomic;
    vi.spyOn(files, "writeFileAtomic").mockImplementation(async (root, name, ...rest) => {
      if (name.endsWith(BACKUP_SUFFIX)) {
        throw new CommandError("file.read-only", `Not written: ${name} is read-only`);
      }
      return real(root, name, ...rest);
    });
    expect<unknown>(await changeDesktopFile(third.place, third.m.system, EXPECTED)).toMatchObject({
      done: false,
      reason: expect.stringContaining("cannot be written: not written:") as unknown,
    });
    expect(await readFile(third.place.file, "utf8")).toBe(before);
  });

  it("[SR-265/AK-gwww] changes only mcpServers.reqseq and keeps the permissions; removing takes only it out", async () => {
    const text = [
      "{",
      '    "__proto__": { "kept": true },',
      '    "globalShortcut": "Ctrl+Space",',
      '    "mcpServers": {',
      '        "weather": { "command": "w", "env": { "KEY": "secret" } },',
      '        "reqseq": { "command": "/old/reqseq", "args": [] }',
      "    },",
      '    "numbers": [1.5, 0.1, 1e21, 1.0]',
      "}",
    ].join("\r\n");
    const { place, m } = await setup(text, 0o604);
    expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toMatchObject({
      done: true,
      changed: true,
      previous: { command: "/old/reqseq", args: [] },
    });
    const after = json(await readFile(place.file, "utf8")) as Record<string, unknown>;
    const old = json(text) as Record<string, Record<string, unknown>>;
    expect(Object.hasOwn(after, "__proto__")).toBe(true);
    expect(after).toEqual({ ...old, mcpServers: { ...old["mcpServers"], reqseq: EXPECTED } });
    if (posix) {
      expect((await stat(place.file)).mode & 0o777).toBe(0o604);
    }
    expect<unknown>(await changeDesktopFile(place, m.system, undefined)).toMatchObject({
      done: true,
      changed: true,
    });
    const removed = json(await readFile(place.file, "utf8")) as Record<string, Record<string, unknown>>;
    const { reqseq: _gone, ...others } = old["mcpServers"] ?? {};
    expect(removed).toEqual({ ...old, mcpServers: others });
    // Nothing to take out writes nothing; a missing file stays missing.
    expect<unknown>(await changeDesktopFile(place, m.system, undefined)).toEqual({
      done: true,
      changed: false,
    });
    const missing = { ...place, file: path.join(place.folder ?? "", "none.json") };
    expect<unknown>(await changeDesktopFile(missing, m.system, undefined)).toEqual({
      done: true,
      changed: false,
    });
    await writeFile(missing.file, " ");
    expect<unknown>(await changeDesktopFile(missing, m.system, undefined)).toEqual({
      done: true,
      changed: false,
    });
  });

  it("[SR-265/AK-gwww] adds mcpServers when the file has none, and refuses a read-only file", async () => {
    const { place, m } = await setup('{"a": 1}', 0o444);
    if (posix) {
      expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toEqual({
        done: false,
        reason: `The file ${place.file} is read-only`,
      });
    }
    await chmod(place.file, 0o644);
    expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toMatchObject({
      done: true,
      changed: true,
    });
    expect(json(await readFile(place.file, "utf8"))).toEqual({ a: 1, mcpServers: { reqseq: EXPECTED } });
  });

  it("[SR-265/AK-gwww] leaves the content of another process that changed the file since the read", async () => {
    const { place, m } = await setup('{"mcpServers": {}}');
    const theirs = '{"mcpServers": {"theirs": {"command": "t"}}}';
    const outcome = await changeDesktopFile(place, m.system, EXPECTED, {
      beforeWrite: () => writeFile(place.file, theirs),
    });
    expect(outcome).toEqual({
      done: false,
      reason: `The file ${place.file}: another process changed the file since ReqSeq read it, so ReqSeq left its content as it is`,
    });
    expect(await readFile(place.file, "utf8")).toBe(theirs);
  });

  it("[SR-265/AK-gwww] keeps the bytes of the file when the write fails", async () => {
    const before = '{"mcpServers": {}}';
    const { place, m } = await setup(before);
    const real = files.writeFileAtomic;
    vi.spyOn(files, "writeFileAtomic").mockImplementation(async (root, name, ...rest) => {
      if (!name.endsWith(BACKUP_SUFFIX)) {
        throw Object.assign(new Error("rename failed"), { code: "EIO" });
      }
      return real(root, name, ...rest);
    });
    expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toEqual({
      done: false,
      reason: `The file ${place.file}: not written (EIO)`,
    });
    expect(await readFile(place.file, "utf8")).toBe(before);
    // A new file that cannot be created is not done either.
    const missing = { ...place, file: path.join(place.folder ?? "", "new.json") };
    expect<unknown>(await changeDesktopFile(missing, m.system, EXPECTED)).toMatchObject({ done: false });
  });

  it("refuses a value nested too deep to be written again, and a backup that does not answer", async () => {
    const deep = `{"a": ${"[".repeat(200_000)}${"]".repeat(200_000)}}`;
    const { place, m } = await setup(deep);
    expect<unknown>(await changeDesktopFile(place, m.system, EXPECTED)).toEqual({
      done: false,
      reason: `The file ${place.file} is nested too deep to be written again`,
    });
    await writeFile(place.file, "{}");
    let calls = 0;
    const slow = {
      ...m.system,
      timeoutMs: 50,
      files: {
        ...m.system.files,
        lstat: (file: string) => {
          calls += 1;
          return calls === 1 ? m.system.files.lstat(file) : new Promise<never>(() => undefined);
        },
      },
    };
    expect<unknown>(await changeDesktopFile(place, slow, EXPECTED)).toMatchObject({
      done: false,
      reason: expect.stringContaining("was not read within 1 s") as unknown,
    });
    const denied = {
      ...m.system,
      files: {
        ...m.system.files,
        lstat: (file: string) =>
          file.endsWith(BACKUP_SUFFIX)
            ? Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" }))
            : m.system.files.lstat(file),
      },
    };
    expect<unknown>(await changeDesktopFile(place, denied, EXPECTED)).toMatchObject({
      reason: expect.stringContaining("cannot be read (EACCES)") as unknown,
    });
    expect(
      await changeDesktopFile({ ...place, file: path.join(m.root, "gone", "x.json") }, m.system, undefined),
    ).toEqual({
      done: true,
      changed: false,
    });
  });
});
