// The entry of this installation for each client (SR-265 AK2, AK7, AK8): the program of the installation as
// SR-227 AK3 gives it (`invocationOf`: the launcher of a delivery, else the runtime with `bin.js` first, on Windows
// always the runtime) and the start options of the MCP server for the client (SR-266).
import { invocationOf } from "../agent-setup.js";
import type { Program } from "./entry.js";
import type { ClientName } from "./find.js";
import type { ClientSystem } from "./system.js";
import { invocationFactsOf } from "./system.js";

/** The arguments of the MCP server for each client (SR-266 AK1, AK2). */
export const SERVER_ARGUMENTS: Readonly<Record<ClientName, readonly string[]>> = {
  "claude-desktop": ["mcp", "--recent"],
  "claude-code": ["mcp", "--search-from-env", "CLAUDE_PROJECT_DIR"],
  "codex-cli": ["mcp", "--search"],
};

/** The entry of this installation for `client`; undefined when the installation has no `bin.js`. */
export const expectedProgram = (client: ClientName, system: ClientSystem): Program | undefined => {
  const facts = invocationFactsOf(system);
  if (facts === undefined) {
    return undefined;
  }
  const { command, args } = invocationOf(facts, SERVER_ARGUMENTS[client]);
  return { command, args };
};
