// The Markdown texts of ReqSeq's own specification in the editor (ADR-0022): each is kept as it is, and a change in one
// block leaves the lines of all others.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { markdownLinks } from "../model/markdown-links.js";
import { SCHEME } from "../model/reference-query.js";
import type { EditBlock } from "./blocks.js";
import { saysLoosely, typed } from "./edits.test-helper.js";
import { known } from "./known.js";
import { read } from "./read.js";
import { writeFromEdit } from "./write.js";

const SPEC = path.join(import.meta.dirname, "../../../../spec");

/** The text of an element and its properties that hold Markdown (`spec/metamodel/`). */
const textsOf = (file: string): string[] => {
  const [, head = "", body = ""] =
    /^---\n(.*?)\n---\n(.*)$/su.exec(fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n")) ?? [];
  const properties = parse(head) as Record<string, unknown>;
  const held = ["rationale", "explanation", "acceptance-criteria"].flatMap((name) => properties[name] ?? []);
  return [body, ...held.map((each) => (typeof each === "string" ? each : (each as { text: string }).text))];
};

const TEXTS = ["decision", "glossary-term", "need", "package", "system-requirement"].flatMap((folder) =>
  fs
    .readdirSync(path.join(SPEC, folder))
    .filter((name) => name.endsWith(".md"))
    .flatMap((name) => textsOf(path.join(SPEC, folder, name))),
);

/** The texts in parts, so that a slow runner stays far from the time limit of a test. */
const PARTS = Array.from({ length: 8 }, (_, part) => ({
  part: part + 1,
  texts: TEXTS.filter((_text, i) => i % 8 === part),
}));

const references = (markdown: string): string[] =>
  markdownLinks(markdown)
    .map(({ destination }) => destination)
    .filter((destination) => destination.startsWith(SCHEME));

/** The references in the texts of blocks that are no source. */
const shownReferences = (block: EditBlock): string[] => {
  switch (block.type) {
    case "source":
      return references(block.text);
    case "quote":
      return block.blocks.flatMap(shownReferences);
    case "list":
      return block.items.flatMap((item) => item.blocks.flatMap(shownReferences));
    case "paragraph":
    case "heading":
      // A link may consist of several pieces.
      return block.pieces.flatMap(({ link }, i) =>
        link?.startsWith(SCHEME) === true && link !== block.pieces[i - 1]?.link ? [link] : [],
      );
  }
};

it("finds the texts of spec/", () => {
  expect(TEXTS.length).toBeGreaterThan(1000);
});

describe.each(PARTS)("the texts of spec/, part $part", ({ texts }) => {
  it("are kept as they are, show the references core finds, and change only in the block somebody types in", () => {
    texts.forEach((source, i) => {
      const { edit, units } = read(source);
      const stored = references(source);
      expect(edit.blocks.flatMap(shownReferences)).toEqual(stored);
      expect(writeFromEdit(source, edit.blocks).edit.source).toBe(source);

      // One block per text, a different one from text to text; it is written anew, the others are copied.
      const block = edit.blocks[i % edit.blocks.length];
      const numbers: (number | null)[] = [];
      const changed = edit.blocks.map((other) =>
        other === block ? typed(other, i % 2 === 0 ? "first" : "last", (from) => numbers.push(from)) : other,
      );
      const written = writeFromEdit(source, changed).edit;
      const { start, end } = known(units[known(numbers[0])]);
      expect(written.source.startsWith(source.slice(0, start))).toBe(true);
      expect(written.source.endsWith(source.slice(end))).toBe(true);
      expect(references(written.source)).toEqual(stored);
      if (block?.type !== "source") {
        expect(written.blocks.map(saysLoosely)).toEqual(changed.map(saysLoosely));
      }
    });
  });
});
