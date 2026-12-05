import { describe, expect, it } from "vitest";
import type { EntryKind } from "./entry.js";
import type { Decision, StartAction } from "./start-rule.js";
import { startAction } from "./start-rule.js";

const KINDS: readonly EntryKind[] = ["none", "this-installation", "program-missing", "other", "unreadable"];

/** The table of SR-265 AK4, row by row: decision, kind, command found, action. */
const TABLE: readonly (readonly [Decision | undefined, EntryKind, boolean, StartAction])[] = [
  ["agreed", "none", true, "renew"],
  ["agreed", "program-missing", true, "renew"],
  ["agreed", "this-installation", true, "nothing"],
  [undefined, "this-installation", true, "nothing"],
  [undefined, "none", true, "offer"],
  [undefined, "program-missing", true, "offer"],
  [undefined, "other", true, "offer"],
  ["agreed", "other", true, "offer"],
  [undefined, "unreadable", true, "explain"],
  ["agreed", "unreadable", true, "explain"],
  // „Mit Grund nennen“ goes before „erneuern“ and „anbieten“.
  ["agreed", "none", false, "explain"],
  ["agreed", "program-missing", false, "explain"],
  ["agreed", "other", false, "explain"],
  [undefined, "none", false, "explain"],
  [undefined, "other", false, "explain"],
  // The entry of this installation with the command not found: „nichts“ (assumption of #2831).
  ["agreed", "this-installation", false, "nothing"],
  [undefined, "this-installation", false, "nothing"],
];

describe("what the desktop shell does with a client at its start", () => {
  it("[SR-265/AK-y59q] follows the table of the decision, the entry and the command", () => {
    for (const [decision, kind, commandFound, action] of TABLE) {
      expect([
        decision,
        kind,
        commandFound,
        startAction({ found: true, kind, decision, commandFound }),
      ]).toEqual([decision, kind, commandFound, action]);
    }
  });

  it("[SR-265/AK-y59q] does nothing for a client that is not found or declined", () => {
    for (const kind of KINDS) {
      for (const commandFound of [true, false]) {
        expect(startAction({ found: true, kind, decision: "declined", commandFound })).toBe("nothing");
        expect(startAction({ found: false, kind: undefined, decision: "agreed", commandFound })).toBe(
          "nothing",
        );
      }
    }
  });
});
