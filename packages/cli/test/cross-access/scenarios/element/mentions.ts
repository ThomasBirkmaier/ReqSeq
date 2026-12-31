// Cross-access scenarios of element.mentions (SR-272), in addition to the default one (cross-access.test.ts).
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";

const MENTIONS = { fixture: "SR-272/mentions" } as const;

interface Output {
  readonly mentions: readonly {
    readonly field: string;
    readonly property?: string;
    readonly entry?: number;
    readonly number?: number;
    readonly start: number;
    readonly end: number;
    readonly words: string;
    readonly elements: readonly {
      readonly shortId: string;
      readonly repository: string;
      readonly foundBy: readonly string[];
    }[];
  }[];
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
    tag: "[SR-272/AK-v58d]",
    name: "a term in a compound and an identifier in a number with points are no mentions",
    fixture: MENTIONS,
    input: { texts: ["Tool-Entwicklung REQ-1.2 Tool"] },
    expect: "output",
    check: (results) => {
      expect(outputOf(results).mentions.map(({ words, start }) => [words, start])).toEqual([["Tool", 25]]);
    },
  },
  {
    tag: "[SR-272/AK-fthh]",
    name: "a link, code and a reqseq: reference are left out",
    fixture: MENTIONS,
    input: { texts: ["[Tool](https://example.com) `Tool` reqseq:GT-0000a5 Tool"] },
    expect: "output",
    check: (results) => {
      expect(outputOf(results).mentions.map(({ words, start }) => [words, start])).toEqual([["Tool", 52]]);
    },
  },
  {
    tag: "[SR-272/AK-dqzr]",
    name: "the longest place, without the element itself and a target linked in another text",
    fixture: MENTIONS,
    input: {
      ref: "REQ-1",
      texts: ["festgelegte Version, REQ-1, REQ-2", "[x](reqseq:GT-0000a2) Lauf"],
    },
    expect: "output",
    check: (results) => {
      expect(outputOf(results).mentions.map(({ words, number }) => [words, number])).toEqual([
        ["REQ-2", 1],
        ["Lauf", 2],
      ]);
    },
  },
  {
    tag: "[SR-272/AK-md90]",
    name: "each mention with its place, positions, words, elements and what they were found by",
    fixture: MENTIONS,
    input: { ref: "REQ-1" },
    expect: "output",
    check: (results) => {
      const lines = outputOf(results).mentions.map(
        ({ field, property, entry, start, end, words, elements }) => [
          [field, property, entry].filter((part) => part !== undefined).join(" "),
          start,
          end,
          words,
          ...elements.map(({ shortId, foundBy }) => `${shortId} ${foundBy.join("+")}`),
        ],
      );
      expect(lines).toEqual([
        ["text", 70, 84, "Arbeitsbereich", "GT-0000a1 title"],
        ["properties criteria 1", 4, 18, "Arbeitsbereich", "GT-0000a1 title"],
        ["properties criteria 2", 4, 8, "Lauf", "GT-0000a4 title"],
        ["properties criteria 2", 32, 37, "REQ-2", "SR-0000b2 identifier"],
        ["properties notes", 5, 12, "Version", "GT-0000a3 title"],
        ["properties remark", 0, 4, "Lauf", "GT-0000a4 title"],
      ]);
      const repositories = outputOf(results).mentions.flatMap((m) => m.elements.map((e) => e.repository));
      expect(new Set(repositories).size).toBe(1);
      expect(repositories[0]).toEqual(expect.any(String));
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
