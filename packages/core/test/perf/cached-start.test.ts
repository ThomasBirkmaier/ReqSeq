// The start with the model cache (SR-082 AK1, ADR-0008) split into its steps, in one process, on the generated
// workspace of N-036 with 50,000 elements and 200,000 relations (#2581). SR-082 AK1 is measured by spawning
// `reqseq serve api` (packages/cli/test/perf/start.test.ts); these rows say where its time goes on a system,
// so that a slower one (Windows) shows which step costs it: reading `model.json`, parsing it, listing the
// files, `lstat` of every listed file, the whole element store through the cache, the short IDs, the
// incoming relation index and the whole model as a server warms it. Each step is the median of `RUNS`
// runs, each with a new `Workspace`; recorded only, no threshold.
import { lstatSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LargeFixtureWorkspace } from "@reqseq/testkit";
import { generateLargeWorkspace, measureMedian, perfSize, writeLargeWorkspace } from "@reqseq/testkit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STANDARD_MODEL_TEXT, metamodelState } from "../../src/metamodel/index.js";
import { listMarkdownFiles } from "../../src/model/discover.js";
import { incomingFor } from "../../src/model/incoming.js";
import { MODEL_CACHE_FILE, parseModelCache } from "../../src/model/model-cache.js";
import { shortIdState } from "../../src/model/short-id.js";
import { elementStoreState, ignoredBy } from "../../src/model/store.js";
import { warmModel } from "../../src/model/warm.js";
import { Workspace } from "../../src/runtime/workspace.js";
import {
  availableRepositories,
  canonicalRoot,
  readCacheFile,
  workspaceLayoutState,
} from "../../src/workspace/index.js";
import { standardModel, versionOf } from "./core-version.js";

const { elements: ELEMENTS, relations: RELATIONS } = perfSize();
const RUNS = 5;
/** The model cache trusts an entry only when its file is older than 2 s before the load (`RACY_MS`). */
const SETTLE_MS = 2_100;
const basis =
  "SR-082 AK1: steps of the start with cache in one process, recorded only (#2581; median of 5 runs)";
const step = "start with cache, step";

describe("start with the model cache, step by step, with 50,000 elements (SR-082 AK1, N-036)", () => {
  let fixture: LargeFixtureWorkspace | undefined;
  let cache = "";
  const open: Workspace[] = [];

  /** A new workspace on the copy with the cache folder, as a new server process has. */
  const fresh = (): Workspace => {
    const workspace = new Workspace(fixture?.workspaceRoot ?? "", { cacheFolder: cache });
    open.push(workspace);
    return workspace;
  };

  beforeAll(async () => {
    const tree = generateLargeWorkspace({
      version: versionOf(await standardModel()),
      elements: ELEMENTS,
      relations: RELATIONS,
      metamodel: STANDARD_MODEL_TEXT,
    });
    fixture = await writeLargeWorkspace(tree);
    cache = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-cached-start-"));
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    // The first load reads every file and writes the cache; closing waits for the write.
    const first = new Workspace(fixture.workspaceRoot, { cacheFolder: cache });
    expect((await first.get(elementStoreState)).elements).toHaveLength(ELEMENTS);
    await first.close();
  }, 600_000);

  afterAll(async () => {
    await Promise.all(open.map((workspace) => workspace.close()));
    await fixture?.cleanup();
    if (cache !== "") {
      await fs.rm(cache, { recursive: true, force: true });
    }
  });

  it("records the steps of a start with the cache (#2581)", async () => {
    const root = canonicalRoot(fixture?.workspaceRoot ?? "");
    const { result: text } = await measureMedian(
      `${step}: read ${MODEL_CACHE_FILE}`,
      () => readCacheFile(cache, MODEL_CACHE_FILE),
      { basis, runs: RUNS },
    );
    expect(text).toBeDefined();
    const { result: parsed } = await measureMedian(
      `${step}: parse and check ${MODEL_CACHE_FILE}`,
      () => parseModelCache(text ?? "", root),
      { basis, runs: RUNS },
    );
    expect(parsed).toBeDefined();
    const layout = await fresh().get(workspaceLayoutState);
    const { result: listed } = await measureMedian(
      `${step}: list the files of every repository`,
      async () => {
        const files: string[] = [];
        for (const repository of availableRepositories(layout)) {
          for (const file of (await listMarkdownFiles(repository, ignoredBy(layout))).files) {
            files.push(path.join(repository.folder, file));
          }
        }
        return files;
      },
      { basis, runs: RUNS },
    );
    expect(listed.length).toBeGreaterThanOrEqual(ELEMENTS);
    await measureMedian(
      `${step}: lstat every listed file (bigint, one after the other)`,
      () => listed.filter((file) => lstatSync(file, { bigint: true }).isFile()).length,
      { basis, runs: RUNS },
    );
    const { result: store } = await measureMedian(
      `${step}: the element store through the cache`,
      () => fresh().get(elementStoreState),
      { basis, runs: RUNS },
    );
    expect(store.elements).toHaveLength(ELEMENTS);
    const loaded = await Promise.all(
      Array.from({ length: RUNS }, async () => {
        const workspace = fresh();
        return { workspace, store: await workspace.get(elementStoreState) };
      }),
    );
    const ready = loaded.values();
    await measureMedian(
      `${step}: short IDs (store loaded)`,
      async () => {
        const next = ready.next().value;
        return next === undefined ? undefined : next.workspace.get(shortIdState);
      },
      { basis, runs: RUNS },
    );
    const indexed = loaded.values();
    await measureMedian(
      `${step}: metamodel and incoming relation index (store loaded)`,
      async () => {
        const next = indexed.next().value;
        if (next === undefined) {
          return undefined;
        }
        return incomingFor(next.workspace, next.store, await next.workspace.get(metamodelState));
      },
      { basis, runs: RUNS },
    );
    await measureMedian(`${step}: the whole model as a server warms it`, () => warmModel(fresh()), {
      basis,
      runs: RUNS,
    });
  }, 600_000);
});
