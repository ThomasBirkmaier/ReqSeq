// Cross-access scenarios of tool.declineClients (SR-265 AK15): every access remembers the same decline and touches
// no client's file.
import { expect } from "vitest";
import { clientsWith, decisionsOf, desktopText } from "../../clients.js";
import { scenariosOf } from "../../scenario.js";

scenariosOf("tool.declineClients", [
  {
    name: "remembers that ReqSeq is not offered to the clients again",
    tag: "[SR-265/AK-kqgm]",
    input: { clients: ["codex-cli", "claude-desktop"] },
    expect: "output",
    prepare: async () => {
      await clientsWith(undefined);
    },
    after: async (_copy, access) => {
      expect([access, await desktopText(), await decisionsOf()]).toEqual([
        access,
        "none",
        { "claude-desktop": "declined", "codex-cli": "declined" },
      ]);
    },
  },
]);
