// workspace.init with a ReqSeq version that does not have the form x.y.z (SR-255 AK1), as a build of a pre-release
// would have: the product module is replaced for this file only.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { InvokedOutput } from "../../catalog.js";
import type * as Product from "../../product.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { WORKSPACE_FILE } from "../../workspace/index.js";

vi.mock("../../product.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Product>()),
  PRODUCT_VERSION: "0.16.0-rc.1",
}));

describe("workspace.init with a ReqSeq version of another form", () => {
  it("[SR-255/AK-q6f0] writes no pinned ReqSeq version and says so in the output", async () => {
    const ws = await createFixtureWorkspace();
    onTestFinished(() => ws.cleanup());
    const workspace = new Workspace(ws.root);
    onTestFinished(() => workspace.close());
    const out = (await invoke(
      "workspace.init",
      { path: ws.root, name: "W", skill: false },
      { workspace },
    )) as InvokedOutput<"workspace.init">;
    expect(out.answer).toBe(
      "Created workspace W; wrote no pinned ReqSeq version, as the ReqSeq version 0.16.0-rc.1 does not have the form x.y.z; 4 files written.",
    );
    // Not a problem of the call: the workspace is created as without it.
    expect(out.problems).toEqual([]);
    expect(await fs.readFile(ws.path(WORKSPACE_FILE), "utf8")).not.toContain("reqseq-version");
  });
});
