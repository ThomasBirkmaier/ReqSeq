// The names a mention is found by (SR-272, `mentions.ts`), as a state of the workspace.
//
// - Titles and synonyms (AK1) of the elements whose type has the property with the meaning `synonyms`; a name
//   needs a letter. A synonyms property of another kind gives no synonyms (`designationKindProblem`), a Markdown
//   one its visible words. Without the meaning there are none (AK8, SR-013 AK3).
// - Identifiers (AK2) that end in a digit and are not only digits, of every element. Short IDs are looked up in
//   `ShortIds` instead, which the state holds beside the store it was built from.
// - Elements with an invalid status have no names (AK4).
// - All names are in one trie of tokens (`tokensOf`): a run of letters, digits, hyphens and underscores, a white
//   space, or any other single character. So a text is matched with one lookup per token, whatever the number of
//   names. A token is in NFC, and the first letter of a name in lower case; what the case rule or an identifier
//   asks for is checked where the name ends (`Name`).
// - Built on the first use in one pass over the records, reset by every change of the store or the metamodel.
import type { Metamodel } from "../metamodel/index.js";
import {
  designationKindProblem,
  markdownKeysOf,
  metamodelState,
  propertyWithMeaning,
  typesWithProperty,
} from "../metamodel/index.js";
import type { ElementRecord, ElementStore, ShortIds } from "../model/index.js";
import { elementStoreState, invalidStatuses, shortIdState, titleKeyOf } from "../model/index.js";
import { defineWorkspaceState } from "../runtime/workspace.js";
import { textsOf } from "./search-designations.js";
import { visibleMarkdown } from "./visible-markdown.js";

/** What an element was found by, in the order an output gives it. */
export const FOUND_BY = ["title", "synonym", "identifier", "shortId"] as const;
export type FoundBy = (typeof FOUND_BY)[number];

/** A name that ends at a node of the trie. */
export interface Name {
  readonly record: ElementRecord;
  readonly by: FoundBy;
  /** For an identifier, the text that must stand there exactly. */
  readonly exact?: string;
  /** Its first letter as written, for the case rule; empty for none. */
  readonly letter: string;
  /** Whether it has several words. */
  readonly several: boolean;
}

/** A node of the trie: the names that end here, and the nodes one token further. */
export interface NameNode {
  readonly names: Name[];
  readonly next: Map<string, NameNode>;
}

export interface MentionNames {
  readonly store: ElementStore;
  readonly metamodel: Metamodel;
  readonly shortIds: ShortIds;
  /** The statuses whose elements have no names (D-044). */
  readonly invalid: Pick<ReadonlySet<string>, "has">;
  readonly root: NameNode;
}

/** A token of a text or a name (see the file comment). */
export interface NameToken {
  /** In NFC; one space for white space. */
  readonly key: string;
  readonly kind: "word" | "space" | "other";
  readonly start: number;
  readonly end: number;
}

/** A character that must not stand right beside a mention (AK3); a combining mark belongs to its letter. */
export const WORD_CLASS = String.raw`[\p{L}\p{N}\p{M}_\-\u2010\u2011]`;

const TOKEN = new RegExp(`(${WORD_CLASS}+)|(\\s+)|[^]`, "gu");

/** The tokens of `text`, whose first character is at `offset`. */
export const tokensOf = (text: string, offset = 0): NameToken[] =>
  [...text.matchAll(TOKEN)].map(({ 0: found, 1: word, 2: space, index }) => ({
    key: space === undefined ? found.normalize("NFC") : " ",
    kind: word !== undefined ? "word" : space === undefined ? "other" : "space",
    start: offset + index,
    end: offset + index + found.length,
  }));

const LETTER = /\p{L}/u;

/** `key` with its first letter in lower case, and that letter as written; `key` alone without a letter. */
export const foldFirst = (key: string): { readonly key: string; readonly letter?: string } => {
  const found = LETTER.exec(key);
  if (found === null) {
    return { key };
  }
  const [letter] = found;
  const rest = key.slice(found.index + letter.length);
  return { key: `${key.slice(0, found.index)}${letter.toLowerCase()}${rest}`, letter };
};

const nodeOf = (): NameNode => ({ names: [], next: new Map() });

/** Adds `text` to the trie as a name of `record`. */
const add = (root: NameNode, record: ElementRecord, by: FoundBy, text: string): void => {
  let node = root;
  let letter: string | undefined;
  let several = false;
  for (const token of tokensOf(text)) {
    let { key } = token;
    if (letter === undefined) {
      ({ key, letter } = foldFirst(key));
    }
    several ||= token.kind === "space";
    let next = node.next.get(key);
    if (next === undefined) {
      next = nodeOf();
      node.next.set(key, next);
    }
    node = next;
  }
  node.names.push({
    record,
    by,
    letter: letter ?? "",
    several,
    ...(by === "identifier" ? { exact: text } : {}),
  });
};

/** The titles and synonyms that count for an element, each with what it is: those of the types with synonyms. */
const wordsReader = (metamodel: Metamodel): ((record: ElementRecord) => (readonly [FoundBy, string])[]) => {
  const synonyms = propertyWithMeaning(metamodel, "synonyms");
  if (synonyms === undefined) {
    return () => [];
  }
  const { key } = synonyms;
  const types = typesWithProperty(metamodel, key);
  const titleKey = titleKeyOf(metamodel);
  const readable = designationKindProblem(synonyms) === undefined;
  const markdown = markdownKeysOf(metamodel).has(key);
  return ({ type, data }) => {
    if (!types.has(type)) {
      return [];
    }
    const titles = titleKey === undefined ? [] : textsOf(data[titleKey]);
    const others = readable ? textsOf(data[key]) : [];
    return [
      ...titles.map((text) => ["title", text] as const),
      ...others.map(
        (text) => ["synonym", markdown ? visibleMarkdown(text, text.length).text : text] as const,
      ),
    ];
  };
};

/** The names of the elements of `store` (see the file comment). */
export const buildMentionNames = (
  store: ElementStore,
  metamodel: Metamodel,
  shortIds: ShortIds,
): MentionNames => {
  const root = nodeOf();
  const invalid = invalidStatuses(metamodel);
  const wordsOf = wordsReader(metamodel);
  for (const record of store.elements) {
    if (invalid.has(String(record.data["status"]))) {
      continue;
    }
    for (const [by, text] of wordsOf(record)) {
      if (LETTER.test(text)) {
        add(root, record, by, text.trim());
      }
    }
    const identifier = shortIds.identifierOf(record);
    if (identifier !== undefined && /[0-9]$/u.test(identifier) && !/^[0-9]+$/u.test(identifier)) {
      add(root, record, "identifier", identifier);
    }
  }
  return { store, metamodel, shortIds, invalid, root };
};

/** The names of a workspace, with the store, metamodel and short IDs they were built from. */
export const mentionNamesState = defineWorkspaceState(
  "mention-names",
  async (workspace): Promise<MentionNames> => {
    const [store, metamodel, shortIds] = await Promise.all([
      workspace.get(elementStoreState),
      workspace.get(metamodelState),
      workspace.get(shortIdState),
    ]);
    return buildMentionNames(store, metamodel, shortIds);
  },
  { dependsOn: [elementStoreState, metamodelState, shortIdState] },
);
