// What the web UI in the desktop shell does with a client when it starts (SR-265 AK4, SR-267): a pure rule of the
// client's entry, the remembered decision and whether its command was found.
import type { EntryKind } from "./entry.js";

export type Decision = "agreed" | "declined";

/** What the web UI does at its start (AK4). */
export type StartAction = "renew" | "nothing" | "offer" | "explain";

export interface StartFacts {
  readonly found: boolean;
  /** The kind of the entry; undefined for a client that is not found. */
  readonly kind: EntryKind | undefined;
  readonly decision: Decision | undefined;
  /** Whether the client's command was found; true for Claude Desktop, which has none. */
  readonly commandFound: boolean;
}

/**
 * The action of AK4. „Mit Grund nennen“ goes before „erneuern“ and „anbieten“; for the entry of this installation
 * with the command not found, „nichts“ applies (assumption of #2831): the entry works without the command.
 */
export const startAction = (facts: StartFacts): StartAction => {
  const { found, kind, decision } = facts;
  if (!found || decision === "declined" || kind === "this-installation") {
    return "nothing";
  }
  if (kind === "unreadable" || !facts.commandFound) {
    return "explain";
  }
  if (decision === "agreed" && (kind === "none" || kind === "program-missing")) {
    return "renew";
  }
  return "offer";
};
