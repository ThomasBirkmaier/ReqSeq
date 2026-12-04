// Cross-access scenarios of tool.guide (SR-229), in addition to the default one (cross-access.test.ts): the
// same input gives the same guide in every access, for both `names` and without a workspace, with the running and
// the pinned ReqSeq version (AK18), the same skill file with set up the workspace as its first workflow (AK17), the same skill
// file, which says before its first workflow that project rules go first (AK7), and the same write of both skill files
// at their four places in a workspace folder at the root of its Git repository (AK8), with `following-practices` at
// its two places (SR-257 AK1), and the same failure when one place holds a file ReqSeq did not write: the other
// places are written, and the error names each (AK8). That the API and the MCP server refuse a place
// outside the repositories (SR-142, the exception to SR-080 AK2) is local-paths.test.ts. The MCP server
// instructions (AK16) are the same in every access and for a folder with or without a workspace; that the
// MCP server sends them as its instructions is server.test.ts in packages/mcp. The guide holds the rule that a person
// sets the same status again after a change (AK5), and the skill file ends its change workflow with that hint (AK7).
import fs from "node:fs/promises";
import path from "node:path";
import { ONE_REPOSITORY, pinOther } from "../../fixtures.js";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";

const SKILL = ".claude/skills/managing-requirements/SKILL.md";
const AGENTS = ".agents/skills/managing-requirements/SKILL.md";
const PRACTICES = ".claude/skills/following-practices/SKILL.md";
const AGENTS_PRACTICES = ".agents/skills/following-practices/SKILL.md";
/** The places of D-079, in its order. */
const PLACES = [SKILL, AGENTS, PRACTICES, AGENTS_PRACTICES];
const PRECEDENCE = "Project rules take precedence over this skill and the agent guide.";
/**
 * The start of the status rule and its sentence on setting the same status again (SR-229 AK5). The whole rule is
 * `GUIDE_RULES[0]`, which `@reqseq/core` does not export; guide.test.ts in core compares it word for word.
 */
const STATUS_RULE = "- A person decides every status;";
const SAME_STATUS_AGAIN = " This holds for setting the same status again too: ";

/** The start of the MCP server instructions, the same for every folder (SR-229). */
const INSTRUCTIONS_START = "# Working with ReqSeq\n\nThese instructions hold only the rules.";

const instructionsCheck = (results: Readonly<Record<string, Result>>): void => {
  for (const [access, { outcome }] of Object.entries(results)) {
    const text = "output" in outcome ? (outcome.output as { guide: string }).guide : "";
    if (!text.startsWith(INSTRUCTIONS_START) || text.includes("`reqseq ") || text.includes("Reason:")) {
      throw new Error(`${access} did not give the MCP server instructions: ${text.slice(0, 200)}`);
    }
  }
};

scenariosOf("tool.guide", [
  {
    name: "the guide names the running and the pinned ReqSeq version, and that the AI agent reports the difference",
    tag: "[SR-229/AK-rjb1]",
    input: { names: "mcp" },
    expect: "output",
    prepare: (copy) => pinOther(copy.root),
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const guide = "output" in outcome ? (outcome.output as { guide: string }).guide : "";
        if (
          !/\n- ReqSeq version: [^\n]+\.\n- Pinned ReqSeq version: 0\.0\.1\. It is not the ReqSeq version above; the AI agent reports that to a person/.test(
            guide,
          )
        ) {
          throw new Error(`${access} did not name both ReqSeq versions: ${guide.slice(0, 600)}`);
        }
      }
    },
  },
  {
    name: "the guide with command-line calls",
    tag: "[SR-229/AK-p4y6]",
    input: { names: "cli" },
    expect: "output",
  },
  {
    name: "the guide with MCP tool names",
    tag: "[SR-229/AK-p4y6]",
    input: { names: "mcp" },
    expect: "output",
  },
  {
    name: "the guide in a folder without a workspace",
    tag: "[SR-229/AK-hyqj]",
    root: "requirements",
    input: {},
    expect: "output",
    check: (results) => {
      for (const { outcome } of Object.values(results)) {
        const guide = "output" in outcome ? (outcome.output as { guide: string }).guide : "";
        if (!guide.includes("Reason: No reqseq-workspace.yaml") || !guide.includes("reqseq workspace init")) {
          throw new Error(`not the guide without a workspace: ${guide.slice(0, 200)}`);
        }
      }
    },
  },
  {
    name: "the MCP server instructions",
    tag: "[SR-229/AK-gzbz]",
    input: { instructions: true },
    expect: "output",
    check: instructionsCheck,
  },
  {
    name: "the MCP server instructions in a folder without a workspace",
    tag: "[SR-229/AK-gzbz]",
    root: "requirements",
    input: { instructions: true, names: "cli" },
    expect: "output",
    check: instructionsCheck,
  },
  {
    name: "the MCP server instructions together with the skill file",
    tag: "[SR-229/AK-gzbz]",
    input: { instructions: true, skill: true },
    expect: "error",
  },
  {
    name: "the skill file",
    tag: "[SR-229/AK-nrf2]",
    input: { skill: true },
    expect: "output",
    check: (results) => {
      for (const { outcome } of Object.values(results)) {
        const text = "output" in outcome ? (outcome.output as { guide: string }).guide : "";
        if (!text.startsWith("---\nname: managing-requirements\n")) {
          throw new Error(`not the skill file: ${text.slice(0, 200)}`);
        }
        const precedence = text.indexOf(PRECEDENCE);
        if (precedence === -1 || precedence > text.indexOf("\n## ")) {
          throw new Error(`no precedence of project rules before the first workflow: ${text.slice(0, 600)}`);
        }
      }
    },
  },
  {
    name: "the skill file has set up the workspace as its first workflow",
    tag: "[SR-229/AK-whh6]",
    input: { skill: true },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const text = "output" in outcome ? (outcome.output as { guide: string }).guide : "";
        const headings = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
        if (headings[0] !== "First" || headings[1] !== "Set up the workspace") {
          throw new Error(
            `${access}: set up the workspace is not the first workflow: ${headings.join(", ")}`,
          );
        }
      }
    },
  },
  {
    name: "the guide says that a person sets the same status again after a change",
    tag: "[SR-229/AK-tmc3]",
    input: { names: "mcp" },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const guide = "output" in outcome ? (outcome.output as { guide: string }).guide : "";
        const rule = guide.split("\n").find((line) => line.startsWith(STATUS_RULE)) ?? "";
        if (
          !rule.includes(SAME_STATUS_AGAIN) ||
          !rule.includes("proposes setting the status again to a person")
        ) {
          throw new Error(`${access}: no rule on setting the same status again: ${guide.slice(-3000)}`);
        }
      }
    },
  },
  {
    name: "the skill file ends the change workflow with the hint of a change since the status was set",
    tag: "[SR-229/AK-nrf2]",
    input: { skill: true },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const text = "output" in outcome ? (outcome.output as { guide: string }).guide : "";
        const workflow =
          text.split("\n## Change an element whose status is not the initial status\n")[1] ?? "";
        const steps = (workflow.split("\n## ")[0] ?? "").trim().split("\n");
        const last = steps.at(-1) ?? "";
        if (
          !/^\d+\. If the check reports a hint that the element has changed since its status was set,/.test(
            last,
          ) ||
          !last.includes("do not end it yourself") ||
          !/^\d+\. Check the workspace: /.test(steps.at(-2) ?? "")
        ) {
          throw new Error(`${access}: the change workflow does not end with the hint: ${steps.join(" | ")}`);
        }
      }
    },
  },
  {
    name: "writes the skill files at the Git root, which is the workspace folder",
    tag: "[SR-229/AK-v09f]",
    fixture: ONE_REPOSITORY,
    input: { skill: true, write: true },
    expect: "output",
    prepare: async (copy) => {
      // The fixture is a Git repository whose root is the workspace folder.
      await fs.access(path.join(copy.root, ".git", "HEAD"));
    },
    check: (results) => {
      for (const [access, { outcome, changed }] of Object.entries(results)) {
        const places = "output" in outcome ? (outcome.output as { places?: unknown }).places : undefined;
        const expected = PLACES.map((file) => ({ path: file, action: "created" }));
        if (
          JSON.stringify(places) !== JSON.stringify(expected) ||
          !PLACES.every((file) => changed.includes(file))
        ) {
          throw new Error(
            `${access} did not create every place: ${JSON.stringify(places)} ${changed.join(", ")}`,
          );
        }
      }
    },
  },
  {
    name: "fails when one place holds a file ReqSeq did not write, after writing the other places",
    tag: "[SR-229/AK-v09f]",
    fixture: { ...ONE_REPOSITORY, files: { [SKILL]: "# My own skill\n" } },
    input: { skill: true, write: true },
    expect: "error",
    check: (results) => {
      for (const [access, { outcome, changed }] of Object.entries(results)) {
        const error = "error" in outcome ? (outcome.error as { code?: string; message?: string }) : {};
        if (
          error.code !== "file.exists" ||
          !(error.message ?? "").includes(`${SKILL}: not written:`) ||
          !PLACES.slice(1).every((file) => (error.message ?? "").includes(`${file}: created`)) ||
          changed.includes(SKILL) ||
          !PLACES.slice(1).every((file) => changed.includes(file))
        ) {
          throw new Error(
            `${access} did not fail naming each place: ${JSON.stringify(error)} ${changed.join(", ")}`,
          );
        }
      }
    },
  },
  {
    name: "writes the skill file following-practices at both its places, the same text in every access",
    tag: "[SR-257/AK-gxn6]",
    fixture: ONE_REPOSITORY,
    input: { skill: true, write: true },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome, files }] of Object.entries(results)) {
        const guide = "output" in outcome ? (outcome.output as { guide: string }).guide : "";
        const [claude, agents] = [files[PRACTICES] ?? "", files[AGENTS_PRACTICES] ?? ""];
        if (
          !claude.startsWith("---\nname: following-practices\n") ||
          !claude.includes("--workspace reqseq-practices") ||
          agents !== claude ||
          !guide.startsWith("---\nname: managing-requirements\n")
        ) {
          throw new Error(
            `${access} did not write following-practices at both places: ${claude.slice(0, 300)}`,
          );
        }
      }
    },
  },
]);
