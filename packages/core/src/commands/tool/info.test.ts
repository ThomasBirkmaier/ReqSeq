import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { InvokedOutput } from "../../catalog.js";
import type { AccessName } from "../../model/activity.js";
import { PRODUCT_LICENSE, PRODUCT_VERSION } from "../../product.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { WORKSPACE_FILE } from "../../workspace/index.js";
import { ONLINE_DOCUMENTATION, RELEASES, toolFacts } from "./info.js";

const BUILD = { commit: "0123456789abcdef0123456789abcdef01234567", date: "2026-11-06T09:00:00.000Z" };
const DELIVERED = { versions: { node: "24.1.0" }, platform: "darwin", arch: "arm64" };

const fixture = async (): Promise<FixtureWorkspace> => {
  const created = await createFixtureWorkspace({ fixture: "SR-004/one-repository", git: true });
  onTestFinished(() => created.cleanup());
  return created;
};

const info = async (root: string): Promise<InvokedOutput<"tool.info">> => {
  const workspace = new Workspace(root);
  onTestFinished(() => workspace.close());
  return (await invoke("tool.info", {}, { workspace })) as InvokedOutput<"tool.info">;
};

describe("tool.info", () => {
  it("[SR-161/AK-hbxy] shows versions, build, runtime and the open workspace, and writes nothing", async () => {
    const ws = await fixture();
    const output = await info(ws.root);
    expect(output.versions).toEqual({ cli: PRODUCT_VERSION, mcp: PRODUCT_VERSION });
    expect(output.build).toMatchObject({ platform: process.platform, arch: process.arch });
    expect(output.runtime).toEqual({ node: process.versions.node });
    expect(output.answer).toBe(
      `ReqSeq ${PRODUCT_VERSION} with workspace Weather station: 1 repository and 1 element.`,
    );
    expect(output.workspace).toEqual({
      path: ws.root,
      name: "Weather station",
      repositories: ["system"],
      elements: 1,
      // The workspace file pins no ReqSeq version (SR-255).
      pinnedVersion: null,
    });
    expect(await ws.git(["status", "--porcelain", "--untracked-files=all"])).toBe("");
  });

  it("[SR-161/AK-gdzf] [SR-080/AK-bb1t] names where the workspace comes from through the MCP server only", async () => {
    const ws = await fixture();
    const workspace = new Workspace(ws.root);
    onTestFinished(() => workspace.close());
    const origin = { kind: "switched", at: "2026-12-07T20:30:00.000Z" } as const;
    const through = async (access?: AccessName): Promise<unknown> =>
      (
        (await invoke(
          "tool.info",
          {},
          { workspace, origin, ...(access === undefined ? {} : { access }) },
        )) as InvokedOutput<"tool.info">
      ).workspace.origin;
    expect(await through("mcp")).toEqual(origin);
    for (const access of ["cli", "api", "ui", "app", undefined] as const) {
      expect([access, await through(access)]).toEqual([access, undefined]);
    }
    // Without an origin the MCP server names none either.
    const output = (await invoke(
      "tool.info",
      {},
      { workspace, access: "mcp" },
    )) as InvokedOutput<"tool.info">;
    expect(output.workspace).not.toHaveProperty("origin");
  });

  it("[SR-161/AK-hbxy] shows the pinned ReqSeq version of the workspace file", async () => {
    const ws = await fixture();
    const file = await fs.readFile(ws.path(WORKSPACE_FILE), "utf8");
    // Another ReqSeq version than the one running: About ReqSeq shows the pinned one as it is.
    await fs.writeFile(ws.path(WORKSPACE_FILE), `${file}reqseq-version: 0.1.0\n`);
    const output = await info(ws.root);
    expect(output.versions.cli).toBe(PRODUCT_VERSION);
    expect(output.workspace.pinnedVersion).toBe("0.1.0");
  });

  it("[SR-161/AK-hbxy] gives the commit and date of a delivery and the Node it runs on", () => {
    const facts = toolFacts(DELIVERED, BUILD);
    expect(facts.build).toEqual({
      commit: BUILD.commit,
      date: BUILD.date,
      platform: "darwin",
      arch: "arm64",
    });
    expect(facts.runtime).toEqual({ node: "24.1.0" });
  });

  it("[SR-161/AK-ttck] names the licences and the documentation, the addresses as text only", () => {
    const delivered = toolFacts(DELIVERED, BUILD);
    expect(delivered.license).toEqual({
      notice: [...PRODUCT_LICENSE],
      thirdParty: "THIRD_PARTY_NOTICES.txt",
    });
    expect(delivered.documentation).toEqual({
      bundled: "lib/docs",
      online: ONLINE_DOCUMENTATION,
      releases: RELEASES,
    });
    expect(PRODUCT_LICENSE[0]).toMatch(/^Copyright/);
  });

  it("[SR-161/AK-ttck] opens no network connection", async () => {
    const ws = await fixture();
    const fetch = vi.spyOn(globalThis, "fetch");
    await info(ws.root);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("marks a build from a checkout and names no delivery files there", () => {
    const facts = toolFacts({ versions: { node: "24.1.0" }, platform: "linux", arch: "x64" }, undefined);
    expect(facts.build).toEqual({ development: true, platform: "linux", arch: "x64" });
    expect(facts.runtime).toEqual({ node: "24.1.0" });
    expect(facts.license).toEqual({ notice: [...PRODUCT_LICENSE] });
    expect(facts.documentation).toEqual({ online: ONLINE_DOCUMENTATION, releases: RELEASES });
  });
});
