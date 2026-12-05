// Cross-access scenarios of tool.clients (SR-265 AK15): the same survey of the agent clients from every access, which
// changes nothing. Claude Desktop's file lies outside the copy (../../clients.ts).
import { expect } from "vitest";
import { clientsWith, decisionsOf, desktopText } from "../../clients.js";
import { scenariosOf } from "../../scenario.js";

const OTHER_SERVER =
  '{\n  "mcpServers": {\n    "weather": { "command": "/opt/weather/bin/server" }\n  }\n}\n';
const FAULTY = '{\n  "mcpServers": {\n    "weather": { "env": { "TOKEN": "secret-value" } ,, }\n  }\n}\n';

scenariosOf("tool.clients", [
  {
    name: "surveys the clients and changes nothing",
    tag: "[SR-265/AK-kqgm]",
    input: {},
    expect: "output",
    prepare: async () => {
      await clientsWith(OTHER_SERVER);
    },
    after: async (_copy, access) => {
      expect([access, await desktopText(), await decisionsOf()]).toEqual([access, OTHER_SERVER, "none"]);
    },
  },
  {
    name: "explains a file it cannot read without its content",
    tag: "[SR-265/AK-kqgm]",
    input: {},
    expect: "output",
    prepare: async () => {
      await clientsWith(FAULTY);
    },
    after: async (_copy, access) => {
      expect([access, await desktopText()]).toEqual([access, FAULTY]);
    },
    check: (results) => {
      expect(JSON.stringify(results["core"]?.outcome)).not.toContain("secret-value");
    },
  },
]);
