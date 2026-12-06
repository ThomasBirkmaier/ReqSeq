// Takes the practices that `workspace.init` writes on request (SR-270) from a checkout of the practices shelf into
// packages/core/src/commands/workspace/init/practices-shipped.json: the metamodel and the six packages for requirements
// work, read as Git blobs at a tag, so neither local changes nor the line endings of the checkout reach them. The file
// holds each file's text as a JSON string, so it keeps its bytes under any line-ending setting and passes the format
// check without an ignore entry. The build reads only that file and fetches nothing (SR-078).
//
//   node scripts/practices/import.mjs <shelf checkout> <tag>           write the file
//   node scripts/practices/import.mjs <shelf checkout> <tag> --check   fail when the file differs from the tag
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as prettier from "prettier";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Where the shipped practices lie in core. */
export const SHIPPED_FILE = "packages/core/src/commands/workspace/init/practices-shipped.json";

/** The packages of the shelf that are shipped (SR-270 AK1); core takes them from the paths of the file. */
export const SHIPPED_PACKAGES = [
  "moments",
  "requirement-writing",
  "requirements-traceability",
  "requirement-changes",
  "reqseq-requirement-writing",
  "reqseq-requirements-traceability",
];

/** A metamodel file, or an element file `packages/<name>/<type folder>/<ID>.md` (SR-270 AK1: exactly these). */
const SHIPPED_PATH = /^(?:metamodel\/[^/]+\.yaml|packages\/[a-z0-9-]+\/[a-z0-9-]+\/[A-Z]+-[0-9a-f]{12}\.md)$/;

/**
 * The content of the shipped file from the blobs of the tag (`path` → bytes): every path under `metamodel/` and
 * `packages/<name>/` of the shipped packages, each a metamodel or element file of UTF-8 text that gives back its exact bytes and has no CR.
 * Throws naming each path that is refused, and when a package or the metamodel has no file.
 */
export const shippedData = (blobs, tag, commit) => {
  const problems = [];
  const files = {};
  for (const [file, bytes] of [...blobs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const text = Buffer.from(bytes).toString("utf8");
    if (!SHIPPED_PATH.test(file)) {
      problems.push(`${file} is neither a metamodel file nor an element file`);
    } else if (!Buffer.from(text, "utf8").equals(Buffer.from(bytes))) {
      problems.push(`${file} is no UTF-8 text`);
    } else if (text.includes("\r")) {
      problems.push(`${file} holds a carriage return`);
    } else {
      files[file] = text;
    }
  }
  for (const folder of ["metamodel", ...SHIPPED_PACKAGES.map((name) => `packages/${name}`)]) {
    if (![...blobs.keys()].some((file) => file.startsWith(`${folder}/`))) {
      problems.push(`${folder}/ holds no file at ${tag}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`not taken: ${problems.join("; ")}`);
  }
  return {
    description: `Taken by scripts/practices/import.mjs from the practices shelf at tag ${tag} (commit ${commit}). Do not edit.`,
    files,
  };
};

/** The blobs of the shipped paths at `tag` of the checkout `shelf`. */
const blobsAt = (shelf, tag) => {
  const git = (args) => execFileSync("git", ["-C", shelf, ...args], { maxBuffer: 64 * 1024 * 1024 });
  const listed = git([
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    tag,
    "--",
    "metamodel",
    ...SHIPPED_PACKAGES.map((n) => `packages/${n}`),
  ])
    .toString("utf8")
    .split("\0")
    .filter((file) => file !== "");
  return {
    commit: git(["rev-parse", `${tag}^{commit}`])
      .toString("utf8")
      .trim(),
    blobs: new Map(listed.map((file) => [file, git(["cat-file", "blob", `${tag}:${file}`])])),
  };
};

/** The shipped file as the format check wants it. */
export const shippedText = async (data) =>
  prettier.format(JSON.stringify(data, null, 2), {
    ...(await prettier.resolveConfig(path.join(root, SHIPPED_FILE))),
    parser: "json",
  });

const main = async () => {
  const [shelf, tag] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  if (shelf === undefined || tag === undefined) {
    console.error("usage: node scripts/practices/import.mjs <shelf checkout> <tag> [--check]");
    process.exit(2);
  }
  const { commit, blobs } = blobsAt(shelf, tag);
  const text = await shippedText(shippedData(blobs, tag, commit));
  const target = path.join(root, SHIPPED_FILE);
  if (process.argv.includes("--check")) {
    const same = fs.existsSync(target) && fs.readFileSync(target, "utf8") === text;
    console.log(same ? `${SHIPPED_FILE} matches ${tag}` : `${SHIPPED_FILE} differs from ${tag}`);
    process.exit(same ? 0 : 1);
  }
  fs.writeFileSync(target, text);
  console.log(`wrote ${SHIPPED_FILE} with ${String(blobs.size)} files of ${tag}`);
};

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
