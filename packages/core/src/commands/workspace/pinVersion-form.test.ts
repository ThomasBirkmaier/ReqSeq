// workspace.pinVersion with a ReqSeq version that does not have the form x.y.z (SR-255 AK4), as a build of a
// pre-release would have: the product module is replaced for this file only.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { CommandError } from "../../catalog.js";
import type * as Product from "../../product.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { WORKSPACE_FILE } from "../../workspace/index.js";

vi.mock("../../product.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Product>()),
  PRODUCT_VERSION: "0.16.0-rc.1",
}));

describe("workspace.pinVersion with a ReqSeq version of another form", () => {
  it("[SR-255/AK-k0qq] refuses, names the reason and writes nothing", async () => {
    const ws = await createFixtureWorkspace({ fixture: "SR-004/one-repository" });
    onTestFinished(() => ws.cleanup());
    const workspace = new Workspace(ws.root);
    onTestFinished(() => workspace.close());
    const before = await fs.readFile(ws.path(WORKSPACE_FILE), "utf8");
    const error: unknown = await invoke("workspace.pinVersion", {}, { workspace }).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(CommandError);
    const refused = error as CommandError;
    expect([refused.code, refused.message, refused.details]).toEqual([
      "input.invalid",
      'The ReqSeq version 0.16.0-rc.1 does not have the form x.y.z; "Pin ReqSeq version" changes no file',
      { reason: "version-form", version: "0.16.0-rc.1" },
    ]);
    expect(await fs.readFile(ws.path(WORKSPACE_FILE), "utf8")).toBe(before);
  });
});
