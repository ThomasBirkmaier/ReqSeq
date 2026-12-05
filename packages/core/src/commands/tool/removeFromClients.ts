// tool.removeFromClients (SR-265 AK7, AK9, AK11 to AK13): remembers `declined` first, refusing when it cannot, then
// removes the entry `reqseq` of each named client: from Claude Desktop's file after a backup, and through the own
// commands of Claude Code and Codex CLI. `clients/`.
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
