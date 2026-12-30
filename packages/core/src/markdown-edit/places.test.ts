// Offsets of a Markdown text and places in its blocks (ADR-0022), for the mentions of SR-272.
import { describe, expect, it } from "vitest";
import type { EditBlock, EditText } from "./blocks.js";
import { typed } from "./edits.test-helper.js";
import { offsetAt, placeAt } from "./places.js";
import { readForEdit } from "./read.js";
import { writeFromEdit } from "./write.js";

/** The text of the paragraph or heading a place is in, with an image and a line break as one character. */
const shownAt = (edit: EditText, block: number, path: readonly number[]): string => {
  let at: EditBlock | undefined = edit.blocks[block];
  const steps = [...path];
  while (at?.type === "list" || at?.type === "quote") {
    const blocks: readonly EditBlock[] | undefined =
      at.type === "list" ? at.items[steps.shift() ?? -1]?.blocks : at.blocks;
    at = blocks?.[steps.shift() ?? -1];
  }
  if (at === undefined || at.type === "source") {
    return at?.text ?? "";
  }
  return at.pieces.map((piece) => (piece.kind === "text" ? piece.text : "~")).join("");
};

/** What the editor shows between the places of `written` in the source. */
const between = (edit: EditText, written: string): string | undefined => {
  const start = edit.source.indexOf(written);
  const from = placeAt(edit, start);
  const to = placeAt(edit, start + written.length);
  if (from === undefined || to === undefined) {
    return undefined;
  }
  expect([to.block, to.path]).toEqual([from.block, from.path]);
  expect(offsetAt(edit, from)).toBe(start);
  return shownAt(edit, from.block, from.path).slice(from.character, to.character);
};

const TEXT = [
  "Der *Regler 🌬 misst* den `Druck  im` Rohr &amp; hält\\_ihn,",
  "so [lang wie](https://e.com/n%C3%B6tig) nötig. ``a`b`` ![Bild](a.png) Ende  ",
  "neu https://e.com/lang und <https://e.com/kurz>, &xyz; `` `q` ``",
  "",
  "> - erstens",
  ">   zweitens",
  ">",
  ">   ## Dritt&ouml;ns ##",
  "",
  "```js",
  "const zahl = 1;",
  "```",
  "",
  "1. innen",
].join("\n");

describe.each([
  ["LF", TEXT],
  ["CRLF", TEXT.replaceAll("\n", "\r\n")],
])("places in a text with %s", (_name, source) => {
  const edit = readForEdit(source);
  const eol = source.includes("\r") ? "\r\n" : "\n";

  it.each([
    ["Regler 🌬 misst", "Regler 🌬 misst"],
    ["Druck  im", "Druck  im"],
    ["Rohr &amp; hält\\_ihn,", "Rohr & hält_ihn,"],
    ["hält", "hält"],
    ["lang wie", "lang wie"],
    [`ihn,${eol}so`, "ihn,~so"],
    ["a`b", "a`b"],
    ["![Bild](a.png) Ende", "~ Ende"],
    [`Ende  ${eol}neu`, "Ende~neu"],
    ["https://e.com/lang", "https://e.com/lang"],
    ["https://e.com/kurz", "https://e.com/kurz"],
    [`erstens${eol}>   zweitens`, "erstens~zweitens"],
    ["Dritt&ouml;ns", "Drittöns"],
    ["const zahl", "const zahl"],
    [`1;${eol}`, "1;\n"],
    ["&xyz;", "&xyz;"],
    ["`q`", "`q`"],
    ["innen", "innen"],
  ])("%j", (written, shown) => {
    expect(between(edit, written)).toBe(shown);
  });

  it("has none in a destination and between blocks", () => {
    expect(placeAt(edit, source.indexOf("e.com/n%"))).toBeUndefined();
    expect(placeAt(edit, source.indexOf("- erstens"))).toBeUndefined();
    expect(offsetAt(edit, { block: 9, path: [], character: 0 })).toBeUndefined();
    expect(offsetAt(edit, { block: 0, path: [], character: 9999 })).toBeUndefined();
  });

  it("gives the end of a text and the start of the one after it their own offsets", () => {
    const end = source.indexOf(`${eol}${eol}\`\`\`js`) - " ##".length;
    const place = placeAt(edit, end);
    expect(place).toEqual({ block: 1, path: [0, 0, 1], character: 8 });
    expect(place && offsetAt(edit, place)).toBe(end);
  });

  it("holds in the text just written", () => {
    const written = writeFromEdit(
      source,
      edit.blocks.map((block) => (block.type === "source" ? block : typed(block, "first"))),
    ).edit;
    expect(between(written, "Druck  im")).toBe("Druck  im");
    expect(between(written, "innen neu")).toBe("innen neu");
    expect(placeAt(written, written.source.indexOf("innen"))).toEqual({
      block: 3,
      path: [0, 0],
      character: 0,
    });
  });
});
