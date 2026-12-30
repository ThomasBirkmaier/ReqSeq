// Elements a query names (SR-068 AK6, AK7): by the whole of a designation, or by the start or the number
// of an identifier. Such an element is a hit, before every other one but those found through an ID
// (`before` of search-results.ts). `search-index.ts` adds what this module finds to what the words find.
//
// - Identifiers (`identifierStarts`, AK7): a query without white space inside, with a digit from 0 to 9,
//   names every identifier it begins, in any case, and, when it has only digits, every identifier whose
//   digits at the end are the same number (`8` and `008`: `SR-008`). An identifier without digits at its
//   end has no number, so `0` does not name it. One pass over the identifiers the index keeps
//   (`identifiedIn`); an invalid status does not matter. Only when the IDs are searched.
// - Designations (`designationsNamed`, AK6): the title, the synonyms and the translation of an element
//   without an invalid status, whose words (`wordsOf`, as SR-220 AK1 compares) are those of the query, in
//   order, each also with one or two letters appended in the query (`stemsOf`). Without the meanings of
//   SR-220 only the title counts. A designation counts only in a field that is searched. The candidates
//   are the documents that hold a stem of every word in the field of the designation
//   (`documentsWithEach`, from the rarest word on), so nothing is kept per title; the comparison word by
//   word decides.
// - A quote character anywhere (`hasQuote`) turns both off.
import { markdownKeysOf } from "../metamodel/index.js";
import type { ElementRecord } from "../model/index.js";
import { invalidStatuses } from "../model/index.js";
import type { SearchField, SearchIndex } from "./search-build.js";
import { documentsOf, identifiedIn, propertyField, searchPropertyKeys } from "./search-build.js";
import { fold } from "./fold.js";
import { compareNatural } from "./sort.js";
import { hasQuote, wordsOf } from "./phrase-text.js";
import { designationKeys, designationWords } from "./search-designations.js";
import type { NameMatch } from "./search-results.js";
import { NAMED_BY_IDENTIFIER } from "./search-results.js";
import { documentsWithEach, fieldIdOf, lengthsOf } from "./search-scoring.js";

/** A designation a query names: its words and the field of MiniSearch searched for it. */
export interface NamedPlace {
  readonly words: readonly string[];
  readonly field: string;
  /** Whether the query has its words without appended letters, so they find it themselves. */
  readonly exact: boolean;
}

/** How a query names an element: what orders its hit, and the designations it names. */
export interface NamedElement {
  readonly match: NameMatch;
  readonly places: readonly NamedPlace[];
}

/** The elements a query names. */
export type NamedElements = Map<ElementRecord, NamedElement>;

const NO_PLACES: readonly NamedPlace[] = [];

const isDigit = (code: number): boolean => code >= 48 && code <= 57;

/** Whether the digits at the end of `identifier` are the number `number` (digits without leading zeros, or `0`). */
const endsWithNumber = (identifier: string, number: string): boolean => {
  if (!identifier.endsWith(number)) {
    return false;
  }
  let at = identifier.length - number.length;
  while (at > 0 && identifier.charCodeAt(at - 1) === 48) {
    at--;
  }
  return at === 0 || !isDigit(identifier.charCodeAt(at - 1));
};

/** Two folded identifiers in the order of SR-075 AK1, as `sort.ts` has it: by number, then by text. */
const compareIdentifiers = (a: string, b: string): number => compareNatural(a, b) || (a < b ? -1 : 1);

/**
 * Adds the records whose identifier `query` begins or numbers (see the file comment) to `found`, each
 * with the place of its identifier among them (`NameMatch.order`).
 */
const identifierStarts = (index: SearchIndex, query: string, found: NamedElements): void => {
  const start = query.trim().toLowerCase();
  if (!/[0-9]/u.test(start) || /\s/u.test(start)) {
    return;
  }
  const number = /^[0-9]+$/u.test(start) ? start.replace(/^0+(?=[0-9])/u, "") : undefined;
  // By folded identifier: two that differ only in their Unicode form have one place.
  const starts = new Map<string, ElementRecord[]>();
  for (const [identifier, records] of identifiedIn(index)) {
    if (identifier.startsWith(start) || (number !== undefined && endsWithNumber(identifier, number))) {
      const folded = fold(identifier);
      const known = starts.get(folded);
      if (known === undefined) {
        starts.set(folded, [...records]);
      } else {
        known.push(...records);
      }
    }
  }
  const inOrder = [...starts].sort(([a], [b]) => compareIdentifiers(a, b));
  inOrder.forEach(([, records], order) => {
    const match = { rank: NAMED_BY_IDENTIFIER, order };
    for (const record of records) {
      found.set(record, { match, places: NO_PLACES });
    }
  });
};

/** The letter at the end of a word, with its marks. */
const LAST_LETTER = /\p{L}\p{M}*$/u;
/** The most letters appended to a word (SR-068 AK6: "bis zu zwei Buchstaben"). */
const MOST_APPENDED = 2;

/** `word`, and what is left of it without the one or two letters at its end (never nothing). */
const stemsOf = (word: string): string[] => {
  const stems = [word];
  for (let stem = word; stems.length <= MOST_APPENDED; stems.push(stem)) {
    const shorter = stem.replace(LAST_LETTER, "");
    if (shorter === "" || shorter === stem) {
      break;
    }
    stem = shorter;
  }
  return stems;
};

/** Where the designations of one kind are: their key (undefined for the title) and their fields. */
interface Source {
  readonly key: string | undefined;
  /** The field that finds the candidates, and the one searched, which scores and names the place. */
  readonly among: string;
  readonly field: string;
}

/** The sources of designations in the MiniSearch fields `searched`. */
const sourcesOf = (index: SearchIndex, searched: readonly string[]): Source[] => {
  const sources: Source[] = searched.includes("title")
    ? [{ key: undefined, among: "title", field: "title" }]
    : [];
  const single = new Set(searchPropertyKeys(index.metamodel));
  for (const key of designationKeys(index.metamodel)) {
    const own = propertyField(key);
    const field = searched.includes("properties") ? "properties" : searched.includes(own) ? own : undefined;
    if (field !== undefined) {
      // A key such as `text` has no field of its own (`searchPropertyKeys`).
      sources.push({ key, among: single.has(key) ? own : "properties", field });
    }
  }
  return sources;
};

/** The rank of a designation the query names (`NameMatch.rank`): without appended letters first, then the title. */
const rankOf = (exact: boolean, title: boolean): number =>
  NAMED_BY_IDENTIFIER + (exact ? 1 : 3) + (title ? 0 : 1);

/** Adds `place`, a designation of `record` with the rank `rank`, to `named`. */
const addPlace = (named: NamedElements, record: ElementRecord, place: NamedPlace, rank: number): void => {
  const known = named.get(record);
  named.set(record, {
    match: known !== undefined && known.match.rank < rank ? known.match : { rank, order: 0 },
    places: [...(known?.places ?? []), place],
  });
};

/** Adds the elements with a designation that the words of `query` are to `named` (see the file comment). */
const designationsNamed = (
  index: SearchIndex,
  query: string,
  searched: readonly string[],
  named: NamedElements,
): void => {
  const words = wordsOf(query);
  if (words.length === 0) {
    return;
  }
  const stems = words.map(stemsOf);
  const { mini, generation } = index.engine;
  const documents = documentsOf(index);
  const invalid = invalidStatuses(index.metamodel);
  const markdown = markdownKeysOf(index.metamodel);
  const { lengths, fields } = lengthsOf(mini, generation);
  const titleField = fieldIdOf(mini, "title");
  // A bound only, which spares reading the long titles: a length counts distinct words, and the empty text
  // before or after punctuation as one more.
  const short = (doc: number): boolean => Number(lengths[doc * fields + titleField]) <= words.length + 1;
  const isNamed = (own: readonly string[]): boolean =>
    own.length === words.length && own.every((word, at) => stems[at]?.includes(word) === true);
  for (const { key, among, field } of sourcesOf(index, searched)) {
    const candidates = documentsWithEach(mini, stems, among);
    for (const doc of key === undefined ? candidates.filter(short) : candidates) {
      const record = documents.records[doc];
      // No record: of a document that only an index carried from this one, or to it, holds.
      if (record === undefined || invalid.has(String(record.data["status"]))) {
        continue;
      }
      const own =
        key === undefined
          ? [wordsOf(String(documents.documents[doc]?.title))]
          : designationWords(record.data[key], markdown.has(key));
      for (const one of own.filter(isNamed)) {
        const exact = one.every((word, at) => word === words[at]);
        const place = { words: one, field, exact };
        addPlace(named, record, place, rankOf(exact, key === undefined));
      }
    }
  }
};

/**
 * The elements of `index` that `query` names in the fields `fields` and the MiniSearch fields `searched`
 * (see the file comment).
 */
export const namedElements = (
  index: SearchIndex,
  query: string,
  fields: ReadonlySet<SearchField>,
  searched: readonly string[],
): NamedElements => {
  const named: NamedElements = new Map();
  if (hasQuote(query)) {
    return named;
  }
  if (fields.has("id")) {
    identifierStarts(index, query, named);
  }
  designationsNamed(index, query, searched, named);
  return named;
};
