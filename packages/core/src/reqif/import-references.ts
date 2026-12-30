// The elements a file of ReqSeq points at (SR-053 AK5) and its inline references (SR-052 AK3). Part of
// import.ts, whose file comment says what the plan does.
//
// - `importedTarget` finds the element an IDENTIFIER names: of this delivery, else of an earlier one
//   of the same source. Relations, relation-valued properties and criterion validities use it too.
// - `pointReferences` points the references of a draft (its text and its properties marked
//   `markdown`) at those elements before its version is computed, with an empty `version=`: normal
//   form 2 leaves the parameter out (ADR-0005), so references that form a cycle need no order, and
//   the version is the one of the file as written, also where the reference had no `version=`.
// - `settleReferences` enters the versions once every element has one.
import { randomUUID } from "node:crypto";
import type { ElementValue } from "../generated/types.js";
import type { PropertyValue } from "../files/index.js";
import { markdownKeysOf } from "../metamodel/index.js";
import { inlineReferences } from "../model/index.js";
import { criterionText, isCriterionMapping } from "../model/criterion-items.js";
import type { InlineReference } from "../model/index.js";
import { queryOf, SCHEME } from "../model/reference-query.js";
import { withoutReferenceVersions } from "../model/version-input.js";
import type { Context, Draft, ImportedTarget } from "./import-context.js";
import type { XhtmlNode } from "./model.js";
import { ownId } from "./own.js";
import { originDuplicate } from "./repeat.js";
import { MAX_DEPTH } from "./xhtml-markdown.js";

/**
 * The element the IDENTIFIER `identifier` names in a file of ReqSeq: the one this delivery
 * makes or updates, else the one an earlier delivery of the source made; undefined for a target of
 * neither. Two elements of an earlier delivery with its IDENTIFIER are refused as `origin-duplicate`.
 */
export const importedTarget = (context: Context, identifier: string): ImportedTarget | undefined => {
  if (!context.own) {
    return undefined;
  }
  const delivered = context.delivered.get(identifier);
  if (delivered !== undefined) {
    context.sourceIds.set(delivered.id, identifier.slice(1));
    return delivered;
  }
  const [record, ...others] = context.existing.ofSource.get(identifier) ?? [];
  if (record === undefined) {
    return undefined;
  }
  if (others.length > 0) {
    throw originDuplicate(context.source, identifier, [record, ...others]);
  }
  context.sourceIds.set(record.id, identifier.slice(1));
  context.earlier.set(record.id, record);
  return record;
};

/** `text` with each of its inline references for which `change` gives a text replaced by it. */
const eachReference = (text: string, change: (reference: InlineReference) => string | undefined): string => {
  // Nearly every text holds none (N-036).
  if (!text.includes(SCHEME)) {
    return text;
  }
  const parts: string[] = [];
  let last = 0;
  for (const reference of inlineReferences(text)) {
    const changed = change(reference);
    if (changed !== undefined) {
      parts.push(text.slice(last, reference.from), changed);
      last = reference.to;
    }
  }
  return parts.length === 0 ? text : parts.join("") + text.slice(last);
};

/**
 * `text` of an element in `repository` with each reference to an imported element pointed at it. The
 * label stays; for a target in another repository it is the short ID, and the reference names that
 * repository (SR-005 AK3). A repository the delivery names is one of its source, so it is dropped.
 */
export const pointedText = (context: Context, repository: string, text: string): string =>
  eachReference(text, (reference) => {
    const target = importedTarget(context, ownId.element(reference.id));
    if (target === undefined) {
      return undefined;
    }
    const across = target.repository !== repository;
    const query = [
      "version=",
      ...(across ? [`repository=${target.repository}`] : []),
      ...queryOf(reference.destination).filter((p) => !/^(?:version|repository)=/.test(p)),
    ].join("&");
    const labelEnd = reference.from + 1 + reference.label.length;
    const label = across ? context.shortIdOf(target) : reference.label;
    return `[${label}${text.slice(labelEnd, reference.start)}${SCHEME}${target.id}?${query}${text.slice(reference.end, reference.to)}`;
  });

/**
 * `text`, Markdown made of XHTML, with each reference as a file of ReqSeq holds it: the conversion
 * writes `\&` in a destination, and a version runs to the next `&`, so it would end in the backslash.
 */
export const unescapedReferences = (text: string): string =>
  eachReference(
    text,
    ({ from, start, end, to, destination }) =>
      `${text.slice(from, start)}${destination.replaceAll("\\&", "&")}${text.slice(end, to)}`,
  );

/**
 * `nodes` with the references their texts hold as Markdown replaced by a mark, and `restore`, which
 * puts them back into the converted text: the export writes the items of a text property as they are,
 * so where another tool adds an element to one, the conversion would escape them as plain text.
 */
export const heldReferences = (
  nodes: readonly XhtmlNode[],
): { readonly nodes: readonly XhtmlNode[]; readonly restore: (text: string) => string } => {
  const held: string[] = [];
  // Letters and digits only between the marks, so the conversion escapes nothing; no file can hold one.
  const nonce = randomUUID().replaceAll("-", "");
  const hold = (node: XhtmlNode, depth: number): XhtmlNode => {
    if (typeof node !== "string") {
      return depth === MAX_DEPTH
        ? node
        : { ...node, children: node.children.map((child) => hold(child, depth + 1)) };
    }
    return eachReference(node, ({ from, to }) => {
      const at = held.push(node.slice(from, to)) - 1;
      return `\uE000${nonce}x${String(at)}\uE001`;
    });
  };
  return {
    nodes: nodes.map((node) => hold(node, 0)),
    restore: (text) =>
      text.replace(new RegExp(`\uE000${nonce}x(\\d+)\uE001`, "g"), (_, at: string) =>
        String(held[Number(at)]),
      ),
  };
};

/** `value` with `change` applied to each of its texts, also to that of an acceptance criterion with its key. */
const eachText = <T extends PropertyValue | ElementValue | undefined>(
  value: T,
  change: (text: string) => string,
): T => {
  const one = (item: unknown): unknown =>
    typeof item === "string"
      ? change(item)
      : isCriterionMapping(item)
        ? { ...item, text: change(item.text) }
        : item;
  return (Array.isArray(value) ? value.map(one) : one(value)) as T;
};

/** `value` with `change` applied to the texts of the draft that hold references (SR-066, SR-127). */
const changeTexts = (context: Context, draft: Draft, change: (text: string) => string): void => {
  draft.text = change(draft.text);
  for (const key of markdownKeysOf(context.metamodel)) {
    const value = draft.properties.get(key);
    if (value !== undefined) {
      draft.properties.set(key, eachText(value, change));
    }
  }
};

/** Points the references of `draft` at the imported elements, their versions still empty. */
export const pointReferences = (context: Context, draft: Draft): void => {
  changeTexts(context, draft, (text) => pointedText(context, draft.repository, text));
};

/** Enters the version `versions` has of its target into each reference `pointReferences` pointed. */
export const settleReferences = (
  context: Context,
  draft: Draft,
  versions: ReadonlyMap<string, string>,
): void => {
  changeTexts(context, draft, (text) =>
    eachReference(text, (reference) => {
      const version = reference.version === "" ? versions.get(reference.id) : undefined;
      return version === undefined
        ? undefined
        : `${text.slice(reference.from, reference.start)}${reference.destination.replace("version=", `version=${version}`)}${text.slice(reference.end, reference.to)}`;
    }),
  );
};

/** `value` without the versions of the references in its texts: a new version of a target is no other value. */
export const withoutTextVersions = (value: unknown): unknown =>
  eachText(value as PropertyValue, withoutReferenceVersions);

/**
 * The text of a criterion of the source as a draft in `repository` holds it, without versions; its
 * references are pointed only in a property marked `markdown`, as `pointReferences` does.
 */
export const importedCriterionText = (
  context: Context,
  repository: string,
  key: string,
  item: unknown,
): unknown => {
  const text = criterionText(item);
  if (typeof text !== "string") {
    return text;
  }
  const markdown = markdownKeysOf(context.metamodel).has(key);
  return withoutReferenceVersions(markdown ? pointedText(context, repository, text) : text);
};
