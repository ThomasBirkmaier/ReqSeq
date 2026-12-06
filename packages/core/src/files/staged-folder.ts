// A new folder written as a whole (ADR-0007): the folder `reqseq-practices` of `workspace.init` (SR-270 AK1, AK4).
// Its files go into a staging folder beside the target, named `<name>.<8 hex digits>.reqseq-tmp` and created with an
// exclusive `mkdir`; only then is the staging folder renamed to the target, so a failure before that leaves nothing at
// the target. The rename never replaces anything:
// - Linux and macOS: an exclusive `mkdir` of the target claims the name (it fails on a folder, file or link there), and
//   the rename replaces only that own empty claim, which a rename onto a folder that is not empty refuses.
// - Windows: a look at the target, then the rename. The rename refuses a folder that is not empty, a file and a link
//   to a folder, but newer Windows versions rename onto an empty folder or a dangling link, so the look refuses
//   anything there first; something another process makes between the look and the rename can still be replaced
//   when it is an empty folder or a link (never a file or a folder with content, nor what a link points to).
// Before the rename, the staging folder must still be the folder its `mkdir` made (same device and inode), so a link
// swapped in for it is never renamed into place or removed. `discard` removes the own claim (only while it is empty)
// and the own staging folder, and gives back what of them is left; a claim another process filled is not named.
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { CommandError } from "../catalog.js";
import { createFolder } from "./folder.js";
import { errorCode } from "./paths.js";
import { retry, TRANSIENT_CODES } from "./retry.js";
import type { FileContent, FileKind } from "./write.js";
import { writeFileAtomic } from "./write.js";

/** What `rmdir` of the claim says when another process put something into it or in its place. */
const OTHERS: readonly (string | undefined)[] = ["ENOTEMPTY", "ENOTDIR", "EEXIST"];

/** A staging folder for a new folder `name` in `parent`. */
export interface StagedFolder {
  /** The name of the staging folder in `parent`. */
  readonly staging: string;
  /** Writes a new file below the staging folder, with the folders above it; returns its path (`/` separators). */
  readonly write: (relativePath: string, content: FileContent, kind: FileKind) => Promise<string>;
  /** Renames the staging folder to the target without replacing anything there; rejects with the error otherwise. */
  readonly publish: () => Promise<void>;
  /** Removes the own claim and staging folder after a failure; the names in `parent` still there. */
  readonly discard: () => Promise<readonly string[]>;
}

/**
 * Creates the staging folder for the new folder `name` in the existing folder `parent`; rejects with the error of the
 * file system when it cannot. `platform` picks the way of `publish` (tests pass the other one).
 */
export const openStagedFolder = async (
  parent: string,
  name: string,
  platform: NodeJS.Platform = process.platform,
): Promise<StagedFolder> => {
  const staging = `${name}.${randomBytes(4).toString("hex")}.reqseq-tmp`;
  const stagingPath = path.join(parent, staging);
  const target = path.join(parent, name);
  await fs.mkdir(stagingPath);
  // The folder this call made: a folder, link or file swapped in for it later is not renamed or removed.
  const made = await fs.lstat(stagingPath, { bigint: true });
  const unchanged = async (): Promise<boolean> =>
    fs.lstat(stagingPath, { bigint: true }).then(
      (now) => now.isDirectory() && now.dev === made.dev && now.ino === made.ino,
      () => false,
    );
  let claimed = false;
  let published = false;
  return {
    staging,
    write: async (relativePath, content, kind) => {
      const folder = path.posix.dirname(relativePath);
      if (folder !== ".") {
        await createFolder(stagingPath, folder);
      }
      return (await writeFileAtomic(stagingPath, relativePath, content, null, { kind })).path;
    },
    publish: async () => {
      if (!(await unchanged())) {
        throw new CommandError(
          "file.changed-on-disk",
          `Not written: ${staging} was replaced by another process while ReqSeq wrote into it`,
        );
      }
      if (platform !== "win32") {
        await fs.mkdir(target);
        claimed = true;
      } else if (
        await fs.lstat(target).then(
          () => true,
          () => false,
        )
      ) {
        throw Object.assign(new Error(`EEXIST: ${name} is there`), { code: "EEXIST" });
      }
      await retry(() => fs.rename(stagingPath, target), TRANSIENT_CODES);
      published = true;
    },
    discard: async () => {
      if (published) {
        return [];
      }
      const left: string[] = [];
      // A claim that another process filled or replaced is not ReqSeq's to name (ENOTEMPTY, ENOTDIR).
      const kept = claimed ? await fs.rmdir(target).then(() => undefined, errorCode) : undefined;
      if (kept !== undefined && !OTHERS.includes(kept)) {
        left.push(name);
      }
      if (!(await unchanged())) {
        return left;
      }
      const removed = await retry(
        () => fs.rm(stagingPath, { recursive: true, force: true }),
        TRANSIENT_CODES,
      ).then(
        () => true,
        () => false,
      );
      if (!removed) {
        left.push(staging);
      }
      return left;
    },
  };
};
