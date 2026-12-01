// The read pool of a cold load (ADR-0008, ThomasBirkmaier/ReqSeq-archive#148) end to end: the built binary loads a workspace with
// more element files than the pool's threshold (1,000), so its worker threads read them from
// `dist`, and the process still exits on its own when the command is done.
// Run after `pnpm build` with `pnpm test:e2e`.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CommandOutput, VersionValue } from "@reqseq/core";
import { Workspace, invoke, NORMAL_FORM, versionIn } from "@reqseq/core";
import type { LargeFixtureWorkspace, VersionFunction } from "@reqseq/testkit";
import {
  createFixtureWorkspace,
  defaultStandardModelFile,
  generateLargeWorkspace,
  withoutMissingPin,
  withoutVerificationGaps,
  writeLargeWorkspace,
} from "@reqseq/testkit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cliEnv } from "../support/reqseq.js";

const cliDir = fileURLToPath(new URL("../../", import.meta.url));
const bin = path.join(cliDir, "dist", "bin.js");
// The spawned CLI fails any connection that leaves the machine, like the test process (SR-077).
const blockNetwork = pathToFileURL(
  path.join(cliDir, "..", "..", "scripts", "test-support", "block-network.mjs"),
).href;

const ELEMENTS = 1_200;
/** A process that has not exited by then counts as hanging (for example on a worker left running). */
const EXIT_WITHIN_MS = 20_000;

interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const reqseq = (args: readonly string[], cwd: string): Promise<Run> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", blockNetwork, bin, ...args], {
      cwd,
      stdio: "pipe",
      env: cliEnv(),
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`reqseq ${args.join(" ")} did not exit within ${String(EXIT_WITHIN_MS)} ms`));
    }, EXIT_WITHIN_MS);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
    child.stdin.end();
  });

type Metamodel = CommandOutput<"metamodel.get">;

/** The standard model as `metamodel.get` gives it for a workspace with the generator's model file. */
const standardModel = async (): Promise<Metamodel> => {
  const model = await createFixtureWorkspace({
    files: {
      "reqseq-workspace.yaml":
        'reqseq-workspace: 1\nname: Model\nrepositories:\n  - { name: system, url: "x" }\nmetamodel: { repository: system, path: metamodel }\n',
      "metamodel/standard-model.yaml": await fs.readFile(defaultStandardModelFile, "utf8"),
    },
  });
  const workspace = new Workspace(model.root);
  try {
    return (await invoke("metamodel.get", {}, { workspace })) as Metamodel;
  } finally {
    await workspace.close();
    await model.cleanup();
  }
};

/**
 * Core's version (ADR-0005) for the generator, from the effective properties of each type: the
 * check compares the stored versions with the current ones (SR-025), so they must be core's.
 */
const versionOf =
  (metamodel: Metamodel): VersionFunction =>
  ({ type, text, properties }) => {
    const keys = new Set(metamodel.types.find((t) => t.key === type)?.properties ?? []);
    return versionIn(
      {
        text,
        properties: properties as Readonly<Record<string, VersionValue>>,
        definitions: metamodel.properties
          .filter((p) => keys.has(p.key))
          .map((p) => ({
            key: p.key,
            kind: p.kind,
            ...(p.content === undefined ? {} : { content: p.content }),
          })),
        files: [],
      },
      NORMAL_FORM,
    );
  };

let fixture: LargeFixtureWorkspace;

beforeAll(async () => {
  if (!existsSync(bin)) {
    throw new Error(`${bin} is missing: run \`pnpm build\` before \`pnpm test:e2e\``);
  }
  const version = versionOf(await standardModel());
  fixture = await writeLargeWorkspace(
    generateLargeWorkspace({ version, elements: ELEMENTS, relations: ELEMENTS * 2 }),
  );
}, 120_000);

afterAll(async () => {
  await fixture.cleanup();
});

describe("cold load in worker threads (ADR-0008, ThomasBirkmaier/ReqSeq-archive#148)", () => {
  it("checks a workspace of 1,200 element files and exits", async () => {
    const run = await reqseq(["workspace", "check", "--json"], fixture.workspaceRoot);
    expect(run.stderr).toBe("");
    expect(run.code).toBe(0);
    const output = JSON.parse(run.stdout) as {
      ok: boolean;
      problems: { code: string }[];
      checkedElements: number;
    };
    expect(output).toMatchObject({ ok: true, checkedElements: ELEMENTS });
    // The generated requirements that got no derivation are hints (SR-022 AK6), and the workspace file
    // names no evidence location (SR-230 AK1) and no pinned ReqSeq version (SR-255 AK3); nothing else is reported.
    expect(
      withoutMissingPin(withoutVerificationGaps(output.problems)).filter((p) => p.code !== "trace.no-parent"),
    ).toEqual([]);
  });
});
