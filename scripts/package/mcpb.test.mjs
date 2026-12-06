import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { bundleProblems, mcpbEntries, mcpbName, zipArchive, zipEntries } from "./mcpb.mjs";

const names = {
  productName: "ReqSeq",
  launcher: "reqseq",
  shellProgram: "reqseq-shell",
  mcpb: "${productName}-${version}-${os}-${arch}.mcpb",
  folder: "${productName}-${version}-${os}-${arch}",
};
const meta = (system) => ({ names, system, version: "1.0.0", description: "D", author: "A" });

describe("zipArchive and zipEntries", () => {
  it("give back each file with its mode, stored when deflating does not make it smaller", () => {
    const entries = [
      { path: "manifest.json", mode: 0o644, data: Buffer.from("{}".repeat(200)) },
      { path: "dist/bin.js", mode: 0o755, data: Buffer.from("x") },
      { path: "ü/empty", mode: 0o644, data: Buffer.alloc(0) },
    ];
    const archive = zipArchive(entries);
    expect(zipEntries(archive)).toEqual(entries);
    // The same files give the same archive (fixed times).
    expect(zipArchive(entries).equals(archive)).toBe(true);
  });

  it("refuse what they cannot hold or read", () => {
    expect(() => zipArchive(Array.from({ length: 0x10000 }, () => ({})))).toThrow(/without zip64/);
    expect(() => zipEntries(Buffer.from("no zip"))).toThrow(/no end of the central directory/);
    const archive = zipArchive([{ path: "a", mode: 0o644, data: Buffer.from("a") }]);
    const crc = Buffer.from(archive);
    crc.writeUInt32LE(0, crc.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 16);
    expect(() => zipEntries(crc)).toThrow(/a does not match its CRC-32/);
    const method = Buffer.from(archive);
    method.writeUInt16LE(12, method.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10);
    expect(() => zipEntries(method)).toThrow(/compression method 12/);
    const broken = Buffer.from(archive);
    broken.writeUInt32LE(0, broken.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])));
    expect(() => zipEntries(broken)).toThrow(/broken central directory/);
    // A link from a Unix archiver; the same bits from another system carry no file type.
    const link = Buffer.from(archive);
    link.writeUInt16LE(0o120777, link.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 40);
    expect(() => zipEntries(link)).toThrow(/a is a link or a special file/);
    link.writeUInt8(0, link.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 5);
    expect(zipEntries(link)).toEqual([{ path: "a", mode: 0o777, data: Buffer.from("a") }]);
  });
});

describe("mcpbEntries", () => {
  const home = { mac: "ReqSeq-1.0.0-mac-arm64/ReqSeq.app/Contents/Resources", win: "ReqSeq-1.0.0-win-x64" };
  const node = { mac: "node", win: "node.exe" };
  const file = (name, text = name, mode = 0o644) => ({ path: name, mode, data: Buffer.from(text) });
  /** The entries of a delivery archive of `system` with the start script `bin`. */
  const archive = (system, bin = "./dist/bin.js") => [
    file(`${home[system]}/`, ""),
    file(`${home[system]}/bin/reqseq`, "launcher", 0o755),
    file(`${home[system]}/runtime/${node[system]}`, "node", 0o700),
    file(`${home[system]}/lib/package.json`, JSON.stringify({ bin: { reqseq: bin } })),
    file(`${home[system]}/lib/dist/bin.js`, "x", 0),
    file(`${home[system]}/LICENSE`),
    file(`${home[system]}/NOTICE`),
    file(`${home[system]}/THIRD_PARTY_NOTICES.txt`),
    file(`${home[system]}/examples/junit/README.md`),
    file(`${home[system]}/LICENSE.other`),
  ];

  it("puts the manifest first and the runtime, lib/ and licence files next to bin/ at the root, the runtime executable", () => {
    const entries = mcpbEntries(archive("mac"), meta("mac"));
    expect(entries.map((e) => [e.path, e.mode])).toEqual([
      ["manifest.json", 0o644],
      ["runtime/node", 0o755],
      ["lib/package.json", 0o644],
      ["lib/dist/bin.js", 0o644],
      ["LICENSE", 0o644],
      ["NOTICE", 0o644],
      ["THIRD_PARTY_NOTICES.txt", 0o644],
    ]);
    const manifest = JSON.parse(entries[0].data.toString());
    expect(manifest.server).toEqual({
      type: "binary",
      entry_point: "runtime/node",
      mcp_config: {
        command: "${__dirname}/runtime/node",
        args: ["${__dirname}/lib/dist/bin.js", "mcp", "--recent"],
      },
    });
    expect(manifest.compatibility).toEqual({ platforms: ["darwin"] });
    const win = JSON.parse(mcpbEntries(archive("win"), meta("win"))[0].data.toString());
    expect(win.server.entry_point).toBe("runtime/node.exe");
    expect(win.server.mcp_config.command).toBe("${__dirname}/runtime/node");
    expect(win.compatibility).toEqual({ platforms: ["win32"] });
    expect(mcpbName(names, "mac", "1.0.0")).toBe("ReqSeq-1.0.0-mac-arm64.mcpb");
    expect(mcpbName(names, "win", "1.0.0")).toBe("ReqSeq-1.0.0-win-x64.mcpb");
  });

  it("refuses unsafe paths, a missing runtime or licence file and a missing start script", () => {
    for (const unsafe of ["", "/etc/x", "a/../../x", "C:/x", "a\\b"]) {
      expect(() => mcpbEntries([...archive("win"), file(unsafe)], meta("win"))).toThrow(/unsafe paths/);
    }
    expect(() =>
      mcpbEntries(
        archive("win").filter((e) => !/node\.exe$|NOTICE$/.test(e.path)),
        meta("win"),
      ),
    ).toThrow("archive: no runtime/node.exe, NOTICE in ReqSeq-1.0.0-win-x64/");
    // The macOS layout is not the Windows one.
    expect(() => mcpbEntries(archive("win"), meta("mac"))).toThrow(/no runtime\/node, LICENSE/);
    expect(() => mcpbEntries(archive("mac", "dist/none.js"), meta("mac"))).toThrow(
      /no start script lib\/dist\/none.js/,
    );
    expect(() =>
      mcpbEntries(
        archive("mac").filter((e) => !e.path.endsWith("package.json")),
        meta("mac"),
      ),
    ).toThrow(/no start script bin.reqseq of lib\/package.json/);
    const noBin = archive("mac").map((e) =>
      e.path.endsWith("package.json") ? { ...e, data: Buffer.from("{}") } : e,
    );
    expect(() => mcpbEntries(noBin, meta("mac"))).toThrow(/no start script bin.reqseq/);
  });
});

describe("bundleProblems", () => {
  it("names each file missing, with other content or mode, or not in the archive", () => {
    const a = { path: "a", mode: 0o644, data: Buffer.from("a") };
    const b = { path: "b", mode: 0o644, data: Buffer.from("b") };
    const c = { path: "c", mode: 0o755, data: Buffer.from("c") };
    expect(bundleProblems([a, b, c], [a, b, c])).toEqual([]);
    expect(
      bundleProblems(
        [a, b, c],
        [
          { ...b, data: Buffer.from("x") },
          { ...c, mode: 0o644 },
          { path: "d", mode: 0o644, data: Buffer.from("d") },
        ],
      ),
    ).toEqual(["a: missing", "b: other content", "c: mode 644, not 755", "d: not in the archive"]);
  });
});
