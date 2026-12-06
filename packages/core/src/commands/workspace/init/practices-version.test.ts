// workspace.init with `practices` and a ReqSeq version that does not have the form x.y.z (SR-255 AK1, SR-270 AK1):
// neither workspace file pins a version, and the output says so once. The product module is replaced for this file only.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { InvokedOutput } from "../../../catalog.js";
import type * as Product from "../../../product.js";
import { invoke } from "../../../runtime/invoke.js";
import { Workspace } from "../../../runtime/workspace.js";
import { WORKSPACE_FILE } from "../../../workspace/index.js";

vi.mock("../../../product.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Product>()),
  PRODUCT_VERSION: "0.19.0-rc.1",
}));

describe("workspace.init with practices and a ReqSeq version of another form", () => {
  it("[SR-270/AK-vv1p] pins no version in either workspace file and says so once", async () => {
    const ws = await createFixtureWorkspace({
      files: { ".git/HEAD": "ref: refs/heads/main\n", ".git/objects/.keep": "", ".git/refs/.keep": "" },
    });
    onTestFinished(() => ws.cleanup());
    const workspace = new Workspace(ws.root);
    onTestFinished(() => workspace.close());
    const out = (await invoke(
      "workspace.init",
      { path: "spec", name: "W", skill: false, practices: true },
      { workspace },
    )) as InvokedOutput<"workspace.init">;
    expect(out.answer).toBe(
      "Created workspace W; wrote no pinned ReqSeq version into either workspace file, as the ReqSeq version 0.19.0-rc.1 does not have the form x.y.z; 34 files written. Taking the practices in ../reqseq-practices into the Git repository is a change of its own.",
    );
    expect(out.problems).toEqual([]);
    for (const file of [`spec/${WORKSPACE_FILE}`, `reqseq-practices/${WORKSPACE_FILE}`]) {
      expect(await fs.readFile(ws.path(file), "utf8")).not.toContain("reqseq-version");
    }
  });
});
