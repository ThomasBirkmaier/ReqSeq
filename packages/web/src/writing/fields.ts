// The fields of an element the page writes, by the metamodel, and what its file has in them.
import type { ElementGetOutput } from "@reqseq/core";
import { listProps, noteProps, propOfType, statementProp } from "../meaning.js";
import { store } from "../store.js";
import { oddTexts } from "./properties.js";
import type { FileValues } from "./values.js";
import { TEXT, TITLE, itemsOf, noteId } from "./values.js";

export interface Fields {
  readonly values: FileValues;
  /** The property of the acceptance criteria. */
  readonly criteria: string | undefined;
}

export function fieldsOf({ element: e }: ElementGetOutput): Fields {
  const { mm } = store;
  const criteria = propOfType(mm, e.type, "acceptance-criteria");
  const lists = [...(criteria === undefined ? [] : [criteria]), ...listProps(mm, e.type)];
  const noteOf = (key: string): string => {
    const value = e.properties[key];
    return typeof value === "string" ? value : "";
  };
  const statement = statementProp(mm, e.type);
  const odd = oddTexts(mm, e);
  const notes = [...noteProps(mm, e.type), ...(statement === undefined ? [] : [statement])].filter(
    (key) => !odd.includes(key),
  );
  return {
    criteria,
    values: {
      texts: {
        ...(propOfType(mm, e.type, "title") === undefined ? {} : { [TITLE]: e.title }),
        [TEXT]: e.text ?? "",
        ...Object.fromEntries(notes.map((key) => [noteId(key), noteOf(key)])),
      },
      lists: Object.fromEntries(lists.map((key) => [key, itemsOf(e.properties[key])])),
      singles: lists.filter((key) => !Array.isArray(e.properties[key])),
    },
  };
}
