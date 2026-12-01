// The notes on an element's page (SR-232 AK10): each filled note of the element (`noteProperties`, ADR-0019: a Markdown
// property of its type with one value and no built-in meaning, such as Explanation and Rationale), under its name,
// formatted (SR-231 AK5, AK6), directly under the text: before the acceptance criteria, and on a package page before
// the package's elements; in the order the metamodel names the type's properties, inherited ones first. A note shows
// only a text; any other value of the property, a Markdown property the type lacks and every property of an element
// of a type the metamodel does not know stay with the properties (`section-properties.ts`, AK1).
import { noteProperties } from "../displays/index.js";
import type { ElementPage, ElementPageContext } from "./element-page.js";
import { escapeHtml } from "./markdown.js";

/** A note the page shows: its property key, name and text. */
export interface NoteShown {
  readonly key: string;
  readonly name: string;
  readonly text: string;
}

/** The notes of the page's element (see the file comment). */
export const notesOf = (context: ElementPageContext, page: ElementPage): NoteShown[] => {
  const { metamodel } = context;
  const { element } = page.data;
  return noteProperties(
    { types: metamodel.effectiveTypes, properties: metamodel.properties },
    element.type,
  ).flatMap(({ key, name }) => {
    const text = element.properties[key];
    return typeof text === "string" && text !== "" ? [{ key, name, text }] : [];
  });
};

/** The notes as HTML, one section each, or nothing when the element has none. */
export const notesSection = async (page: ElementPage, notes: readonly NoteShown[]): Promise<string> => {
  const sections: string[] = [];
  for (const { key, name, text } of notes) {
    sections.push(
      `<section class="rq-note"><h2 id="note-${escapeHtml(key)}">${escapeHtml(name)}</h2>${await page.markdown(text, name)}</section>`,
    );
  }
  return sections.join("");
};
