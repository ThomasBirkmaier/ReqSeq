// A repeated delivery (SR-056, ADR-0013 "Import"): the elements of an earlier delivery of the same
// source, matched only by `source` and `source-identifier`, and the edits that update one of them.
//
// - `existingElements` reads them for `planImport`: every element of the source (all repositories)
//   whose source IDENTIFIER the file has is matched, each read as for a write (`readAllUnchanged`)
//   with its current version (`currentVersionsOf`, only these records, N-036) and the images in its
//   image folder; the others are dropped (AK3, only listed). Two elements with one IDENTIFIER of
//   the file are `input.invalid` (`reason: origin-duplicate`); an element of a type the metamodel
//   does not know is `element.read-only` (SR-016 AK3). An element whose source IDENTIFIER is no
//   text cannot be matched and is not listed.
// - `relationEdits` replaces the items of a mapped relation kind that point to elements of the
//   source with the delivery's and keeps every other item (local relations).
import fs from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CommandError } from "../catalog.js";
import type { FlowMappingValue, FrontmatterEdit, ItemValue } from "../files/index.js";
import { linksStayInside, sha256, zip } from "../files/index.js";
import type { Problem, ReqifObject } from "../generated/types.js";
import type { Metamodel } from "../metamodel/index.js";
import type { ElementRecord, ElementStore, VersionForms } from "../model/index.js";
import {
  assertElementWritable,
  currentVersionsOf,
  elementStoreState,
  hasId,
  NORMAL_FORM,
  sameVersion,
} from "../model/index.js";
import { namesCriterionValidity } from "../model/criterion-items.js";
import type { WriteSource } from "../model/write.js";
import { readAllUnchanged } from "../model/write.js";
import type { Workspace } from "../runtime/workspace.js";
import type { RepositoryLocation, WorkspaceLayout } from "../workspace/index.js";
import type { ReqifFile } from "./model.js";
import type { OriginKeys } from "./origin.js";

/** An element of an earlier delivery whose SPEC-OBJECT the file has again. */
export interface ExistingElement {
  readonly repository: RepositoryLocation;
  /** The file as read again for the write (`readAllUnchanged`). */
  readonly current: WriteSource;
  readonly record: ElementRecord;
  /** Its current version (C) in the form the tool writes, or undefined with `unknown` saying why it has none. */
  readonly version: string | undefined;
  /** C in both normal forms, with `version`. */
  readonly forms: VersionForms | undefined;
  readonly unknown?: string;
  /** Its stored import version (I), undefined when it has none as text. */
  readonly imported: string | undefined;
  /** The files in its image folder, which keep their names (`ImageNames.reserve`). */
  readonly images: readonly { readonly name: string; readonly sha256: string }[];
}

/** The elements of the source: matched by source IDENTIFIER, dropped, and the UUIDs of all of them. */
export interface ExistingElements {
  readonly matched: ReadonlyMap<string, ExistingElement>;
  readonly dropped: readonly ReqifObject[];
  readonly ids: ReadonlySet<string>;
  /** Every element of the source by source IDENTIFIER, also one this delivery has no values for. */
  readonly ofSource: ReadonlyMap<string, readonly ElementRecord[]>;
  /** Every element of the workspace by UUID. */
  readonly byId: ElementStore["byId"];
  /** The current versions of `records` by UUID, refused for one that has none. */
  readonly versionsOf: (records: readonly ElementRecord[]) => Promise<ReadonlyMap<string, VersionForms>>;
}

/** The refusal of elements of `source` that share the source IDENTIFIER `identifier` the import needs. */
export const originDuplicate = (
  source: string,
  identifier: string,
  records: readonly ElementRecord[],
): CommandError => {
  const files = records.map((r) => `${r.repository}:${r.file}`);
  return new CommandError(
    "input.invalid",
    `Not imported: the elements in ${files.join(" and ")} both have source ${source} and source IDENTIFIER ${identifier}; give one of them another origin or supersede it by hand`,
    { identifier, files, reason: "origin-duplicate" },
  );
};

/** The refusal of an element of an earlier delivery without current version, which `why` needs. */
export const noVersion = (
  record: ElementRecord,
  identifier: string,
  why: string,
  reason: string,
): CommandError =>
  new CommandError(
    "input.invalid",
    `Not imported: ${record.file} (${identifier}) has no current version, so ${why}: ${reason}`,
    { id: record.id, identifier, file: record.file, reason: "no-version" },
  );

/**
 * The regular files in the image folder of the element file `file` (the file name without `.md`).
 * A folder that is not there, or cannot be read, has none: a copy that then clashes with a file
 * there fails in the write with its own error, and nothing is replaced.
 */
const folderImages = async (
  root: string,
  file: string,
): Promise<{ readonly name: string; readonly sha256: string }[]> => {
  const folder = path.join(root, file.slice(0, -".md".length));
  try {
    // `readdir` follows a linked folder: judged first (#294).
    if (!(await linksStayInside(root, folder))) {
      return [];
    }
    const entries = await fs.readdir(folder, { withFileTypes: true });
    const out: { name: string; sha256: string }[] = [];
    for (const entry of entries) {
      if (entry.isFile()) {
        out.push({ name: entry.name, sha256: sha256(await fs.readFile(path.join(folder, entry.name))) });
      }
    }
    return out;
  } catch {
    return [];
  }
};

/** The elements of `source` the delivery `file` meets again (see the file comment). */
export const existingElements = async (
  workspace: Workspace,
  layout: WorkspaceLayout,
  metamodel: Metamodel,
  file: ReqifFile,
  source: string,
  keys: OriginKeys,
): Promise<ExistingElements> => {
  const store = await workspace.get(elementStoreState);
  const delivered = new Set(file.specObjects.map((o) => o.identifier));
  const ofSource = new Map<string, ElementRecord[]>();
  const dropped: ReqifObject[] = [];
  const ids = new Set<string>();
  for (const record of store.elements) {
    const identifier = record.data[keys["source-identifier"]];
    if (record.data[keys.source] !== source || typeof identifier !== "string") {
      continue;
    }
    ids.add(record.id);
    ofSource.set(identifier, [...(ofSource.get(identifier) ?? []), record]);
    if (!delivered.has(identifier)) {
      dropped.push({ identifier, id: record.id });
    }
  }
  const groups = [...ofSource].filter(([identifier]) => delivered.has(identifier));
  for (const [identifier, records] of groups) {
    if (records.length > 1) {
      throw originDuplicate(source, identifier, records);
    }
  }
  const records = groups.flatMap(([, found]) => found);
  for (const record of records) {
    assertElementWritable(metamodel, record);
  }
  const read = await readAllUnchanged(
    workspace,
    layout,
    records.map((record) => ({ record })),
  );
  const versions = await currentVersionsOf(workspace, records);
  const matched = new Map<string, ExistingElement>();
  // currentVersionsOf gives every record asked for, in their order, as readAllUnchanged does.
  for (const [item, current] of zip(read, [...versions.values()])) {
    const { record } = item;
    const imported = record.data[keys["import-version"]];
    matched.set(String(record.data[keys["source-identifier"]]), {
      ...item,
      version: current.kind === "version" ? current.forms[NORMAL_FORM] : undefined,
      forms: current.kind === "version" ? current.forms : undefined,
      ...(current.kind === "unknown" ? { unknown: current.message } : {}),
      imported: typeof imported === "string" ? imported : undefined,
      images: await folderImages(item.repository.folder, record.file),
    });
  }
  const versionsOf: ExistingElements["versionsOf"] = async (needed) => {
    const forms = new Map<string, VersionForms>();
    for (const [record, current] of await currentVersionsOf(workspace, needed)) {
      if (current.kind === "unknown") {
        const identifier = String(record.data[keys["source-identifier"]]);
        throw noVersion(record, identifier, "none can be stored for what points to it", current.message);
      }
      forms.set(record.id, current.forms);
    }
    return forms;
  };
  return { matched, dropped, ids, ofSource, byId: store.byId, versionsOf };
};

/**
 * The element files the store cannot read (an error at a file: faulty YAML, conflict markers, an
 * invalid `id` or `type`, SR-008). One of them may be an element of the source, which the import
 * then could not match and would create again (#575/8).
 */
export const unreadableFiles = (store: ElementStore): Problem[] =>
  store.problems.filter((p) => p.severity === "error" && p.file !== undefined);

/** A relation item as the import writes it. */
export type RelationItem = FlowMappingValue;

/** The target of a relation item: UUID and repository, not the version. */
const targetKey = (item: Readonly<Record<string, unknown>>): string =>
  JSON.stringify([item["id"], item["repository"] ?? null]);

/** The items stored under `kind`, as a list (one value as one item). */
const storedItems = (data: Readonly<Record<string, unknown>>, kind: string): readonly unknown[] => {
  const value = data[kind];
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
};

/** Which stored targets the delivery decides (`decided`). */
export interface DecidedIds {
  /** Whether it decides every item to this UUID. */
  readonly has: (id: string) => boolean;
  /** Whether the workspace has no element where the stored item says it is. */
  readonly missing: (item: { readonly id: string; readonly [field: string]: unknown }) => boolean;
}

/**
 * The indexes of the stored items the delivery decides: those to a UUID of `ids` (an element of the
 * source, or the UUID a target of `items` has in the source, a dead entry, SR-053 AK5) and those to a
 * target the delivery's `items` name (such as a missing one of a file of ReqSeq), whose repository
 * does not count for an item that finds no element: an earlier import stored it without one.
 */
const decided = (stored: readonly unknown[], items: readonly RelationItem[], ids: DecidedIds): number[] => {
  const named = new Set(items.map(targetKey));
  const uuids = new Set(items.map((item) => item["id"]));
  return stored.flatMap((item, index) =>
    hasId(item) &&
    (ids.has(item.id) || named.has(targetKey(item)) || (uuids.has(item.id) && ids.missing(item)))
      ? [index]
      : [],
  );
};

/**
 * Whether the targets (UUID and repository, not the version) of the items of `kind` the delivery
 * decides differ from its `items`: a local relation edit the delivery replaces (#575/4).
 */
export const targetsDiffer = (
  data: Readonly<Record<string, unknown>>,
  kind: string,
  items: readonly RelationItem[],
  ids: DecidedIds,
): boolean => {
  const stored = storedItems(data, kind);
  const own = new Set(
    decided(stored, items, ids).map((i) => targetKey(stored[i] as Readonly<Record<string, unknown>>)),
  );
  const delivered = new Set(items.map(targetKey));
  return own.size !== delivered.size || [...own].some((k) => !delivered.has(k));
};

/**
 * Whether the stored and the planned value of a relation-valued property name other targets (UUID
 * and repository, not the version): a local edit the delivery replaces (#575/4).
 */
export const propertyTargetsDiffer = (stored: unknown, planned: unknown): boolean => {
  const targets = (value: unknown): string[] =>
    storedItems({ value }, "value").flatMap((item) => (hasId(item) ? [targetKey(item)] : []));
  const before = new Set(targets(stored));
  const after = new Set(targets(planned));
  return before.size !== after.size || [...before].some((k) => !after.has(k));
};

/**
 * The versions in every normal form of the version the delivery writes into a relation item to
 * the element with a UUID, when the call plans that element (ADR-0005 "Normal form 2").
 */
export type TargetForms = (id: unknown) => VersionForms | undefined;

/**
 * The parts of an item the import compares: target, version and repository. A version that names
 * the content `forms` of its target give, in its own form, is compared as the one the delivery
 * writes (`sameVersion`): a stored version of the other normal form is no change.
 */
const comparable =
  (forms: TargetForms) =>
  (item: Readonly<Record<string, unknown>>): Record<string, unknown> => {
    const version = item["version"];
    const target = forms(item["id"]);
    return {
      id: item["id"],
      version:
        typeof version === "string" && target !== undefined && sameVersion(version, target)
          ? target[NORMAL_FORM]
          : version,
      ...(item["repository"] === undefined ? {} : { repository: item["repository"] }),
    };
  };

/**
 * Whether the stored and the planned value of a relation-valued property, or of the acceptance
 * criteria with the entries of their own validities (SR-261), are the same but for the normal form
 * of a version that names the same content of its target (`comparable`) and a title
 * the planned entry lacks, as a file of ReqSeq holds one only for a target it exports: no change for the
 * comparison of a repeated delivery (ADR-0005 "Normal form 2").
 */
export const sameUpToForm = (stored: unknown, planned: unknown, forms: TargetForms): boolean => {
  const compared = comparable(forms);
  const same = (a: unknown, b: unknown): boolean => {
    if (Array.isArray(a) && Array.isArray(b)) {
      return a.length === b.length && a.every((item, at) => same(item, b[at]));
    }
    if (hasId(a) && hasId(b)) {
      const { title: _title, ...rest } = a as RelationItem;
      const held = Object.hasOwn(b, "title") ? a : rest;
      return isDeepStrictEqual({ ...held, ...compared(a) }, { ...b, ...compared(b) });
    }
    if (!namesCriterionValidity(a) || !namesCriterionValidity(b)) {
      return isDeepStrictEqual(a, b);
    }
    return (
      Object.keys(a).length === Object.keys(b).length &&
      Object.entries(a).every(([key, value]) => same(value, b[key]))
    );
  };
  return same(stored, planned);
};

/**
 * The edits that give relation kind `kind` of an element with frontmatter `data` the delivery's
 * `items` in place of the items it decides (`decided`), keeping every other item; none when they
 * are equal apart from other fields of an item (such as `title`) and from the normal form of a
 * version that names the same content of its target (`forms`, `comparable`).
 */
export const relationEdits = (
  data: Readonly<Record<string, unknown>>,
  kind: string,
  items: readonly RelationItem[],
  ids: DecidedIds,
  forms: TargetForms = () => undefined,
): FrontmatterEdit[] => {
  const value = data[kind];
  const stored = storedItems(data, kind);
  const own = decided(stored, items, ids);
  const compared = comparable(forms);
  const ownItems = own.map((index) => compared(stored[index] as Readonly<Record<string, unknown>>));
  if (isDeepStrictEqual(ownItems, items.map(compared))) {
    return [];
  }
  if (!Array.isArray(value)) {
    // One target where the import writes a list: kept unless it is an element of the source.
    const all: ItemValue[] = [
      ...(own.length === 0 && value !== undefined ? [value as ItemValue] : []),
      ...items,
    ];
    return all.length === 0 ? [{ kind: "remove", key: kind }] : [{ kind: "set", key: kind, value: all }];
  }
  if (own.length === stored.length && items.length === 0) {
    return [{ kind: "remove", key: kind }];
  }
  return [
    ...own.reverse().map((index): FrontmatterEdit => ({ kind: "remove-item", key: kind, index })),
    ...items.map((item): FrontmatterEdit => ({ kind: "append-item", key: kind, value: item })),
  ];
};
