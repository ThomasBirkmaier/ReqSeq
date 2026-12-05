// tool.addToClients (SR-265 AK5 to AK7, AK12, AK13): adds the entry of this installation to the named clients,
// for Claude Desktop into its file after a backup, and remembers `agreed`; Claude Code and Codex CLI are refused
// with what to do instead until ReqSeq starts their commands (#2821). `clients/`.
import type { CommandOutput } from "../../catalog.js";
import { defineCommand } from "../../catalog.js";
import { addToClients } from "../../clients/clients.js";
import { doneAnswer, doneOrThrow, optionsOf } from "./clients/shared.js";

export default defineCommand({
  name: "tool.addToClients",
  answer: ({ clients }) => doneAnswer("Added ReqSeq to", clients),
  run: async (ctx, input): Promise<CommandOutput<"tool.addToClients">> => ({
    clients: doneOrThrow(
      "tool.addToClients",
      await addToClients(input.clients, await optionsOf(ctx)),
      "added",
    ),
  }),
});
