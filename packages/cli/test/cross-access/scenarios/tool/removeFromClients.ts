// Cross-access scenarios of tool.removeFromClients (SR-265 AK15): every access takes ReqSeq's entry out of Claude
// Desktop's file, keeps the other servers and remembers the decline.
import { expect } from "vitest";
import { clientsWith, decisionsOf, desktopText } from "../../clients.js";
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
]);
