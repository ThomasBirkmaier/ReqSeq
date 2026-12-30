// Creating and changing element files (SR-001, SR-002, SR-102; ADR-0004, ADR-0007). One Markdown
// file per element, named once from the type prefix and the UUID (D-056) and never renamed. The
// bytes come from the lossless writer (`editElementFile`), so a new file has ReqSeq's one fixed
// style and a change rewrites only the lines of the keys it changes; writing is atomic and refused
// when the file changed on disk. Statuses: a new element gets the initial status of the metamodel,
// or of its type when the type restricts the statuses (ThomasBirkmaier/ReqSeq-archive#306; none for a type without status or with
// only invalid statuses, ThomasBirkmaier/ReqSeq-archive#344); a change never touches `id`, `type` or `status` (ADR-0002 rule 6,
// D-030).
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { CommandName, Problem } from "../catalog.js";
import { CommandError, commandErrorOrThrow } from "../catalog.js";
import type {
  EditableElementFile,
  EditableFile,
  FileSnapshot,
  FrontmatterEdit,
  ItemValue,
  ParsedContent,
  ParsedFile,
  PropertyValue,
} from "../files/index.js";
import {
  bodyForText,
  checkReplaceable,
  createFolder,
  editElementFile,
  elementText,
  parseFileBytes,
  readEditableFile,
  readElementFile,
  resolveInRoot,
  sha256,
  writeFileAtomic,
} from "../files/index.js";
import type {
  DataExportElement,
  ElementInputValue,
  ElementCriterionItemInput,
  ElementScalar,
  ElementValue,
  MetamodelEffectiveType,
} from "../generated/types.js";
import type { Metamodel } from "../metamodel/index.js";
import {
  findNamed,
  findType,
  keyDefinition,
  listNamed,
  markdownKeysOf,
  metamodelState,
  originMeaning,
  requireMeaning,
  typeForNewElement,
  typeStatuses,
} from "../metamodel/index.js";
import type { Workspace } from "../runtime/workspace.js";
import type { RepositoryLocation, WorkspaceLayout } from "../workspace/index.js";
import { workspaceLayoutState } from "../workspace/index.js";
import { acceptanceCriteriaKeyOf, carriedCriteria, withCriterionKeys } from "./acceptance-criteria.js";
import { directlyAffected } from "./affected.js";
import { criterionEntryIndexOf } from "./criterion-entries.js";
import { criterionText, isCriterionMapping } from "./criterion-items.js";
import type { ValidityContext } from "./criterion-validity.js";
import {
  checkCriterionValidityInput,
  namedAt,
  namesCriterionValidity,
  setCriterionValidity,
  storedCriteriaOf,
} from "./criterion-validity.js";
import { itemsEmptied, propertiesEmptied, textEmptied } from "./emptied.js";
import type { NewFileRule } from "./discover.js";
import { newFileTarget } from "./discover.js";
import type { ElementRecord } from "./elements.js";
import { STRUCTURAL_KEYS, classifyFile } from "./elements.js";
import { fileNameFor } from "./file-name.js";
import type { ImageMemo } from "./images.js";
import { embeddedImages, imageMemo } from "./images.js";
import { incomingFor } from "./incoming.js";
import { withNextIdentifier } from "./next-identifier.js";
import type { RelationRefs } from "./relation-inputs.js";
import { newRelations, planRelations, relationEdits } from "./relation-inputs.js";
import { listWhereMany } from "./many-input.js";
import { isNumberProperty, numberInput } from "./number-input.js";
import { isEmptyValue } from "./required.js";
import { resolveRef } from "./resolve.js";
import { buildShortIds, shortIdState } from "./short-id.js";
import type { ShortIds } from "./short-id.js";
import type { ElementStore } from "./store.js";
import { elementStoreState, ignoredBy, recordWrites } from "./store.js";
import type { TargetContext } from "./targets.js";
import {
  relationTargetRefs,
  setInlineReferences,
  setMarkdownReferences,
  setRelationTargets,
} from "./targets.js";
import { successionsFor } from "./successors.js";
import type { TitleContext } from "./relation-titles.js";
import { withCurrentTitles } from "./relation-titles.js";
import type { ElementHints } from "./get.js";
import type { LocatableFinding } from "./locate.js";
import { locateIn } from "./locate.js";
import { withPlannedNames } from "./planned-names.js";
import type { VersionFile, VersionForms } from "../version/version.js";
import { elementContent, elementVersions, elementView, titleKeyOf, versionOrRangeError } from "./view.js";
import { commandTitle } from "../runtime/command-titles.js";

/** What `element.create` and `element.update` return. */
export interface ElementWriteResult {
  readonly element: DataExportElement & { readonly problems: readonly Problem[] };
  /** Written files relative to the workspace root, `/` as separator; empty when nothing changed. */
  readonly files: readonly string[];
  readonly problems: readonly Problem[];
  /** Only in a dry run (SR-246, `dryRun`); `files` is then empty. */
  readonly dryRun?: DryRun;
}

/** What a dry run would have written (SR-246): nothing of it is on disk or in the element store. */
export interface DryRun {
  /** The element as it would be written; undefined when nothing would change. */
  readonly record?: ElementRecord;
  /**
   * Its version in both normal forms, from the planned bytes (the store and the file on disk hold the
   * element as it was, or not at all); undefined when nothing would change or a value that counts has
   * no normal form (ADR-0005).
   */
  readonly forms?: VersionForms;
  /** The files the command would write, relative to the workspace root; empty when nothing would change. */
  readonly files: readonly string[];
}

/** What `element.update` returns. */
export interface UpdateElementResult extends ElementWriteResult {
  /**
   * The number of directly affected elements when the save changed the version (SR-024 AK2,
   * `directlyAffected`); 0 when it did not: a title, a property that does not count to the
   * version, or no change at all (AK3, D-013). Also for an element without a version (a value
   * that counts has no normal form): what the version is computed from is compared (ThomasBirkmaier/ReqSeq-archive#276).
   */
  readonly affected: number;
  /** The elements `affected` counts, each once (SR-224 AK4); empty when it is 0. */
  readonly affectedElements: readonly ElementRecord[];
  /** The SHA-256 of the element file as written, or as read when nothing changed (SR-166). */
  readonly fileSha256: string;
  /** The element as written or planned, or as read when nothing changed. */
  readonly record: ElementRecord;
}

export interface CreateElementInput {
  readonly type: string;
  readonly title: string;
  readonly text?: string;
  readonly properties?: Readonly<Record<string, ElementInputValue>>;
  /** Relations of the new element by kind, each target by element reference (#175, relation-inputs.ts). */
  readonly relations?: RelationRefs;
  readonly repository?: string;
  readonly folder?: string;
  /** Give the element the identifier after the highest of its type (SR-245, `nextIdentifier`). */
  readonly nextIdentifier?: boolean;
  /** With `nextIdentifier`: the identifier prefix to follow, or to start with 1 (SR-245 AK4). */
  readonly identifierPrefix?: string;
  /** Check and show the result without creating a file or folder (SR-246). */
  readonly dryRun?: boolean;
}

export interface UpdateElementInput {
  readonly ref: string;
  readonly title?: string;
  readonly text?: string;
  readonly set?: Readonly<Record<string, ElementInputValue>>;
  readonly unset?: readonly string[];
  /**
   * Items of list properties by position from 1: replaced, or appended after the last (#177,
   * `setItemEdits`); an acceptance criterion also as `{ text?, only-in?, not-in? }` (SR-261 AK8).
   */
  readonly setItems?: Readonly<
    Record<string, Readonly<Record<string, ElementScalar | ElementCriterionItemInput>>>
  >;
  /** Relations to add and to remove by kind, in the same write (#175, relation-inputs.ts). */
  readonly addRelations?: RelationRefs;
  readonly removeRelations?: RelationRefs;
  /** Which of the elements `ref` names: the workspace name of its repository (`resolveRef`, ThomasBirkmaier/ReqSeq-archive#255). */
  readonly repository?: string;
  /** Write precondition (SR-166): the SHA-256 the element file must still have (`expectedFile`). */
  readonly expectedFileSha256?: string;
  /** Check and show the result without writing the file (SR-246). */
  readonly dryRun?: boolean;
}

const invalid = (message: string, details: Record<string, unknown>): CommandError =>
  new CommandError("input.invalid", message, details);

/**
 * A value of the input as the writer takes it. Relation targets are plain string records; the
 * generated interface `RelationTarget` has no index signature, so it is converted here once.
 */
const toPropertyValue = (value: ElementValue): PropertyValue => value as PropertyValue;

const isEmpty = (value: ElementInputValue): boolean =>
  value === null || (Array.isArray(value) && value.length === 0);

/** The title key, which the type must have (D-059: the meaning `title`). */
const titleKeyFor = (metamodel: Metamodel, type: MetamodelEffectiveType, command: CommandName): string => {
  const key = titleKeyOf(metamodel);
  if (key === undefined) {
    // No property has the meaning: `metamodel.meaning-unassigned` (SR-013 AK3).
    requireMeaning(metamodel, "title", command);
  }
  if (key === undefined || !type.properties.includes(key)) {
    throw invalid(`Type ${type.key} has no property ${String(key)}, which holds the title`, {
      type: type.key,
      key,
      reason: "no-title-property",
    });
  }
  return key;
};

/** The input fields that take property keys: of element.create, element.update and a ReqIF mapping. */
export type PropertyKeyField = "properties" | "set" | "unset" | "setItems" | "property";

/** Where the input of a command takes a relation kind that its `field` refuses (#175). */
const RELATIONS_HINT: Readonly<Record<PropertyKeyField, string>> = {
  properties: "give relations in relations",
  set: "add and remove relations with addRelations and removeRelations",
  unset: "add and remove relations with addRelations and removeRelations",
  setItems: "add and remove relations with addRelations and removeRelations",
  property: `add relations with ${commandTitle("relation.add")}`,
};

/**
 * Why `key` may not be written as a property of `type` (`element.create`, `reqif.import`), or
 * undefined: properties of the type only, never the structural keys `id`, `type`, `status`,
 * `status-version` (D-030: a status is set by people; SR-175 AK10), the title key (given as `title`) or a property of the origin
 * (`ORIGIN_MEANINGS`), which only `reqif.import` writes (SR-057 AK3). Relation kinds are no
 * properties; relations are added with `relation.add`.
 */
export const propertyKeyRefusal = (
  key: string,
  metamodel: Metamodel,
  type: MetamodelEffectiveType,
  titleKey: string,
  field: PropertyKeyField,
): { readonly message: string; readonly details: Readonly<Record<string, string>> } | undefined => {
  if (STRUCTURAL_KEYS.includes(key)) {
    return { message: `${field} cannot hold ${key}: ReqSeq sets it`, details: { key, reason: "structural" } };
  }
  if (key === titleKey) {
    return {
      message: `${field} cannot hold the title key ${key}; give the title as title`,
      details: { key, reason: "title" },
    };
  }
  if (metamodel.relations.some((r) => r.key === key)) {
    return {
      message: `${key} is a relation kind, not a property; ${RELATIONS_HINT[field]}`,
      details: { key, reason: "relation" },
    };
  }
  const origin = originMeaning(keyDefinition(metamodel, key)?.definition);
  if (origin !== undefined) {
    return {
      message: `${field} cannot hold ${key}: it holds the origin (${origin}), which only ${commandTitle("reqif.import")} writes`,
      details: { key, reason: "origin" },
    };
  }
  return type.properties.includes(key)
    ? undefined
    : {
        message: `Type ${type.key} has no property ${key}`,
        details: { key, type: type.key, reason: "not-a-property" },
      };
};

/**
 * Refuses the first of `keys` that `propertyKeyRefusal` refuses, with `input.invalid`. `unset` of a
 * key the type does not know is no refusal: it removes the key from the file, so a property a changed
 * metamodel left behind can be emptied without editing the file (D-012,
 * #189); `set` of such a key stays refused.
 */
const checkPropertyKeys = (
  keys: readonly string[],
  metamodel: Metamodel,
  type: MetamodelEffectiveType,
  titleKey: string,
  field: PropertyKeyField,
): void => {
  for (const key of keys) {
    const refusal = propertyKeyRefusal(key, metamodel, type, titleKey, field);
    if (refusal !== undefined && !(field === "unset" && refusal.details["reason"] === "not-a-property")) {
      throw invalid(refusal.message, refusal.details);
    }
  }
};

/**
 * The given values with each value of a choice property as its key (ThomasBirkmaier/ReqSeq-archive#309, spec question ThomasBirkmaier/ReqSeq-archive#316): a
 * value (or each item of a list) is the key or the display name of a choice, in any case, and the file
 * gets the key (SR-012 AK3). A value that names no choice, or more than one, is refused with
 * `input.invalid` (`reason: unknown-choice`, `ambiguous-choice`) and the choices as `key (Name)`, so
 * a command never writes a choice value that is no key; a hand-written file is still read as it is
 * (SR-085 AK2). A value that counts as no value (`isEmptyValue`: `null`, an empty or blank string) is
 * no choice to look up: it is kept as given and saved with the hint `element.missing-required` where
 * the property is required (SR-064, #242). Values of the other kinds are kept as given (a wrong
 * kind gives the hint of SR-085).
 */
export const withChoiceKeys = (
  metamodel: Metamodel,
  entries: readonly (readonly [string, ElementInputValue])[],
  field: string,
): [string, ElementInputValue][] =>
  entries.map(([key, value]): [string, ElementInputValue] => {
    const definition = keyDefinition(metamodel, key);
    if (definition?.kind !== "property" || definition.definition.kind !== "choice") {
      return [key, value];
    }
    const property = definition.definition;
    const choices = property.choices ?? [];
    const keyOf = (item: unknown): unknown => {
      const match = typeof item === "string" ? findNamed(choices, item) : ({ kind: "unknown" } as const);
      if (match.kind === "found") {
        return match.key;
      }
      const shown = typeof item === "string" ? item : JSON.stringify(item);
      throw invalid(
        match.kind === "ambiguous"
          ? `${field}.${key}: ${shown} names more than one value of ${property.name} (${match.keys.join(", ")}); give the key. The values are: ${listNamed(choices)}`
          : `${field}.${key}: ${shown} is not a value of ${property.name}; the values are: ${listNamed(choices)}`,
        {
          key,
          value: item,
          reason: match.kind === "ambiguous" ? "ambiguous-choice" : "unknown-choice",
          allowed: choices.map((c) => c.key),
          ...(match.kind === "ambiguous" ? { candidates: [...match.keys] } : {}),
        },
      );
    };
    return [
      key,
      (Array.isArray(value)
        ? value.map(keyOf)
        : isEmptyValue(value)
          ? value
          : keyOf(value)) as ElementInputValue,
    ];
  });

/**
 * The status of a new element of `type` (D-030, ThomasBirkmaier/ReqSeq-archive#306): the one status with `initial: true` when the
 * type has it and it is not marked invalid (ThomasBirkmaier/ReqSeq-archive#350), else the type's first status in metamodel order
 * that is not marked invalid, which the metamodel sets by the order of its statuses. A new element
 * never gets an invalid status, which would supersede it at once (D-044). Undefined (no `status`
 * line) for a type without a status that is not invalid: a type without status, or one whose
 * statuses are all invalid, whose elements without status are current (ThomasBirkmaier/ReqSeq-archive#344, option 1). The tool
 * never picks one beyond this rule.
 */
export const initialStatus = (metamodel: Metamodel, type: MetamodelEffectiveType): string | undefined => {
  const [working] = typeStatuses(metamodel, type).filter((s) => s.invalid !== true);
  if (working === undefined) {
    return undefined;
  }
  const initial = metamodel.statuses.filter((s) => s.initial === true);
  const [first, ...others] = initial;
  if (first === undefined || others.length > 0) {
    throw invalid(
      `The metamodel must mark exactly one status as initial (initial: true) for new elements; it marks ${String(initial.length)}`,
      { reason: "initial-status", initial: initial.map((s) => s.key) },
    );
  }
  return first.invalid !== true && type.statuses.includes(first.key) ? first.key : working.key;
};

const targetRepository = (layout: WorkspaceLayout, name: string | undefined): RepositoryLocation => {
  const wanted = name ?? layout.main;
  const repository = layout.repositories.find((r) => r.name === wanted);
  if (repository === undefined) {
    throw invalid(`The workspace has no repository ${wanted}`, { repository: wanted, reason: "unknown" });
  }
  if (!repository.available) {
    throw invalid(`Repository ${wanted} is not available on this machine`, {
      repository: wanted,
      reason: "not-available",
    });
  }
  return repository;
};

/** A written file relative to the workspace root (the main repository's folder), with `/`. */
export const workspacePath = (
  layout: WorkspaceLayout,
  repository: RepositoryLocation,
  file: string,
): string => {
  // The main repository is always kept and available: it holds the workspace file.
  const main = targetRepository(layout, layout.main);
  return path.relative(main.folder, path.join(repository.folder, file)).split(path.sep).join("/");
};

/** An element file as read: the parsed file and the element it is. */
export interface ReadElement {
  readonly file: ParsedFile;
  readonly record: ElementRecord;
}

/** The file as it is now, classified; undefined when it is gone, faulty or no element. */
const readElement = async (
  repository: RepositoryLocation,
  file: string,
): Promise<ReadElement | undefined> => {
  const read = await readElementFile(repository.folder, file);
  return read.kind === "parsed" ? asElement(repository.name, read.file) : undefined;
};

/** A parsed file with the element it is; undefined when it is no element. */
const asElement = (repository: string, file: ParsedFile): ReadElement | undefined => {
  const classified = classifyFile(repository, file);
  return classified.kind === "element" ? { file, record: classified.element } : undefined;
};

/**
 * The element of bytes ReqSeq has just written, with the snapshot of the write, so the result shows
 * what was written without reading the file again. The writer checked the bytes, so anything but an
 * element is a bug (`internal`). `parsed` is what `editElementFile` read these very bytes back as
 * (`FileEditResult.parsed`, of a file with the snapshot's path), so they are not parsed again (N-036).
 */
export const writtenElement = (
  repository: string,
  bytes: Uint8Array,
  snapshot: FileSnapshot,
  parsed?: ParsedContent,
): ReadElement => {
  const notAnElement = (): CommandError =>
    new CommandError("internal", `${snapshot.path} was written, but it does not read back as an element`);
  const outcome =
    parsed === undefined
      ? parseFileBytes(snapshot.path, bytes)
      : { kind: "parsed" as const, content: parsed };
  if (outcome.kind !== "parsed") {
    throw notAnElement();
  }
  const file: ParsedFile = { ...outcome.content, path: snapshot.path, snapshot };
  const classified = classifyFile(repository, file);
  if (classified.kind !== "element") {
    throw notAnElement();
  }
  return { file, record: classified.element };
};

/**
 * A check of a block above the model on the elements a write is about to write, passed by the
 * command (the variants block refuses a variant with validity entries, SR-039 AK2; the block layers keep
 * that rule above the model). `findings` gives why an element as it would be written may not be
 * written, before their lines are known (none: it may); `refusal` the error thrown for them before
 * anything is written. Only elements of `types` are asked, so the others are not parsed for it.
 */
export interface WriteCheck {
  readonly types: ReadonlySet<string>;
  readonly findings: (record: ElementRecord) => Promise<readonly LocatableFinding[]>;
  readonly refusal: (findings: readonly LocatableFinding[]) => CommandError;
}

/**
 * The element the bytes of a planned write read back as, with the findings of `check` on it;
 * undefined without a check or for a type it does not ask for.
 */
export const checkedBefore = async (
  check: WriteCheck | undefined,
  repository: string,
  bytes: Uint8Array,
  snapshot: FileSnapshot,
  type: string,
  parsed?: ParsedContent,
): Promise<{ readonly element: ReadElement; readonly findings: readonly LocatableFinding[] } | undefined> => {
  // Only the types the check asks for are parsed (N-036).
  if (check?.types.has(type) !== true) {
    return undefined;
  }
  const element = writtenElement(repository, bytes, snapshot, parsed);
  return { element, findings: await check.findings(element.record) };
};

/** Throws the refusal of `check` when it has findings on the element `bytes` would be. */
const refuseByCheck = async (
  check: WriteCheck | undefined,
  repository: string,
  bytes: Uint8Array,
  snapshot: FileSnapshot,
  type: string,
): Promise<void> => {
  if (check === undefined) {
    return;
  }
  const findings = (await checkedBefore(check, repository, bytes, snapshot, type))?.findings ?? [];
  if (findings.length > 0) {
    throw check.refusal(findings);
  }
};

/** Keeps a byte order mark as a character, so that writing the string writes it again (ADR-0007). */
const decode = (bytes: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

interface Context {
  readonly layout: WorkspaceLayout;
  readonly metamodel: Metamodel;
  readonly store: ElementStore;
  /** One memo of image lookups for the whole command (ADR-0005 "Files"). */
  readonly images: ImageMemo;
}

const contextOf = async (workspace: Workspace): Promise<Context> => {
  const layout = await workspace.get(workspaceLayoutState);
  const metamodel = await workspace.get(metamodelState);
  const store = await workspace.get(elementStoreState);
  return { layout, metamodel, store, images: imageMemo() };
};

/** The store with `record` added, for the short IDs of a new element without reading every file again. */
const withRecord = (store: ElementStore, record: ElementRecord): ElementStore => {
  const byId = new Map(store.byId);
  byId.set(record.id, [...(store.byId.get(record.id) ?? []), record]);
  return { ...store, elements: [...store.elements, record], byId };
};

/** Whether `key` is a relation-valued property (validity, packages, ...), whose targets carry a version. */
const isRelationProperty = (metamodel: Metamodel, key: string): boolean =>
  metamodel.properties.some((p) => p.key === key && p.kind === "relation");

/**
 * The given property values with each item of a relation-valued property as a target `{ id }`
 * (`relationTargetRefs`: a short ID or identifier resolved, #169, #196), a value of a number
 * property that is no number refused (`numberInput`, #614), and then one item of a property with
 * `many` as a list of one (`listWhereMany`, #1209); before any file is read.
 */
const withTargetRefs = (
  context: TargetContext,
  shortIds: ShortIds,
  values: readonly (readonly [string, ElementInputValue])[],
): [string, ElementInputValue][] =>
  values.map(([key, value]) => [
    key,
    listWhereMany(
      context.metamodel,
      key,
      isRelationProperty(context.metamodel, key)
        ? relationTargetRefs(context.store, shortIds, key, value)
        : isNumberProperty(context.metamodel, key)
          ? numberInput(key, value)
          : value,
    ),
  ]);

/**
 * The given property values with their relation targets (SR-021 AK1, `setRelationTargets`) and the
 * inline references in properties marked `markdown` (SR-127, `setMarkdownReferences`) as stored,
 * compared with the values `stored` in the source file now.
 */
const withTargets = async (
  context: TargetContext,
  sourceRepository: string,
  values: readonly (readonly [string, ElementInputValue])[],
  stored: Readonly<Record<string, unknown>>,
): Promise<[string, ElementValue][]> =>
  Promise.all(
    values.map(async ([key, value]): Promise<[string, ElementValue]> => [
      key,
      isRelationProperty(context.metamodel, key)
        ? await setRelationTargets(context, sourceRepository, value, stored[key])
        : markdownKeysOf(context.metamodel).has(key)
          ? // Only the properties the input sets are handled, so a save never changes the links of others (SR-127).
            await setMarkdownReferences(context, key, sourceRepository, value, stored[key])
          : // Any other value is stored as given.
            (value as ElementValue),
    ]),
  );

/**
 * The value `value` of `key` as stored, against the value `previous` the file holds now: the
 * acceptance criteria with their criterion keys (`withCriterionKeys`, SR-204) and the validity each
 * entry names stored (`setCriterionValidity`, SR-261 AK1, AK8; an entry that names none keeps the
 * stored one, AK3); any other value as it is.
 */
const withCriteria = async (
  context: ValidityContext,
  sourceRepository: string,
  key: string,
  previous: unknown,
  value: ElementValue,
): Promise<ElementValue> => {
  const keyed = withCriterionKeys(context.metamodel, key, previous, value);
  if (acceptanceCriteriaKeyOf(context.metamodel) !== key || !Array.isArray(value)) {
    return keyed;
  }
  const items = keyed as unknown[];
  const storedOf = storedCriteriaOf(previous, items);
  return (await setCriterionValidity(
    context,
    sourceRepository,
    key,
    items,
    namedAt(value as unknown[]),
    (index) => storedOf[index],
  )) as ElementValue;
};

/** The element as it was before a save, to tell whether the save changed its content (SR-024 AK2, AK3). */
interface Before {
  /** Its record in the store the save started from. */
  readonly record: ElementRecord;
  /**
   * What its version is computed from (`elementContent`); undefined when an embedded image cannot
   * be read.
   */
  readonly content: string | undefined;
}

/**
 * What the version of an element as read is computed from (`elementContent`), with the images its
 * text embeds, also when a value that counts has no normal form (`.inf`, `.nan`, ADR-0005) and it
 * has no version (ThomasBirkmaier/ReqSeq-archive#276); undefined when an embedded image or a folder above it cannot be read
 * (`file.faulty`, as the current versions call it, ThomasBirkmaier/ReqSeq-archive#259). A save of such an element counts as a
 * change, so a save that removes a broken image link still works. Any other error is a bug and
 * passed on.
 */
const contentBefore = async (
  context: Context,
  repository: RepositoryLocation,
  read: ReadElement,
): Promise<string | undefined> => {
  let images: Awaited<ReturnType<typeof embeddedImages>>;
  try {
    images = await embeddedImages(
      { repository, ignored: ignoredBy(context.layout) },
      read.record.file,
      read.file.body,
      context.images,
    );
  } catch (error) {
    // `file.faulty`; anything else is a bug.
    if (!(error instanceof CommandError)) {
      throw error;
    }
    return undefined;
  }
  return elementContent(read.record, read.file.body, context.metamodel, images);
};

/** What `finish` needs besides the workspace, the written element and the context. */
interface FinishOptions {
  readonly shortIds: ShortIds;
  readonly titleKey: string;
  /** Written files relative to the workspace root; none when nothing was written. */
  readonly files: readonly string[];
  /** Hints of blocks that import the model (`ElementHints`), asked for the written element. */
  readonly extraFindings: ElementHints | undefined;
  /** The snapshot the write replaced; none for a new file. */
  readonly replaced?: FileSnapshot;
  /** The element before a save that wrote it (`element.update`): `affected` is counted. */
  readonly before?: Before;
  /** In a dry run (SR-246): the files a write would write; `files` is then empty. */
  readonly planned?: readonly string[] | undefined;
}

/** The versions of `written` from its bytes as written or planned; none for a counted value without a normal form. */
const writtenForms = (
  written: ReadElement,
  metamodel: Metamodel,
  images: readonly VersionFile[],
): VersionForms | undefined => {
  const forms = versionOrRangeError(() =>
    elementVersions(written.record, written.file.body, metamodel, images),
  );
  return forms instanceof RangeError ? undefined : forms;
};

/**
 * The result of a write; with `files` written, the element store gets the file as written
 * (`replaced`; `recordWrites`, ThomasBirkmaier/ReqSeq-archive#166). With `before` (a save of an existing element), `affected` is
 * the number of directly affected elements when the content the version is computed from changed
 * (`elementContent`), else 0 (SR-024 AK2, AK3). The content is compared, not the version, so a save
 * of an element without a version (a value that counts has no normal form, ThomasBirkmaier/ReqSeq-archive#276) that changes only
 * its title or status also affects nothing; an embedded image that could not be read before the
 * save counts as a change (`contentBefore`). Counted on the incoming index of the store before the
 * write: the links of other elements did not change, and the index is built before
 * `recordWrites`, so the carry of the index (ThomasBirkmaier/ReqSeq-archive#273) takes it over.
 */
const finish = async (
  workspace: Workspace,
  written: ReadElement,
  context: Context,
  options: FinishOptions,
): Promise<ElementWriteResult & { readonly affected?: readonly ElementRecord[] }> => {
  const { shortIds, titleKey, files, extraFindings, replaced, before, planned } = options;
  const repository = targetRepository(context.layout, written.record.repository);
  const images = await embeddedImages(
    { repository, ignored: ignoredBy(context.layout) },
    written.record.file,
    written.file.body,
    context.images,
  );
  const { layout, metamodel, store } = context;
  const forms = writtenForms(written, metamodel, images);
  // Asked only while the metamodel is valid, as the view asks its own (ThomasBirkmaier/ReqSeq-archive#208, ThomasBirkmaier/ReqSeq-archive#220 option 1).
  const hints =
    extraFindings === undefined || !metamodel.valid
      ? []
      : await extraFindings(
          { workspace, layout, metamodel, store, shortIds, written: { forms } },
          written.record,
          false,
        );
  const element = elementView({
    ...written,
    images,
    metamodel: context.metamodel,
    store: context.store,
    shortIds,
    titleKey,
    layout: context.layout,
    successionsOf: (element) => successionsFor(workspace, context.store, context.metamodel, element),
    extraFindings: hints,
  });
  const affected =
    before === undefined
      ? {}
      : {
          affected:
            before.content !== undefined &&
            before.content === elementContent(written.record, written.file.body, context.metamodel, images)
              ? []
              : directlyAffected(
                  incomingFor(workspace, context.store, context.metamodel),
                  before.record,
                  criterionEntryIndexOf(context.store, context.metamodel),
                ),
        };
  if (files.length > 0) {
    await recordWrites(workspace, context.layout, [
      { repository: written.record.repository, file: written.file, replaced },
    ]);
  }
  const dryRun: { readonly dryRun?: DryRun } =
    planned === undefined
      ? {}
      : { dryRun: { record: written.record, files: planned, ...(forms === undefined ? {} : { forms }) } };
  return { element, files, problems: element.problems, ...affected, ...dryRun };
};

const EMPTY_FILE: EditableFile = { frontmatter: "", body: "", eol: "\n", closingEol: "\n", bom: false };

/** What `refuseUnlisted` tells the caller to change, per rule; `{path}` is the path the rule names. */
const NOT_LISTED: Readonly<Record<NewFileRule, string>> = {
  "skipped-name":
    "is named .git or node_modules (or a spelling Windows or macOS take for it), which ReqSeq never reads or writes",
  ignored: "matches an ignore glob of the workspace file",
  "nested-repository": "is the folder of another repository of the workspace; give that repository instead",
  "git-entry": "holds a .git entry, so it is a repository of its own",
  link: "is a link, which ReqSeq does not follow",
  unreadable: "cannot be opened",
  "not-a-folder": "is not a folder",
  spelling: "is spelled differently on disk",
  "not-portable":
    'is a name Windows changes or refuses (a trailing dot or space, <>:"|?*, a control character, a device name such as CON or NUL, or a short name such as GIT~1)',
  invisible:
    "holds an invisible format character (such as a zero-width or direction mark), which ReqSeq does not put into the name of a new folder",
};

/** What `not-portable` names for the folders of an export, whose list is closed (SR-235 AK8, SR-207 AK5). */
const EXPORT_NOT_PORTABLE =
  'is a name Windows changes or refuses (a trailing dot or space, <>:"|?*\\, a control character, or a device name such as CON or NUL)';

/** Rules for a name that is refused wherever the repository is checked out (`reason: "not-portable"`). */
const NOT_PORTABLE: ReadonlySet<NewFileRule> = new Set(["not-portable", "invisible"]);

/**
 * Refuses `file` (relative to `repository`) with `input.invalid` when the element walk would not
 * list it once created (`reason: "not-listed"`) or a name is not portable (`"not-portable"`), so
 * ReqSeq never writes below `.git` (D-036, ThomasBirkmaier/ReqSeq-archive#183) and never creates an element nobody sees.
 * `details.rule` says which rule, `details.path` which part of the path, and with `rule: "spelling"`
 * `details.existing` the folder as it is spelled on disk. Returns the path to write: `file`, or
 * `file` with its existing folders spelled as on disk where only the Unicode normal form differs
 * (`newFileTarget`, ThomasBirkmaier/ReqSeq-archive#194). With `ignored: false` the `ignore` globs do not count, only the safety
 * rules: for a file the walk never reads, such as the data file of `data.store` (SR-062), which may
 * go into an ignored build folder. With `exported: true` the names are judged by the closed list of an
 * export's folders (`NewFileRules`) and the refusal is the one of an export's `output` (`Not exported:`,
 * `fields`), for the folders an export creates (`foldersAbove`).
 */
export const refuseUnlisted = async (
  layout: WorkspaceLayout,
  repository: RepositoryLocation,
  file: string,
  options: { readonly ignored?: false; readonly exported?: true } = {},
): Promise<string> => {
  const target = await newFileTarget(
    repository,
    options.ignored === false ? () => false : ignoredBy(layout),
    file,
    options.exported === true ? { exported: true } : {},
  );
  if (target.kind === "listed") {
    return target.file;
  }
  const { rule, path: part, existing, character } = target.problem;
  const spelled = existing === undefined ? "" : ` (on disk: ${existing})`;
  const shown = character === undefined ? "" : ` (${character})`;
  throw invalid(
    `${options.exported === true ? "Not exported" : "Not created"}: ${file} in repository ${repository.name}: ${part} ${options.exported === true && rule === "not-portable" ? EXPORT_NOT_PORTABLE : NOT_LISTED[rule]}${spelled}${shown}`,
    {
      ...(options.exported === true ? { fields: ["output"] } : {}),
      repository: repository.name,
      file,
      reason: NOT_PORTABLE.has(rule) ? "not-portable" : "not-listed",
      rule,
      path: part,
      ...(existing === undefined ? {} : { existing }),
      ...(character === undefined ? {} : { character }),
    },
  );
};

/** A folder relative to the repository with `/`; `""` for the repository folder itself. */
const folderOf = (folder: string): string => {
  const normalized = path.posix.normalize(folder.replaceAll("\\", "/"));
  return normalized === "." || normalized === "./" ? "" : normalized.replace(/\/$/, "");
};

/** What a new element of a type gets from the metamodel: its type, title key and initial status. */
export interface NewElementBase {
  readonly type: MetamodelEffectiveType;
  readonly titleKey: string;
  /** Undefined for a type without status (ThomasBirkmaier/ReqSeq-archive#344). */
  readonly status: string | undefined;
}

/**
 * The base of a new element of type `key` (`element.create`, `reqif.import`): refused like
 * `element.create` refuses an unknown or abstract type (`typeForNewElement`), a type without the
 * title property and a metamodel without exactly one initial status.
 */
export const newElementBase = (metamodel: Metamodel, key: string, command: CommandName): NewElementBase => {
  const type = typeForNewElement(metamodel, key);
  return { type, titleKey: titleKeyFor(metamodel, type, command), status: initialStatus(metamodel, type) };
};

/**
 * The bytes of a new element file: `id`, type, initial status, title, `properties` (already as
 * stored: choice keys, relation items with versions) in the type's order, then `text`. A new file
 * has a blank line after the frontmatter, LF line endings and ends with a line break (ADR-0004
 * "Stable writing"), as element.update writes a text (ThomasBirkmaier/ReqSeq-archive#308).
 */
export const newElementBytes = (
  base: NewElementBase,
  id: string,
  title: string,
  text: string,
  properties: readonly (readonly [string, PropertyValue])[],
): Uint8Array => {
  const { type, titleKey, status } = base;
  const edits: FrontmatterEdit[] = [
    { kind: "set", key: "id", value: id },
    { kind: "set", key: "type", value: type.key },
    ...(status === undefined ? [] : [{ kind: "set", key: "status", value: status } as const]),
    { kind: "set", key: titleKey, value: title },
    ...properties.map(([key, value]): FrontmatterEdit => ({ kind: "set", key, value })),
  ];
  return editElementFile(EMPTY_FILE, {
    edits,
    body: bodyForText(EMPTY_FILE.body, text),
    keyOrder: [...STRUCTURAL_KEYS, titleKey, ...type.properties],
  }).bytes;
};

/**
 * `element.create` (SR-001, SR-002): a new element of `input.type` with a new random UUID (v4,
 * D-017) and the initial status of the metamodel, in one new file `<prefix>-<12 hex>.md` in
 * `input.folder` (default: the type key, created when missing) of `input.repository` (default: the
 * main repository). Never replaces a file. Before anything is written, the target (also the
 * default type folder) is refused when the element walk would not list it or a name is not
 * portable (`refuseUnlisted`). With `dryRun` (SR-246) it stops after every check: no folder, no file,
 * nothing in the store, and `dryRun` names the planned element and file.
 */
export const createElement = async (
  workspace: Workspace,
  input: CreateElementInput,
  extraFindings?: ElementHints,
  check?: WriteCheck,
): Promise<ElementWriteResult> => {
  const context = await contextOf(workspace);
  const { layout, metamodel, store } = context;
  const base = newElementBase(metamodel, input.type, "element.create");
  const { type, titleKey } = base;
  // Every given key is checked, also one with an empty value (`status: null` is refused).
  checkPropertyKeys(Object.keys(input.properties ?? {}), metamodel, type, titleKey, "properties");
  // The validity of acceptance criteria in its form, only there (SR-261 AK7).
  checkCriterionValidityInput(metamodel, type, input.properties);
  // The identifier goes in as if given, after every key was checked (SR-245).
  const givenProperties = withNextIdentifier(store, metamodel, type, input);
  const repository = targetRepository(layout, input.repository);
  const id = randomUUID();
  const name = fileNameFor({ prefix: type.prefix, id });
  // The new element as the relation checks see it: its type and repository, no data yet (#175).
  const self: ElementRecord = {
    id,
    type: type.key,
    repository: repository.name,
    file: name,
    data: {},
    eol: "\n",
    closingEol: "\n",
    bom: false,
    snapshot: { path: name, size: 0, mtimeMs: 0, sha256: "" },
  };
  const validityContext = { ...context, shortIds: await workspace.get(shortIdState) };
  // Before any file is read: the relations are checked like relation.add checks them.
  const relationPlan = planRelations(validityContext, self, input.relations, undefined);
  const properties = await withTargets(
    context,
    repository.name,
    withTargetRefs(
      context,
      await workspace.get(shortIdState),
      withChoiceKeys(
        metamodel,
        Object.entries(givenProperties).filter(([, value]) => !isEmpty(value)),
        "properties",
      ),
    ),
    {},
  );
  const given = folderOf(input.folder ?? type.key);
  // A folder that leaves the repository (`..`, `/x`) is refused with the error `createFolder` gives.
  // Any other folder is judged by its names first, so `a:b` (on Windows a path relative to drive
  // A:) is refused as not portable on every OS. The check gives the folder as spelled on disk where
  // only the Unicode normal form differs (ThomasBirkmaier/ReqSeq-archive#194).
  const leaves = given === ".." || given.startsWith("../") || given.startsWith("/");
  const asGiven = given === "" ? name : `${given}/${name}`;
  let file = leaves ? asGiven : await refuseUnlisted(layout, repository, asGiven);
  const folder = given === "" ? "" : file.slice(0, -name.length - 1);
  if (folder !== "") {
    resolveInRoot(repository.folder, folder);
  }
  const text = await setInlineReferences(context, input.text ?? "", "", repository.name);
  // Each acceptance criterion gets its criterion key (SR-204 AK1) and its validity (SR-261 AK1).
  const stored = await Promise.all(
    properties.map(
      async ([key, value]) =>
        [
          key,
          toPropertyValue(await withCriteria(validityContext, repository.name, key, undefined, value)),
        ] as const,
    ),
  );
  const bytes = newElementBytes(base, id, input.title, text, [
    ...stored,
    ...(await newRelations(context, self, relationPlan)),
  ]);
  await refuseByCheck(
    check,
    repository.name,
    bytes,
    { path: file, size: bytes.length, mtimeMs: 0, sha256: sha256(bytes) },
    type.key,
  );
  if (input.dryRun === true) {
    // A dry run (SR-246): every check above is done; no folder is created, no file written, and the
    // store does not learn the element. A clash or a folder that cannot be written shows only on writing.
    const planned = writtenElement(repository.name, bytes, {
      path: file,
      size: bytes.length,
      mtimeMs: 0,
      sha256: sha256(bytes),
    });
    const shortIds = buildShortIds(withRecord(store, planned.record).byId, metamodel);
    const shown = await finish(workspace, planned, context, {
      shortIds,
      titleKey,
      files: [],
      extraFindings,
      planned: [workspacePath(layout, repository, file)],
    });
    return withPlannedNames(shown, shortIds);
  }
  // Every check is done and the bytes are verified before the folder is created, so only a failing
  // write itself (a clash with an existing file, a disk error) or a folder changed by someone else
  // meanwhile can leave a new, empty folder. With every folder there now, the rules of the walk are
  // checked on all of them again, so a link or `.git` entry put there meanwhile is not written into.
  // The file goes under the spelling this check finds on disk: a file system may store a new name
  // in another normal form (HFS+ stores NFD), and the walk lists the file under that spelling.
  if (folder !== "") {
    await createFolder(repository.folder, folder);
    file = await refuseUnlisted(layout, repository, file);
  }
  const written = writtenElement(
    repository.name,
    bytes,
    await writeFileAtomic(repository.folder, file, decode(bytes), null),
  );
  const shortIds = buildShortIds(withRecord(store, written.record).byId, metamodel);
  return finish(workspace, written, context, {
    shortIds,
    titleKey,
    files: [workspacePath(layout, repository, written.record.file)],
    extraFindings,
  });
};

/** What `saveOrPlan` gives `updateElement`. */
interface Saved {
  readonly element: ReadElement;
  /** The hash of the file as written; in a dry run that of the file as read (SR-246 AK5). */
  readonly fileSha256: string;
  /** The written files: `target`, or none in a dry run. */
  readonly files: readonly string[];
  /** In a dry run, the file a write would write: `target`. */
  readonly planned?: readonly string[];
}

/**
 * `bytes` written over the file of `record` under its snapshot, or in a dry run (SR-246) only read back
 * as the element they would be; `target` is the file relative to the workspace root.
 */
const saveOrPlan = async (
  dryRun: boolean,
  repository: RepositoryLocation,
  record: ElementRecord,
  bytes: Uint8Array,
  target: string,
): Promise<Saved> => {
  if (dryRun) {
    // What the write would refuse before it writes: a folder linked out of the repository, and a file
    // that is not a writable regular file or changed meanwhile (`writeFileAtomic`).
    await checkReplaceable(repository.folder, record.file, record.snapshot);
    const snapshot = {
      path: record.file,
      size: bytes.length,
      mtimeMs: record.snapshot.mtimeMs,
      sha256: sha256(bytes),
    };
    const element = writtenElement(repository.name, bytes, snapshot);
    return {
      element,
      fileSha256: record.snapshot.sha256,
      files: [],
      planned: [target],
    };
  }
  const snapshot = await writeFileAtomic(repository.folder, record.file, decode(bytes), record.snapshot);
  const element = writtenElement(repository.name, bytes, snapshot);
  return { element, fileSha256: element.file.snapshot.sha256, files: [target] };
};

/** The dry run of an update that changes nothing: no file to write (SR-246 AK4). */
const unchangedDryRun = (dryRun: boolean): { readonly dryRun?: DryRun } =>
  dryRun ? { dryRun: { files: [] } } : {};

/** The items `setItems` gives for one list property, by position from 1 in ascending order. */
interface ItemChange {
  readonly key: string;
  readonly items: readonly (readonly [number, ElementInputValue])[];
}

/**
 * The `setItems` of the input checked before any file is read (#177): keys as `set` takes them
 * (`propertyKeyRefusal`), none that `set` or `unset` holds, only list properties (`many`) that are no
 * relation property; each item with its choice key (`withChoiceKeys`) and a number checked
 * (`numberInput`), as `set` does it.
 */
const checkedSetItems = (
  metamodel: Metamodel,
  type: MetamodelEffectiveType,
  titleKey: string,
  input: UpdateElementInput,
): ItemChange[] => {
  const given = Object.entries(input.setItems ?? {});
  checkPropertyKeys(
    given.map(([key]) => key),
    metamodel,
    type,
    titleKey,
    "setItems",
  );
  return given.map(([key, byPosition]): ItemChange => {
    if (Object.hasOwn(input.set ?? {}, key) || (input.unset ?? []).includes(key)) {
      throw invalid(`${key} is in setItems and in set or unset`, { key, reason: "set-and-setItems" });
    }
    const property = metamodel.properties.find((p) => p.key === key);
    if (property?.kind === "relation") {
      throw invalid(`setItems cannot change ${key}: it holds relation targets; give the whole list in set`, {
        key,
        reason: "relation-property",
      });
    }
    if (property?.many !== true) {
      throw invalid(`setItems cannot change ${key}: it is no list (the property has no many)`, {
        key,
        reason: "not-a-list",
      });
    }
    // Positions and values in the same order; integer keys come out ascending.
    const positions = Object.keys(byPosition);
    const values = Object.values(byPosition) as ElementInputValue;
    // As a list, so a blank item is checked as set checks the items of a list.
    const [[, checked] = [key, values]] = withChoiceKeys(metamodel, [[key, values]], "setItems");
    if (isNumberProperty(metamodel, key)) {
      itemNumbers(key, positions, checked);
    }
    const items = [checked]
      .flat()
      .map((item, index): [number, ElementInputValue] => [
        Number(positions[index]),
        item as ElementInputValue,
      ]);
    return { key, items };
  });
};

/**
 * `numberInput` for the items `checked` given at `positions`, with the position from 1 of an item
 * that is no number in the message and the details, in place of its index.
 */
const itemNumbers = (key: string, positions: readonly string[], checked: ElementInputValue): void => {
  try {
    numberInput(key, checked);
  } catch (error) {
    const refused = commandErrorOrThrow(error);
    const { index, ...details } = { ...refused.details };
    const position = Number(positions[Number(index)]);
    throw new CommandError(
      "input.invalid",
      refused.message.replace(/ item \d+:/u, ` item ${String(position)}:`),
      {
        ...details,
        position,
      },
    );
  }
};

/**
 * The entry of the criterion at `position` (from 1) that `setItems` gives as a mapping (SR-261 AK8):
 * its `text` or the one `held` there now, and the validity it names in place of the held one; the
 * held criterion's key and, when the mapping names no validity, the held validity as stored. Appending needs a text (`input.invalid`,
 * `reason: "criterion-text-missing"`).
 */
const criterionPatch = (
  key: string,
  position: number,
  held: unknown,
  given: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const text = typeof given["text"] === "string" ? given["text"] : criterionText(held);
  if (typeof text !== "string") {
    throw invalid(`${key} item ${String(position)}: a new acceptance criterion needs its text`, {
      key,
      position,
      reason: "criterion-text-missing",
    });
  }
  const { text: _text, ...validity } = given;
  const kept = isCriterionMapping(held) ? (held as Readonly<Record<string, unknown>>) : {};
  // A mapping that names only-in or not-in sets the validity as a whole, so the stored fields of
  // both kinds go; one that names neither keeps them as stored, of any form (AK3).
  const { "only-in": _onlyIn, "not-in": _notIn, ...base } = kept;
  return { ...(namesCriterionValidity(given) ? base : kept), text, ...validity };
};

/**
 * `items` of `setItems` placed by position into `list` (the `length` items held, for acceptance
 * criteria with their keys and validity): an acceptance criterion given as a mapping is patched onto
 * the one held there (`criterionPatch`), a text replaces the text of a held criterion and keeps the
 * rest. Returns the positions, from 0, whose entry names a validity (SR-261 AK8).
 */
const placeItems = (
  key: string,
  criteria: boolean,
  length: number,
  list: unknown[],
  items: ItemChange["items"],
): Set<number> => {
  const named = new Set<number>();
  for (const [position, value] of items) {
    if (position > list.length + 1) {
      throw invalid(
        `${key} has ${String(length)} items: setItems takes positions 1 to ${String(length)} to replace and the next ones without a gap to append, not ${String(position)}`,
        { key, position, length, reason: "position-out-of-range" },
      );
    }
    const held: unknown = list[position - 1];
    if (criteria && typeof value === "object" && value !== null && !Array.isArray(value)) {
      list[position - 1] = criterionPatch(
        key,
        position,
        held,
        value as unknown as Readonly<Record<string, unknown>>,
      );
      if (namesCriterionValidity(value)) {
        named.add(position - 1);
      }
      continue;
    }
    list[position - 1] =
      criteria && typeof value === "string" && isCriterionMapping(held) ? { ...held, text: value } : value;
  }
  return named;
};

/**
 * The writer edits of `changes` on the values `stored` in the file now (#177): a position up to the
 * length replaces that item (`replace-item`), the next ones append (`append-item`); a gap, or a value
 * in the file that is no list, is `input.invalid`. A property marked `markdown` gets its references
 * stored as `set` stores them (SR-127, `setMarkdownReferences`, on the whole new list).
 */
const setItemEdits = async (
  context: ValidityContext,
  sourceRepository: string,
  changes: readonly ItemChange[],
  stored: Readonly<Record<string, unknown>>,
): Promise<FrontmatterEdit[]> => {
  const edits: FrontmatterEdit[] = [];
  for (const { key, items } of changes) {
    const now = stored[key] ?? [];
    if (!Array.isArray(now)) {
      throw invalid(
        `setItems cannot change ${key}: the file holds one value, not a list; give the list in set`,
        {
          key,
          reason: "not-a-list",
        },
      );
    }
    const criteria = acceptanceCriteriaKeyOf(context.metamodel) === key;
    // The acceptance criteria keep their keys, also the ones replaced by position (SR-204 AK6), and
    // their validity (SR-261 AK3).
    const carried = criteria ? carriedCriteria(now) : [];
    const list: unknown[] = criteria ? [...carried] : [...(now as unknown[])];
    const named = placeItems(key, criteria, now.length, list, items);
    const value = markdownKeysOf(context.metamodel).has(key)
      ? ((await setMarkdownReferences(
          context,
          key,
          sourceRepository,
          list as ElementInputValue,
          now,
        )) as unknown[])
      : list;
    // The whole list of acceptance criteria, so every item ends up with a key (SR-204 AK1); an item
    // that stays the same keeps its bytes. A validity named by number is stored against the
    // criterion held there (SR-261 AK8).
    const keyed = criteria ? withCriterionKeys(context.metamodel, key, now, value) : value;
    const written =
      named.size === 0
        ? keyed
        : await setCriterionValidity(
            context,
            sourceRepository,
            key,
            keyed,
            (index) => named.has(index),
            (index) => carried[index],
          );
    const changed = criteria ? written.map((_, i) => i + 1) : items.map(([position]) => position);
    for (const position of changed) {
      const item = written[position - 1] as ItemValue;
      edits.push(
        position <= now.length
          ? { kind: "replace-item", key, index: position - 1, value: item }
          : { kind: "append-item", key, value: item },
      );
    }
  }
  return edits;
};

/** The edits of `element.update`; `set` holds the values of `input.set` as they are stored. */
const updateEdits = (
  input: UpdateElementInput,
  set: readonly (readonly [string, ElementValue])[],
  titleKey: string,
): FrontmatterEdit[] => [
  ...(input.title === undefined ? [] : [{ kind: "set", key: titleKey, value: input.title } as const]),
  ...set.map(([key, value]): FrontmatterEdit => ({
    kind: "set",
    key,
    value: toPropertyValue(value),
  })),
  ...(input.unset ?? []).map((key): FrontmatterEdit => ({ kind: "remove", key })),
];

/**
 * The type of an element that may be changed. An element whose type the metamodel does not know is
 * only read (SR-016 AK3): throws `element.read-only` with `reason: unknown-type`. Every command that
 * writes an existing element file (update, status, supersede, bulk update, attachments, relation
 * writes) must call this before it writes.
 */
export const assertElementWritable = (
  metamodel: Metamodel,
  record: ElementRecord,
): MetamodelEffectiveType => {
  const type = findType(metamodel, record.type);
  if (type === undefined) {
    throw new CommandError(
      "element.read-only",
      `The metamodel has no type ${record.type}, so ReqSeq only reads ${record.file}`,
      { id: record.id, type: record.type, reason: "unknown-type" },
    );
  }
  return type;
};

/** An element file read again for a write, with the repository it lies in. */
export interface UnchangedElement {
  readonly repository: RepositoryLocation;
  readonly current: ReadElement;
}

/**
 * The file of `record` as it is now, for a write. Throws `file.changed-on-disk` (and resets the
 * element store, so the next call works on the new content) when the file is gone, faulty, no
 * element, or its SHA-256 is not the one the store read.
 */
export const readUnchanged = async (
  workspace: Workspace,
  layout: WorkspaceLayout,
  record: ElementRecord,
): Promise<UnchangedElement> => {
  // The store found the element there, so the repository is known and available.
  const repository = targetRepository(layout, record.repository);
  return unchanged(workspace, record, repository, await readElement(repository, record.file));
};

/** `file.changed-on-disk` for the file of `record`: nothing was written. */
const changedOnDisk = (record: ElementRecord): CommandError =>
  new CommandError(
    "file.changed-on-disk",
    `Not written: ${record.file} changed on disk since it was read. Read it again first.`,
    { file: record.file, repository: record.repository },
  );

/** `current` (the file of `record` as read now) when it is unchanged; see `readUnchanged`. */
const unchanged = async (
  workspace: Workspace,
  record: ElementRecord,
  repository: RepositoryLocation,
  current: ReadElement | undefined,
): Promise<UnchangedElement> => {
  if (current?.file.snapshot.sha256 !== record.snapshot.sha256) {
    await workspace.reset(elementStoreState);
    throw changedOnDisk(record);
  }
  return { repository, current };
};

/**
 * The write precondition of the caller (SR-166, `element.update` input `expectedFileSha256`): throws
 * `file.changed-on-disk`, with the same message and details as `readUnchanged`, when the file as read
 * for the write (`current`, which `readUnchanged` found equal to the store) no longer has the
 * SHA-256 the caller's change was made on. The element store is not reset: it already holds the file
 * as it is, only the caller's hash is old (N-036). A precondition on the bytes, not the version
 * (ADR-0005): a change of the title, the status or a property that does not count to the version is
 * caught too.
 */
const expectedFile = (record: ElementRecord, current: ReadElement, expected: string | undefined): void => {
  if (expected !== undefined && expected !== current.file.snapshot.sha256) {
    throw changedOnDisk(record);
  }
};

/**
 * The write precondition is required for a change of the text or the title (SR-166,
 * #269): without `expectedFileSha256` such a save is refused with
 * `input.invalid` on every access (SR-080), before anything is read, so a caller that read the
 * element earlier cannot overwrite a change saved in the meantime (the app's autosave). So does
 * `setItems`, as a position only means something in the list it was read from (#177). Properties
 * and relations need none, as their edits go line by line onto the current bytes.
 */
const requirePrecondition = (input: UpdateElementInput): void => {
  const needs = input.text !== undefined || input.title !== undefined || input.setItems !== undefined;
  if (needs && input.expectedFileSha256 === undefined) {
    throw invalid(
      `expectedFileSha256 is required to change text, title or setItems: pass the fileSha256 that ${commandTitle("element.get")} gives`,
      {
        field: "expectedFileSha256",
        reason: "precondition-missing",
      },
    );
  }
};

/** Files `readAllUnchanged` reads at the same time; bounded so 50,000 files do not exhaust file handles. */
const READ_CONCURRENCY = 32;

/**
 * An element file read again for a write that the writer can edit: its texts and the snapshot of the
 * read (`EditableElementFile`; a `ParsedFile` fits), and the element it is.
 */
export interface WriteSource {
  readonly file: EditableElementFile;
  readonly record: ElementRecord;
}

/**
 * `readUnchanged` for the records of many items at once, in their order, for a command that changes many
 * elements (`element.bulkUpdate`): the files are read several at a time and then checked one by one,
 * so the first file that changed on disk (gone, unreadable, or another SHA-256 than the store read)
 * throws `file.changed-on-disk` (and resets the element store) as `readUnchanged` does. A file that
 * still has the store's bytes is the element the store read from them, so its YAML is not parsed
 * again (`readEditableFile`, N-036): `current` is the record of the store and the texts the writer needs.
 */
export const readAllUnchanged = async <T extends { readonly record: ElementRecord }>(
  workspace: Workspace,
  layout: WorkspaceLayout,
  items: readonly T[],
): Promise<(T & { readonly repository: RepositoryLocation; readonly current: WriteSource })[]> => {
  const located = items.map((item) => ({
    item,
    repository: targetRepository(layout, item.record.repository),
  }));
  const files: (EditableElementFile | undefined)[] = [];
  const queue = located.entries();
  const worker = async (): Promise<void> => {
    for (const [index, { item, repository }] of queue) {
      files[index] = await readEditableFile(repository.folder, item.record.file, item.record.snapshot);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, located.length) }, worker));
  const out: (T & { readonly repository: RepositoryLocation; readonly current: WriteSource })[] = [];
  for (const [index, { item, repository }] of located.entries()) {
    const file = files[index];
    if (file === undefined) {
      await workspace.reset(elementStoreState);
      throw changedOnDisk(item.record);
    }
    out.push({ ...item, repository, current: { file, record: item.record } });
  }
  return out;
};

/**
 * One planned change of an existing element file: the file as read with `readUnchanged` (or
 * `readAllUnchanged`), and its new bytes.
 */
export interface ElementFileWrite {
  readonly repository: RepositoryLocation;
  readonly current: WriteSource;
  readonly bytes: Uint8Array;
}

/** One written file: the element as written (with the snapshot of the write) and the snapshot it replaced. */
export interface WrittenElementFile {
  readonly written: ReadElement;
  readonly replaced: FileSnapshot;
  /** Relative to the workspace root, `/` as separator. */
  readonly file: string;
}

/** A file this call has written: the planned write, the snapshot of the write and the path to report. */
interface DoneWrite {
  readonly write: ElementFileWrite;
  readonly snapshot: FileSnapshot;
  /** Relative to the workspace root, `/` as separator. */
  readonly file: string;
}

/**
 * Restores a file written by this call with its bytes as read; only while it still holds what this
 * call wrote. Returns false when that is not possible.
 */
const restore = async ({ write, snapshot }: DoneWrite): Promise<boolean> => {
  // The writer is lossless: no edit gives the bytes of the file as read (ADR-0007).
  const original = editElementFile(write.current.file, {}).bytes;
  try {
    const restored = await writeFileAtomic(
      write.repository.folder,
      snapshot.path,
      decode(original),
      snapshot,
    );
    return restored.sha256 === write.current.file.snapshot.sha256;
  } catch {
    return false;
  }
};

/**
 * Restores files `writeElementFiles` wrote, for a command whose later step failed (`reqif.import`,
 * ADR-0013 "Import"): each is written back with its bytes as read, only while it still holds what
 * the call wrote, newest first. Returns the files (relative to the workspace root) it could not
 * restore. The caller resets the element store afterwards.
 */
export const restoreElementFiles = async (
  writes: readonly (readonly [ElementFileWrite, WrittenElementFile])[],
): Promise<string[]> => {
  const kept: string[] = [];
  for (const [write, { written, file }] of [...writes].reverse()) {
    if (!(await restore({ write, snapshot: written.file.snapshot, file }))) {
      kept.unshift(file);
    }
  }
  return kept;
};

export interface WriteFilesOptions {
  /**
   * The metamodel and the element store the command read and checked its writes against: the
   * stored titles of relation targets are refreshed from them (`withCurrentTitles`).
   */
  readonly titles: TitleContext;
  /**
   * Files written at the same time; default 1, one after the other. Each write syncs the file and
   * its folder to disk (`writeFileAtomic`), so a command that writes many files (`element.bulkUpdate`)
   * writes several at once; the rollback is the same. A positive integer, else `input.invalid`
   * before anything is written.
   */
  readonly concurrency?: number;
}

/**
 * Writes several existing element files, for commands that change more than one element
 * (`element.setStatus`, `element.supersede`, `element.bulkUpdate`), one at a time or, with
 * `options.concurrency`, several at a time; after the first failure no further write starts and
 * the writes in flight end before the rollback, which also restores those of them that succeeded.
 * Of several failures, the one of the earliest write in `writes` is thrown. Every check must be
 * done before. Each planned file that changes also gets the current titles of its same-repository
 * relation targets
 * (`withCurrentTitles`, decision on ThomasBirkmaier/ReqSeq-archive#307): only those title values change. A write can still be
 * refused (`file.read-only`, a file changed in the meantime, a disk error), or written bytes may
 * not read back as an element (`internal`); then every file this call has written is written back
 * with its bytes as read (best effort; nothing is deleted) and the error is thrown again with its
 * code. `details.written` lists the files not restored
 * (relative to the workspace root); it is absent when every file was restored. After the writes
 * the element store gets all written files in place (`recordWrites`, ThomasBirkmaier/ReqSeq-archive#166); after a failure it is
 * reset, so the next read finds the files as they are.
 */
export const writeElementFiles = async (
  workspace: Workspace,
  layout: WorkspaceLayout,
  writes: readonly ElementFileWrite[],
  options: WriteFilesOptions,
): Promise<WrittenElementFile[]> => {
  const concurrency = options.concurrency ?? 1;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    // Zero workers would write nothing and report success.
    throw new CommandError(
      "input.invalid",
      `concurrency must be a positive integer, got ${String(concurrency)}`,
    );
  }
  const done: DoneWrite[] = [];
  const results: WrittenElementFile[] = [];
  // The failures by the index of their write; once there is one, no further write starts.
  const failures = new Map<number, unknown>();
  // The stored titles of same-repository targets follow their targets (decision on ThomasBirkmaier/ReqSeq-archive#307).
  const titled = withCurrentTitles(options.titles, writes);
  const queue = titled.entries();
  const worker = async (): Promise<void> => {
    for (const [index, write] of queue) {
      if (failures.size > 0) {
        return;
      }
      try {
        const { repository, current, bytes } = write;
        const snapshot = await writeFileAtomic(
          repository.folder,
          current.record.file,
          decode(bytes),
          current.file.snapshot,
        );
        const file = workspacePath(layout, repository, current.record.file);
        // Recorded before the bytes are checked, so a file that does not read back is restored too.
        done.push({ write, snapshot, file });
        results[index] = {
          written: writtenElement(repository.name, bytes, snapshot),
          replaced: current.file.snapshot,
          file,
        };
      } catch (error) {
        failures.set(index, error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, titled.length) }, worker));
  if (failures.size > 0) {
    // Several writes in flight can fail: the one of the earliest write in `writes` is reported, not
    // the one that ended first.
    const error = failures.get(Math.min(...failures.keys()));
    const kept: string[] = [];
    for (const written of done.reverse()) {
      if (!(await restore(written))) {
        kept.unshift(written.file);
      }
    }
    await workspace.reset(elementStoreState);
    if (kept.length === 0 || !(error instanceof CommandError)) {
      throw error;
    }
    throw new CommandError(error.code, error.message, { ...error.details, written: kept }, { cause: error });
  }
  // The store gets every written file at once, without reading a file again (ThomasBirkmaier/ReqSeq-archive#166).
  if (results.length > 0) {
    await recordWrites(
      workspace,
      layout,
      results.map((result) => ({
        repository: result.written.record.repository,
        file: result.written.file,
        replaced: result.replaced,
      })),
    );
  }
  return results;
};

/**
 * `element.update` (SR-001, SR-102): changes title, text and properties of one element. Only the
 * lines of changed keys and the text are rewritten; unknown keys, comments, quoting, key order,
 * line endings and the file name stay (SR-001 AK2, SR-016 AK2). The UUID, the type and the status
 * are never touched (SR-002 AK2, ADR-0002 rule 6). Refused with `file.changed-on-disk` when the file
 * changed since the element store read it; the store is then read again on the next call. Also
 * refused, before anything is planned and without reading the store again, when the caller gives
 * `expectedFileSha256` and the file no longer has it (SR-166, `expectedFile`), even when the input
 * would change nothing, and refused with `input.invalid` when it changes the text or the title without
 * `expectedFileSha256` (`requirePrecondition`, #269). `repository` picks one copy of a duplicate as in `element.get` (`resolveRef`,
 * ThomasBirkmaier/ReqSeq-archive#255). `fileSha256` is the SHA-256 of the file as written, or as read when nothing changed. A save
 * that writes the file also sets the stored titles of its same-repository relation targets to their
 * current titles (`withCurrentTitles`, decision on ThomasBirkmaier/ReqSeq-archive#307); a save that changes nothing writes nothing.
 * `affected`: the number of directly affected elements when the version changed (SR-024 AK2, AK3).
 * A text, a Markdown property or a list property emptied by the save gives `element.text-emptied`
 * (`textEmptied`, `propertiesEmptied`, #677, #841). With `dryRun` (SR-246) nothing is written and the
 * store keeps the element as read; `fileSha256` is that of the file as read, and `dryRun` names the
 * planned element and the file a write would write.
 */
export const updateElement = async (
  workspace: Workspace,
  input: UpdateElementInput,
  extraFindings?: ElementHints,
  check?: WriteCheck,
): Promise<UpdateElementResult> => {
  requirePrecondition(input);
  const dryRun = input.dryRun === true;
  const context = await contextOf(workspace);
  const { layout, metamodel, store } = context;
  const shortIds = await workspace.get(shortIdState);
  const record = resolveRef(store, shortIds, input.ref, { repository: input.repository });
  const type = assertElementWritable(metamodel, record);
  const titleKey = titleKeyFor(metamodel, type, "element.update");
  const setKeys = Object.keys(input.set ?? {});
  const unsetKeys = input.unset ?? [];
  checkPropertyKeys(setKeys, metamodel, type, titleKey, "set");
  checkPropertyKeys(unsetKeys, metamodel, type, titleKey, "unset");
  const both = setKeys.find((key) => unsetKeys.includes(key));
  if (both !== undefined) {
    throw invalid(`${both} is in both set and unset`, { key: both, reason: "set-and-unset" });
  }
  const itemChanges = checkedSetItems(metamodel, type, titleKey, input);
  // The validity of acceptance criteria in its form, only there (SR-261 AK7).
  checkCriterionValidityInput(
    metamodel,
    type,
    input.set,
    itemChanges.map(({ key, items }) => [key, items] as const),
  );
  // Before the file is read: a choice value that is no choice is refused at once.
  // So is a relation target that names no element (#169, #196).
  const given = withTargetRefs(
    context,
    shortIds,
    withChoiceKeys(metamodel, Object.entries(input.set ?? {}), "set"),
  );
  const relationState = { ...context, shortIds };
  const relationPlan = planRelations(relationState, record, input.addRelations, input.removeRelations);
  const { repository, current } = await readUnchanged(workspace, layout, record);
  expectedFile(record, current, input.expectedFileSha256);
  // The acceptance criteria keep and get their criterion keys (SR-204 AK1, AK4, AK5) and their
  // validity (SR-261 AK1, AK3, AK8).
  const set = await Promise.all(
    (await withTargets(context, record.repository, given, current.record.data)).map(
      async ([key, value]): Promise<[string, ElementValue]> => [
        key,
        await withCriteria(relationState, record.repository, key, current.record.data[key], value),
      ],
    ),
  );
  const relations = await relationEdits(context, relationState, current.record, relationPlan);
  const items = await setItemEdits(relationState, record.repository, itemChanges, current.record.data);
  const text =
    input.text === undefined
      ? undefined
      : await setInlineReferences(context, input.text, elementText(current.file.body), record.repository);
  const edited = editElementFile(current.file, {
    edits: [...updateEdits(input, set, titleKey), ...items, ...relations.edits],
    ...(text === undefined ? {} : { body: bodyForText(current.file.body, text) }),
    keyOrder: type.properties,
  });
  let result: ElementWriteResult & { readonly affected?: readonly ElementRecord[] };
  let fileSha256 = current.file.snapshot.sha256;
  let shown = current.record;
  let versionsAdded: readonly Problem[] = [];
  let emptied: readonly Problem[] = [];
  if (edited.changed) {
    // The stored titles of same-repository targets follow their targets (decision on ThomasBirkmaier/ReqSeq-archive#307).
    let { bytes } = edited;
    for (const titled of withCurrentTitles(context, [{ repository, current, bytes }])) {
      ({ bytes } = titled);
    }
    await refuseByCheck(check, repository.name, bytes, current.file.snapshot, record.type);
    const before: Before = {
      // The record of the store: its own relations to itself are no affected element.
      record,
      content: await contentBefore(context, repository, current),
    };
    const saved = await saveOrPlan(
      dryRun,
      repository,
      record,
      bytes,
      workspacePath(layout, repository, record.file),
    );
    const written = saved.element;
    shown = written.record;
    fileSha256 = saved.fileSha256;
    emptied = [
      ...(text?.trim() === "" && current.record.blankText !== true
        ? [textEmptied(repository.name, record)]
        : []),
      ...propertiesEmptied(
        repository.name,
        current.record,
        written.record,
        metamodel.properties.filter((p) => setKeys.includes(p.key) || unsetKeys.includes(p.key)),
      ),
      ...itemsEmptied(repository.name, written.record, metamodel.properties, itemChanges),
    ];
    versionsAdded = locateIn(
      written.file,
      relations.versionsAdded.map(({ path, problem }) => ({ element: written.record, path, problem })),
    );
    result = await finish(workspace, written, context, {
      shortIds,
      titleKey,
      files: saved.files,
      extraFindings,
      replaced: record.snapshot,
      before,
      planned: saved.planned,
    });
  } else {
    result = await finish(workspace, current, context, { shortIds, titleKey, files: [], extraFindings });
    result = { ...result, ...unchangedDryRun(dryRun) };
  }
  // Nothing written: nothing affected (AK3). Removals that found nothing and relations given their
  // version come first (#175), then a text and properties that were emptied (#677, #841).
  return withPlannedNames(
    {
      ...result,
      problems: [...relations.problems, ...versionsAdded, ...emptied, ...result.problems],
      affected: result.affected?.length ?? 0,
      affectedElements: result.affected ?? [],
      fileSha256,
      record: shown,
    },
    shortIds,
  );
};
