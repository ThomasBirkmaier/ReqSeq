// workspace.connectAgent (SR-227): the setup that connects a client of an AI agent to the MCP server of this
// workspace, made from the installation that runs the command (installation.ts) and the system's facts
// (agent-setup.ts). It only reads: whether the command line's entry and the delivery's launcher exist, and the
// workspace file for its name, and the Git root of the workspace folder for `.mcp.json` (AK7, D-079); it creates and changes no file, the client's included, and opens no
// connection (AK6, D-068).
import type { InvokedOutput } from "../../catalog.js";
import { CommandError, defineCommand } from "../../catalog.js";
import { sentence } from "../answer.js";
import { CHOOSE_CLIENT, CLIENTS, setupOf } from "../../agent-setup.js";
import { workspaceLayoutState } from "../../workspace/index.js";
import { setupFactsOf } from "./agent/facts.js";

/** The output with its answer: `run` builds the sentence, as it names the workspace, which the output does not hold. */
type Output = InvokedOutput<"workspace.connectAgent">;

const CLI_MISSING =
  "The command line of this installation (its bin.js) is missing, so no client could start it.";

export default defineCommand({
  name: "workspace.connectAgent",
  // The sentence `run` built, kept first by `invoke` (SR-224 AK1); it is the same through every access.
  answer: (output) => (output as Partial<Output>).answer ?? CHOOSE_CLIENT,
  run: async (ctx, input): Promise<Output> => {
    const { client } = input;
    if (client === undefined) {
      return {
        answer: CHOOSE_CLIENT,
        clients: CLIENTS.map((entry) => ({ value: entry.value, title: entry.title })),
      };
    }
    const facts = await setupFactsOf(
      ctx.workspace.root,
      async () => (await ctx.workspace.get(workspaceLayoutState)).name,
    );
    if (facts === undefined) {
      throw new CommandError("agent.cli-missing", CLI_MISSING);
    }
    const result = setupOf(client, facts);
    if ("code" in result) {
      throw new CommandError(result.code, result.message);
    }
    return {
      // One line also for a workspace name with a line break (SR-224 AK1).
      answer: sentence(result.answer.replace(/\.$/, "")),
      client,
      server: { ...result.server, args: [...result.server.args] },
      setup: result.setup,
      note: result.note,
      ...(result.steps === undefined ? {} : { steps: [...result.steps] }),
      valid: result.valid,
      ...(result.skillFiles === undefined ? {} : { skillFiles: { ...result.skillFiles } }),
      ...(result.mcpJson === undefined
        ? {}
        : { mcpJson: { ...result.mcpJson, entries: result.mcpJson.entries.map((entry) => ({ ...entry })) } }),
    };
  },
});
