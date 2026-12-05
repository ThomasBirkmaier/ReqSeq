import { describe, expect, it } from "vitest";
import { CommandError } from "../../../catalog.js";
import { doneOrThrow, recordedOrThrow } from "./shared.js";

describe("the output of the client write commands", () => {
  it("[SR-265/AK-dtsb] names each client with its outcome in the error of a partly failed call", () => {
    const error = (() => {
      try {
        doneOrThrow(
          "tool.removeFromClients",
          [
            {
              client: "claude-desktop",
              done: true,
              changed: true,
              backup: "/c/f.reqseq-backup",
              warning: "W",
            },
            { client: "claude-code", done: true, changed: false, previous: { args: ["mcp"] } },
            { client: "codex-cli", done: false, reason: "R" },
          ],
          "taken out",
        );
        return undefined;
      } catch (e) {
        return e;
      }
    })();
    expect(error).toBeInstanceOf(CommandError);
    expect(error).toMatchObject({
      code: "clients.not-done",
      message:
        "Not done for 1 client. Claude Desktop: taken out. Backup at /c/f.reqseq-backup. W. Claude Code: nothing to change. Codex CLI: not done. R.",
      details: { clients: [{ warning: "W" }, { previous: { args: ["mcp"] } }, { reason: "R" }] },
    });
    expect(
      doneOrThrow(
        "tool.addToClients",
        [{ client: "claude-desktop", done: true, previous: { command: "x" } }],
        "added",
      ),
    ).toEqual([{ client: "claude-desktop", done: true, previous: { command: "x" } }]);
  });

  it("refuses with the code of each refusal to record the decisions", () => {
    expect(() => recordedOrThrow({ refused: "locked" })).toThrow(
      expect.objectContaining({ code: "file.changed-on-disk" }),
    );
    expect(() => recordedOrThrow({ refused: "inside-repository" })).toThrow(
      expect.objectContaining({ code: "file.read-only" }),
    );
    expect(recordedOrThrow([])).toEqual([]);
  });
});
