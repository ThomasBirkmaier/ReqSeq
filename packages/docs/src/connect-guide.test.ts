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
  it("[SR-269/AK-kmsr] tells Claude Desktop users on macOS and Windows to install the bundle of their version, which workspace the server takes, and what to do after an update and with an entry made by hand", async () => {
    const section = sections(await readFile(page, "utf8")).get("Claude Desktop bundle") ?? "";
    expect(section).toContain("On macOS and Windows");
    expect(section).toContain(
      "download `ReqSeq-<version>.mcpb` of your installed version from its release and open it in Claude Desktop",
    );
    expect(section).toContain("remove an entry `reqseq` you added to its configuration by hand");
    expect(section).toContain(
      "The server takes the workspace last opened in the web UI and keeps it until Claude Desktop restarts the server",
    );
    expect(section).toContain("without one, open or create a workspace first");
    expect(section).toContain("After an update, install the new version's bundle.");
  });
});
