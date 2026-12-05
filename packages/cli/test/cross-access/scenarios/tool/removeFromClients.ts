// Cross-access scenarios of tool.removeFromClients (SR-265 AK15): every access takes ReqSeq's entry out of Claude
// Desktop's file, keeps the other servers and remembers the decline, and removes it from Claude Code and Codex CLI
// through the fakes of their commands.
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

const WITH_REQSEQ = JSON.stringify(
  {
    mcpServers: {
      weather: { command: "/opt/weather/bin/server" },
      reqseq: { command: "/opt/reqseq/node", args: ["/opt/reqseq/cli/dist/bin.js", "mcp", "--recent"] },
    },
  },
  null,
  2,
);

scenariosOf("tool.removeFromClients", [
  {
    name: "takes ReqSeq out of Claude Desktop and keeps the other servers",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["claude-desktop"] },
    expect: "output",
    prepare: async () => {
      await clientsWith(WITH_REQSEQ);
    },
    after: async (_copy, access) => {
      const servers = (JSON.parse(await desktopText()) as { mcpServers: Record<string, unknown> }).mcpServers;
      expect([access, Object.keys(servers), await decisionsOf()]).toEqual([
        access,
        ["weather"],
        { "claude-desktop": "declined" },
      ]);
    },
  },
  {
    name: "removes ReqSeq from Claude Code and Codex CLI through their commands, whatever program it names",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["claude-code", "codex-cli"] },
    expect: "output",
    prepare: async () => {
      await commandClientsWith({
        claudeCode: JSON.stringify({
          mcpServers: { reqseq: { command: "/opt/other/reqseq", args: ["mcp"] } },
        }),
        codex: '[mcp_servers.reqseq]\ncommand = "reqseq"\nargs = ["mcp"]\n',
      });
    },
    after: async (_copy, access) => {
      expect([
        access,
        await textOf(claudeCodeFile()),
        await textOf(codexFile()),
        await decisionsOf(),
      ]).toEqual([
        access,
        expect.not.stringContaining("reqseq") as unknown,
        "",
        { "claude-code": "declined", "codex-cli": "declined" },
      ]);
    },
  },
]);
