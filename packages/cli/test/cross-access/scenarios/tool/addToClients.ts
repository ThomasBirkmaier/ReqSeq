// Cross-access scenarios of tool.addToClients (SR-265 AK15): every access adds the same entry to Claude Desktop's
// file, keeps the other servers and remembers the decision; a client it cannot add to gives the same error.
import { expect } from "vitest";
import { clientsWith, decisionsOf, desktopText } from "../../clients.js";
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
    name: "refuses a client named twice",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["claude-desktop", "claude-desktop"] },
    expect: "error",
    check: (results) => {
      expect(results["core"]?.outcome).toMatchObject({ error: { code: "input.invalid" } });
    },
  },
]);
