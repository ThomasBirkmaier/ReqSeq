// Cross-access scenarios of workspace.init, in addition to the default one (cross-access.test.ts).
import { PRODUCT_VERSION } from "@reqseq/core";
import { scenariosOf } from "../../scenario.js";

/** The places of the skill files (D-079). */
const SKILLS = [
  ".claude/skills/managing-requirements/SKILL.md",
  ".agents/skills/managing-requirements/SKILL.md",
  ".claude/skills/following-practices/SKILL.md",
  ".agents/skills/following-practices/SKILL.md",
];

/** The empty file that keeps the new evidence folder in Git (SR-230 AK4). */
const KEEP = "evidence/.gitkeep";

// `path` is a localPath: the CLI makes it absolute from its current folder (the root here), API and MCP
// take it relative to the root, so all four write into the same folder of their copy.
scenariosOf("workspace.init", [
  {
    name: "new folder",
    // The next steps name the new workspace, the same in every access (SR-226 AK2, AK4).
    tag: "[SR-226/AK-sz63] [SR-226/AK-whxq]",
    fixture: { files: { "new/.keep": "" } },
    input: { path: "new", name: "New" },
    expect: "output",
  },
  {
    name: "root of call",
    fixture: { files: { ".keep": "" } },
    input: { path: ".", name: "New" },
    expect: "output",
  },
  {
    name: "skill files and evidence location",
    // The same skill files at their four places and the evidence folder, each listed among the files, and the evidence location `evidence` in every access.
    tag: "[SR-229/AK-x7d8] [SR-014/AK-yh7s] [SR-230/AK-x4g5]",
    fixture: { files: { "new/.keep": "" } },
    input: { path: "new", name: "New" },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome, changed, files }] of Object.entries(results)) {
        const listed = "output" in outcome ? (outcome.output as { files: string[] }).files : [];
        const workspaceFile = Object.entries(files).find(([name]) =>
          name.endsWith("new/reqseq-workspace.yaml"),
        );
        if (
          !SKILLS.every((skill) => listed.includes(skill)) ||
          !SKILLS.every((skill) => changed.some((name) => name.endsWith(`new/${skill}`))) ||
          !listed.includes(KEEP) ||
          !changed.some((name) => name.endsWith(`new/${KEEP}`)) ||
          !(workspaceFile?.[1] ?? "").includes("evidence:\n  - repository: new\n    path: evidence\n")
        ) {
          throw new Error(
            `${access}: no skill file, evidence folder or evidence location: ${listed.join(", ")}`,
          );
        }
      }
    },
  },
  {
    name: "evidence folder not created",
    // The metamodel folder takes the path of `.gitkeep`: the workspace is created and the same warning says why.
    tag: "[SR-230/AK-x4g5]",
    fixture: { files: { "new/.keep": "" } },
    input: { path: "new", name: "New", metamodel: { path: KEEP } },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const output = "output" in outcome ? (outcome.output as { problems?: { code: string }[] }) : {};
        if (!(output.problems ?? []).some((p) => p.code === "workspace.evidence-folder-not-created")) {
          throw new Error(`${access}: no warning that the evidence folder was not created`);
        }
      }
    },
  },
  {
    name: "existing metamodel",
    // A metamodel already in the metamodel folder is taken as it is: no standard model, its number of files and
    // its errors apart from the problems of the call, the same in every access.
    tag: "[SR-014/AK-yh7s]",
    fixture: {
      files: { "new/metamodel/tool.yaml": "a: [\n", "new/metamodel/own.yaml": "reqseq-metamodel: 1\n" },
    },
    input: { path: "new", name: "New" },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome, changed }] of Object.entries(results)) {
        const output =
          "output" in outcome
            ? (outcome.output as {
                existingMetamodel?: { files: number; problems: unknown[] };
                problems?: unknown[];
              })
            : {};
        if (
          output.existingMetamodel?.files !== 2 ||
          output.existingMetamodel.problems.length === 0 ||
          (output.problems ?? []).length > 0 ||
          changed.some((name) => name.includes("new/metamodel/"))
        ) {
          throw new Error(`${access}: the existing metamodel was not taken as it is: ${changed.join(", ")}`);
        }
      }
    },
  },
  {
    name: "pinned ReqSeq version",
    // The version of ReqSeq as the unquoted line reqseq-version of the new workspace file, the same in every access.
    tag: "[SR-255/AK-q6f0] [SR-014/AK-yh7s]",
    fixture: { files: { "new/.keep": "" } },
    input: { path: "new", name: "New" },
    expect: "output",
    check: (results) => {
      for (const [access, { files }] of Object.entries(results)) {
        const workspaceFile = Object.entries(files).find(([name]) =>
          name.endsWith("new/reqseq-workspace.yaml"),
        );
        if (!(workspaceFile?.[1] ?? "").includes(`\nreqseq-version: ${PRODUCT_VERSION}\n`)) {
          throw new Error(`${access}: no pinned ReqSeq version in the workspace file`);
        }
      }
    },
  },
  {
    name: ".mcp.json on request",
    // The entry of workspace.connectAgent for this system, listed among the files, with the entry for the other
    // system in the output, the same in every access (SR-227 AK8, SR-014 AK1).
    tag: "[SR-227/AK-c8jg] [SR-014/AK-yh7s]",
    fixture: { files: { "new/.keep": "" } },
    input: { path: "new", name: "New", skill: false, mcpJson: true },
    expect: "output",
    check: (results) => {
      const system = process.platform === "win32" ? "windows" : "macos-linux";
      for (const [access, { outcome, changed, files }] of Object.entries(results)) {
        const output =
          "output" in outcome
            ? (outcome.output as { files: string[]; mcpJson?: { written?: string; entries: unknown[] } })
            : { files: [] };
        const written = Object.entries(files).find(([name]) => name.endsWith("new/.mcp.json"))?.[1] ?? "";
        if (
          !output.files.includes(".mcp.json") ||
          !changed.some((name) => name.endsWith("new/.mcp.json")) ||
          output.mcpJson?.written !== system ||
          output.mcpJson.entries.length !== 1 ||
          !written.endsWith("}\n") ||
          !written.includes('"reqseq"')
        ) {
          throw new Error(`${access}: no .mcp.json for ${system}: ${output.files.join(", ")}`);
        }
      }
    },
  },
  {
    name: "no .mcp.json without the option",
    tag: "[SR-227/AK-c8jg]",
    fixture: { files: { "new/.keep": "" } },
    input: { path: "new", name: "New", skill: false },
    expect: "output",
    check: (results) => {
      for (const [access, { changed }] of Object.entries(results)) {
        if (changed.some((name) => name.endsWith(".mcp.json"))) {
          throw new Error(`${access}: .mcp.json written without the option`);
        }
      }
    },
  },
  {
    name: "practices on request",
    // The folder reqseq-practices at the Git root, every file listed, the same in every access (SR-270 AK1).
    tag: "[SR-270/AK-vv1p] [SR-014/AK-yh7s]",
    fixture: { files: { "new/.keep": "" }, git: true },
    input: { path: "new", name: "New", skill: false, practices: true },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome, changed }] of Object.entries(results)) {
        const output =
          "output" in outcome
            ? (outcome.output as { files: string[]; practices?: { path: string } })
            : { files: [] };
        const listed = output.files.filter((file) => file.startsWith("../reqseq-practices/"));
        const written = changed.filter((name) => name.includes("reqseq-practices/"));
        if (
          output.practices?.path !== "../reqseq-practices" ||
          listed.length !== 30 ||
          written.length !== 30 ||
          !listed.includes("../reqseq-practices/reqseq-workspace.yaml")
        ) {
          throw new Error(`${access}: the practices were not written: ${output.files.join(", ")}`);
        }
      }
    },
  },
  {
    name: "no practices without the option",
    // Nothing named reqseq-practices, and nothing left out in the workspace file (SR-270 AK3).
    tag: "[SR-270/AK-b4sq]",
    fixture: { files: { ".keep": "" }, git: true },
    input: { path: ".", name: "New", skill: false },
    expect: "output",
    check: (results) => {
      for (const [access, { changed, files }] of Object.entries(results)) {
        const workspaceFile = Object.entries(files).find(([name]) => name.endsWith("reqseq-workspace.yaml"));
        if (
          changed.some((name) => name.includes("reqseq-practices")) ||
          (workspaceFile?.[1] ?? "").includes("ignore")
        ) {
          throw new Error(`${access}: reqseq-practices written or left out without the option`);
        }
      }
    },
  },
  {
    name: "practices without Git",
    // No folder, the same warning naming the workspace folder, and the workspace created (SR-270 AK4).
    tag: "[SR-270/AK-tg2w]",
    fixture: { files: { "new/.keep": "" } },
    input: { path: "new", name: "New", skill: false, practices: true },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome, changed }] of Object.entries(results)) {
        const output =
          "output" in outcome ? (outcome.output as { problems?: { code: string; file?: string }[] }) : {};
        const warning = (output.problems ?? []).find((p) => p.code === "workspace.practices-not-written");
        if (warning?.file !== "." || changed.some((name) => name.includes("reqseq-practices"))) {
          throw new Error(`${access}: no warning that the practices were not written`);
        }
      }
    },
  },
  { name: "existing workspace", input: { path: ".", name: "Again" }, expect: "error" },
]);
