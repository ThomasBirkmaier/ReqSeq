import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const page = fileURLToPath(new URL("../../../docs/guide/how-to/connect-an-ai-agent.md", import.meta.url));

/** The level-2 sections of a page by heading, each with its text. */
const sections = (text: string): Map<string, string> =>
  new Map(
    text
      .split(/^## /m)
      .slice(1)
      .map((part) => [part.slice(0, part.indexOf("\n")).trim(), part.slice(part.indexOf("\n") + 1)]),
  );

describe("the guide to connect an AI agent", () => {
  it("[SR-269/AK-kmsr] tells Claude Desktop users on macOS and Windows to install the bundle of their version and system without Node.js, which workspace the server takes and until when, and what to do after an update and with an entry made by hand", async () => {
    const section = sections(await readFile(page, "utf8")).get("Claude Desktop bundle") ?? "";
    expect(section).toContain(
      "On Windows, and on a Mac with Apple silicon only, download `ReqSeq-<version>-win-x64.mcpb` or `ReqSeq-<version>-mac-arm64.mcpb` of your installed version and open it in Claude Desktop; no Node.js needed.",
    );
    expect(section).toContain("remove an entry `reqseq` added to its configuration by hand");
    expect(section).toContain(
      "The server takes the workspace last recorded as opened, usually by the web UI, and keeps it until the agent switches to another recent one at your request or Claude Desktop restarts it, which takes the last one again",
    );
    expect(section).toContain("without one, open or create one first");
    expect(section).toContain("After an update, install the new version's bundle.");
  });
});
