import { access, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getCommandRuntime, Workspace } from "@reqseq/core";
import { describe, expect, it } from "vitest";
import { checkExamples, pageSteps, readGuidePages, runReqseq, runSteps } from "./examples.js";
import type { AccessNames } from "./how-to.js";
import { REQUIRED_ACCESSES, accessNames, checkHowTos, howToProblems } from "./how-to.js";
import { readGeneratedContracts } from "./reference.js";

const guideDir = fileURLToPath(new URL("../../../docs/guide/", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
/** The Get started page: the first test runs it, and the examples test runs it again before a broken page. */
const GET_STARTED = "start/get-started.md";

/** The names and input schemas of this build. */
const namesOfBuild = async (): Promise<AccessNames> => {
  const { contracts } = getCommandRuntime();
  return accessNames(contracts.commands, await readGeneratedContracts(repoRoot), contracts);
};

describe("guide", () => {
  it("[SR-140/AK-kbzc] the steps of Get started, run in order, create a workspace, a first element and a first chain", async () => {
    const path = GET_STARTED;
    const steps = pageSteps({ path, text: await readFile(join(guideDir, path), "utf8") });
    const cwd = await mkdtemp(join(tmpdir(), "reqseq-get-started-"));
    try {
      expect(await runSteps(path, steps, cwd, runReqseq)).toEqual([]);
      await access(join(cwd, "reqseq-workspace.yaml"));
      const [need] = await readdir(join(cwd, "need"));
      expect(need).toMatch(/^N-[0-9a-f]{12}\.md$/);
      const chain = await runReqseq(
        ["trace", "chain", `N-${need?.slice(-9, -3) ?? ""}`, "--json"],
        cwd,
        new AbortController().signal,
      );
      expect(chain.exitCode).toBe(0);
      const { nodes } = JSON.parse(chain.stdout) as { nodes: { depth: number }[] };
      expect(nodes.length).toBe(2);
      expect(nodes.some((node) => node.depth !== 0)).toBe(true);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("[SR-140/AK-v5p1] every example of the guide runs with this version, and a failing one stops the build", async () => {
    const pages = await readGuidePages(guideDir);
    expect(await checkExamples(pages, runReqseq)).toBeGreaterThanOrEqual(6);
    const broken = {
      path: "start/broken.md",
      text: "```sh\nreqseq workspace init . W\nreqseq element get N-000000\n```",
    };
    // The guide's own pages passed above; only the short Get started page runs again before the broken page, so the
    // test runs the guide once (#2509). The broken page is the first and only failure.
    const passing = pages.filter((page) => page.path === GET_STARTED);
    expect(passing).toHaveLength(1);
    await expect(checkExamples([...passing, broken], runReqseq)).rejects.toThrow(
      /^docs: failing examples\nstart\/broken\.md:3: reqseq element get N-000000: exit code \d+\n/,
    );
    const changed = {
      path: "start/changed.md",
      text: '```sh\nreqseq workspace init . W\n```\n\n```text title="Output"\nNo files.\n```',
    };
    await expect(checkExamples([changed], runReqseq)).rejects.toThrow("the output differs from the page");
  });

  it("[SR-140/AK-v5p1] the build checks that the API paths and MCP tools a how-to names exist in this version", async () => {
    const pages = await readGuidePages(guideDir);
    const names = await namesOfBuild();
    expect(checkHowTos(pages, names)).toBeGreaterThanOrEqual(4);
    const howTo = pages.find((page) => page.path === "how-to/trace-a-requirement.md");
    const text = howTo?.text ?? "";
    const renamed = {
      path: howTo?.path ?? "",
      text: text
        .replace("POST /v1/commands/trace.chain", "POST /v1/commands/trace.tree")
        .replace('"name": "trace_chain"', '"name": "trace_tree"'),
    };
    expect(howToProblems(renamed, names)).toEqual([
      "how-to/trace-a-requirement.md: ## API: no command trace.tree in the API and MCP",
      'how-to/trace-a-requirement.md: ## MCP: no MCP tool "trace_tree"',
    ]);
    // A name that does not exist stops the build.
    expect(() => checkHowTos([renamed], names)).toThrow("docs: how-to pages");
  });

  it("[SR-140/AK-d28g] every how-to shows its task in the CLI, the API and MCP", async () => {
    const pages = await readGuidePages(guideDir);
    const names = await namesOfBuild();
    expect(checkHowTos(pages, names)).toBeGreaterThanOrEqual(4);
    const howTo = pages.find((page) => page.path === "how-to/trace-a-requirement.md");
    expect(howTo).toBeDefined();
    const text = howTo?.text ?? "";
    for (const access of REQUIRED_ACCESSES) {
      const without = { path: howTo?.path ?? "", text: text.replace(`\n## ${access}\n`, "\n## Other\n") };
      expect(howToProblems(without, names)).toEqual([
        `how-to/trace-a-requirement.md: no section "## ${access}" with its steps, or why it is not possible there`,
      ]);
    }
  });

  it("[SR-140/AK-d28g] the command takes the input of every API and MCP call a how-to shows", async () => {
    const pages = await readGuidePages(guideDir);
    const names = await namesOfBuild();
    expect(
      pages.flatMap((page) => (page.path.startsWith("how-to/") ? howToProblems(page, names) : [])),
    ).toEqual([]);
    const path = "how-to/limit-relations-and-list-entries.md";
    const text = pages.find((page) => page.path === path)?.text ?? "";
    const broken = text.replaceAll('["relation.too-few"]', '"relation.too-few"');
    expect(howToProblems({ path, text: broken }, names)).toEqual([
      `${path}: ## API: hint.list refuses its input: /kind must be array`,
      `${path}: ## MCP: hint.list refuses its input: /kind must be array`,
    ]);
  });

  it("[SR-140/AK-d28g] the API and MCP calls of the text guide run in the workspace its CLI steps make", async () => {
    const path = "how-to/write-the-text-of-an-element.md";
    const text = await readFile(join(guideDir, path), "utf8");
    const cwd = await mkdtemp(join(tmpdir(), "reqseq-text-guide-"));
    const workspace = new Workspace(cwd);
    try {
      expect(await runSteps(path, pageSteps({ path, text }), cwd, runReqseq)).toEqual([]);
      await writeFile(join(cwd, "layout.png"), "png");
      const api = [...text.matchAll(/^POST \/v1\/commands\/(\S+)\r?\n\r?\n(.+?)\r?$/gmu)].map(
        ([, command = "", input = ""]) => ({ command, input }),
      );
      const mcp = [...text.matchAll(/^\{ "name": "([^"]+)", "arguments": (.+) \}\r?$/gmu)].map(
        ([, tool = "", input = ""]) => ({ command: tool.replace("_", "."), input }),
      );
      expect([api.length, mcp.length]).toEqual([2, 3]);
      // The page shows the IDs N-7fe707 and SR-c67baa; each run creates others.
      const [need = ""] = await readdir(join(cwd, "need"));
      const [requirement = ""] = await readdir(join(cwd, "system-requirement"));
      const runtime = getCommandRuntime();
      let fileSha256 = "";
      for (const { command, input } of [...api, ...mcp]) {
        const given: unknown = JSON.parse(
          input
            .replace("<fileSha256 of the answer>", fileSha256)
            .replace("N-7fe707", `N-${need.slice(-9, -3)}`)
            .replace("SR-c67baa", `SR-${requirement.slice(-9, -3)}`),
        );
        const answer = (await runtime.invoke(command, given, { workspace })) as {
          fileSha256?: string;
        };
        fileSha256 = answer.fileSha256 ?? fileSha256;
      }
    } finally {
      await workspace.close();
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
