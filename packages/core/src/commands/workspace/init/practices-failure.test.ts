// workspace.init with `practices` when the file system fails while the folder is written (SR-270 AK4): the workspace
// stays created, nothing named reqseq-practices that ReqSeq made is left, and the warning names what is left behind.
// The staging folder of the files block is replaced for this file only.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { parse } from "yaml";
import type { InvokedOutput } from "../../../catalog.js";
import { CommandError } from "../../../catalog.js";
import type * as Files from "../../../files/index.js";
import type { StagedFolder } from "../../../files/index.js";
import { invoke } from "../../../runtime/invoke.js";
import { Workspace } from "../../../runtime/workspace.js";
import { WORKSPACE_FILE } from "../../../workspace/index.js";

/** How the staging folder of the next call behaves. */
const staging = vi.hoisted(
  (): {
    write?: (() => Promise<string>) | undefined;
    open?: (() => Promise<never>) | undefined;
    publish: (parent: string) => Promise<void>;
    left: readonly string[];
  } => ({ publish: () => Promise.resolve(), left: [] }),
);

vi.mock("../../../files/index.js", async (actual) => {
  const files = await actual<typeof Files>();
  return {
    ...files,
    openStagedFolder: async (parent: string, name: string): Promise<StagedFolder> => {
      await staging.open?.();
      const real = await files.openStagedFolder(parent, name);
      return {
        staging: real.staging,
        write: (...args) => staging.write?.() ?? real.write(...args),
        publish: () => staging.publish(parent),
        discard: async () => [...(await real.discard()), ...staging.left],
      };
    },
  };
});

const reject = (error: Error) => () => Promise.reject(error);

const run = async (folder: string): Promise<{ out: InvokedOutput<"workspace.init">; root: string }> => {
  const ws = await createFixtureWorkspace({
    files: { ".git/HEAD": "ref: refs/heads/main\n", ".git/objects/.keep": "", ".git/refs/.keep": "" },
  });
  onTestFinished(() => ws.cleanup());
  const workspace = new Workspace(ws.root);
  onTestFinished(() => workspace.close());
  const out = (await invoke(
    "workspace.init",
    { path: folder, name: "W", skill: false, practices: true },
    { workspace },
  )) as InvokedOutput<"workspace.init">;
  return { out, root: ws.root };
};

const warning = (folder: string, reason: string) => [
  {
    code: "workspace.practices-not-written",
    severity: "warning",
    message: `The practices were not written: ${folder}: ${reason}`,
    file: folder,
  },
];

describe("workspace.init when the practices cannot be written", () => {
  it("[SR-270/AK-tg2w] keeps the workspace, leaves nothing at the place and gives the reason of a refusal or only the code", async () => {
    for (const [error, reason] of [
      [
        new CommandError("file.read-only", "Not written: x.md; the folder is not writable."),
        "x.md; the folder is not writable",
      ],
      [
        Object.assign(new Error("/an/absolute/path"), { code: "ENOSPC" }),
        "the file system refused it (ENOSPC)",
      ],
      [new Error("/an/absolute/path"), "the file system refused it (unknown)"],
    ] as const) {
      staging.write = reject(error);
      staging.publish = () => Promise.resolve();
      staging.left = [];
      const { out, root } = await run("spec");
      expect(out.files).toEqual([
        "metamodel/standard-model.yaml",
        WORKSPACE_FILE,
        "evidence/.gitkeep",
        ".gitignore",
      ]);
      expect(out.practices).toBeUndefined();
      expect(out.problems).toEqual(warning("../reqseq-practices", reason));
      expect((await fs.readdir(root)).sort()).toEqual([".git", "spec"]);
    }
    staging.write = undefined;
  });

  it("[SR-270/AK-tg2w] writes nothing when the staging folder cannot be created", async () => {
    staging.open = reject(Object.assign(new Error("/an/absolute/path"), { code: "EACCES" }));
    const { out, root } = await run("spec");
    staging.open = undefined;
    expect(out.problems).toEqual(warning("../reqseq-practices", "the file system refused it (EACCES)"));
    expect((await fs.readdir(root)).sort()).toEqual([".git", "spec"]);
  });

  it("[SR-270/AK-tg2w] names a staging folder or a claim it cannot remove, and asks to remove it", async () => {
    staging.publish = reject(Object.assign(new Error("x"), { code: "EIO" }));
    staging.left = ["reqseq-practices.0a1b2c3d.reqseq-tmp"];
    const kept = await run("spec");
    expect(kept.out.problems).toEqual(
      warning(
        "../reqseq-practices",
        "the file system refused it (EIO); ReqSeq left ../reqseq-practices.0a1b2c3d.reqseq-tmp behind: remove it, as a workspace there may read it as elements",
      ),
    );
    // A claim that stays is the tool's own: its error is the reason, not that something is there.
    staging.publish = async (parent) => {
      await fs.mkdir(path.join(parent, "reqseq-practices"));
      throw Object.assign(new Error("x"), { code: "EXDEV" });
    };
    staging.left = ["reqseq-practices"];
    const claimed = await run("spec");
    expect(claimed.out.problems).toEqual(
      warning(
        "../reqseq-practices",
        "the file system refused it (EXDEV); ReqSeq left ../reqseq-practices behind: remove it, as a workspace there may read it as elements",
      ),
    );
    staging.left = [];
  });

  it("[SR-270/AK-tg2w] names something that appeared at the place meanwhile as such", async () => {
    staging.publish = async (parent) => {
      await fs.writeFile(path.join(parent, "reqseq-practices"), "someone else's");
      throw Object.assign(new Error("x"), { code: "EEXIST" });
    };
    staging.left = [];
    const { out, root } = await run("spec");
    expect(out.problems).toEqual(
      warning(
        "../reqseq-practices",
        "something named reqseq-practices is already there, and ReqSeq replaces nothing there",
      ),
    );
    expect(await fs.readFile(path.join(root, "reqseq-practices"), "utf8")).toBe("someone else's");
  });

  it("[SR-270/AK-dczm] leaves the folder out of a workspace at the Git root also when it is not written", async () => {
    staging.publish = reject(Object.assign(new Error("x"), { code: "EIO" }));
    staging.left = [];
    const { out, root } = await run(".");
    expect(out.practices).toBeUndefined();
    expect((out.problems ?? []).map((problem) => problem.code)).toEqual(["workspace.practices-not-written"]);
    expect(
      (parse(await fs.readFile(path.join(root, WORKSPACE_FILE), "utf8")) as { ignore?: unknown }).ignore,
    ).toEqual(["reqseq-practices/**"]);
  });
});
