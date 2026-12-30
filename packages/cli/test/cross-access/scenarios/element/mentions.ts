// Cross-access scenarios of element.mentions (SR-272), in addition to the default one (cross-access.test.ts).
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";

const MENTIONS = { fixture: "SR-272/mentions" } as const;

interface Output {
  readonly mentions: readonly { readonly words: string }[];
  readonly incomplete: boolean;
}

/** The output of core; the suite compares the other accesses with it. */
const outputOf = (results: Readonly<Record<string, Result>>): Output =>
  (results["core"]?.outcome as { output: Output }).output;

const wordsOf = (results: Readonly<Record<string, Result>>): string[] =>
  outputOf(results).mentions.map(({ words }) => words);

scenariosOf("element.mentions", [
  {
    tag: "[SR-272/AK-r5kc]",
    name: "a title and a synonym in a given text, over a line break",
    fixture: MENTIONS,
    input: { texts: ["Der Arbeitsbereichs, eine festgelegte\nVersion und C++"] },
    expect: "output",
    check: (results) => {
      expect(wordsOf(results)).toEqual(["Arbeitsbereichs", "festgelegte Version", "C++"]);
    },
  },
  {
    tag: "[SR-272/AK-pchc]",
    name: "an identifier and a short ID in a given text",
    fixture: MENTIONS,
    input: { texts: ["REQ-1 und SR-0000b2, req-1"] },
    expect: "output",
    check: (results) => {
      expect(wordsOf(results)).toEqual(["REQ-1", "SR-0000b2"]);
    },
  },
  {
    tag: "[SR-272/AK-s206]",
    name: "the text and the Markdown properties of an element",
    fixture: MENTIONS,
    input: { ref: "REQ-1" },
    expect: "output",
    check: (results) => {
      expect(wordsOf(results)).toHaveLength(6);
    },
  },
  {
    tag: "[SR-272/AK-s206]",
    name: "neither an element nor texts",
    fixture: MENTIONS,
    input: {},
    expect: "error",
  },
  {
    tag: "[SR-272/AK-s206]",
    name: "more bytes than the limit",
    fixture: MENTIONS,
    input: { texts: ["Tool", "x".repeat(262_144)] },
    expect: "error",
  },
  {
    tag: "[SR-272/AK-bywr]",
    name: "a repository that is not here makes it incomplete",
    fixture: {
      ...MENTIONS,
      files: {
        "reqseq-workspace.yaml": [
          "reqseq-workspace: 1",
          "name: Specification tool",
          "repositories:",
          '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }',
          '  - { name: other, url: "git@git.example.com:ws/other.git" }',
          "metamodel: { repository: system, path: metamodel }",
          "",
        ].join("\n"),
      },
    },
    input: { texts: ["Tool"] },
    expect: "output",
    check: (results) => {
      expect([wordsOf(results), outputOf(results).incomplete]).toEqual([["Tool"], true]);
    },
  },
]);
