// What the tests expect: catalog commands run in this process, on the files as they are at that moment. The UI
// server under test has a `Workspace` of its own and never answers here.
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import type { CommandTypes, WorkspaceState } from "@reqseq/core";
import { Workspace, invoke, workspaceLayoutState } from "@reqseq/core";

export type Run = <K extends keyof CommandTypes>(
  command: K,
  input?: Partial<CommandTypes[K]["input"]>,
) => Promise<CommandTypes[K]["output"]>;

/** A file that changed less than this ago may change again within the same tick of the clock, unseen by a stamp. */
const SETTLED_MS = 20;

/**
 * The inode, size and change time of each of `folders` and of everything below them; undefined while something there
 * has just changed or goes away. The system sets the change time on every write and no program can set it back, so
 * equal stamps say that no file changed in between.
 */
function stampOf(folders: readonly string[]): string | undefined {
  const lines: string[] = [];
  const settled = BigInt(Date.now() - SETTLED_MS) * 1_000_000n;
  const look = (file: string): boolean => {
    const stats = lstatSync(file, { bigint: true });
    lines.push(`${file} ${String(stats.ino)} ${String(stats.size)} ${String(stats.ctimeNs)}`);
    return (
      stats.ctimeNs < settled &&
      (!stats.isDirectory() || readdirSync(file).every((name) => look(path.join(file, name))))
    );
  };
  try {
    return folders.every(look) ? lines.join("\n") : undefined;
  } catch {
    return undefined;
  }
}

/** The folder below the system's temporary folder that holds `root`: all of the fixture `root` lies in. */
function fixtureOf(root: string): string | undefined {
  for (const folder of [os.tmpdir(), realpathSync(os.tmpdir())]) {
    const relative = path.relative(folder, root);
    const [top = ""] = relative.split(path.sep);
    if (top !== "" && top !== ".." && !path.isAbsolute(relative)) {
      return path.join(folder, top);
    }
  }
  return undefined;
}

/** What was read from the evidence folders, and their stamp before that. */
interface EvidenceRead {
  readonly stamp: string;
  readonly value: Promise<unknown>;
}

/**
 * A fresh workspace, except that it takes what an earlier one read from the evidence folders while no file there
 * changed: the 17 MB of test results in the specification take longer to read than all the rest of it.
 */
class TestWorkspace extends Workspace {
  readonly #kept: { evidence?: EvidenceRead };

  constructor(root: string, kept: { evidence?: EvidenceRead }) {
    super(root);
    this.#kept = kept;
  }

  /** Core asks for each part of what it read by its key; this is the one of the evidence folders. */
  override get<T>(key: WorkspaceState<T>): T {
    return key.name === "evidence-read"
      ? (this.#evidence(() => super.get(key) as Promise<unknown>) as T)
      : super.get(key);
  }

  async #evidence(read: () => Promise<unknown>): Promise<unknown> {
    // All it depends on: the workspace file, where the repositories lie, and the files of the evidence folders.
    const { file, repositories } = await this.get(workspaceLayoutState);
    const folders = (file.evidence ?? []).flatMap((location) => {
      const repository = repositories.find(({ name }) => name === location.repository);
      return repository === undefined ? [] : [path.resolve(repository.folder, location.path)];
    });
    const files = stampOf(folders);
    if (files === undefined) {
      return read();
    }
    const stamp = JSON.stringify([file, repositories, files]);
    if (this.#kept.evidence?.stamp !== stamp) {
      this.#kept.evidence = { stamp, value: read() };
    }
    return this.#kept.evidence.value;
  }
}

/**
 * Runs catalog commands on the workspace at `root` in this process, as a fresh `Workspace` reads it. On the copy of
 * the specification that takes about a second, so commands share one as long as no file of the fixture changed since
 * before it was made. A write by `run` itself is such a change too, so the next command reads the files again.
 */
export function runOn(root: string): Run {
  const kept: { evidence?: EvidenceRead } = {};
  const fixture = fixtureOf(root);
  const look = (): string | undefined => (fixture === undefined ? undefined : stampOf([fixture]));
  let last: { readonly stamp: string | undefined; readonly workspace: Workspace } | undefined;
  return async (command, input = {}) => {
    const stamp = look() ?? (await setTimeout(SETTLED_MS).then(look));
    if (stamp === undefined || last?.stamp !== stamp) {
      // One that still runs a command is left to it.
      if (last?.workspace.busy === false) {
        void last.workspace.close();
      }
      last = { stamp, workspace: new TestWorkspace(root, kept) };
    }
    // A copy: a test that sorts an answer in place must not change the next one of this workspace.
    return structuredClone(await invoke(command, input, { workspace: last.workspace })) as never;
  };
}
