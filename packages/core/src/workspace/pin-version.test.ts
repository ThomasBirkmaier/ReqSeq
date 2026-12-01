// The new text of the workspace file with a pinned ReqSeq version (SR-255 AK4), on YAML texts directly; the
// command around it is tested in commands/workspace/pinVersion.test.ts.
import { describe, expect, it, vi } from "vitest";
import { CommandError } from "../catalog.js";
import type * as Files from "../files/index.js";
import type { ParsedYaml } from "../files/index.js";
import { parseYamlFileBytes } from "../files/index.js";
import { BOM } from "../files/yaml-document.js";
import { pinnedText } from "./pin-version.js";

// When set, the check of the edited text does not parse, as an edit that broke the file would give.
const hooks = vi.hoisted(() => ({ broken: false }));
vi.mock("../files/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof Files>();
  return {
    ...actual,
    parseYamlFileBytes: (...args: Parameters<typeof actual.parseYamlFileBytes>) =>
      hooks.broken
        ? {
            kind: "problem",
            problem: { code: "file.invalid-yaml", severity: "error", message: "broken" },
          }
        : actual.parseYamlFileBytes(...args),
  };
});

const parsed = (text: string): ParsedYaml => {
  const read = parseYamlFileBytes("reqseq-workspace.yaml", new TextEncoder().encode(text));
  if (read.kind !== "parsed") {
    throw new Error(`not parsed: ${text}`);
  }
  return read.content;
};

/** The new text, or the refusal, of `text` pinned to 1.2.3. */
const pinned = (text: string): string | { line: number; reason: string } => {
  const result = pinnedText(parsed(text), "1.2.3");
  if (result.kind === "write") {
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(result.bytes);
  }
  return result.kind === "same" ? "same" : { line: result.line, reason: result.reason };
};

describe("pinnedText (SR-255 AK4)", () => {
  it("[SR-255/AK-k0qq] replaces the line of the key with the line ending of the first line, also at the end of the file", () => {
    expect(pinned("a: 1 # one\nreqseq-version: 0.9.0 # old\nb: [x]\r\n")).toBe(
      "a: 1 # one\nreqseq-version: 1.2.3\nb: [x]\r\n",
    );
    expect(pinned("a: 1\r\nreqseq-version: '2.0.0'\nb: 2\n")).toBe("a: 1\r\nreqseq-version: 1.2.3\r\nb: 2\n");
    // The last line without a line ending gets the one of the first line.
    expect(pinned("a: 1\r\nreqseq-version: 2.0.0")).toBe("a: 1\r\nreqseq-version: 1.2.3\r\n");
    // An indented top level keeps its indent; the byte order mark stays.
    expect(pinned(`${BOM}  a: 1\n  reqseq-version: 0.1.0\n`)).toBe(`${BOM}  a: 1\n  reqseq-version: 1.2.3\n`);
    // The document-end marker stays after a replaced line.
    expect(pinned("reqseq-version: 0.1.0\n...\n")).toBe("reqseq-version: 1.2.3\n...\n");
  });

  it("[SR-255/AK-k0qq] appends the line as the new last line, ending the old last line first", () => {
    expect(pinned("a: 1\n# end\n")).toBe("a: 1\n# end\nreqseq-version: 1.2.3\n");
    expect(pinned("a: 1\r\nb: 2")).toBe("a: 1\r\nb: 2\r\nreqseq-version: 1.2.3\r\n");
    expect(pinned("a: 1\nb: 2\r\n")).toBe("a: 1\nb: 2\r\nreqseq-version: 1.2.3\n");
    expect(pinned("  a: 1\n")).toBe("  a: 1\n  reqseq-version: 1.2.3\n");
    // A file without a line break gets LF.
    expect(pinned("a: 1")).toBe("a: 1\nreqseq-version: 1.2.3\n");
  });

  it("[SR-255/AK-k0qq] writes nothing when the ReqSeq version is pinned already, whatever the layout", () => {
    expect(pinned("a: 1\nreqseq-version: 1.2.3 # same\n")).toBe("same");
    expect(pinned("{ a: 1, reqseq-version: 1.2.3 }\n")).toBe("same");
  });

  it("[SR-255/AK-k0qq] refuses with the line when key and value are not on a line of their own or use an anchor or alias", () => {
    expect(pinned("# head\n{ a: 1,\n  reqseq-version: 0.1.0 }\n")).toEqual({
      line: 2,
      reason: "its content is in braces, so reqseq-version is not on a line of its own",
    });
    const separate = { line: 2, reason: "the value of reqseq-version is not on the line of its key" };
    expect(pinned("a: 1\nreqseq-version:\n  0.1.0\n")).toEqual(separate);
    expect(pinned("a: 1\nreqseq-version: >-\n  0.1.0\n")).toEqual(separate);
    expect(pinned("a: 1\n? reqseq-version\n: 0.1.0\n")).toEqual(separate);
    const linked = { line: 2, reason: "reqseq-version uses a YAML anchor or alias" };
    expect(pinned("a: &v 0.1.0\nreqseq-version: *v\n")).toEqual(linked);
    expect(pinned("a: 1\nreqseq-version: &v 0.1.0\n")).toEqual(linked);
    expect(pinned("a: 1\n&k reqseq-version: 0.1.0\n")).toEqual(linked);
    expect(pinned("a: &k reqseq-version\n*k : 0.1.0\n")).toEqual(linked);
  });

  it("refuses to append after the document-end marker, with its line (#2621)", () => {
    const ended = {
      line: 3,
      reason: "the document ends with `...` here, so a line after it would start a second document",
    };
    expect(pinned("a: 1\nb: 2\n...\n")).toEqual(ended);
    expect(pinned("a: 1\nb: 2\n... # end\n# after\n")).toEqual(ended);
  });

  it("refuses a text that holds no mapping, or an edit that would change another value", () => {
    expect(() => pinned("- a\n")).toThrow(
      new CommandError("internal", "Not written: the workspace file holds no mapping"),
    );
    const read = parsed("a: 1\n");
    hooks.broken = true;
    try {
      expect(() => pinnedText(read, "1.2.3")).toThrow(
        "Not written: the pinned ReqSeq version would change other values of the workspace file too",
      );
    } finally {
      hooks.broken = false;
    }
  });
});
