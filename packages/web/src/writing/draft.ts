// An element that is not created yet, as its page holds it: its type, how it gets its identifier, and what was written
// for a type before that the one of now has no place for. Pure; the page is `new-sheet.ts`.
import type { ElementGetOutput } from "@reqseq/core";
import type { InputOf } from "../api.js";
import type { Cell } from "./cell.js";
import type { Row } from "./list.js";
import type { Properties } from "./properties.js";

/** How the element gets its identifier: `own` as typed, where nothing means none, else the next one after `prefix`. */
export interface IdentifierChoice {
  readonly own?: string;
  readonly prefix?: string;
}

/** What was written and has no place in the type: it comes back with a type that has one, and is not created. */
export interface LeftOut {
  readonly texts: ReadonlyMap<string, Cell>;
  readonly lists: ReadonlyMap<string, readonly Row[]>;
  readonly properties: Properties;
}

export interface Draft {
  readonly type: string;
  readonly identifier: IdentifierChoice;
  readonly left: LeftOut;
}

export const NOTHING_LEFT: LeftOut = {
  texts: new Map(),
  lists: new Map(),
  properties: { values: {}, relations: {} },
};

export const isSameChoice = (a: IdentifierChoice, b: IdentifierChoice): boolean =>
  a.own === b.own && a.prefix === b.prefix;

export const isSameDraft = (a: Draft | undefined, b: Draft | undefined): boolean =>
  a === b || (a?.type === b?.type && isSameChoice(a?.identifier ?? {}, b?.identifier ?? {}));

/** An element of `type` that has nothing yet, as `element.get` would give it. */
export const emptyElement = (type: string, repository: string): ElementGetOutput => ({
  answer: "",
  element: {
    id: "",
    shortId: "",
    type,
    title: "",
    text: "",
    repository,
    file: "",
    properties: {},
    relations: [],
  },
  fileSha256: "",
  next: [],
});

/** The change that is the choice of the identifier, among those of the page. */
export const IDENTIFIER = "identifier";

/** The call that creates the element; `identifier` is the property of its identifier, where the type has one. */
export function createInput(
  { type, identifier: { own, prefix } }: Pick<Draft, "type" | "identifier">,
  {
    title = "",
    text = "",
    set = {},
    addRelations = {},
  }: Pick<InputOf<"element.update">, "title" | "text" | "set" | "addRelations">,
  identifier: string | undefined,
): InputOf<"element.create"> {
  const isNext = identifier !== undefined && own === undefined;
  return {
    type,
    title,
    ...(text.trim() === "" ? {} : { text }),
    properties: {
      ...set,
      ...(identifier === undefined || own === undefined || own === "" ? {} : { [identifier]: own }),
    },
    ...(Object.keys(addRelations).length === 0 ? {} : { relations: addRelations }),
    ...(isNext
      ? { nextIdentifier: true, ...(prefix === undefined ? {} : { identifierPrefix: prefix }) }
      : {}),
  };
}

/** Why ReqSeq gives no next identifier (SR-245), and the prefixes a person can choose from. */
export interface Refusal {
  readonly words: string;
  readonly prefixes: readonly string[];
}

/** What `error` says of the identifier; undefined for one that is about something else. */
export function refusalOf(error: unknown, typeName: string): Refusal | undefined {
  const { message = "", details } = (error ?? {}) as {
    readonly message?: string;
    readonly details?: { readonly reason?: unknown; readonly prefixes?: readonly string[] };
  };
  switch (details?.reason) {
    case "several-prefixes":
      return {
        words: "The IDs of this type begin in several ways. Choose the prefix or type the ID.",
        prefixes: details.prefixes ?? [],
      };
    case "no-identifiers":
      return {
        words: `No ${typeName.toLowerCase()} has an ID with a number yet. Type a prefix or the ID.`,
        prefixes: [],
      };
    case "invalid-prefix":
      // Core names the fault after the prefix.
      return { words: `${message.replace(/^.*?identifier prefix /u, "The prefix ")}.`, prefixes: [] };
    default:
      return undefined;
  }
}
