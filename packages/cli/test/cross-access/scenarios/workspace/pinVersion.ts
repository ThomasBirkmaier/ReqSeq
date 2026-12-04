// Cross-access scenarios of workspace.pinVersion, in addition to the default one (cross-access.test.ts), which
// appends the pinned ReqSeq version to the workspace file of SR-004/one-repository. Each access writes the same
// bytes into its copy and gives the same output or error (SR-255 AK6).
import { PRODUCT_VERSION } from "@reqseq/core";
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";

const FILE = [
  "reqseq-workspace: 1\r",
  "name: Weather station # the name",
  "reqseq-version: 0.1.0 # older",
  "repositories:",
  '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }',
  "metamodel: { repository: system, path: metamodel }",
].join("\n");

/** Checks that every access changed only the workspace file, to `expected` when given, or no file when it is null. */
const wrote =
  (expected?: string | null) =>
  (results: Readonly<Record<string, Result>>): void => {
    for (const [access, { changed, files }] of Object.entries(results)) {
      if (expected === null) {
        expect(changed, access).toEqual([]);
        continue;
      }
      expect(changed, access).toEqual([expect.stringMatching(/(^|\/)reqseq-workspace\.yaml$/)]);
      if (expected !== undefined) {
        const written = Object.entries(files).find(([name]) => name.endsWith("reqseq-workspace.yaml"));
        expect(written?.[1], access).toBe(expected);
      }
    }
  };

scenariosOf("workspace.pinVersion", [
  {
    name: "appends the pinned ReqSeq version",
    tag: "[SR-255/AK-k0qq] [SR-255/AK-bsww]",
    input: {},
    expect: "output",
    check: wrote(),
  },
  {
    name: "replaces an older pinned ReqSeq version",
    tag: "[SR-255/AK-k0qq] [SR-255/AK-bsww]",
    fixture: { fixture: "SR-004/one-repository", files: { "reqseq-workspace.yaml": FILE }, git: true },
    input: {},
    expect: "output",
    check: wrote(FILE.replace("reqseq-version: 0.1.0 # older\n", `reqseq-version: ${PRODUCT_VERSION}\r\n`)),
  },
  {
    name: "already pinned",
    tag: "[SR-255/AK-k0qq] [SR-255/AK-bsww]",
    fixture: {
      fixture: "SR-004/one-repository",
      files: { "reqseq-workspace.yaml": FILE.replace("0.1.0", PRODUCT_VERSION) },
      git: true,
    },
    input: {},
    expect: "output",
    check: wrote(null),
  },
  {
    name: "block scalar at the end without a line ending",
    tag: "[SR-255/AK-k0qq] [SR-255/AK-bsww]",
    fixture: {
      fixture: "SR-004/one-repository",
      files: {
        "reqseq-workspace.yaml": [
          "reqseq-workspace: 1",
          "repositories:",
          '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }',
          "metamodel: { repository: system, path: metamodel }",
          "name: |+",
          "  Weather station",
          "  ",
        ].join("\n"),
      },
      git: true,
    },
    input: {},
    expect: "error",
    check: (results) => {
      wrote(null)(results);
      // Refused with the line where the block scalar starts, not as an internal error.
      for (const [access, { outcome }] of Object.entries(results)) {
        expect(outcome, access).toMatchObject({ error: { code: "file.faulty", details: { line: 5 } } });
      }
    },
  },
  {
    name: "value on a following line",
    tag: "[SR-255/AK-k0qq] [SR-255/AK-bsww]",
    fixture: {
      fixture: "SR-004/one-repository",
      files: { "reqseq-workspace.yaml": FILE.replace("reqseq-version: 0.1.0", "reqseq-version:\n  0.1.0") },
      git: true,
    },
    input: {},
    expect: "error",
    check: wrote(null),
  },
]);
