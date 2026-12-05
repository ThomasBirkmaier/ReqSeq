// tool.clients (SR-265 AK1 to AK4): Claude Desktop, Claude Code and Codex CLI on this computer, the entry `reqseq`
// of each, the decision remembered for it and what the desktop shell does at its start. It reads only, starts no
// program, and needs no workspace (AK14): `clients/`.
import type { CommandOutput } from "../../catalog.js";
import { defineCommand } from "../../catalog.js";
import { surveyClients } from "../../clients/clients.js";
import { CLIENT_NAMES } from "../../clients/find.js";
import { counted, sentence } from "../answer.js";
import { optionsOf } from "./clients/shared.js";

export default defineCommand({
  name: "tool.clients",
  answer: ({ clients }) =>
    sentence(
      `Found ${counted(clients.filter((client) => client.found).length, "client")} of ${String(clients.length)}`,
      `ReqSeq's entry of this installation in ${counted(
        clients.filter((client) => client.entry?.kind === "this-installation").length,
        "client",
      )}`,
    ),
  run: async (ctx): Promise<CommandOutput<"tool.clients">> => {
    return surveyClients(CLIENT_NAMES, await optionsOf(ctx));
  },
});
