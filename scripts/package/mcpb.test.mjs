import { Buffer } from "node:buffer";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { bundleProblems, mcpbEntries, mcpbName, tarEntries, zipArchive, zipEntries } from "./mcpb.mjs";

const names = { productName: "ReqSeq", launcher: "reqseq", mcpb: "${productName}-${version}.mcpb" };
const meta = { names, version: "1.0.0", description: "D", author: "A", node: ">=22.12" };

/** One tar header block of `name` with `size`, `type` and `mode`, its checksum left out (the reader ignores it). */
const header = (name, { size = 0, type = "0", mode = "0000644", prefix = "" } = {}) => {
  const block = Buffer.alloc(512);
  block.write(name, 0, 100, "utf8");
  block.write(`${mode}\0`, 100, 8, "ascii");
  block.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  block.write(type, 156, 1, "ascii");
  block.write("ustar\0", 257, 6, "ascii");
  block.write(prefix, 345, 155, "utf8");
  return block;
};
const padded = (data) => Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
const tgz = (...blocks) => zlib.gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
const file = (name, text, options = {}) => [
  header(name, { size: Buffer.byteLength(text), ...options }),
  padded(Buffer.from(text)),
];
const pax = (record) => {
  // The length counts its own digits.
  let length = record.length + 2;
  while (`${String(length)} ${record}\n`.length !== length) {
    length += 1;
  }
  const text = Buffer.from(`${String(length)} ${record}\n`);
  return [header("PaxHeader", { size: text.length, type: "x" }), padded(text)];
};

describe("tarEntries", () => {
  it("reads files with their mode, a ustar prefix and a pax path, and leaves folders out", () => {
    const entries = tarEntries(
      tgz(
        header("package/", { type: "5" }),
        ...file("package/a.js", "a", { mode: "0000755" }),
        ...file("b.js", "b", { prefix: "package/dist" }),
        ...pax("mtime=1"),
        ...pax("path=package/long/name.js"),
        ...file("package/long/na", "c"),
        header("PaxGlobal", { type: "g" }),
      ),
    );
    expect(entries.map(({ path, mode, data }) => [path, mode, data.toString()])).toEqual([
      ["package/a.js", 0o755, "a"],
      ["package/dist/b.js", 0o644, "b"],
      ["package/long/name.js", 0o644, "c"],
    ]);
  });

  it("refuses a link and a pax header it cannot read", () => {
    expect(() => tarEntries(tgz(header("package/l", { type: "2" })))).toThrow(/type 2, not a file/);
    const broken = Buffer.from("x path=y\n");
    expect(() => tarEntries(tgz(header("P", { size: broken.length, type: "x" }), padded(broken)))).toThrow(
      /pax header/,
    );
  });
});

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
  });
});

describe("mcpbEntries", () => {
  const pkg = (bin) => ({
    path: "package/package.json",
    mode: 0o644,
    data: Buffer.from(JSON.stringify({ bin })),
  });
  const binJs = { path: "package/dist/bin.js", mode: 0o755, data: Buffer.from("x") };

  it("puts the manifest first and the files at the root, the start script from the bin of the launcher", () => {
    const entries = mcpbEntries([pkg({ reqseq: "./dist/bin.js" }), binJs], meta);
    expect(entries.map((e) => e.path)).toEqual(["manifest.json", "package.json", "dist/bin.js"]);
    expect(JSON.parse(entries[0].data.toString()).server.entry_point).toBe("dist/bin.js");
    expect(mcpbName(names, "1.0.0")).toBe("ReqSeq-1.0.0.mcpb");
  });

  it("refuses files outside package/, a manifest.json of its own and a missing start script", () => {
    expect(() => mcpbEntries([{ ...binJs, path: "other/x" }], meta)).toThrow(/outside package\/: other\/x/);
    for (const unsafe of [
      "package/",
      "package//etc/x",
      "package/a/../../x",
      "package/C:/x",
      "package/a\\b",
    ]) {
      expect(() =>
        mcpbEntries([pkg({ reqseq: "dist/bin.js" }), binJs, { ...binJs, path: unsafe }], meta),
      ).toThrow(/unsafe paths/);
    }
    expect(() =>
      mcpbEntries([pkg({ reqseq: "dist/bin.js" }), binJs, { ...binJs, path: "package/manifest.json" }], meta),
    ).toThrow(/holds a manifest.json/);
    expect(() => mcpbEntries([pkg({ reqseq: "dist/none.js" }), binJs], meta)).toThrow(
      /no start script dist\/none.js/,
    );
    expect(() => mcpbEntries([pkg({}), binJs], meta)).toThrow(/no start script bin.reqseq/);
    expect(() => mcpbEntries([binJs], meta)).toThrow(/no start script bin.reqseq/);
  });
});

describe("bundleProblems", () => {
  it("names each file missing, with other content or not in the CLI tarball", () => {
    const a = { path: "a", data: Buffer.from("a") };
    const b = { path: "b", data: Buffer.from("b") };
    expect(bundleProblems([a, b], [a, b])).toEqual([]);
    expect(
      bundleProblems(
        [a, b],
        [
          { path: "b", data: Buffer.from("x") },
          { path: "c", data: Buffer.from("c") },
        ],
      ),
    ).toEqual(["a: missing", "b: other content", "c: not in the CLI tarball"]);
  });
});
