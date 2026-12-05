// tool.declineClients (SR-265 AK12): remembers `declined` for the named clients, refusing and changing nothing
// when it cannot; no file of a client changes. `clients/`.
import type { CommandOutput } from "../../catalog.js";
import { defineCommand } from "../../catalog.js";
import { declineClients } from "../../clients/clients.js";
import { doneAnswer, doneOrThrow, optionsOf, recordedOrThrow } from "./clients/shared.js";

export default defineCommand({
  name: "tool.declineClients",
  answer: ({ clients }) => doneAnswer("Recorded the decline of", clients),
  run: async (ctx, input): Promise<CommandOutput<"tool.declineClients">> => {
    const options = await optionsOf(ctx);
    const results = recordedOrThrow(await declineClients(input.clients, options));
    return { clients: doneOrThrow("tool.declineClients", results, "declined") };
  },
});
