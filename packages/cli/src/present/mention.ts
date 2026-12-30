// Part of the CLI output for people (`../present.ts`, whose comment describes the layout): the places where a
// text names an element without a reference to it (element.mentions, SR-272).
import type { Rec } from "./common.js";
import { indent, isElement, isRecord, listOf, text } from "./common.js";
import { elementLine } from "./element.js";

/** A mention: a place of a text with its words and the elements it names. */
export const isMention = (value: unknown): value is Rec =>
  isRecord(value) &&
  typeof value["words"] === "string" &&
  typeof value["start"] === "number" &&
  listOf(value["elements"]).some(isElement);

/** Where a mention stands: the text, a property with the number of its entry, or the number of a given text. */
const whereOf = (mention: Rec): string => {
  const number = mention["entry"] ?? mention["number"];
  const field = mention["field"] === "texts" ? "text" : text(mention["propertyName"] ?? mention["field"]);
  return typeof number === "number" ? `${field} ${String(number)}` : field;
};

/**
 * `text at 70–84: words` or `text 2 at 0–9: words`, then each element with what it was found by:
 * `GT-0000a1  Title  [title, synonym]`.
 */
export const mentionLines = (mention: Rec): string[] => [
  `${whereOf(mention)} at ${String(mention["start"])}–${String(mention["end"])}: ${text(mention["words"])}`,
  ...indent(
    listOf(mention["elements"])
      .filter(isElement)
      .map((element) => `${elementLine(element)}  [${listOf(element["foundBy"]).map(text).join(", ")}]`),
  ),
];
