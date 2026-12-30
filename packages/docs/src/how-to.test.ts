import { getCommandRuntime } from "@reqseq/core";
import { describe, expect, it } from "vitest";
import type { AccessNames } from "./how-to.js";
import { accessNames, checkHowTos, howToProblems } from "./how-to.js";

const names: AccessNames = {
  inputs: new Map([["trace.chain", new Set(["ref", "limit"])]]),
  violations: () => [],
};

const page = (sections: Record<string, string>, path = "how-to/x.md"): { path: string; text: string } => ({
  path,
  text: [
    "---",
    "title: X",
    "---",
    "Intro.",
    ...Object.entries(sections).map(([h, b]) => `## ${h}\n\n${b}\n`),
  ].join("\n"),
});

const complete = {
  CLI: "```sh\n## not a heading in a block\n```\nText.",
  API: '```http\nPOST /v1/commands/trace.chain\nAuthorization: Bearer <token>\n\n{ "ref": "N-7fe707" }\n```\n\n```http\nPOST /v1/commands/trace.chain\n```',
  MCP: '```json\n{ "name": "trace_chain", "arguments": { "ref": "N-7fe707", "limit": 5 } }\n```\n\n```json\n{ "command": "reqseq", "args": ["mcp"] }\n```',
};

describe("accessNames", () => {
  it("[SR-140/AK-d28g] names what the input schema refuses, and lets a placeholder of an earlier answer stand", () => {
    const { violations } = accessNames(
      [],
      { openapi: { paths: {} }, mcpTools: { tools: [] } },
      getCommandRuntime().contracts,
    );
    const update = { ref: "SR-c67baa", text: "New." };
    expect(
      violations("element.update", { ...update, expectedFileSha256: "<fileSha256 of the answer>" }),
    ).toEqual([]);
    expect(violations("element.update", { ...update, expectedFileSha256: "abc" })).toEqual([
      '/expectedFileSha256 must match pattern "^[0-9a-f]{64}$"',
    ]);
    expect(violations("trace.chain", {})).toEqual(["must have required property 'ref'"]);
  });

  it("takes the inputs of the commands with an API path and an MCP tool", () => {
    const commands = [
      { name: "trace.chain", title: "Show trace chain" },
      { name: "trace.matrix", title: "Show traceability matrix" },
      { name: "element.get", title: "Show element" },
    ] as unknown as Parameters<typeof accessNames>[0];
    const found = accessNames(
      commands,
      {
        openapi: {
          paths: { "/v1/commands/trace.chain": { post: {} }, "/v1/commands/trace.matrix": { post: {} } },
        },
        mcpTools: {
          tools: [
            { name: "trace_chain", inputSchema: { properties: { ref: {} } } },
            { name: "trace_matrix" },
            { name: "element_get", inputSchema: {} },
          ],
        },
      },
      getCommandRuntime().contracts,
    );
    expect(found.inputs).toEqual(
      new Map([
        ["trace.chain", new Set(["ref"])],
        ["trace.matrix", new Set()],
      ]),
    );
  });
});

describe("howToProblems", () => {
  it("accepts a page with every access and names that exist, with or without a section on the web UI", () => {
    expect(howToProblems(page(complete), names)).toEqual([]);
    expect(howToProblems(page({ "Web UI": "Run **Any entry**.", ...complete }), names)).toEqual([]);
  });

  it("names a missing or empty section, an unknown API path, MCP tool and input field", () => {
    const { CLI: _cli, ...withoutCli } = complete;
    expect(
      howToProblems(
        page({
          ...withoutCli,
          API: "```http\nPOST /v1/commands/trace.matrix\n\n{}\n```\n```http\nGET /v1/commands\n```",
          MCP: '```json\n{ "name": "trace_graph", "arguments": {} }\n```\n```json\n{ "name": "trace_chain", "arguments": { "depth": 1 } }\n```\n```json\n{ "name": "trace_chain" }\n```\n```json\n{ "name": "trace_chain", "arguments": null }\n```',
          Other: "",
        }),
        names,
      ),
    ).toEqual([
      'how-to/x.md: no section "## CLI" with its steps, or why it is not possible there',
      "how-to/x.md: ## API: no command trace.matrix in the API and MCP",
      'how-to/x.md: ## API: an http block starts with POST /v1/commands/<command>, not "GET /v1/commands"',
      'how-to/x.md: ## MCP: no MCP tool "trace_graph"',
      "how-to/x.md: ## MCP: trace.chain has no input depth",
    ]);
    expect(howToProblems(page({ ...complete, MCP: "  " }), names)).toEqual([
      'how-to/x.md: no section "## MCP" with its steps, or why it is not possible there',
    ]);
  });
});

describe("howToProblems blocks", () => {
  it("checks API and MCP blocks with a longer or ~ fence and attributes after the language", () => {
    expect(
      howToProblems(
        page({
          ...complete,
          API: '````http title="Request"\nPOST /v1/commands/trace.graph\n````',
          MCP: '~~~json \n{ "name": "trace_chain", "arguments": { "depth": 1 } }\n~~~\n```jsonc\n{ "name": "x" }\n```\n```json\nnull\n```',
        }),
        names,
      ),
    ).toEqual([
      "how-to/x.md: ## API: no command trace.graph in the API and MCP",
      "how-to/x.md: ## MCP: trace.chain has no input depth",
    ]);
  });

  it("reports a block that is no valid JSON", () => {
    const problems = howToProblems(
      page({
        ...complete,
        API: "```http\nPOST /v1/commands/trace.chain\n\n{ ref: 1 }\n```",
        MCP: '```json\n{ "name": "trace_chain", }\n```',
      }),
      names,
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^how-to\/x\.md: ## API: no valid JSON: /);
    expect(problems[1]).toMatch(/^how-to\/x\.md: ## MCP: no valid JSON: /);
  });
});

describe("checkHowTos", () => {
  it("checks the pages of the how-to folder only and throws with every problem", () => {
    const other = { path: "start/get-started.md", text: "No sections." };
    expect(checkHowTos([page(complete), other], names)).toBe(1);
    expect(() => checkHowTos([page({ API: "x" }, "how-to/a.md"), other], names)).toThrow(
      'docs: how-to pages\nhow-to/a.md: no section "## CLI" with its steps, or why it is not possible there\n',
    );
  });
});
