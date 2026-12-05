import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureOptions, FixtureWorkspace } from "@reqseq/testkit";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import type { AnyCommand, CommandContext } from "../catalog.js";
import { CommandError, defineTestCommand } from "../catalog.js";
import { loadContracts } from "../runtime/contracts.js";
import { createCommandRuntime } from "../runtime/invoke.js";
import { Workspace } from "../runtime/workspace.js";
import { assertWritable, workspaceAccess } from "./access.js";

// Test-only catalog: the guard in `invoke` is checked with stand-ins that have the effects of the
// real catalog entries. Whether a write command runs while the workspace is read-only is the
// `whileReadOnly` field of its entry (ADR-0002 rule 5, ThomasBirkmaier/ReqSeq-archive#142), never its name.
const entry = (name: string, whileReadOnly?: "refuse" | "allow"): Record<string, unknown> => ({
  name,
  title: "Test command",
  summary: `${name} (test only).`,
  ...(whileReadOnly === undefined
    ? { effect: "read" }
    : { effect: "write-files", whileReadOnly, whileReadOnlyReason: "Stand-in for the tests of the guard." }),
  stage: 1,
  implements: ["SR-011"],
  arguments: [],
  input: { type: "object", additionalProperties: false },
  output: {
    type: "object",
    required: ["ran"],
    properties: { ran: { const: true } },
    additionalProperties: false,
  },
});

const contracts = loadContracts({
  catalog: {
    "reqseq-catalog": 1,
    commands: [entry("test.read"), entry("test.write", "refuse"), entry("test.create", "allow")],
  },
});

const runs: string[] = [];
const stub = (name: string, writes: boolean): AnyCommand =>
  defineTestCommand<Readonly<Record<string, never>>, { readonly ran: boolean }>({
    name,
    run: async (ctx: CommandContext) => {
      runs.push(name);
      if (writes) {
        // A write command writes into the workspace; the guard must stop it before this.
        await fs.writeFile(`${ctx.workspace.root}/written-by-${name}.txt`, "x");
      }
      return { ran: true };
    },
  });

const runtime = createCommandRuntime({
  contracts,
  commands: [stub("test.read", false), stub("test.write", true), stub("test.create", true)],
  validateOutput: true,
});

const fixture = async (options: FixtureOptions = {}): Promise<FixtureWorkspace> => {
  const created = await createFixtureWorkspace({ fixture: "SR-011/split-folder", ...options });
  onTestFinished(() => created.cleanup());
  return created;
};

const open = (root: string): Workspace => {
  const workspace = new Workspace(root);
  onTestFinished(() => workspace.close());
  return workspace;
};

const FAULTY_STATUSES = {
  "model/statuses.yaml": "reqseq-metamodel: 1\nstatuses:\n  - key: draft\n    name: [Draft\n",
};

const exists = async (file: string): Promise<boolean> =>
  fs.access(file).then(
    () => true,
    () => false,
  );

describe("read-only workspace", () => {
  beforeEach(() => {
    runs.length = 0;
  });

  it("[SR-011/AK-jt29] refuses write commands while the metamodel has faulty YAML, and still runs read commands", async () => {
    const ws = await fixture({ files: FAULTY_STATUSES });
    const workspace = open(ws.root);
    const error: unknown = await runtime.invoke("test.write", {}, { workspace }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CommandError);
    expect((error as CommandError).toJSON()).toEqual({
      code: "workspace.read-only",
      message:
        'The workspace is read-only because its metamodel is missing or faulty; "test.write" changes no file. Fix the metamodel files and open the workspace again.',
      details: {
        command: "test.write",
        problems: [
          {
            code: "file.invalid-yaml",
            severity: "error",
            repository: "system",
            file: "model/statuses.yaml",
            line: 4,
            message: expect.stringMatching(/^Invalid YAML at line 4/) as unknown,
          },
        ],
      },
    });
    expect(runs).toEqual([]);
    expect(await exists(ws.path("written-by-test.write.txt"))).toBe(false);
    await expect(runtime.invoke("test.read", {}, { workspace })).resolves.toEqual({ ran: true });
  });

  it("[SR-011/AK-jt29] lets write commands run again once the fixed metamodel is read", async () => {
    const ws = await fixture({ files: FAULTY_STATUSES });
    const workspace = open(ws.root);
    await expect(runtime.invoke("test.write", {}, { workspace })).rejects.toMatchObject({
      code: "workspace.read-only",
    });
    await ws.write(
      "model/statuses.yaml",
      "reqseq-metamodel: 1\nstatuses:\n  - { key: draft, name: Draft, initial: true }\n",
    );
    // Still read-only until the metamodel is read again (watcher or reopening).
    await expect(runtime.invoke("test.write", {}, { workspace })).rejects.toMatchObject({
      code: "workspace.read-only",
    });
    await expect(runtime.invoke("test.write", {}, { workspace: open(ws.root) })).resolves.toEqual({
      ran: true,
    });
  });

  it("[SR-011/AK-vhvd] names a missing metamodel folder as the reason", async () => {
    const ws = await fixture();
    await fs.rm(ws.path("model"), { recursive: true });
    expect(await workspaceAccess(open(ws.root))).toEqual({
      readOnly: true,
      reasons: [
        {
          code: "metamodel.invalid",
          severity: "error",
          file: "reqseq-workspace.yaml",
          message: "Metamodel folder model is missing in repository system",
        },
      ],
    });
  });

  it("gives only errors as reasons, not warnings", async () => {
    const ws = await fixture({ files: FAULTY_STATUSES });
    const access = await workspaceAccess(open(ws.root));
    expect(access.reasons.map((p) => p.code)).toEqual(["file.invalid-yaml"]);
  });

  it("is writable with a valid metamodel", async () => {
    const ws = await fixture();
    const workspace = open(ws.root);
    expect(await workspaceAccess(workspace)).toEqual({ readOnly: false, reasons: [] });
    await expect(assertWritable(workspace, "test.write")).resolves.toBeUndefined();
  });

  it("runs a write command whose catalog entry allows it while read-only, as workspace.init", async () => {
    const ws = await createFixtureWorkspace();
    onTestFinished(() => ws.cleanup());
    // No workspace yet: the command creates one.
    await expect(runtime.invoke("test.create", {}, { workspace: open(ws.root) })).resolves.toEqual({
      ran: true,
    });
    const faulty = await fixture({ files: FAULTY_STATUSES });
    await expect(runtime.invoke("test.create", {}, { workspace: open(faulty.root) })).resolves.toEqual({
      ran: true,
    });
    expect(await exists(faulty.path("written-by-test.create.txt"))).toBe(true);
  });

  it("allows only workspace.init, workspace.markOpened, workspace.forget, tool.guide and the client commands while read-only in the product catalog, until an SR decides otherwise", () => {
    const writes = loadContracts().commands.filter((c) => c.effect === "write-files");
    // tool.guide writes only the skill file, which the tool writes also while it refuses write commands (SR-229 AK8).
    // workspace.markOpened and workspace.forget write only the user's list of recent workspaces, no file of
    // the workspace (SR-250, SR-256). The client commands write only outside every workspace (SR-265 AK14, ADR-0022).
    expect(writes.filter((c) => c.whileReadOnly === "allow").map((c) => c.name)).toEqual([
      "workspace.init",
      "workspace.markOpened",
      "workspace.forget",
      "tool.guide",
      "tool.addToClients",
      "tool.removeFromClients",
      "tool.declineClients",
    ]);
  });

  it("passes a missing workspace file on unchanged to write commands", async () => {
    const ws = await createFixtureWorkspace();
    onTestFinished(() => ws.cleanup());
    await expect(runtime.invoke("test.write", {}, { workspace: open(ws.root) })).rejects.toMatchObject({
      code: "workspace.not-found",
    });
  });
});
