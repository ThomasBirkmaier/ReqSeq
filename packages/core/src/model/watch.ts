// Files changed outside the tool (SR-007, ADR-0008): a watcher on every available repository folder
// keeps the element store of an open workspace current while a long-running process (API, MCP
// server, app) keeps it open. It only reads: no file is written and no process is spawned.
//
// macOS and Windows: one `node:fs` `watch` with `recursive` per repository (FSEvents,
// ReadDirectoryChangesW). Linux: one plain watch per folder (`FolderTree`), because Node emulates
// `recursive` there with one watch per file and loses a file once it was replaced by a rename.
// Events are collected in batches, 100 ms after the last one and at most 1 s after the first, so a
// pull with 1,000 changed files is one or a few updates (SR-007 AK2). Per batch:
// - the workspace file or `.reqseq/local.yaml` changed: the layout is reset (and with it the
//   metamodel, the store and all state built on them) and the new repositories are watched;
// - a path in the metamodel folder changed: the metamodel is reset (SR-015); a change of the folder
//   itself or a folder above it, or a path that may be the appearance of a missing one, makes the
//   layout be read and compared;
// - a path at, below or above an evidence location changed (a record, a JUnit file, a folder; #785):
//   the evidence read is reset (`evidenceFilesState`), and with it the index and the status, unless
//   every such path is a file this process wrote and still holds its bytes (`ownEvidenceWrite`), so
//   `evidence.record` keeps the read it carried its record into (#278). A batch of evidence files
//   alone is told as an `elements` change with empty lists;
// - element paths changed: the store is updated file by file (`updateElements`, hashes compared)
//   and replaced (`applyStoreChange`), which carries the state built on it (short IDs, findings)
//   over the change or resets it (ThomasBirkmaier/ReqSeq-archive#184). A store nobody has read yet is left alone: the next read
//   finds the files as they are.
// An update that fails resets the store, so the next command reads it in full. After each batch
// that changed the model, the listeners of `onChange` hear what changed (ThomasBirkmaier/ReqSeq-archive#331): the app's core
// process refreshes its windows with it (no catalog command, see ADR-0008).
//
// An event without a file name means the OS dropped the names of a burst: ReadDirectoryChangesW
// (Windows) overflows its buffer of about 4 KB on a pull of a few hundred files, and libuv then
// reports one change without a name, nothing else. Every repository below the watched folder is
// then checked file by file (size and mtime), the metamodel is read and compared when its folder lies
// there, the evidence files are compared with the read (`changedEvidence`), and the layout is read once
// and compared, so a pull that also changed the workspace file is not missed (SR-007 AK2).
//
// Linux drops events without a word when the inotify queue is full, also the event of a new folder. A
// batch of `OVERFLOW_EVENTS` events or more, whatever files they name, watches every folder anew and then
// counts as an event without a file name in every repository (SR-007 AK1, #2972); the element files it
// names are read whatever their size and time.
import type { FSWatcher } from "node:fs";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { Problem } from "../catalog.js";
import { isTempFile } from "../files/index.js";
import type { EvidenceFolders } from "./evidence-files.js";
import {
  changedEvidence,
  evidenceFilesState,
  evidenceFolders,
  forgetOwnEvidenceWrites,
  onlyOwnEvidenceWrites,
} from "./evidence-files.js";
import { loadMetamodel, metamodelState } from "../metamodel/index.js";
import type { Workspace } from "../runtime/workspace.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import type { RepositoryLocation, WorkspaceLayout } from "../workspace/index.js";
import {
  LOCAL_FILE,
  WORKSPACE_FILE,
  availableRepositories,
  loadWorkspaceLayout,
  workspaceLayoutState,
} from "../workspace/index.js";
import { ELEMENT_FILE_EXTENSION } from "./discover.js";
import type { RepositoryChanges } from "./store.js";
import {
  applyStoreChange,
  elementStoreState,
  ignoredBy,
  readsInFull,
  updateElements,
  workspaceVersioning,
} from "./store.js";
import type { ChangedElements, WorkspaceChange, WorkspaceChangeListener } from "./watch-change.js";
import { NO_ELEMENTS, changedElements } from "./watch-change.js";
import type { WatchFunction } from "./watch-tree.js";
import { FolderTree } from "./watch-tree.js";

export type { WatchFunction } from "./watch-tree.js";
export type { ChangedElements, WorkspaceChange, WorkspaceChangeListener } from "./watch-change.js";

export interface WatcherOptions {
  readonly watch?: WatchFunction;
  /**
   * One recursive watch per repository (macOS, Windows), or one watch per folder (Linux, where
   * Node's recursive watch loses replaced files). Default: by platform.
   */
  readonly recursive?: boolean;
  /** Quiet time after the last event before a batch runs (ADR-0008: 100 ms). */
  readonly debounceMs?: number;
  /** Longest wait after the first event of a batch, so a steady stream of events is still processed. */
  readonly maxWaitMs?: number;
}

/** The watcher of an open workspace (`watchWorkspace`). It stops when the workspace is closed. */
export interface WorkspaceWatcher {
  /** Resolves when the folders are watched (or could not be: commands then read files as before). */
  readonly ready: Promise<void>;
  /**
   * Folders that cannot be watched (`workspace.not-watched`, e.g. the OS limit of watches):
   * changes there are not seen until ReqSeq restarts or the layout changes. `workspace.status`
   * shows them.
   */
  readonly problems: readonly Problem[];
  /** Resolves once no batch is waiting or running. */
  settled(): Promise<void>;
  /**
   * Calls `listener` once per batch that changed the model (`WorkspaceChange`: which elements came,
   * changed or went; or that the metamodel or everything is read again), after the change is in
   * place, so a listener that reads the workspace sees it. Batches are debounced (100 ms after the
   * last event, at most 1 s after the first), so a pull is one or a few calls, and run one after the
   * other, so calls come in order. None for a batch that changed nothing, none once closed (also not
   * to the listeners after one that closed it). The watcher does not wait for a listener; one that
   * throws or rejects stops neither the other listeners nor the watcher. A file read while it is
   * being written can be `removed` in one call and `added` in a later one (`WorkspaceChange`).
   * Returns the function that unsubscribes `listener`.
   */
  onChange(listener: WorkspaceChangeListener): () => void;
}

const DEBOUNCE_MS = 100;

/** What `#update` gives when the store was read in full: every element may have changed. */
const EVERY_ELEMENT = Symbol("every element");
const MAX_WAIT_MS = 1000;

/**
 * From this many events in one batch on, the inotify queue may have overflowed (#2972). An overflow always
 * lies in one batch: the queue (16,384 events by default, one per process) is delivered in one turn of the
 * event loop, less the events of watches closed meanwhile. A quarter of it leaves room for those; a checkout
 * causes about three events per file.
 */
export const OVERFLOW_EVENTS = 4096;

/** Folders whose content never counts (as in the element walk, discover.ts). */
const SKIPPED_NAMES = new Set([".git", "node_modules"]);

const defaultWatch: WatchFunction = (folder, options, listener) =>
  fs.watch(folder, { recursive: options.recursive, persistent: false }, listener);

/** `child` relative to `parent` with `/`, or undefined when it is not inside (or is `parent` itself). */
const inside = (parent: string, child: string): string | undefined => {
  const relative = path.relative(parent, child);
  return relative === "" || relative.startsWith("..") || path.isAbsolute(relative)
    ? undefined
    : relative.split(path.sep).join("/");
};

/** Whether `absolute` is `folder` or lies below it; false without a folder. */
const within = (folder: string | undefined, absolute: string): boolean =>
  folder !== undefined && (absolute === folder || inside(folder, absolute) !== undefined);

/** Compares event and walk paths with the metamodel folder of one layout (`metamodelFolder`). */
interface MetamodelFolder {
  /** The folder exists: a change in it reads the metamodel again; else the layout is checked. */
  readonly exists: boolean;
  /** Whether `absolute` is the metamodel folder or lies below it. */
  readonly isAtOrBelowMetamodel: (absolute: string) => boolean;
  /** Whether the metamodel folder is `absolute` or lies below it. */
  readonly holdsMetamodel: (absolute: string) => boolean;
}

/** The NFC, lower-case form of a path: what a file system that ignores case and normal form compares. */
const folded = (absolute: string): string => absolute.normalize("NFC").toLowerCase();

/**
 * How the watcher of `layout` finds its metamodel folder, computed once per layout. An existing
 * folder is a real path (the layout), spelled as the file system stores the name, as event and
 * walk paths are (ThomasBirkmaier/ReqSeq-archive#231); a missing one is spelled as typed in the workspace file. Both are
 * compared in NFC and lower case: on macOS a name in another letter case or normal form is the same
 * folder (ThomasBirkmaier/ReqSeq-archive#225), and should an event ever spell it otherwise than `realpath`, it still counts.
 * Where a file system keeps such names apart, a twin folder only costs an extra reset of the
 * metamodel or an extra check of the layout. A missing folder below a linked folder is not found:
 * the events of its files name the link's target.
 */
const metamodelFolder = ({ metamodel }: WorkspaceLayout): MetamodelFolder => {
  if (metamodel.folder === undefined) {
    return { exists: false, isAtOrBelowMetamodel: () => false, holdsMetamodel: () => false };
  }
  const folder = folded(metamodel.folder);
  return {
    exists: metamodel.exists,
    isAtOrBelowMetamodel: (absolute) => within(folder, folded(absolute)),
    holdsMetamodel: (absolute) => within(folded(absolute), folder),
  };
};

const atOrBelow = (relative: string, folder: string): boolean =>
  relative === folder || relative.startsWith(`${folder}/`);

const hasSkippedName = (relative: string): boolean => relative.split("/").some((n) => SKIPPED_NAMES.has(n));

/**
 * Whether a changed repository path can change the store: not in `.git` or `node_modules`, not a temp
 * file. Exported for the carry oracle (#215), which names paths as the watcher does.
 */
export const counts = (relative: string): boolean =>
  !hasSkippedName(relative) && !isTempFile(path.posix.basename(relative));

/**
 * The folder of a `.git` entry that was created or removed below the repository folder, which the
 * walk then leaves out or goes into again (a nested repository): the batch names the folder, so it
 * walks (#215). Any other path as it is; a path inside `.git` is dropped later (`counts`). Exported
 * for the carry oracle (#215).
 */
export const gitEntryFolder = (relative: string): string =>
  path.posix.basename(relative) === ".git" && relative !== ".git" ? path.posix.dirname(relative) : relative;

const namesElementFile = (relative: string): boolean =>
  relative.toLowerCase().endsWith(ELEMENT_FILE_EXTENSION);

/**
 * Whether a path that does not end in `.md` can change the store: a folder (created, moved), a link
 * (it may have replaced a folder, which the walk then leaves out) or a path that is gone (a deleted
 * folder). Other files (build output, images) are left out, so they cost no walk. Exported for the
 * carry oracle (#215).
 */
export const mayHoldElements = async (folder: string, relative: string): Promise<boolean> => {
  if (namesElementFile(relative)) {
    return true;
  }
  try {
    const stat = await fs.promises.lstat(path.join(folder, relative));
    return stat.isDirectory() || stat.isSymbolicLink();
  } catch {
    return true;
  }
};

/**
 * The folders of a repository that a per-folder watch leaves out: `.git`, `node_modules`, the
 * folders of other repositories of the workspace nested in it, and those of the `ignore` globs,
 * unless the metamodel lies in them.
 */
const skipIn = (
  layout: WorkspaceLayout,
  metamodel: MetamodelFolder,
  repository: RepositoryLocation,
): ((relative: string) => boolean) => {
  const ignored = ignoredBy(layout);
  const excludes = new Set(repository.excludes);
  return (relative) => {
    const absolute = path.join(repository.folder, relative);
    return (
      hasSkippedName(relative) ||
      excludes.has(absolute) ||
      (ignored(relative) && !metamodel.holdsMetamodel(absolute))
    );
  };
};

const notWatched = (repository: string, folder: string, code: string): Problem => ({
  code: "workspace.not-watched",
  severity: "warning",
  repository,
  file: folder === "" ? "." : folder,
  message:
    code === "ENOSPC"
      ? "Changes in this folder are not seen until ReqSeq restarts or the layout changes: the operating system's limit of watched folders is reached (ENOSPC; on Linux raise fs.inotify.max_user_watches)"
      : `Changes in this folder are not seen until ReqSeq restarts or the layout changes: it cannot be watched (${code})`,
});

const errorCode = (error: unknown): string => String((error as NodeJS.ErrnoException).code);

/** The paths the OS named, and whether anything else may have changed too (an overflow). */
interface ChangedPaths {
  readonly paths: Set<string>;
  all: boolean;
}

/** Changed element paths, seen by the watcher of one layout. */
interface ElementChanges {
  readonly layout: WorkspaceLayout;
  /** Changed paths per repository name. */
  readonly repositories: Map<string, ChangedPaths>;
  /** The events of the watches per folder, whatever they name (`OVERFLOW_EVENTS`). */
  events: number;
}

interface Batch {
  layout: boolean;
  /**
   * The layout is read and compared: the OS dropped names in the main repository (an overflow), or
   * the missing metamodel folder may have appeared.
   */
  checkLayout: boolean;
  /** A path of the metamodel folder changed. */
  metamodel: boolean;
  /** The metamodel is read and compared: an overflow where its folder lies. */
  checkMetamodel: boolean;
  elements: ElementChanges | undefined;
  /** Paths that touch an evidence location (#785); `all` after an overflow there: the files are compared. */
  readonly evidence: ChangedPaths;
}

const emptyBatch = (): Batch => ({
  layout: false,
  checkLayout: false,
  metamodel: false,
  checkMetamodel: false,
  elements: undefined,
  evidence: { paths: new Set(), all: false },
});

/**
 * A change at `absolute`: in an existing metamodel folder it reads the metamodel again. At the
 * folder or above it (renamed, moved, replaced, deleted, created with `mkdir -p`), or anywhere in a
 * missing one, the layout is read and compared, so its real path and `exists` are current.
 */
const markMetamodel = (batch: Batch, metamodel: MetamodelFolder, absolute: string): void => {
  const inside = metamodel.isAtOrBelowMetamodel(absolute);
  if (inside && metamodel.exists) {
    batch.metamodel = true;
  }
  if (metamodel.holdsMetamodel(absolute) || (inside && !metamodel.exists)) {
    batch.checkLayout = true;
  }
};

/** The element changes of a batch for `layout`; changes sorted with another layout are dropped. */
const elementChanges = (batch: Batch, layout: WorkspaceLayout): ElementChanges => {
  if (batch.elements?.layout !== layout) {
    batch.elements = { layout, repositories: new Map(), events: 0 };
  }
  return batch.elements;
};

/** The changed paths of `repository` in `changes`, to add to. */
const pathsOf = ({ repositories }: ElementChanges, repository: string): ChangedPaths => {
  const known = repositories.get(repository);
  if (known !== undefined) {
    return known;
  }
  const paths: ChangedPaths = { paths: new Set(), all: false };
  repositories.set(repository, paths);
  return paths;
};

/** Marks everything below the watched folder `folder`: the OS dropped the names of its changes (an overflow). */
const markAllBelow = (
  batch: Batch,
  layout: WorkspaceLayout,
  metamodel: MetamodelFolder,
  evidence: EvidenceFolders,
  folder: string,
): void => {
  const changes = elementChanges(batch, layout);
  const below = availableRepositories(layout).filter((r) => within(folder, r.folder));
  for (const repository of below) {
    pathsOf(changes, repository.name).all = true;
  }
  // Anything below this folder may have changed, the metamodel folder itself too.
  if (metamodel.holdsMetamodel(folder)) {
    batch.checkMetamodel ||= metamodel.exists;
    batch.checkLayout = true;
  }
  batch.evidence.all ||= evidence.touches(folder);
  // The repository folders are real paths; the root is the path the workspace was opened with.
  if (below.some((r) => r.main)) {
    batch.checkLayout = true;
  }
};

/** Whether a path relative to the main repository is the workspace file or in `.reqseq` (the local file). */
const isWorkspaceFile = (relative: string | undefined): boolean =>
  relative !== undefined &&
  (relative === WORKSPACE_FILE || atOrBelow(relative, path.posix.dirname(LOCAL_FILE)));

/** The changed files of each repository, for a store of `layout`. */
interface StoreChanges {
  readonly layout: WorkspaceLayout;
  readonly changes: ReadonlyMap<string, RepositoryChanges>;
}

/**
 * Updates the element store with what `find` gives for the store the change is applied to; gives the
 * elements that changed, `EVERY_ELEMENT` when the store was read in full, or undefined when no store was
 * replaced.
 */
const updateStore = async (
  workspace: Workspace,
  find: () => StoreChanges | Promise<StoreChanges>,
  signal?: AbortSignal,
): Promise<ChangedElements | typeof EVERY_ELEMENT | undefined> => {
  // Computed for the store the change is applied to; a retry on a newer store computes it again.
  let changed: ChangedElements | undefined;
  const installed = await applyStoreChange(workspace, async (store) => {
    const { layout, changes } = await find();
    // A store read in full has every record anew: nothing names what changed.
    const full = readsInFull(store, layout);
    // The versions as read of the files read again follow the metamodel as it is now (#439).
    const next = await updateElements(store, layout, changes, signal, workspaceVersioning(workspace, layout));
    // A watcher closed during the update replaces nothing.
    signal?.throwIfAborted();
    changed = next === undefined || full ? undefined : changedElements(store, next);
    return next;
  });
  return installed === undefined ? undefined : (changed ?? EVERY_ELEMENT);
};

class Watcher implements WorkspaceWatcher {
  ready: Promise<void>;
  readonly #workspace: Workspace;
  readonly #watch: WatchFunction;
  readonly #recursive: boolean;
  readonly #debounceMs: number;
  readonly #maxWaitMs: number;
  readonly #abort = new AbortController();
  #handles: Pick<FSWatcher, "close">[] = [];
  #trees: FolderTree[] = [];
  #problems: Problem[] = [];
  /** The layout being watched, as the workspace state holds it, and once read. */
  #layout: Promise<WorkspaceLayout> | undefined;
  #watched: WorkspaceLayout | undefined;
  #batch = emptyBatch();
  #timer: NodeJS.Timeout | undefined;
  #firstEvent = 0;
  /** The batches run one after the other on this chain. */
  #tail: Promise<void> = Promise.resolve();
  /** Batches waiting or running, and who waits for none to be left. */
  #work = 0;
  readonly #waiters: (() => void)[] = [];
  #closed = false;
  readonly #listeners = new Set<WorkspaceChangeListener>();
  /** Counts the starts; a start that is no longer the last one stops. */
  #generation = 0;

  constructor(workspace: Workspace, options: WatcherOptions) {
    this.#workspace = workspace;
    this.#watch = options.watch ?? defaultWatch;
    this.#recursive = options.recursive ?? process.platform !== "linux";
    this.#debounceMs = options.debounceMs ?? DEBOUNCE_MS;
    this.#maxWaitMs = options.maxWaitMs ?? MAX_WAIT_MS;
    this.ready = this.#start();
  }

  get problems(): readonly Problem[] {
    return this.#problems;
  }

  async settled(): Promise<void> {
    await Promise.all(this.#trees.map((t) => t.settled()));
    if (this.#work > 0) {
      await new Promise<void>((resolve) => {
        this.#waiters.push(resolve);
      });
    }
  }

  onChange(listener: WorkspaceChangeListener): () => void {
    // A wrapper per call: the same function subscribed twice is called twice and unsubscribed once.
    const call: WorkspaceChangeListener = (change) => listener(change);
    this.#listeners.add(call);
    return () => {
      this.#listeners.delete(call);
    };
  }

  /** Tells the listeners what an update of the store changed (`updateStore`). */
  tell(elements: ChangedElements | typeof EVERY_ELEMENT): void {
    if (elements === EVERY_ELEMENT) {
      this.#emit("workspace", NO_ELEMENTS);
    } else {
      this.#emit("elements", elements);
    }
  }

  /**
   * Tells the listeners subscribed now. A closed watcher has none (`close` clears them); one that a
   * listener before it unsubscribed, or closed the watcher, is not called.
   */
  #emit(scope: WorkspaceChange["scope"], elements: ChangedElements): void {
    const change: WorkspaceChange = Object.freeze({ scope, elements });
    for (const listener of [...this.#listeners]) {
      if (!this.#listeners.has(listener)) {
        continue;
      }
      try {
        const result = listener(change);
        if (result instanceof Promise) {
          // An asynchronous listener is not awaited; its rejection is dropped like a throw.
          result.catch(() => undefined);
        }
      } catch {
        // A listener's failure is its own: the watcher has nobody to report it to and goes on.
      }
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#listeners.clear();
    this.#abort.abort();
    if (this.#timer !== undefined) {
      // The waiting batch never runs.
      clearTimeout(this.#timer);
      this.#timer = undefined;
      this.#done();
    }
    this.#closeHandles();
    await this.#tail;
  }

  /** One batch less; wakes `settled` callers when none is left. */
  #done(): void {
    this.#work -= 1;
    if (this.#work === 0) {
      for (const resolve of this.#waiters.splice(0)) {
        resolve();
      }
    }
  }

  #closeHandles(): void {
    for (const closable of [...this.#handles, ...this.#trees]) {
      closable.close();
    }
    this.#handles = [];
    this.#trees = [];
    this.#problems = [];
    this.#watched = undefined;
  }

  /** Reads the layout and watches its repositories; without a layout, the root for the workspace file. */
  async #start(): Promise<void> {
    // The old watches go first: no event is sorted with a layout that is no longer the workspace's.
    this.#generation += 1;
    const generation = this.#generation;
    this.#closeHandles();
    let layout: WorkspaceLayout | undefined;
    try {
      this.#layout = this.#workspace.get(workspaceLayoutState);
      layout = await this.#layout;
    } catch {
      layout = undefined;
    }
    if (!this.#current(generation)) {
      return;
    }
    if (layout === undefined) {
      // No workspace (yet): wait for its file, but never watch an arbitrary folder tree.
      this.#open(this.#workspace.root, false, undefined, (name) => {
        if (name === null || isWorkspaceFile(name)) {
          this.#mark((b) => (b.layout = true));
        }
      });
      return;
    }
    const watched = layout;
    const metamodel = metamodelFolder(layout);
    const evidence = evidenceFolders(layout);
    this.#watched = layout;
    const repositories = availableRepositories(layout);
    for (const repository of repositories) {
      // A watcher closed, or started again, meanwhile watches nothing more from this start.
      if (!this.#current(generation)) {
        return;
      }
      const onName = (name: string | null): void => {
        this.#onEvent(watched, metamodel, evidence, repository.folder, name);
      };
      if (!this.#recursive) {
        // Every repository has its own tree; a nested one is left out of the outer tree (`excludes`).
        const tree = new FolderTree(repository.folder, {
          watch: this.#watch,
          skip: skipIn(layout, metamodel, repository),
          onEvent: onName,
          onRawEvent: () => {
            this.#countEvent(watched, metamodel, evidence);
          },
          onUnwatchable: (folder, code) => {
            this.#report(notWatched(repository.name, folder, code));
          },
          // A repository folder that is gone: read the layout again (as a broken recursive watch).
          onGone: () => {
            this.#mark((b) => (b.layout = true));
          },
        });
        this.#trees.push(tree);
        await tree.start();
      } else if (
        !repositories.some((r) => r !== repository && inside(r.folder, repository.folder) !== undefined)
      ) {
        // A repository inside another watched one is seen by that watcher.
        this.#open(repository.folder, true, repository.name, onName);
      }
    }
  }

  /** Whether the start of `generation` is the last one and the watcher is open. */
  #current(generation: number): boolean {
    return !this.#closed && generation === this.#generation;
  }

  /** Adds a problem once per repository and folder. */
  #report(problem: Problem): void {
    if (!this.#problems.some((p) => p.repository === problem.repository && p.file === problem.file)) {
      this.#problems.push(problem);
    }
  }

  /** Watches one folder; a folder that cannot be watched is reported (commands still read files). */
  #open(
    folder: string,
    recursive: boolean,
    repository: string | undefined,
    onName: (name: string | null) => void,
  ): void {
    try {
      const handle = this.#watch(folder, { recursive }, (_event, fileName) => {
        onName(fileName === null ? null : fileName.split(path.sep).join("/"));
      });
      // A recursive watch that breaks (its folder removed): read the layout again and watch anew.
      handle.on("error", () => {
        this.#mark((b) => (b.layout = true));
      });
      this.#handles.push(handle);
    } catch (error) {
      if (repository !== undefined) {
        this.#report(notWatched(repository, "", errorCode(error)));
      }
    }
  }

  /** Counts an event of a watch per folder; the one that makes an overflow possible marks every repository. */
  #countEvent(layout: WorkspaceLayout, metamodel: MetamodelFolder, evidence: EvidenceFolders): void {
    if (layout !== this.#watched) {
      return;
    }
    this.#mark((b) => {
      const changes = elementChanges(b, layout);
      changes.events += 1;
      if (changes.events === OVERFLOW_EVENTS) {
        // The queue is one for all repositories.
        for (const { folder } of availableRepositories(layout)) {
          markAllBelow(b, layout, metamodel, evidence, folder);
        }
      }
    });
  }

  /** Sorts one event of a repository watcher into the batch. */
  #onEvent(
    layout: WorkspaceLayout,
    metamodel: MetamodelFolder,
    evidence: EvidenceFolders,
    folder: string,
    name: string | null,
  ): void {
    // An event of a watch whose layout is no longer watched (its start was superseded) is dropped.
    if (layout !== this.#watched) {
      return;
    }
    const repositories = availableRepositories(layout);
    if (name === null) {
      this.#mark((b) => {
        markAllBelow(b, layout, metamodel, evidence, folder);
      });
      return;
    }
    const absolute = path.join(folder, name);
    if (layout.repositories.some((r) => r.main && isWorkspaceFile(inside(r.folder, absolute)))) {
      this.#mark((b) => (b.layout = true));
      return;
    }
    if (metamodel.isAtOrBelowMetamodel(absolute) || metamodel.holdsMetamodel(absolute)) {
      this.#mark((b) => {
        markMetamodel(b, metamodel, absolute);
      });
    }
    if (!isTempFile(path.basename(absolute)) && evidence.touches(absolute)) {
      this.#mark((b) => {
        b.evidence.paths.add(absolute);
      });
    }
    // The innermost repository holds the file (a nested repository is read under its own name).
    let owner: { readonly repository: RepositoryLocation; readonly relative: string } | undefined;
    for (const repository of repositories) {
      const relative = inside(repository.folder, absolute);
      if (relative !== undefined && (owner === undefined || owner.relative.length > relative.length)) {
        owner = { repository, relative };
      }
    }
    if (owner !== undefined) {
      owner = { ...owner, relative: gitEntryFolder(owner.relative) };
    }
    if (owner !== undefined && counts(owner.relative)) {
      const { repository, relative } = owner;
      this.#mark((b) => {
        pathsOf(elementChanges(b, layout), repository.name).paths.add(relative);
      });
    }
  }

  /** Adds to the waiting batch and (re)starts its timer. */
  #mark(change: (batch: Batch) => void): void {
    if (this.#closed) {
      return;
    }
    change(this.#batch);
    const now = Date.now();
    if (this.#timer === undefined) {
      this.#firstEvent = now;
      this.#work += 1;
    }
    clearTimeout(this.#timer);
    const wait = Math.min(this.#debounceMs, this.#firstEvent + this.#maxWaitMs - now);
    this.#timer = setTimeout(
      () => {
        this.#flush();
      },
      Math.max(0, wait),
    );
  }

  #flush(): void {
    const batch = this.#batch;
    this.#batch = emptyBatch();
    this.#timer = undefined;
    this.#tail = this.#tail.then(async () => {
      await this.#process(batch);
      this.#done();
    });
  }

  async #process(batch: Batch): Promise<void> {
    // A write command of this process puts its files into the store itself (`recordWrites`); looked
    // at before, they would be reported as changed from outside (#432).
    await this.#workspace.writesSettled();
    if (this.#closed) {
      return;
    }
    try {
      if (await this.#needsLayout(batch)) {
        await this.#workspace.reset(workspaceLayoutState);
        await this.#start();
        this.#emit("workspace", NO_ELEMENTS);
        return;
      }
      const metamodel = await this.#metamodelChanged(batch);
      if (metamodel) {
        await this.#workspace.reset(metamodelState);
      }
      const evidence = await this.#resetEvidence(batch.evidence);
      const elements = await this.#update(batch.elements);
      if (metamodel && elements !== EVERY_ELEMENT) {
        this.#emit("metamodel", elements ?? NO_ELEMENTS);
      } else if (elements !== undefined) {
        this.tell(elements);
      } else if (evidence) {
        this.#emit("elements", NO_ELEMENTS);
      }
    } catch {
      if (!this.#abort.signal.aborted) {
        // Whatever went wrong, the next command reads the files in full. A failing disposal of
        // dependent state is that state's to report; the watcher goes on.
        await this.#workspace.reset(elementStoreState).catch(() => undefined);
        this.#emit("workspace", NO_ELEMENTS);
      }
    }
  }

  /**
   * Whether `batch` changed the metamodel: a path of its folder changed, or after an overflow its files give
   * another one than the workspace holds; not then when nobody read it.
   */
  async #metamodelChanged({ metamodel, checkMetamodel }: Batch): Promise<boolean> {
    const kept = this.#workspace.peek(metamodelState);
    const layout = this.#watched;
    if (metamodel || !checkMetamodel || kept === undefined || layout === undefined) {
      return metamodel;
    }
    return !isDeepStrictEqual(await loadMetamodel(layout), await kept);
  }

  /**
   * Resets the evidence read when a path that touches an evidence location changed, or after an overflow a file
   * there differs from what was read, other than by this process's own writes (see the file comment); whether
   * it did.
   */
  async #resetEvidence({ paths, all }: ChangedPaths): Promise<boolean> {
    const found = all ? await changedEvidence(this.#workspace) : [];
    if (found !== "unknown" && (await onlyOwnEvidenceWrites(this.#workspace, [...paths, ...found]))) {
      return false;
    }
    forgetOwnEvidenceWrites(this.#workspace);
    await this.#workspace.reset(evidenceFilesState);
    return true;
  }

  /**
   * Whether `batch` needs the layout read again. After a possible overflow with the same layout, every folder
   * is watched anew first: the event of a new or replaced folder may be lost too. That is before anything is
   * read, so a change from then on gives an event.
   */
  async #needsLayout(batch: Batch): Promise<boolean> {
    if (batch.layout || this.#workspace.peek(workspaceLayoutState) !== this.#layout) {
      return true;
    }
    if (batch.elements !== undefined && batch.elements.events >= OVERFLOW_EVENTS) {
      // The events that wait are read first: closing the watches drops them, with the files they name.
      await nextTurn();
      await this.#start();
    }
    return batch.checkLayout && (await this.#layoutChanged());
  }

  /** Whether the workspace and local files now give another layout than the watched one. */
  async #layoutChanged(): Promise<boolean> {
    const watched = this.#watched;
    try {
      return JSON.stringify(await loadWorkspaceLayout(this.#workspace.root)) !== JSON.stringify(watched);
    } catch {
      // A workspace file that no longer reads: the layout state reports why.
      return true;
    }
  }

  /**
   * Updates the store; gives the elements that changed, `EVERY_ELEMENT` when the store was read in
   * full, or undefined when no store was replaced.
   */
  async #update(
    elements: ElementChanges | undefined,
  ): Promise<ChangedElements | typeof EVERY_ELEMENT | undefined> {
    // Events sorted with an older layout are dropped: the store was read again with the new one.
    if (
      elements === undefined ||
      elements.layout !== this.#watched ||
      this.#workspace.peek(elementStoreState) === undefined
    ) {
      return undefined;
    }
    const { layout, repositories } = elements;
    const changes = new Map<string, RepositoryChanges>();
    for (const repository of availableRepositories(layout)) {
      const { paths, all } = repositories.get(repository.name) ?? { paths: [], all: false };
      if (all) {
        // A named file is read again also with the same size and time.
        changes.set(repository.name, { paths: [...paths].filter(namesElementFile), all });
      } else {
        const relevant: string[] = [];
        for (const relative of paths) {
          if (await mayHoldElements(repository.folder, relative)) {
            relevant.push(relative);
          }
        }
        if (relevant.length > 0) {
          changes.set(repository.name, { paths: relevant });
        }
      }
    }
    if (changes.size === 0) {
      return undefined;
    }
    return updateStore(this.#workspace, () => ({ layout, changes }), this.#abort.signal);
  }
}

/** Starts a watcher on `workspace`; `close()` stops it. Prefer `watchWorkspace`, which closes with the workspace. */
export const startWatcher = (
  workspace: Workspace,
  options: WatcherOptions = {},
): WorkspaceWatcher & { close(): Promise<void> } => new Watcher(workspace, options);

const watcherState = defineWorkspaceState("watcher", (workspace) => new Watcher(workspace, {}), {
  dispose: (watcher) => watcher.close(),
});

/**
 * Keeps `workspace` current with the files while it is open (SR-007): the API and MCP servers
 * call it once after opening their workspace; closing the workspace stops the watcher. Calling it
 * again returns the same watcher. One-shot CLI commands read a fresh workspace and need none.
 */
export const watchWorkspace = (workspace: Workspace): WorkspaceWatcher => workspace.get(watcherState);

/**
 * Closes the watcher of `workspace` and starts a new one, resolved once its folders are watched. For tests: a
 * recursive watch on macOS can stay silent for good (FSEvents, #2906), and only a new watch hears changes again.
 * The old watcher is closed: references to it and its `onChange` listeners hear nothing more. Like any start, the
 * new watch may miss a change made right after `ready` on macOS.
 */
export const restartWatcher = async (workspace: Workspace): Promise<WorkspaceWatcher> => {
  await workspace.reset(watcherState);
  const watcher = watchWorkspace(workspace);
  await watcher.ready;
  return watcher;
};

/**
 * Compares every element file of `workspace` with the store by size and time, new and deleted files too, and
 * updates the store and what is built on it, before a command writes versions into a file that stays (#2973):
 * a server learns of a pull only with the watcher's next batch. Without a store there is nothing to compare:
 * the next read finds the files as they are, so a command line call costs nothing more. The watcher's
 * listeners hear what it found, since the batch then finds nothing new. For write commands, which run one
 * after the other (`runCommand`): no other one is writing files meanwhile (#432). A failure resets the store
 * and is passed on, so the next command reads the files in full.
 */
export const compareElementFiles = async (workspace: Workspace): Promise<void> => {
  if (workspace.peek(elementStoreState) === undefined) {
    return;
  }
  const all: RepositoryChanges = { paths: [], all: true };
  const tell = (changed: ChangedElements | typeof EVERY_ELEMENT): void => {
    workspace.peek(watcherState)?.tell(changed);
  };
  try {
    const changed = await updateStore(workspace, async () => {
      // Read for each store the change is applied to: a watcher batch may read the layout again meanwhile,
      // which resets the store too, and a store of the layout before must not take its place.
      const layout = await workspace.get(workspaceLayoutState);
      return { layout, changes: new Map(availableRepositories(layout).map(({ name }) => [name, all])) };
    });
    if (changed !== undefined) {
      tell(changed);
    }
  } catch (error) {
    // As for a batch of the watcher; a failing disposal of dependent state is that state's to report.
    await workspace.reset(elementStoreState).catch(() => undefined);
    tell(EVERY_ELEMENT);
    throw error;
  }
};

/** The folders the watcher of `workspace` cannot watch, for `workspace.status`; none without a watcher. */
export const watcherProblems = (workspace: Workspace): readonly Problem[] => {
  const watcher = workspace.peek(watcherState);
  return watcher === undefined ? [] : watcher.problems;
};
