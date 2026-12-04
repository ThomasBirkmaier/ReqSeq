// Rendering of new YAML values in ReqSeq's one fixed style (ADR-0004, ADR-0007). Only values a
// command writes go through here; untouched bytes of a file are never rendered again.
//
// - Scalars are plain when that reads back as the same value, else double-quoted with escapes.
// - Nothing is ever folded or wrapped (the effect of `lineWidth: 0`): one value, one line.
// - Lists are block sequences; a mapping item (a relation target) is one flow mapping per line,
//   `- { id: \u2026, version: \u2026, title: \u2026 }`, so a Git diff shows one line per relation (SR-102).
// - An acceptance criterion with its criterion key (`{ key, text }`, SR-204) is a block mapping, key
//   first, so its text reads as plain Markdown text at its key (AK11):
//   `- key: k7f3` and `  text: Gegeben …` on the next line. Its own validity (SR-261, ADR-0004)
//   follows on the next lines, `  only-in:` or `  not-in:`, with one relation target per line.
import { isMap, isScalar, isSeq, parseDocument, Scalar, stringify } from "yaml";
import { CommandError } from "../catalog.js";
import type { LineEnding } from "./frontmatter.js";

export type ScalarValue = string | number | boolean | null;
/** A mapping in a list, for example a relation target `{ id, version, title }`. */
export type FlowMappingValue = Readonly<Record<string, ScalarValue>>;
/**
 * An acceptance criterion with its criterion key and its own validity (SR-261 AK1): `only-in` or
 * `not-in` with a list of relation targets, or, as a file may hold it by hand, a value of another form.
 */
export interface CriterionItemValue {
  readonly key: string;
  readonly text: string;
  readonly "only-in"?: unknown;
  readonly "not-in"?: unknown;
}
export type ItemValue = ScalarValue | FlowMappingValue | CriterionItemValue;
/**
 * What a command may write under a top-level key: a scalar, one relation target (a property with
 * one target, `element.schema.json#/$defs/value`) or a list (ADR-0004).
 */
export type PropertyValue = ScalarValue | FlowMappingValue | readonly ItemValue[];

/** Where a scalar stands; plain style is checked in exactly that place. */
type Context = "key" | "value" | "item" | "flow-key" | "flow-value";

const PROBES: Readonly<Record<Context, (text: string) => string>> = {
  key: (text) => `${text}: x\n`,
  value: (text) => `k: ${text}\n`,
  item: (text) => `- ${text}\n`,
  "flow-key": (text) => `{ ${text}: x }\n`,
  "flow-value": (text) => `{ k: ${text} }\n`,
};

const only = <T>(items: readonly T[]): T | undefined => (items.length === 1 ? items[0] : undefined);

/** The node a probe document holds in the probed place, if it has that shape. */
const probedNode = (contents: unknown, context: Context): unknown => {
  if (isSeq(contents)) {
    return only(contents.items);
  }
  if (!isMap(contents)) {
    return undefined;
  }
  const pair = only(contents.items);
  if (pair === undefined) {
    return undefined;
  }
  return context === "key" || context === "flow-key" ? pair.key : pair.value;
};

// Characters outside YAML's printable set, plus line breaks, tab, U+0085, U+2028/U+2029 and the
// byte order mark: never written raw.
export const NEEDS_ESCAPE = /[\p{Cc}\p{Cs}\u2028\u2029\ufeff\ufffe\uffff]/u;

/**
 * True when `text` written plain in `context` reads back as exactly this string, decided by parsing
 * a probe document in YAML 1.2 (core) and YAML 1.1. Slow (#696): `isPlainSafe` calls it only when
 * the character check cannot decide.
 */
export const isPlainSafeByProbe = (text: string, context: Context): boolean => {
  if (text === "" || text.trim() !== text || NEEDS_ESCAPE.test(text)) {
    return false;
  }
  // Plain only if YAML 1.2 (core) and YAML 1.1 readers agree: `yes`, `on`, `1_000`, `12:30` and
  // `2026-10-24` are strings in 1.2 but a boolean, number or date in 1.1.
  return (["1.2", "1.1"] as const).every((version) => {
    const probe = parseDocument(
      PROBES[context](text),
      version === "1.2" ? { version, schema: "core" } : { version },
    );
    if (probe.errors.length > 0 || probe.warnings.length > 0) {
      return false;
    }
    const node = probedNode(probe.contents, context);
    return isScalar(node) && node.type === Scalar.PLAIN && node.value === text;
  });
};

// The characters check (#696): text that starts with a letter, holds only letters, digits, spaces and
// `_ . ( ) / ' + -` and does not end in a space is plain in both YAML versions, unless it is a
// boolean or null word or a YAML 1.1 float such as `e5` (the tag tests of the `yaml` library). `:`
// is allowed only before a character of the set, `,` only outside a flow mapping. A UUID is never a
// number or a date in either version. Anything else goes to the probe.
const WORD = String.raw`\p{L}\p{N}_.()/'+\-`;
const BY_CHARACTERS: Readonly<Record<"block" | "flow", RegExp>> = {
  block: new RegExp(String.raw`^\p{L}(?:[${WORD} ,]|:(?=[${WORD}]))*(?<! )$`, "u"),
  flow: new RegExp(String.raw`^\p{L}(?:[${WORD} ]|:(?=[${WORD}]))*(?<! )$`, "u"),
};
const LOOK_ALIKES = /^(?:y|n|yes|no|true|false|on|off|null|e[-+]?[0-9]+)$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Below YAML's limit of 1024 characters for an implicit key. */
const KEY_LENGTH = 1000;

/**
 * True when the characters alone show that `text` is plain-safe in `context`; false means "ask the
 * probe", never "not plain". Every true must agree with `isPlainSafeByProbe` (yaml-text.test.ts).
 */
export const isPlainByCharacters = (text: string, context: Context): boolean => {
  if (UUID.test(text)) {
    return true;
  }
  const key = context === "key" || context === "flow-key";
  const flow = context === "flow-key" || context === "flow-value";
  return (
    !(key && text.length > KEY_LENGTH) &&
    BY_CHARACTERS[flow ? "flow" : "block"].test(text) &&
    !LOOK_ALIKES.test(text)
  );
};

/** Probe results of short texts per context; cleared when full, so its size stays bounded. */
export const PROBE_CACHE_SIZE = 4096;
const CACHED_LENGTH = 256;
const probed: Readonly<Record<Context, Map<string, boolean>>> = {
  key: new Map(),
  value: new Map(),
  item: new Map(),
  "flow-key": new Map(),
  "flow-value": new Map(),
};

/** Entries of the probe cache of `context`, for the test of its bound. */
export const probeCacheSize = (context: Context): number => probed[context].size;

/** True when `text` written plain in `context` reads back as exactly this string. */
export const isPlainSafe = (text: string, context: Context): boolean => {
  if (text === "" || text.trim() !== text || NEEDS_ESCAPE.test(text)) {
    return false;
  }
  if (isPlainByCharacters(text, context)) {
    return true;
  }
  if (text.length > CACHED_LENGTH) {
    return isPlainSafeByProbe(text, context);
  }
  const cache = probed[context];
  const known = cache.get(text);
  if (known !== undefined) {
    return known;
  }
  const safe = isPlainSafeByProbe(text, context);
  if (cache.size >= PROBE_CACHE_SIZE) {
    cache.clear();
  }
  cache.set(text, safe);
  return safe;
};

const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  "\0": "\\0",
  "\x07": "\\a",
  "\b": "\\b",
  "\t": "\\t",
  "\n": "\\n",
  "\v": "\\v",
  "\f": "\\f",
  "\r": "\\r",
  "\x1b": "\\e",
  '"': '\\"',
  "\\": "\\\\",
};

const hex = (code: number, digits: number): string => code.toString(16).toUpperCase().padStart(digits, "0");

/** A YAML double-quoted scalar on one line. */
export const doubleQuoted = (text: string): string => {
  let out = '"';
  for (const ch of text) {
    const short = SHORT_ESCAPES[ch];
    // Every character that needs an escape is a single UTF-16 code unit.
    const code = ch.charCodeAt(0);
    if (short !== undefined) {
      out += short;
    } else if (NEEDS_ESCAPE.test(ch)) {
      out += code <= 0xff ? `\\x${hex(code, 2)}` : `\\u${hex(code, 4)}`;
    } else {
      out += ch;
    }
  }
  return `${out}"`;
};

export const renderScalar = (value: ScalarValue, context: Context): string => {
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new CommandError("input.invalid", `Cannot write the number ${String(value)} to a file`);
    }
    // String(-0) is "0"; the writer turns -0 into 0 before it compares data.
    return String(value);
  }
  return isPlainSafe(value, context) ? value : doubleQuoted(value);
};

export const renderKey = (key: string): string => renderScalar(key, "key");

const isFlowMapping = (value: PropertyValue | ItemValue): value is FlowMappingValue | CriterionItemValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is an acceptance criterion with its key: exactly `key` and `text`, both strings (SR-204). */
export const isCriterionItem = (
  value: ItemValue,
): value is { readonly key: string; readonly text: string } => {
  if (!isFlowMapping(value)) {
    return false;
  }
  const keys = Object.keys(value);
  return keys.length === 2 && typeof value.key === "string" && typeof value.text === "string";
};

/**
 * Whether `value` is an acceptance criterion with its key and its own validity (SR-261): `key` and
 * `text` strings, and one or both of `only-in` and `not-in` of any value, nothing else.
 */
export const isCriterionWithValidity = (value: ItemValue): value is CriterionItemValue => {
  if (!isFlowMapping(value) || typeof value.key !== "string" || typeof value.text !== "string") {
    return false;
  }
  const rest = Object.keys(value).filter((k) => k !== "key" && k !== "text");
  return rest.length > 0 && rest.every((k) => k === "only-in" || k === "not-in");
};

const isScalarValue = (value: unknown): value is ScalarValue =>
  value === null || ["string", "number", "boolean"].includes(typeof value);

/** Whether `value` is a list item `renderItem` writes on one line: a scalar or a mapping of scalars. */
const isOneLineItem = (value: unknown): value is ScalarValue | FlowMappingValue =>
  isScalarValue(value) ||
  (typeof value === "object" && !Array.isArray(value) && Object.values(value).every(isScalarValue));

/** The `text:` line of a criterion item without its indent: as a top-level value is written. */
export const renderCriterionText = (text: string): string => `text: ${renderScalar(text, "value")}`;

/**
 * The lines of a criterion's validity after its `text:` line (SR-261), each starting with `eol` and
 * the indent `column`: `only-in:` or `not-in:`, then one relation target per line two spaces deeper.
 * A validity of another form, as a file may hold it by hand, keeps its value: a scalar on the key
 * line, anything else as block YAML two spaces deeper.
 */
export const renderCriterionValidity = (value: CriterionItemValue, column: number, eol: LineEnding): string =>
  (["only-in", "not-in"] as const)
    .flatMap((kind) => {
      if (!Object.hasOwn(value, kind)) {
        return [];
      }
      const entries: unknown = value[kind];
      const at = " ".repeat(column);
      if (isScalarValue(entries)) {
        return [`${eol}${at}${kind}: ${renderScalar(entries, "value")}`];
      }
      if (Array.isArray(entries) && entries.every(isOneLineItem)) {
        return [
          `${eol}${at}${kind}:${entries.length === 0 ? " []" : ""}`,
          ...entries.map((entry) => `${eol}${at}  - ${renderItem(entry)}`),
        ];
      }
      const lines = stringify(entries, { lineWidth: 0 }).trimEnd().split("\n");
      return [`${eol}${at}${kind}:`, ...lines.map((line) => `${eol}${at}  ${line}`)];
    })
    .join("");

/**
 * One list item without the `- `: a scalar, or a relation target as one flow mapping. Keys are
 * written in `Object.entries` order, so callers build `{ id, version, title }` in that order. With
 * `column`, the column the item's content starts in, an acceptance criterion with its key is a block
 * mapping on two lines (`isCriterionItem`, SR-204), and one with its own validity on more
 * (`isCriterionWithValidity`, SR-261), joined by `eol`.
 */
export const renderItem = (value: ItemValue, column?: number, eol: LineEnding = "\n"): string => {
  if (!isFlowMapping(value)) {
    return renderScalar(value, "item");
  }
  if (column !== undefined && (isCriterionItem(value) || isCriterionWithValidity(value))) {
    const head = `key: ${renderScalar(value.key, "value")}${eol}${" ".repeat(column)}${renderCriterionText(value.text)}`;
    return isCriterionWithValidity(value) ? `${head}${renderCriterionValidity(value, column, eol)}` : head;
  }
  const entries = Object.entries(value as FlowMappingValue).map(
    ([k, v]) => `${renderScalar(k, "flow-key")}: ${renderScalar(v, "flow-value")}`,
  );
  return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
};

/** Lines of a block sequence at `indent`, joined by `eol`, without a final line ending. */
export const renderItemLines = (items: readonly ItemValue[], indent: string, eol: LineEnding): string =>
  items.map((item) => `${indent}- ${renderItem(item, indent.length + 2, eol)}`).join(eol);

/**
 * Text of a value after `key:`. A scalar, one relation target (one flow mapping) or an empty list
 * is ` value` on the key line; a list starts on the next line, its items at `itemIndent`. No final
 * line ending.
 */
export const renderValue = (value: PropertyValue, itemIndent: string, eol: LineEnding): string => {
  if (!Array.isArray(value)) {
    const single = value as ScalarValue | FlowMappingValue;
    return ` ${isFlowMapping(single) ? renderItem(single) : renderScalar(single, "value")}`;
  }
  return value.length === 0 ? " []" : `${eol}${renderItemLines(value, itemIndent, eol)}`;
};
