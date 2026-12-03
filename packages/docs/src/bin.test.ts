import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Assemble from "./assemble.js";
import type * as Citations from "./citations.js";
import type * as Codes from "./codes.js";
import type * as CommandExamples from "./command-examples.js";
import type * as Examples from "./examples.js";
import type * as Formats from "./formats.js";
import type * as Reference from "./reference.js";
import type * as Model from "./standard-model.js";

const assembleContent = vi.fn(() => Promise.resolve(["index.md"]));
const referencePages = vi.fn(() => Promise.resolve([{ path: "reference/commands/index.md", text: "" }]));
const generated = { openapi: { paths: {} }, mcpTools: { tools: [] } };
const readGeneratedContracts = vi.fn(() => Promise.resolve(generated));
const guide = [{ path: "index.md", text: "Index." }];
const readGuidePages = vi.fn(() => Promise.resolve(guide));
const checkExamples = vi.fn(() => Promise.resolve(7));
const wordProblems = vi.fn((): string[] => []);
const codes = { problems: {}, errors: {} };
const readProblemCodes = vi.fn(() => Promise.resolve(codes));
const examples = { workspace: [] };
const readExamples = vi.fn(() => Promise.resolve(examples));
const inputs = new Map([["tool.info", {}]]);
const readExampleInputs = vi.fn(() => Promise.resolve(inputs));
const commandExamplesMap = new Map([
  ["tool.info", { input: {}, cli: "reqseq tool info --json", output: "{}" }],
]);
const commandExamples = vi.fn(() => Promise.resolve(commandExamplesMap));
vi.mock("./command-examples.js", async (importOriginal) => ({
  ...(await importOriginal<typeof CommandExamples>()),
  readExampleInputs,
  commandExamples,
}));
const standardModel = { types: [], properties: [], relations: [], statuses: [] };
const readStandardModel = vi.fn(() => Promise.resolve(standardModel));
vi.mock("./standard-model.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Model>()),
  readStandardModel,
}));
const schemaTexts = [{ source: "schemas/x.json", text: "A text (SR-036)." }];
const readSchemaTexts = vi.fn(() => Promise.resolve(schemaTexts));
const specIndex = new Map([["SR-036", { invalid: false, criteria: 3 }]]);
const readSpecIndex = vi.fn(() => Promise.resolve(specIndex));
const checkCitations = vi.fn();
vi.mock("./citations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Citations>()),
  readSchemaTexts,
  readSpecIndex,
  checkCitations,
}));
vi.mock("./assemble.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Assemble>()),
  assembleContent,
}));
vi.mock("./reference.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Reference>()),
  referencePages,
  readGeneratedContracts,
}));
vi.mock("./examples.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Examples>()),
  readGuidePages,
  checkExamples,
  wordProblems,
}));
vi.mock("./formats.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Formats>()),
  readExamples,
}));
vi.mock("./codes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof Codes>()),
  readProblemCodes,
}));

describe("bin", () => {
  // Each test loads bin.js afresh: a load that threw stays cached, and tests run in any order (#2707).
  beforeEach(() => {
    vi.resetModules();
  });

  it("checks the word budget, runs the examples, and writes the guide and the reference into this package's site", async () => {
    vi.stubEnv("REQSEQ_DOCS_BASE", "/base");
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    await import("./bin.js");
    // The runtime of the module instance bin.js loaded, after the reset of the modules.
    const { getCommandRuntime } = await import("@reqseq/core");
    const { contentPaths } = await import("./assemble.js");
    const { runReqseq } = await import("./examples.js");
    const paths = contentPaths(fileURLToPath(new URL("../", import.meta.url)));
    expect(readGuidePages).toHaveBeenCalledWith(paths.guideDir);
    expect(wordProblems).toHaveBeenCalledWith(guide);
    expect(checkExamples).toHaveBeenCalledWith(guide, runReqseq);
    expect(readSchemaTexts).toHaveBeenCalledWith(paths.repoRoot);
    expect(readSpecIndex).toHaveBeenCalledWith(getCommandRuntime(), join(paths.repoRoot, "spec"));
    expect(checkCitations).toHaveBeenCalledWith(
      [{ source: "docs/guide/index.md", text: "Index." }, ...schemaTexts],
      specIndex,
    );
    expect(readGeneratedContracts).toHaveBeenCalledWith(paths.repoRoot);
    expect(readProblemCodes).toHaveBeenCalledWith(paths.repoRoot);
    expect(readStandardModel).toHaveBeenCalledWith(paths.repoRoot);
    expect(readExampleInputs).toHaveBeenCalledWith(paths.repoRoot);
    expect(commandExamples).toHaveBeenCalledWith(
      getCommandRuntime().contracts.commands,
      inputs,
      getCommandRuntime(),
    );
    expect(referencePages).toHaveBeenCalledWith(
      {
        runtime: getCommandRuntime(),
        schemas: getCommandRuntime().contracts.schemas,
        examples,
        generated,
        codes,
        standardModel,
        commandExamples: commandExamplesMap,
      },
      "/base",
    );
    expect(assembleContent).toHaveBeenCalledWith(
      paths,
      [{ path: "reference/commands/index.md", text: "" }],
      "/base",
    );
    expect(write).toHaveBeenCalledWith(
      "docs: 7 example commands and 1 command examples passed, 1 files in the content folder\n",
    );
    vi.unstubAllEnvs();
    vi.resetModules();
    await import("./bin.js");
    expect(referencePages).toHaveBeenLastCalledWith(expect.anything(), "/ReqSeq");
    // The offline build that ships with a delivery (SR-141) has base `/`, whatever REQSEQ_DOCS_BASE says.
    vi.stubEnv("REQSEQ_DOCS_OFFLINE", "1");
    vi.stubEnv("REQSEQ_DOCS_BASE", "/base");
    vi.resetModules();
    await import("./bin.js");
    expect(referencePages).toHaveBeenLastCalledWith(expect.anything(), "/");
    vi.unstubAllEnvs();
    write.mockRestore();
  });

  it("fails on a page above the word budget before it runs anything else (#1254)", async () => {
    wordProblems.mockReturnValueOnce(["index.md has 601 words, above the budget of 600"]);
    checkExamples.mockClear();
    vi.resetModules();
    await expect(import("./bin.js")).rejects.toThrow(
      "docs: split or shorten the pages above the word budget:\nindex.md has 601 words, above the budget of 600",
    );
    expect(checkExamples).not.toHaveBeenCalled();
  });
});
