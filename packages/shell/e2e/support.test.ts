// How the Windows e2e tests tell the shell's children from processes under a reused ID (support.ts); no Windows needed.
import { describe, expect, it } from "vitest";
import { startedSince } from "./support.js";

describe("the shell's children on Windows", () => {
  it("leaves out the processes created before the shell, which name its ID as parent only because Windows reuses IDs", () => {
    const stdout = [
      "1700000000000 csrss.exe ",
      "1700000000001 wininit.exe ",
      "",
      "1800000000000 msedgewebview2.exe --type=renderer",
      "1800000000500 node.exe server.mjs",
      "- git.exe status",
    ].join("\r\n");
    expect(startedSince(stdout, 1800000000000)).toEqual([
      "msedgewebview2.exe --type=renderer",
      "node.exe server.mjs",
      "git.exe status",
    ]);
    expect(startedSince("", 1800000000000)).toEqual([]);
  });
});
