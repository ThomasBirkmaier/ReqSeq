// workspace.init with `mcpJson` when `.mcp.json` cannot be written (SR-227 AK8): the workspace stays created, the
// call does not fail, and the warning names the place and the reason, a refusal by its message and any other
// error only by its code (ADR-0009).
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommandOutput } from "../../../catalog.js";
import { CommandError } from "../../../catalog.js";
import type * as Files from "../../../files/index.js";
import { invoke } from "../../../runtime/invoke.js";
import { Workspace } from "../../../runtime/workspace.js";

const failure = vi.hoisted((): { error: Error } => ({ error: new Error("unset") }));

vi.mock("../../../files/index.js", async (actual) => {
  const files = await actual<typeof Files>();
  return {
    ...files,
    writeFileAtomic: (...args: Parameters<typeof files.writeFileAtomic>) =>
      args[1] === ".mcp.json" ? Promise.reject(failure.error) : files.writeFileAtomic(...args),
  };
});

describe("workspace.init when .mcp.json cannot be written", () => {
  it("[SR-227/AK-c8jg] creates the workspace and warns with the place and the reason", async () => {
    for (const [error, reason] of [
      [new CommandError("internal", "Not written: .mcp.json (EACCES)"), ".mcp.json (EACCES)"],
      [Object.assign(new Error("/an/absolute/path"), { code: "EROFS" }), "EROFS"],
      [new Error("/an/absolute/path"), "unknown"],
    ] as const) {
      failure.error = error;
      const ws = await createFixtureWorkspace();
      onTestFinished(() => ws.cleanup());
      const workspace = new Workspace(ws.root);
      onTestFinished(() => workspace.close());
      const out = (await invoke(
        "workspace.init",
        { path: ws.root, name: "W", skill: false, mcpJson: true },
        { workspace },
      )) as CommandOutput<"workspace.init">;
      expect(out.files).not.toContain(".mcp.json");
      expect(out.problems).toEqual([
        {
          code: "workspace.mcp-json-not-written",
          severity: "warning",
          message: `Not written: .mcp.json: it cannot be written: ${reason}`,
          file: ".mcp.json",
        },
      ]);
      expect(out.mcpJson?.entries).toHaveLength(2);
      expect(out.mcpJson?.written).toBeUndefined();
    }
  });
});
