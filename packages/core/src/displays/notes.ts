// The notes of an element (SR-232 AK10; the web UI's element page shows the same set): the properties of its type
// that the metamodel marks Markdown, that hold one value and that have no built-in meaning (D-059), such as
// Explanation and Rationale in the standard model. Both sides show them directly under the text, not among the other
// properties. Pure over `metamodel.get` (the export passes the same shape from its metamodel).
//
// - Order: as the metamodel names the properties of the type, inherited ones first (the effective `properties` of
//   `metamodel.get`).
// - A type the metamodel does not know has none; a Markdown property its type lacks is no note.
import type { MetamodelGetOutput } from "../generated/types.js";

/** A property definition as `metamodel.get` gives it, as far as the notes read it. */
export type NoteProperty = Pick<
  MetamodelGetOutput["properties"][number],
  "key" | "kind" | "markdown" | "many" | "meaning"
>;

/** The part of `metamodel.get` the notes are read from. */
export interface NotesMetamodel<P extends NoteProperty = NoteProperty> {
  readonly types: readonly Pick<MetamodelGetOutput["types"][number], "key" | "properties">[];
  readonly properties: readonly P[];
}

/** The definitions of the notes of type `type`, in the order of the file comment. */
export const noteProperties = <P extends NoteProperty>(
  metamodel: NotesMetamodel<P>,
  type: string | undefined,
): P[] =>
  (metamodel.types.find((t) => t.key === type)?.properties ?? []).flatMap((key) => {
    const property = metamodel.properties.find((p) => p.key === key);
    return property?.kind === "text" &&
      property.markdown === true &&
      property.many !== true &&
      property.meaning === undefined
      ? [property]
      : [];
  });

/** The keys of the notes of type `type` (`noteProperties`). */
export const noteKeys = (metamodel: NotesMetamodel, type: string | undefined): string[] =>
  noteProperties(metamodel, type).map((property) => property.key);
