// Cross-access scenarios of tool.addToClients (SR-265 AK15): every access adds the same entry to Claude Desktop's
// file, keeps the other servers and remembers the decision; it adds the entry to Claude Code and Codex CLI through
// the fakes of their commands; a client it cannot add to gives the same error, with the same error output.
import { FAKE_ERROR_OUTPUT } from "@reqseq/testkit";
import { expect } from "vitest";
import {
  claudeCodeFile,
  clientsWith,
  codexFile,
  commandClientsWith,
  decisionsOf,
  desktopText,
  textOf,
} from "../../clients.js";
import { scenariosOf } from "../../scenario.js";

const OTHER_SERVER =
  '{\n  "mcpServers": {\n    "weather": { "command": "/opt/weather/bin/server" }\n  }\n}\n';

scenariosOf("tool.addToClients", [
  {
    name: "adds ReqSeq to Claude Desktop and keeps the other servers",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["claude-desktop"] },
    expect: "output",
    prepare: async () => {
      await clientsWith(OTHER_SERVER);
    },
    after: async (_copy, access) => {
      const servers = (JSON.parse(await desktopText()) as { mcpServers: Record<string, unknown> }).mcpServers;
      expect([access, Object.keys(servers).sort(), await decisionsOf()]).toEqual([
        access,
        ["reqseq", "weather"],
        { "claude-desktop": "agreed" },
      ]);
    },
  },
  {
    name: "refuses a client that is not found and changes nothing",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["codex-cli"] },
    expect: "error",
    prepare: async () => {
      await clientsWith(OTHER_SERVER);
    },
    after: async (_copy, access) => {
      expect([access, await desktopText(), await decisionsOf()]).toEqual([access, OTHER_SERVER, "none"]);
    },
    check: (results) => {
      expect(results["core"]?.outcome).toMatchObject({ error: { code: "clients.not-done" } });
    },
  },
  {
    name: "adds ReqSeq to Claude Code and Codex CLI through their commands",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["claude-code", "codex-cli"] },
    expect: "output",
    prepare: async () => {
      await commandClientsWith({ codex: '[mcp_servers.weather]\ncommand = "/opt/weather"\n' });
    },
    after: async (_copy, access) => {
      const code = JSON.parse(await textOf(claudeCodeFile())) as { mcpServers: Record<string, unknown> };
      expect([access, Object.keys(code.mcpServers), await textOf(codexFile()), await decisionsOf()]).toEqual([
        access,
        ["reqseq"],
        expect.stringMatching(/^\[mcp_servers\.weather\][^]*\[mcp_servers\.reqseq\]/),
        { "claude-code": "agreed", "codex-cli": "agreed" },
      ]);
    },
  },
  {
    name: "names the error output of a command of a client that failed",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["claude-code"] },
    expect: "error",
    prepare: async () => {
      await commandClientsWith({}, { add: "fail" });
    },
    check: (results) => {
      expect(results["core"]?.outcome).toMatchObject({
        error: {
          code: "clients.not-done",
          details: {
            clients: [
              {
                client: "claude-code",
                done: false,
                reason: "The command claude mcp add ended with exit code 1",
                errorOutput: Array.from(FAKE_ERROR_OUTPUT).slice(-2_000).join(""),
              },
            ],
          },
        },
      });
    },
  },
  {
    name: "refuses a client named twice",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["claude-desktop", "claude-desktop"] },
    expect: "error",
    check: (results) => {
      expect(results["core"]?.outcome).toMatchObject({ error: { code: "input.invalid" } });
    },
  },
]);
