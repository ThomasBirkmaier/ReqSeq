// A new folder written as a whole (ADR-0007): the folder `reqseq-practices` of `workspace.init` (SR-270 AK1, AK4).
// Its files go into a staging folder beside the target, named `<name>.<8 hex digits>.reqseq-tmp` and created with an
// exclusive `mkdir`; only then is the staging folder renamed to the target, so a failure before that leaves nothing at
// the target. The rename never replaces anything:
// - Linux and macOS: an exclusive `mkdir` of the target claims the name (it fails on a folder, file or link there), and
//   the rename replaces only that own empty claim, which a rename onto a folder that is not empty refuses.
// - Windows: the rename alone, which refuses an existing target.
// `discard` removes the own claim (only while it is empty) and the own staging folder, and gives back what is left.
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createFolder } from "./folder.js";
import { retry, TRANSIENT_CODES } from "./retry.js";
import type { FileContent, FileKind } from "./write.js";
import { writeFileAtomic } from "./write.js";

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
      if (platform !== "win32") {
        await fs.mkdir(target);
        claimed = true;
      }
      await retry(() => fs.rename(stagingPath, target), TRANSIENT_CODES);
      published = true;
    },
    discard: async () => {
      if (published) {
        return [];
      }
      const left: string[] = [];
      if (
        claimed &&
        !(await fs.rmdir(target).then(
          () => true,
          () => false,
        ))
      ) {
        left.push(name);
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
