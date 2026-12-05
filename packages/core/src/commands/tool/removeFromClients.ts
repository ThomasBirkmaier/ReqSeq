// tool.removeFromClients (SR-265 AK7, AK11 for Claude Desktop, AK12, AK13): remembers `declined` first, refusing
// when it cannot, then takes the entry `reqseq` out of Claude Desktop's file after a backup; Claude Code and Codex
// CLI are refused with what to do instead until ReqSeq starts their commands (#2821). `clients/`.
import type { CommandOutput } from "../../catalog.js";
import { defineCommand } from "../../catalog.js";
import { removeFromClients } from "../../clients/clients.js";
import { doneAnswer, doneOrThrow, optionsOf, recordedOrThrow } from "./clients/shared.js";

export default defineCommand({
  name: "tool.removeFromClients",
  answer: ({ clients }) => doneAnswer("Took ReqSeq out of", clients),
  run: async (ctx, input): Promise<CommandOutput<"tool.removeFromClients">> => {
    const options = await optionsOf(ctx);
    const results = recordedOrThrow(await removeFromClients(input.clients, options));
    return { clients: doneOrThrow("tool.removeFromClients", results, "taken out") };
  },
});
