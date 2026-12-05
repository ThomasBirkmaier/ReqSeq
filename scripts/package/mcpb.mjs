// The MCP bundle for Claude Desktop (SR-269, #2848): `<product>-<version>.mcpb`, a zip archive with the files of the
// CLI tarball at its root and `manifest.json` (MCP bundle manifest 0.3, toolchain/packaging/mcpb/). Pure functions,
// tested in mcpb.test.mjs; `stage.mjs --mcpb` runs them on the CLI tarball. The archives are read and written here,
// with node:zlib only, so that the same code runs on every system and in the unit tests.
import { Buffer } from "node:buffer";
import path from "node:path";
import zlib from "node:zlib";

/** The systems Claude Desktop installs MCP bundles on (SR-269 AK1). */
export const MCPB_PLATFORMS = ["darwin", "win32"];

/** The file name of the bundle, from the pattern `mcpb` of names.json. */
export const mcpbName = (names, version) =>
  names.mcpb.replaceAll("${productName}", names.productName).replaceAll("${version}", version);

/**
 * The manifest of the bundle (SR-269 AK1): Node starts `entry`, the start script of the command line inside the
 * bundle, with `mcp --recent`, so the server takes the workspace last opened (SR-266 AK2); no `env`,
 * `platform_overrides` or `user_config`.
 */
export function mcpbManifest({ names, version, description, author, node, entry }) {
  return {
    manifest_version: "0.3",
    name: names.launcher,
    display_name: names.productName,
    version,
    description,
    author: { name: author },
    server: {
      type: "node",
      entry_point: entry,
      mcp_config: { command: "node", args: [`\${__dirname}/${entry}`, "mcp", "--recent"] },
    },
    compatibility: { platforms: MCPB_PLATFORMS, runtimes: { node } },
  };
}

/** The text of a NUL-terminated field of a tar header. */
const tarField = (header, start, length) => {
  const raw = header.subarray(start, start + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? length : end).toString("utf8");
};

/** The `path` record of a pax extended header (`<length> path=<value>\n`), if it has one. */
function paxPath(data) {
  let position = 0;
  while (position < data.length) {
    const space = data.indexOf(0x20, position);
    const length = Number(data.subarray(position, space).toString("ascii"));
    if (space === -1 || !Number.isInteger(length) || length <= 0) {
      throw new Error("tar: a pax header that cannot be read");
    }
    const record = data.subarray(space + 1, position + length - 1).toString("utf8");
    const equals = record.indexOf("=");
    if (record.slice(0, equals) === "path") {
      return record.slice(equals + 1);
    }
    position += length;
  }
  return undefined;
}

/**
 * The files of a gzipped tar archive, as npm pack writes it: `{ path, mode, data }` each, in archive order. Folders
 * are left out; any other entry (a link, a device) throws, because the bundle holds plain files only.
 */
export function tarEntries(archive) {
  const tar = zlib.gunzipSync(archive);
  const entries = [];
  let offset = 0;
  let longPath;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      break;
    }
    const size = Number.parseInt(tarField(header, 124, 12).trim() || "0", 8);
    const type = tarField(header, 156, 1) || "0";
    const data = tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      longPath = paxPath(data) ?? longPath;
      continue;
    }
    if (type === "g") {
      continue;
    }
    const name = tarField(header, 0, 100);
    const prefix = tarField(header, 257, 5) === "ustar" ? tarField(header, 345, 155) : "";
    const file = longPath ?? (prefix === "" ? name : `${prefix}/${name}`);
    longPath = undefined;
    if (type === "5") {
      continue;
    }
    if (type !== "0") {
      throw new Error(`tar: ${file} is an entry of type ${type}, not a file`);
    }
    entries.push({
      path: file,
      mode: Number.parseInt(tarField(header, 100, 8).trim() || "0", 8) & 0o777,
      data: Buffer.from(data),
    });
  }
  return entries;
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

/** The files of a zip archive without zip64: `{ path, mode, data }` each, checked against their CRC-32. */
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
    const mode = (archive.readUInt32LE(position + 38) >>> 16) & 0o777;
    const local = archive.readUInt32LE(position + 42);
    const name = archive.subarray(position + 46, position + 46 + nameLength).toString("utf8");
    position += 46 + nameLength + extraLength + commentLength;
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

/** The folder npm pack puts every file of a package under. */
const PACKAGE = "package/";

/**
 * The entries of the bundle (SR-269 AK1, AK3): `manifest.json` (`mcpbManifest`) and every file of the CLI tarball
 * (`tarEntries`), moved from `package/` to the root. The start script is the `bin` of the launcher's name in the
 * tarball's package.json. Throws when a file lies outside `package/`, a path is empty, absolute or holds `\` or a
 * `..` segment, the tarball has a `manifest.json` of its own,
 * or the start script is missing.
 */
export function mcpbEntries(tarball, { names, version, description, author, node }) {
  const outside = tarball.filter((entry) => !entry.path.startsWith(PACKAGE));
  if (outside.length > 0) {
    throw new Error(`CLI tarball: files outside ${PACKAGE}: ${outside.map((e) => e.path).join(", ")}`);
  }
  const files = tarball.map((entry) => ({ ...entry, path: entry.path.slice(PACKAGE.length) }));
  // A path that would land outside the bundle's folder, or none at all, when Claude Desktop unpacks it.
  const unsafe = files.filter(
    ({ path: file }) =>
      file === "" ||
      file.startsWith("/") ||
      /^[A-Za-z]:/.test(file) ||
      file.includes("\\") ||
      file.split("/").includes(".."),
  );
  if (unsafe.length > 0) {
    throw new Error(`CLI tarball: unsafe paths: ${unsafe.map((e) => JSON.stringify(e.path)).join(", ")}`);
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  if (byPath.has("manifest.json")) {
    throw new Error("CLI tarball: it holds a manifest.json, which is the bundle's own");
  }
  const pkg = byPath.get("package.json");
  const bin = pkg === undefined ? undefined : JSON.parse(pkg.data.toString("utf8")).bin?.[names.launcher];
  const entry = bin === undefined ? undefined : path.posix.normalize(bin);
  if (entry === undefined || !byPath.has(entry)) {
    throw new Error(`CLI tarball: no start script ${String(entry ?? `bin.${names.launcher}`)}`);
  }
  const manifest = mcpbManifest({ names, version, description, author, node, entry });
  return [
    { path: "manifest.json", mode: 0o644, data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) },
    ...files,
  ];
}

/**
 * Where the files of a written bundle (`bundle`, `zipEntries`) differ from what it should hold (`expected`,
 * `mcpbEntries`): a file missing, one too many or one with other content. Empty: they are the same.
 */
export function bundleProblems(expected, bundle) {
  const written = new Map(bundle.map((entry) => [entry.path, entry.data]));
  const problems = [];
  for (const { path: file, data } of expected) {
    const found = written.get(file);
    if (found === undefined) {
      problems.push(`${file}: missing`);
    } else if (!found.equals(data)) {
      problems.push(`${file}: other content`);
    }
    written.delete(file);
  }
  problems.push(...[...written.keys()].map((file) => `${file}: not in the CLI tarball`));
  return problems;
}
