// The skill file `following-practices` (SR-257, guide/practices.ts), as `tool.guide` with `skill` and `write` writes it
// at its two places of D-079: its frontmatter and what it says (AK1), its numbered steps with command-line calls
// (AK2), the precedence between the project's rules, the practices and the agent guide, the takeover, and what to do
// when nothing applies or a call fails (AK3), and that it is the same English text for every workspace with version
// and checksum (AK4); every command in it is a command of the catalog (SR-229 AK6), which
// packages/cli/src/guide-calls.test.ts parses into its input.
// Cross-access: packages/cli/test/cross-access/scenarios/tool/guide.ts.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import type { CommandCatalog } from "../../generated/types.js";
import { STANDARD_MODEL_TEXT } from "../../metamodel/index.js";
import { PRODUCT_VERSION } from "../../product.js";
import { contractsBundle } from "../../runtime/contracts.js";
import { getCommandRuntime, invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";
import { commandLineName } from "./guide/calls.js";
import { PRACTICES_DESCRIPTION, practicesSkillFile } from "./guide/practices.js";
import { SKILL_FILES, identifySkill } from "./guide/skill.js";

const ENTRIES = (contractsBundle.catalog as CommandCatalog).commands;
const [, , PRACTICES, AGENTS_PRACTICES] = SKILL_FILES;

/** A workspace without Git named `name`, with `model` as its metamodel; its real path. */
const workspace = async (name = "Station", model = STANDARD_MODEL_TEXT): Promise<string> => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-practices-")));
  onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(
    path.join(root, "reqseq-workspace.yaml"),
    `reqseq-workspace: 1\nname: ${name}\nrepositories:\n  - { name: main, url: '', main: true }\nmetamodel: { repository: main, path: metamodel }\n`,
  );
  await fs.mkdir(path.join(root, "metamodel"));
  await fs.writeFile(path.join(root, "metamodel", "model.yaml"), model);
  return root;
};

/** Writes the skill files with `tool.guide` and reads `following-practices` at both its places. */
const written = async (root: string): Promise<{ readonly text: string; readonly other: string }> => {
  const ws = new Workspace(root);
  onTestFinished(() => ws.close());
  const out = (await invoke(
    "tool.guide",
    { skill: true, write: true },
    { workspace: ws },
  )) as CommandOutput<"tool.guide">;
  expect(out.guide).toMatch(/^---\nname: managing-requirements\n/);
  const read = (file: string): Promise<string> => fs.readFile(path.join(root, ...file.split("/")), "utf8");
  return { text: await read(PRACTICES), other: await read(AGENTS_PRACTICES) };
};

/** The paragraphs of the body, after the frontmatter. */
const body = (text: string): string => text.slice(text.indexOf("\n---\n") + 5);

describe("the skill file following-practices", () => {
  it("[SR-257/AK-gxn6] is an Agent Skills file named following-practices that says when it applies, what the folder is, how to run ReqSeq on it and what a moment is", async () => {
    const { text, other } = await written(await workspace());
    expect(other).toBe(text);
    const frontmatter = text.slice(0, text.indexOf("\n---\n"));
    expect(frontmatter).toMatch(/^---\nname: following-practices\ndescription: "[^"\n]+"\n/);
    const description = JSON.parse(/^description: (.+)$/m.exec(frontmatter)?.[1] ?? "") as string;
    expect(description).toBe(PRACTICES_DESCRIPTION);
    expect(description.length).toBeLessThanOrEqual(1024);
    // Third person: what it does, and when it applies.
    expect(description).toMatch(
      /^Keeps the ways of working of a practices workspace in reqseq-practices\/\./,
    );
    for (const part of [
      "before every act in the Git repository",
      "writing or changing code",
      "adding a dependency",
      "when the Git repository has a folder reqseq-practices/ with a reqseq-workspace.yaml",
    ]) {
      expect(description).toContain(part);
    }
    const said = body(text);
    for (const part of [
      "The folder `reqseq-practices/` is a ReqSeq workspace with the rules this project keeps for its work.",
      "Run ReqSeq with `--workspace reqseq-practices`, in the pinned ReqSeq version under `reqseq-version` in `reqseq-practices/reqseq-workspace.yaml`, where it pins one.",
      "A moment is an act of the agent that changes the Git repository; every rule derives from the moments it applies at.",
    ]) {
      expect(said).toContain(part);
    }
  });

  it("[SR-257/AK-ytvq] numbers the steps find the moment, read its rules, keep them, with command-line calls on reqseq-practices", async () => {
    const { text } = await written(await workspace());
    const steps = [...body(text).matchAll(/^(\d+)\. (.+)$/gm)].map((m) => [m[1], m[2]]);
    expect(steps.map(([n]) => n)).toEqual(["1", "2", "3"]);
    expect(steps[0]?.[1]).toBe(
      "Find the moment that matches what you are about to do: `reqseq element list --workspace reqseq-practices --where-type moment`.",
    );
    expect(steps[1]?.[1]).toBe(
      "Read the rules of that moment: `reqseq trace related children --refs <moment> --workspace reqseq-practices`, then `reqseq element get <rule> --workspace reqseq-practices` for each. A topic rule says what must hold; the tool rules below it are this project's means for it.",
    );
    expect(steps[2]?.[1]).toBe(
      "Keep every rule in what you change; its acceptance criteria say how a reader sees that it holds.",
    );
    // Every call is a command-line call on reqseq-practices, and no MCP tool name appears.
    const calls = [...text.matchAll(/`(reqseq [^`]+)`/g)].map((m) => m[1] ?? "");
    expect(calls).toHaveLength(3);
    expect(calls.filter((call) => !call.includes(" --workspace reqseq-practices"))).toEqual([]);
    expect(text).not.toMatch(/`[a-z]+_[A-Za-z]+`/);
  });

  it("[SR-257/AK-cwt8] puts the project's rules first and the practices before the agent guide only for its writing rules, says how the practices are taken in, and what to do when none applies or a call fails", async () => {
    const said = body((await written(await workspace())).text);
    for (const part of [
      "The rules of the project itself (CLAUDE.md, README, its process for requirements, tests and changes) take precedence; the practices add to them and never replace a step of the project.",
      'The practices take precedence over the ReqSeq agent guide only for the numbered rules in its section "Writing requirements": where a practice covers the same point as one of these rules, the practice holds; what no practice covers stays as the agent guide says.',
      "In everything else the practices do not take precedence over the agent guide: even for a practice, do not rewrite existing requirements without asking.",
      "Taking the practices into a repository is a change of its own: it sets up every tool rule and fixes or justifies each finding, so that every later change only keeps that state.",
      "If no moment matches what you are about to do, or its moment has no rule, no practice applies to it.",
      "If the folder `reqseq-practices/` is missing, this skill does not apply; do not create the folder on your own.",
      "If a call fails, tell a person and go on by the rules of the project.",
    ]) {
      expect(said).toContain(part);
    }
  });

  it("[SR-257/AK-hncr] is the same English text for every workspace, holds nothing read from one, and carries the version and a checksum", async () => {
    const own = `reqseq-metamodel: 1\ntypes:\n  - { key: zebra-claim, name: Zebra claim, prefix: ZC }\nstatuses:\n  - { key: unpainted, name: Unpainted, initial: true }\n`;
    const [standard, other] = [
      await written(await workspace()),
      await written(await workspace("Quokka yard", own)),
    ];
    expect(other.text).toBe(standard.text);
    expect(standard.text).toBe(practicesSkillFile());
    for (const name of ["Station", "Quokka", "zebra", "unpainted", "ZC"]) {
      expect(standard.text).not.toContain(name);
    }
    // English, in ASCII; the folder, the type key and the words for the rules are fixed texts of the tool.
    expect(standard.text).toMatch(/^[\x20-\x7e\n]*$/);
    for (const fixed of ["`reqseq-practices/`", "--where-type moment", "A topic rule", "the tool rules"]) {
      expect(standard.text).toContain(fixed);
    }
    // Version and checksum, as the skill file managing-requirements carries them.
    expect(standard.text).toContain(`\n  generator: "ReqSeq"\n  reqseq-version: "${PRODUCT_VERSION}"\n`);
    expect(identifySkill(standard.text)).toEqual({ own: true, version: PRODUCT_VERSION, intact: true });
    expect(identifySkill(`${standard.text}More.\n`)).toEqual({
      own: true,
      version: PRODUCT_VERSION,
      intact: false,
    });
    expect(identifySkill(practicesSkillFile("0.0.1"))).toEqual({ own: true, version: "0.0.1", intact: true });
  });

  it("[SR-229/AK-j7mz] names only commands of the command catalog, which this version implements", () => {
    const runtime = getCommandRuntime();
    const byCli = new Map(ENTRIES.map((e) => [commandLineName(e.name), e]));
    const calls = [...practicesSkillFile().matchAll(/`(reqseq [^`]+)`/g)].map((m) => m[1] ?? "");
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      const words = call.split(" ");
      const entry = byCli.get(words.slice(0, 3).join(" "));
      expect(entry, call).toBeDefined();
      expect(runtime.commands.has(entry?.name ?? ""), call).toBe(true);
    }
    // That the command line parses each call into its input is guide-calls.test.ts in packages/cli.
  });
});
