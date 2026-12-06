// The MCP bundles for Claude Desktop (SR-269, #2859): `<product>-<version>-<os>-<arch>.mcpb` for macOS and Windows,
// each a zip archive with `manifest.json` (MCP bundle manifest 0.3, toolchain/packaging/mcpb/) and, from the delivery
// archive of the same system, the files next to `bin/`: the Node runtime, the command line, the licence and the
// notices. Pure functions, tested in mcpb.test.mjs; `stage.mjs --mcpb` runs them on the archives. The archives are
// read and written here, with node:zlib only, so that the same code runs on every system and in the unit tests.
import { Buffer } from "node:buffer";
import path from "node:path";
import zlib from "node:zlib";
import { DELIVERY_SYSTEMS, deliveryFolderName, shellLayout } from "./lib.mjs";

/** The delivery systems with a bundle and the platform Claude Desktop names each by (SR-269 AK1; no Linux). */
export const MCPB_SYSTEMS = { mac: "darwin", win: "win32" };

/** The folders and files of the archive's folder of `bin/` that the bundle holds (SR-269 AK3). */
export const MCPB_FOLDERS = ["runtime", "lib"];
export const MCPB_FILES = ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.txt"];

/** The file name of the bundle of `system`, from the pattern `mcpb` of names.json. */
export const mcpbName = (names, system, version) =>
  names.mcpb
    .replaceAll("${productName}", names.productName)
    .replaceAll("${version}", version)
    .replaceAll("${os}", system)
    .replaceAll("${arch}", DELIVERY_SYSTEMS[system].arch);

/**
 * The manifest of the bundle of `system` (SR-269 AK1), type `binary`: the bundle's own Node, `runtime/node`, starts
 * `entry`, the start script of the command line inside the bundle, with `mcp --recent`, so the server takes the
 * workspace last opened (SR-266 AK2). The command has no `.exe` on Windows either: Claude Desktop appends it to the
 * command of a `binary` bundle there, and Windows finds `node.exe` without it. No `compatibility.runtimes`, `env`,
 * `platform_overrides` or `user_config`.
 */
export function mcpbManifest({ names, system, version, description, author, entry }) {
  return {
    manifest_version: "0.3",
    name: names.launcher,
    display_name: names.productName,
    version,
    description,
    author: { name: author },
    server: {
      type: "binary",
      entry_point: `runtime/${DELIVERY_SYSTEMS[system].node}`,
      mcp_config: {
        command: "${__dirname}/runtime/node",
        args: [`\${__dirname}/${entry}`, "mcp", "--recent"],
      },
    },
    compatibility: { platforms: [MCPB_SYSTEMS[system]] },
  };
}

/** The fixed time of every zip entry, 1980-01-01 00:00 in MS-DOS form: the same files give the same archive. */
const DOS_DATE = (1 << 5) | 1;
/** Bit 11 of the flags: the names are UTF-8. */
const UTF8 = 0x0800;

/**
 * A zip archive of `entries` (`{ path, mode, data }`, `/` between folders): each file deflated, or stored when that
 * is not smaller, with its Unix mode; no folder entries, no zip64. Throws when the archive would need zip64.
 */
export function zipArchive(entries) {
  if (entries.length > 0xffff) {
    throw new Error(`zip: ${String(entries.length)} files, more than a zip without zip64 holds`);
  }
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { path: name, mode, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    // Made by Unix (3), so the external attributes carry the mode.
    head.writeUInt16LE((3 << 8) | 20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(UTF8, 8);
    head.writeUInt16LE(stored ? 0 : 8, 10);
    head.writeUInt16LE(0, 12);
    head.writeUInt16LE(DOS_DATE, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(body.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(nameBytes.length, 28);
    head.writeUInt32LE(((0o100000 | (mode & 0o777)) << 16) >>> 0, 38);
    head.writeUInt32LE(offset, 42);
    parts.push(local, nameBytes, body);
    central.push(head, nameBytes);
    offset += local.length + nameBytes.length + body.length;
    if (offset > 0xffffffff) {
      throw new Error("zip: more than 4 GiB, more than a zip without zip64 holds");
    }
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/**
 * The entries of a zip archive without zip64: `{ path, mode, data }` each, checked against their CRC-32; a folder's
 * path ends with `/`. Throws on an entry that a Unix archiver marks as a link or another special file.
 */
export function zipEntries(archive) {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end === -1) {
    throw new Error("zip: no end of the central directory");
  }
  const count = archive.readUInt16LE(end + 10);
  let position = archive.readUInt32LE(end + 16);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    if (archive.readUInt32LE(position) !== 0x02014b50) {
      throw new Error("zip: a broken central directory");
    }
    const method = archive.readUInt16LE(position + 10);
    const crc = archive.readUInt32LE(position + 16);
    const size = archive.readUInt32LE(position + 20);
    const nameLength = archive.readUInt16LE(position + 28);
    const extraLength = archive.readUInt16LE(position + 30);
    const commentLength = archive.readUInt16LE(position + 32);
    const unix = archive.readUInt8(position + 5) === 3;
    const attributes = archive.readUInt32LE(position + 38) >>> 16;
    const mode = attributes & 0o777;
    const local = archive.readUInt32LE(position + 42);
    const name = archive.subarray(position + 46, position + 46 + nameLength).toString("utf8");
    position += 46 + nameLength + extraLength + commentLength;
    if (unix && ![0, 0o040000, 0o100000].includes(attributes & 0o170000)) {
      throw new Error(`zip: ${name} is a link or a special file, not a file or folder`);
    }
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const body = archive.subarray(start, start + size);
    if (method !== 0 && method !== 8) {
      throw new Error(`zip: ${name} uses compression method ${String(method)}`);
    }
    const data = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
    if (zlib.crc32(data) !== crc) {
      throw new Error(`zip: ${name} does not match its CRC-32`);
    }
    entries.push({ path: name, mode, data });
  }
  return entries;
}

/** A path that would land outside the bundle's folder, or none at all, when Claude Desktop unpacks it. */
const unsafePath = (file) =>
  file === "" ||
  file.startsWith("/") ||
  /^[A-Za-z]:/.test(file) ||
  file.includes("\\") ||
  file.split("/").includes("..");

/**
 * The entries of the bundle of `system` (SR-269 AK1, AK3) from the entries of the delivery archive of that system
 * (`zipEntries`): `manifest.json` (`mcpbManifest`) and the files of `MCPB_FOLDERS` and `MCPB_FILES` in the archive's
 * folder of `bin/` (`shellLayout`; `<product>.app/Contents/Resources` on macOS), at the bundle's root with their
 * content and mode (644 where the archive gives none); the runtime with mode 755, so that Claude Desktop can start it on macOS. The start script is
 * `lib/` and the `bin` of the launcher's name in `lib/package.json`. Throws when a path is unsafe, the runtime, a
 * licence file or the start script is missing.
 */
export function mcpbEntries(archive, { names, system, version, description, author }) {
  const unsafe = archive.filter(({ path: file }) => unsafePath(file));
  if (unsafe.length > 0) {
    throw new Error(`archive: unsafe paths: ${unsafe.map((e) => JSON.stringify(e.path)).join(", ")}`);
  }
  const home = [deliveryFolderName(names, system, version), ...shellLayout(names, system).root.split(/[\\/]/)]
    .filter((part) => part !== "")
    .join("/");
  const runtime = `runtime/${DELIVERY_SYSTEMS[system].node}`;
  const files = archive
    .filter((entry) => entry.path.startsWith(`${home}/`) && !entry.path.endsWith("/"))
    .map((entry) => ({ ...entry, path: entry.path.slice(home.length + 1) }))
    .filter(({ path: file }) => MCPB_FILES.includes(file) || MCPB_FOLDERS.includes(file.split("/")[0] ?? ""))
    .map((entry) => ({ ...entry, mode: entry.path === runtime ? 0o755 : entry.mode || 0o644 }));
  const byPath = new Map(files.map((file) => [file.path, file]));
  const missing = [runtime, ...MCPB_FILES].filter((file) => !byPath.has(file));
  if (missing.length > 0) {
    throw new Error(`archive: no ${missing.join(", ")} in ${home}/`);
  }
  const pkg = byPath.get("lib/package.json");
  const bin = pkg === undefined ? undefined : JSON.parse(pkg.data.toString("utf8")).bin?.[names.launcher];
  const entry = bin === undefined ? undefined : path.posix.join("lib", bin);
  if (entry === undefined || !byPath.has(entry)) {
    throw new Error(
      `archive: no start script ${String(entry ?? `bin.${names.launcher} of lib/package.json`)}`,
    );
  }
  const manifest = mcpbManifest({ names, system, version, description, author, entry });
  return [
    { path: "manifest.json", mode: 0o644, data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) },
    ...files,
  ];
}

/**
 * Where the files of a written bundle (`bundle`, `zipEntries`) differ from what it should hold (`expected`,
 * `mcpbEntries`): a file missing, one too many, or one with other content or another mode. Empty: they are the same.
 */
export function bundleProblems(expected, bundle) {
  const written = new Map(bundle.map((entry) => [entry.path, entry]));
  const problems = [];
  for (const { path: file, mode, data } of expected) {
    const found = written.get(file);
    if (found === undefined) {
      problems.push(`${file}: missing`);
    } else if (!found.data.equals(data)) {
      problems.push(`${file}: other content`);
    } else if (found.mode !== mode) {
      problems.push(`${file}: mode ${found.mode.toString(8)}, not ${mode.toString(8)}`);
    }
    written.delete(file);
  }
  problems.push(...[...written.keys()].map((file) => `${file}: not in the archive`));
  return problems;
}
