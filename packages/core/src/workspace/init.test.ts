import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { CommandError } from "../catalog.js";
import type * as FilesBlock from "../files/index.js";
import { writeFileAtomic } from "../files/index.js";
import { WORKSPACE_FILE } from "./config.js";
import type { CreatedWorkspace } from "./init.js";
import { EVIDENCE_KEEP_FILE, FALLBACK_REPOSITORY_NAME, createWorkspace, repositoryNameFor } from "./init.js";

// The real files block, with writeFileAtomic wrapped so that a test can make one write fail.
vi.mock("../files/index.js", async (importOriginal) => {
  const original = await importOriginal<typeof FilesBlock>();
  return { ...original, writeFileAtomic: vi.fn(original.writeFileAtomic) };
});

afterEach(() => {
  vi.mocked(writeFileAtomic).mockReset();
});

describe("repositoryNameFor", () => {
  it("builds the main repository's name from the folder name", () => {
    expect(repositoryNameFor("/work/Weather Station")).toBe("weather-station");
    expect(repositoryNameFor("/work/Müller_Ölpumpe.v2")).toBe("muller_olpumpe.v2");
    expect(repositoryNameFor("/work/--Sensor  (Pro)--")).toBe("sensor-pro");
    expect(repositoryNameFor("/work/system")).toBe("system");
  });

  it("falls back to main when the folder name has no letter or digit", () => {
    expect(repositoryNameFor("/work/測試")).toBe(FALLBACK_REPOSITORY_NAME);
    expect(repositoryNameFor("/")).toBe("main");
  });
});

describe("createWorkspace when the workspace file cannot be written", () => {
  const model = { name: "standard-model.yaml", text: "reqseq-metamodel: 1\n" };

  /** Lets the first `failAt - 1` writes through and fails the next one with `error`. */
  const failWrite = async (failAt: number, error: unknown): Promise<void> => {
    const real = (await vi.importActual<typeof FilesBlock>("../files/index.js")).writeFileAtomic;
    let calls = 0;
    vi.mocked(writeFileAtomic).mockImplementation(async (...args) => {
      calls += 1;
      if (calls === failAt) {
        throw error;
      }
      return real(...args);
    });
  };

  const folder = async (): Promise<string> => {
    const ws = await createFixtureWorkspace();
    onTestFinished(() => ws.cleanup());
    return ws.root;
  };

  it("names the metamodel file that was written before, with the code of the failure", async () => {
    await failWrite(2, new CommandError("file.read-only", "Not written: reqseq-workspace.yaml is read-only"));
    const error = await createWorkspace(await folder(), { name: "W", metamodelFile: model }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(CommandError);
    expect(error).toMatchObject({
      code: "file.read-only",
      message:
        'Not written: reqseq-workspace.yaml is read-only; metamodel/standard-model.yaml was written already and is left in place; remove it before running "Create workspace" again.',
      details: { written: ["metamodel/standard-model.yaml"] },
    });
  });

  it("passes the failure on unchanged when nothing was written before it, or when it is no CommandError", async () => {
    const readOnly = new CommandError("file.read-only", "Not written", { file: WORKSPACE_FILE });
    await failWrite(1, readOnly);
    const own = { name: "W", metamodel: { repository: "metamodel" }, metamodelFile: model };
    await expect(createWorkspace(await folder(), own)).rejects.toBe(readOnly);
    const plain = new Error("disk gone");
    await failWrite(2, plain);
    await expect(createWorkspace(await folder(), { name: "W", metamodelFile: model })).rejects.toBe(plain);
  });
});

describe("createWorkspace when the evidence folder cannot be created", () => {
  const model = { name: "standard-model.yaml", text: "reqseq-metamodel: 1\n" };

  it("[SR-230/AK-x4g5] keeps the workspace and reports the reason as a warning", async () => {
    const real = (await vi.importActual<typeof FilesBlock>("../files/index.js")).writeFileAtomic;
    for (const [failure, reason] of [
      [
        new CommandError("file.read-only", "Not written: evidence/.gitkeep is read-only."),
        "Not written: evidence/.gitkeep is read-only",
      ],
      [
        new CommandError(
          "file.changed-on-disk",
          "Not written: evidence/.gitkeep already exists. Read it again first",
        ),
        "something is already at evidence/.gitkeep",
      ],
      [Object.assign(new Error("/abs/path"), { code: "EIO" }), "the file system refused it (EIO)"],
      [new Error("/abs/path"), "the file system refused it (unknown)"],
    ] as const) {
      vi.mocked(writeFileAtomic).mockImplementation(async (...args) => {
        if (args[1] === EVIDENCE_KEEP_FILE) {
          throw failure;
        }
        return real(...args);
      });
      const ws = await createFixtureWorkspace();
      onTestFinished(() => ws.cleanup());
      const created = await createWorkspace(ws.root, { name: "W", metamodelFile: model });
      expect(created).toEqual({
        files: ["metamodel/standard-model.yaml", WORKSPACE_FILE, ".gitignore"],
        problems: [
          {
            code: "workspace.evidence-folder-not-created",
            severity: "warning",
            message: `evidence/.gitkeep was not created: ${reason}`,
            file: "evidence",
          },
        ],
      });
      await expect(fs.lstat(ws.path(WORKSPACE_FILE))).resolves.toBeDefined();
    }
  });
});

describe("createWorkspace with the version of ReqSeq (SR-255 AK1)", () => {
  const model = { name: "standard-model.yaml", text: "reqseq-metamodel: 1\n" };

  const created = async (
    reqseqVersion: string | undefined,
  ): Promise<{ readonly text: string; readonly created: CreatedWorkspace }> => {
    const ws = await createFixtureWorkspace();
    onTestFinished(() => ws.cleanup());
    const result = await createWorkspace(ws.root, { name: "W", metamodelFile: model, reqseqVersion });
    return { text: await fs.readFile(ws.path(WORKSPACE_FILE), "utf8"), created: result };
  };

  it("[SR-255/AK-q6f0] writes a version of the form x.y.z as an unquoted line reqseq-version, the format number unchanged", async () => {
    for (const version of ["0.0.0", "0.15.0", "99999.0.10"]) {
      const { text, created: result } = await created(version);
      expect(text.split("\n").slice(0, 3)).toEqual([
        "reqseq-workspace: 1",
        "name: W",
        `reqseq-version: ${version}`,
      ]);
      expect(result.problems).toEqual([]);
    }
  });

  it("[SR-255/AK-q6f0] writes no line for a version of another form, or without a version", async () => {
    for (const version of ["0.16.0-rc.1", "1.2", "01.2.3", "100000.0.0", "1.2.3.4", "", undefined]) {
      const { text, created: result } = await created(version);
      expect(text).toMatch(/^reqseq-workspace: 1\nname: W\nrepositories:/);
      expect(text).not.toContain("reqseq-version");
      expect(result.problems).toEqual([]);
    }
  });
});
