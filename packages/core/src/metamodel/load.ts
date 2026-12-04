// Loading the metamodel (SR-011, D-021): every `*.yaml` file directly in the folder that the
// workspace file names, read from the working tree, that is from the checked-out state. Each file
// is checked against metamodel.schema.json; the lists of all files are merged. A faulty file is
// reported with file, line and reason and makes the metamodel invalid, which opens the workspace
// read-only (SR-011 AK3, access.ts). Then the inheritance of the types is resolved (SR-012,
// inheritance.ts, with the statuses of each type, ThomasBirkmaier/ReqSeq-archive#306) and the built-in meanings are assigned
// (SR-013, meanings.ts). Checks across the lists (enabler ThomasBirkmaier/ReqSeq-archive#157): a key is either a property or a
// relation kind (ADR-0004, while merging); after all files, every type in `source-types`/
// `target-types` is defined and exactly one status is initial; an initial status marked invalid is
// a warning (ThomasBirkmaier/ReqSeq-archive#350); the relation limits are consistent (SR-152, limits.ts) and `max-items` is only
// on lists (SR-171). No type uses the prefix that short IDs of elements of an unknown type use
// (ThomasBirkmaier/ReqSeq-archive#154). A type whose statuses are all marked invalid gets an info note that its status is
// optional (ThomasBirkmaier/ReqSeq-archive#343), so a metamodel that marks them all invalid by mistake does not go unnoticed.
import fs from "node:fs/promises";
import path from "node:path";
import { isNode } from "yaml";
import type { Problem } from "../catalog.js";
import type { ParsedYaml } from "../files/index.js";
import { readYamlFile } from "../files/index.js";
import { contractsBundle, fileSchemaErrors, fileSchemaValidator } from "../runtime/contracts.js";
import type { InputViolation } from "../runtime/input-errors.js";
import { fieldOf, fileMessage, inputViolations, segmentsOf, UNKNOWN_KEY } from "../runtime/input-errors.js";
import type { WorkspaceLayout } from "../workspace/index.js";
import { WORKSPACE_FILE } from "../workspace/index.js";
import type {
  MetamodelFile,
  MetamodelKey,
  MetamodelProperty,
  MetamodelRelationKind,
  MetamodelStatus,
  MetamodelType,
} from "../generated/types.js";
import type { EffectiveType, Located } from "./inheritance.js";
import { resolveTypes } from "./inheritance.js";
import { limitProblems, maxItemsProblems } from "./limits.js";
import { isKeyForm } from "./suggested-key.js";
import type { MeaningAssignment } from "./meanings.js";
import {
  assignMeanings,
  markdownProblems,
  meaningKindProblems,
  meaningShapeProblems,
  relationMeaningProblems,
} from "./meanings.js";
import { commandTitle } from "../runtime/command-titles.js";

/** Metamodel files end in `.yaml` (metamodel.schema.json). */
export const METAMODEL_FILE_EXTENSION = ".yaml";

/**
 * Prefix of the short ID of an element whose type the metamodel does not know (SR-016 AK3), of every
 * element while the metamodel is missing, and of a relation target that is not available (ThomasBirkmaier/ReqSeq-archive#193).
 * Decision on ThomasBirkmaier/ReqSeq-archive#154 (option 1). Reserved: a type with this prefix is a metamodel error, so a short ID
 * with it never names an element of a known type.
 */
export const UNKNOWN_TYPE_PREFIX = "UNKNOWN";

/**
 * The key of the status version (SR-175, glossary "Statusfassung"): the version of the element when a
 * status the metamodel marks neither initial nor invalid was set (`recordsStatusVersion`). Only
 * `element.setStatus` and `element.supersede` write or remove it (ADR-0004).
 */
export const STATUS_VERSION_KEY = "status-version";

/**
 * The keys every element has (D-012, D-059): fields of their own, never properties or relations. A
 * property or relation kind with one of them as key is a metamodel error, as an element file holds
 * the key as its own field (#1986). `status-version` is the status version (SR-175, ADR-0004).
 */
export const STRUCTURAL_KEYS: readonly string[] = ["id", "type", "status", STATUS_VERSION_KEY];

/** The file of a type definition, relative to the metamodel repository, and the line of the definition. */
export interface TypePlace {
  readonly file: string;
  readonly line: number | undefined;
}

/** The metamodel of the checked-out state: the definitions as written, and the types resolved. */
export interface Metamodel {
  /** Repository and folder from the workspace file. */
  readonly repository: string;
  readonly path: string;
  /** The metamodel files found, relative to the repository, `/` as separator, in the order merged. */
  readonly files: readonly string[];
  /** The definitions of all valid files, in file order, then in the order of each file. */
  readonly types: readonly MetamodelType[];
  readonly properties: readonly MetamodelProperty[];
  readonly relations: readonly MetamodelRelationKind[];
  readonly statuses: readonly MetamodelStatus[];
  /** The types with inheritance resolved (SR-012), in the order of `types`; see `findType`. */
  readonly effectiveTypes: readonly EffectiveType[];
  /**
   * Where each type of `types` is defined: its file, relative to the repository, and the line of its
   * definition, for findings about a type outside this block (SR-230 AK5).
   */
  readonly typePlaces: ReadonlyMap<MetamodelKey, TypePlace>;
  /**
   * For every built-in meaning, the keys whose own definition declares it (SR-013); see
   * `requireMeaning` and the lookups in meanings.ts.
   */
  readonly meanings: MeaningAssignment;
  /**
   * The folder exists and no file has an error (faulty YAML, schema violation, key defined twice,
   * key used by a property and a relation kind), every type has known parents without a cycle (an
   * unknown property in a type is only a warning, ThomasBirkmaier/ReqSeq-archive#141 c), no type or property meaning is declared
   * by two keys, every type in `source-types`/`target-types` and in the relation limits is defined,
   * no limit has `min` above `max` or a second limit for its pair of types, no `max-items` is on a
   * property that holds no list or holds relations, exactly one status is
   * initial, and no type uses the prefix `UNKNOWN_TYPE_PREFIX`.
   * When false the workspace is read-only (SR-011 AK3).
   */
  readonly valid: boolean;
  /**
   * Findings of the metamodel files; each names the metamodel repository in `repository`, and
   * `file` is relative to it. A missing folder or repository is reported by the workspace layout,
   * not again here.
   */
  readonly problems: readonly Problem[];
}

const problem = (severity: Problem["severity"], message: string, file: string, line?: number): Problem => ({
  code: "metamodel.invalid",
  severity,
  message,
  file,
  ...(line === undefined ? {} : { line }),
});

/** The line of the node at `segments`, or of the closest node above it; undefined for an empty file. */
const lineAt = (yaml: ParsedYaml, segments: readonly string[]): number | undefined => {
  for (let n = segments.length; n >= 0; n--) {
    const node: unknown = yaml.document.getIn(segments.slice(0, n), true);
    const range = isNode(node) ? node.range : undefined;
    if (range) {
      return yaml.lines.linePos(range[0]).line;
    }
  }
  return undefined;
};

export { isKeyForm };

/**
 * The message of a violation with the definition it is in named by its key (#151): `types[0].prefix is
 * required` is `Type variant: prefix is required`, as other metamodel problems name definitions. A
 * definition without a valid key keeps its place in the list. Built from the violation's form, never by
 * replacing text in its message, which quotes values and keys of the file (#840 review).
 */
const namedMessage = (yaml: ParsedYaml, violation: InputViolation): string => {
  const message = fileMessage(violation);
  // A field below an entry of a list; its message starts with that field.
  const place = /^([a-z]+)\[(\d+)\]\./.exec(violation.field);
  const list = place?.[1];
  const index = place?.[2];
  if (list === undefined || index === undefined || !isListName(list)) {
    return message;
  }
  const key: unknown = yaml.document.getIn([list, Number(index), "key"]);
  if (!isKeyForm(key)) {
    return message;
  }
  const at = `${list}[${index}]`;
  const label = `${LABELS[list]} ${key}`;
  const inEntry = (field: string): string => field.slice(at.length + 1);
  if (!UNKNOWN_KEY.has(violation.keyword)) {
    return `${label}: ${inEntry(message)}`;
  }
  // `<field> is not a field of <parent><known names>`: the label says where when the parent is the entry.
  const parent = fieldOf(segmentsOf(violation.path));
  const names = message.slice(`${violation.field} is not a field of ${parent}`.length);
  const of = parent === at ? "" : ` of ${inEntry(parent)}`;
  return `${label}: ${inEntry(violation.field)} is not a field${of}${names}`;
};

/** JSON Pointer segments of a violation; an unknown key points at that key. */
const violationSegments = (violation: InputViolation): readonly string[] => {
  const segments = segmentsOf(violation.path);
  const unknown = violation.params["additionalProperty"] ?? violation.params["unevaluatedProperty"];
  return typeof unknown === "string" ? [...segments, unknown] : segments;
};

/** A metamodel file that is valid YAML and matches the schema. */
interface ValidFile {
  readonly file: string;
  readonly yaml: ParsedYaml;
  readonly data: MetamodelFile;
}

type CheckedFile =
  | { readonly kind: "valid"; readonly valid: ValidFile; readonly problems: readonly Problem[] }
  | { readonly kind: "faulty"; readonly problems: readonly Problem[] };

/**
 * Reads one metamodel file below the repository folder `root`: `readYamlFile` by default; the write
 * layer passes one that gives the files as it read them, or as a command would write them
 * (`write.ts`), so the same checks run on a planned state without touching the disk.
 */
export type MetamodelReader = (
  root: string,
  file: string,
) => Promise<
  | { readonly kind: "parsed"; readonly file: ParsedYaml }
  | { readonly kind: "problem"; readonly problem: Problem }
>;

/** Reads and checks one file. Faulty YAML is the problem of the files block: file, line, reason. */
const checkFile = async (root: string, file: string, reader: MetamodelReader): Promise<CheckedFile> => {
  const read = await reader(root, file);
  if (read.kind === "problem") {
    return { kind: "faulty", problems: [read.problem] };
  }
  const yaml = read.file;
  const validate = fileSchemaValidator("metamodel.schema.json");
  if (validate(yaml.data)) {
    return {
      kind: "valid",
      valid: { file, yaml, data: yaml.data as MetamodelFile },
      problems: yaml.warnings,
    };
  }
  // Readable as input errors are (ThomasBirkmaier/ReqSeq-archive#309, #151), each definition named by its key.
  const violations = inputViolations(fileSchemaErrors("metamodel.schema.json", yaml.data), {
    input: yaml.data,
    schemas: contractsBundle.schemas,
  }).map((v) =>
    problem("error", `Invalid ${file}: ${namedMessage(yaml, v)}`, file, lineAt(yaml, violationSegments(v))),
  );
  return { kind: "faulty", problems: [...yaml.warnings, ...violations] };
};

type ListName = "types" | "properties" | "relations" | "statuses";

const LABELS: Readonly<Record<ListName, string>> = {
  types: "Type",
  properties: "Property",
  relations: "Relation kind",
  statuses: "Status",
};

const isListName = (key: string): key is ListName => Object.hasOwn(LABELS, key);

/**
 * Keys are unique across properties and relation kinds (ADR-0004): the value under a key in an
 * element file is either a property value or a relation.
 */
const SHARED_KEYS: Readonly<Partial<Record<ListName, ListName>>> = {
  properties: "relations",
  relations: "properties",
};

/** `a property`, `a relation kind`. */
const withArticle = (list: ListName): string => `a ${LABELS[list].toLowerCase()}`;

/** A definition of any of the four lists. */
interface Keyed {
  readonly key: MetamodelKey;
}

/**
 * The lists of all files so far: the kept definitions with their place in the file (for the
 * problems of inheritance and meanings), and the file that first defined each key.
 */
type Merged = Readonly<
  Record<ListName, { readonly items: Located<Keyed>[]; readonly firstFile: Map<MetamodelKey, string> }>
>;

/** Why `key` cannot be added to `list`, or undefined when it can. */
const takenBy = (merged: Merged, list: ListName, key: MetamodelKey): string | undefined => {
  const first = merged[list].firstFile.get(key);
  if (first !== undefined) {
    return `is already defined in ${first}`;
  }
  const other = SHARED_KEYS[list];
  const otherFile = other === undefined ? undefined : merged[other].firstFile.get(key);
  return other === undefined || otherFile === undefined
    ? undefined
    : `is already used by ${withArticle(other)} in ${otherFile}`;
};

/**
 * Adds the lists of one file, in the order of the file. A key defined a second time in a list, or a
 * property key a relation kind already uses (and the other way round), is reported on its line and
 * left out; the first definition is kept.
 */
const mergeFile = ({ file, yaml, data }: ValidFile, merged: Merged, problems: Problem[]): void => {
  for (const [list, items] of Object.entries(data)) {
    if (!isListName(list)) {
      continue;
    }
    const { items: kept, firstFile } = merged[list];
    // The schema checked that each list is an array of definitions with a key.
    (items as readonly Keyed[]).forEach((item, index) => {
      const reason = takenBy(merged, list, item.key);
      if (reason === undefined) {
        firstFile.set(item.key, file);
        kept.push({
          definition: item,
          file,
          lineOf: (segments) => lineAt(yaml, [list, String(index), ...segments]),
        });
        return;
      }
      problems.push(
        problem(
          "error",
          `${LABELS[list]} key ${item.key} ${reason}; this definition is ignored`,
          file,
          lineAt(yaml, [list, String(index), "key"]),
        ),
      );
    });
  }
};

/** An error at a node of a located definition. */
const locatedProblem = <T>(located: Located<T>, segments: readonly string[], message: string): Problem =>
  problem("error", message, located.file, located.lineOf(segments));

type TypeList = "source-types" | "target-types";

/** Every entry of `source-types`/`target-types` that names no defined type, on its line. */
const unknownTypeProblems = (
  typeKeys: ReadonlySet<MetamodelKey>,
  properties: readonly Located<MetamodelProperty>[],
  relations: readonly Located<MetamodelRelationKind>[],
): Problem[] => {
  const check = (
    located: Located<Partial<Record<TypeList, readonly MetamodelKey[]>> & Keyed>,
    label: string,
    lists: readonly TypeList[],
  ): Problem[] =>
    lists.flatMap((list) =>
      (located.definition[list] ?? []).flatMap((key, index) =>
        typeKeys.has(key)
          ? []
          : [
              locatedProblem(
                located,
                [list, String(index)],
                `${label} ${located.definition.key} names unknown type ${key} in ${list}`,
              ),
            ],
      ),
    );
  return [
    ...properties.flatMap((p) => check(p, LABELS.properties, ["target-types"])),
    ...relations.flatMap((r) => check(r, LABELS.relations, ["source-types", "target-types"])),
  ];
};

/** Every type with the prefix `UNKNOWN_TYPE_PREFIX`, on the line of its prefix (ThomasBirkmaier/ReqSeq-archive#154). */
const reservedPrefixProblems = (types: readonly Located<MetamodelType>[]): Problem[] =>
  types
    .filter((t) => t.definition.prefix === UNKNOWN_TYPE_PREFIX)
    .map((t) =>
      locatedProblem(
        t,
        ["prefix"],
        `Type ${t.definition.key} uses the reserved prefix ${UNKNOWN_TYPE_PREFIX}, which short IDs of elements of an unknown type use`,
      ),
    );

/** Every property and relation kind whose key is one of `STRUCTURAL_KEYS`, on the line of its key. */
const structuralKeyProblems = (
  properties: readonly Located<MetamodelProperty>[],
  relations: readonly Located<MetamodelRelationKind>[],
): Problem[] =>
  [
    ...properties.map((p): readonly [Located<Keyed>, string] => [p, LABELS.properties]),
    ...relations.map((r): readonly [Located<Keyed>, string] => [r, LABELS.relations]),
  ]
    .filter(([located]) => STRUCTURAL_KEYS.includes(located.definition.key))
    .map(([located, label]) =>
      locatedProblem(
        located,
        ["key"],
        `${label} key ${located.definition.key} is a field every element has; choose another key`,
      ),
    );

const ONE_INITIAL = "exactly one status must have initial: true";

/**
 * Exactly one status is initial (metamodel.schema.json): new elements get it, the tool never picks
 * one itself (D-030). Every further one is reported on its `initial`. None is reported, when every
 * file was read (`complete`), on the first status, or on the folder when there is no status.
 */
const initialStatusProblems = (
  statuses: readonly Located<MetamodelStatus>[],
  folder: string,
  complete: boolean,
): Problem[] => {
  const initial = statuses.filter((s) => s.definition.initial === true);
  const [first, ...further] = initial;
  if (first === undefined) {
    if (!complete) {
      return [];
    }
    const message = `No status is initial; ${ONE_INITIAL}`;
    const [any] = statuses;
    return [any === undefined ? problem("error", message, folder) : locatedProblem(any, ["key"], message)];
  }
  return further.map((s) =>
    locatedProblem(
      s,
      ["initial"],
      `Status ${s.definition.key} is initial, but status ${first.definition.key} in ${first.file} is already initial; ${ONE_INITIAL}`,
    ),
  );
};

/**
 * Every initial status that is marked invalid (ThomasBirkmaier/ReqSeq-archive#350): a warning on its `invalid`, as `element.create`
 * never gives a new element an invalid status, which would supersede it at once (D-044), and so
 * does not use it. A type whose statuses are all invalid is no problem: its status is optional
 * (ThomasBirkmaier/ReqSeq-archive#344, option 1).
 */
const invalidInitialProblems = (statuses: readonly Located<MetamodelStatus>[]): Problem[] =>
  statuses
    .filter((s) => s.definition.initial === true && s.definition.invalid === true)
    .map((s) =>
      problem(
        "warning",
        `Status ${s.definition.key} is initial and marked invalid; ${commandTitle("element.create")} does not give it to new elements, as they would be superseded at once, but the first status of their type that is not marked invalid (none when there is no such status)`,
        s.file,
        s.lineOf(["invalid"]),
      ),
    );

/**
 * An info note `metamodel.optional-status` for every type, not abstract, whose statuses are all marked invalid (ThomasBirkmaier/ReqSeq-archive#343): its
 * status is optional (ThomasBirkmaier/ReqSeq-archive#344, option 1), as `hasWorkingStatus` decides for its elements. On the type's
 * `statuses` line, else (an inherited list, or no list and every status invalid) on the type.
 */
const optionalStatusNotes = (
  types: readonly Located<MetamodelType>[],
  effectiveTypes: readonly EffectiveType[],
  statuses: readonly Located<MetamodelStatus>[],
): Problem[] => {
  const invalid = new Set(statuses.filter((s) => s.definition.invalid === true).map((s) => s.definition.key));
  return types.flatMap((type, index) => {
    const effective = effectiveTypes[index];
    if (
      effective === undefined ||
      effective.abstract ||
      effective.statuses.length === 0 ||
      !effective.statuses.every((key) => invalid.has(key))
    ) {
      return [];
    }
    return [
      {
        ...problem(
          "info",
          `Type ${effective.key} has an optional status (only invalid statuses: ${effective.statuses.join(", ")}): an element of it without status is current, ${commandTitle("element.supersede")} retires it, and ${commandTitle("element.setStatus")} with status null makes it current again`,
          type.file,
          type.lineOf(["statuses"]),
        ),
        code: "metamodel.optional-status",
      },
    ];
  });
};

type Listing =
  | { readonly kind: "names"; readonly names: readonly string[] }
  | { readonly kind: "error"; readonly reason: string };

/** Names of the entries of the folder that are not folders and not hidden, sorted (code-unit order). */
const listFolder = async (folder: string): Promise<Listing> => {
  try {
    const entries = await fs.readdir(folder, { withFileTypes: true });
    const names = entries.filter((e) => !e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name);
    return { kind: "names", names: [...names].sort() };
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    return { kind: "error", reason: code ?? message };
  }
};

/**
 * The number of files directly in `folder` that are read as metamodel files (`*.yaml`, not hidden, no
 * folder, SR-011 AK1), as `workspace.init` judges a metamodel already there (SR-014 AK1); 0 when the folder
 * is missing or cannot be read. Without a workspace file in the folder, so `reqseq-workspace.yaml` needs no
 * exception here.
 */
export const metamodelFileCount = async (folder: string): Promise<number> => {
  const listing = await listFolder(folder);
  return listing.kind === "names"
    ? listing.names.filter((name) => name.endsWith(METAMODEL_FILE_EXTENSION)).length
    : 0;
};

/** A metamodel without definitions: the folder is missing, unreadable or has no files. */
const empty = (layout: WorkspaceLayout, problems: readonly Problem[]): Metamodel => ({
  repository: layout.metamodel.repository,
  path: layout.metamodel.path,
  files: [],
  types: [],
  properties: [],
  relations: [],
  statuses: [],
  effectiveTypes: [],
  typePlaces: new Map(),
  meanings: assignMeanings({ types: [], effectiveTypes: [], properties: [], relations: [] }).meanings,
  valid: false,
  problems,
});

/** Reads the metamodel files; `loadMetamodel` names the repository in the problems. */
const readMetamodel = async (layout: WorkspaceLayout, reader: MetamodelReader): Promise<Metamodel> => {
  const { metamodel } = layout;
  const repository = layout.repositories.find((r) => r.name === metamodel.repository);
  if (!metamodel.exists || metamodel.folder === undefined || repository === undefined) {
    return empty(layout, []);
  }
  // The folder relative to its repository, `/` as separator; `""` for the repository root.
  const folder = path.relative(repository.folder, metamodel.folder).split(path.sep).join("/");
  const folderName = folder === "" ? "." : folder;
  const at = (name: string): string => path.posix.join(folder, name);
  const listing = await listFolder(metamodel.folder);
  if (listing.kind === "error") {
    return empty(layout, [
      problem("error", `Cannot read metamodel folder ${metamodel.path}: ${listing.reason}`, folderName),
    ]);
  }
  const names = listing.names.filter(
    (name) => !(repository.main && folder === "" && name === WORKSPACE_FILE),
  );
  const problems: Problem[] = names
    .filter((name) => name.endsWith(".yml"))
    .map((name) =>
      problem(
        "warning",
        `${at(name)} is not read: metamodel files end in ${METAMODEL_FILE_EXTENSION}`,
        at(name),
      ),
    );
  const files = names.filter((name) => name.endsWith(METAMODEL_FILE_EXTENSION)).map(at);
  if (files.length === 0) {
    problems.push(
      problem(
        "error",
        `Metamodel folder ${metamodel.path} has no ${METAMODEL_FILE_EXTENSION} files`,
        folderName,
      ),
    );
    return empty(layout, problems);
  }
  const merged: Merged = {
    types: { items: [], firstFile: new Map() },
    properties: { items: [], firstFile: new Map() },
    relations: { items: [], firstFile: new Map() },
    statuses: { items: [], firstFile: new Map() },
  };
  // One file after the other, so the problems come in file order, each file's in line order.
  let complete = true;
  for (const file of files) {
    const checked = await checkFile(repository.folder, file, reader);
    problems.push(...checked.problems);
    if (checked.kind === "valid") {
      mergeFile(checked.valid, merged, problems);
    } else {
      complete = false;
    }
  }
  // Each list holds only definitions of its own kind: the schema checked every file.
  const types = merged.types.items as Located<MetamodelType>[];
  const properties = merged.properties.items as Located<MetamodelProperty>[];
  const relations = merged.relations.items as Located<MetamodelRelationKind>[];
  const statuses = merged.statuses.items as Located<MetamodelStatus>[];
  // After all files: a parent, property, type or meaning may be defined in any file, so these
  // problems come last.
  const resolved = resolveTypes(
    types,
    {
      properties: new Set(merged.properties.firstFile.keys()),
      relations: new Set(merged.relations.firstFile.keys()),
      statuses: statuses.map((s) => s.definition.key),
    },
    complete,
  );
  const assigned = assignMeanings({ types, effectiveTypes: resolved.types, properties, relations });
  const typeOf = (key: string): EffectiveType | undefined => resolved.types.find((t) => t.key === key);
  problems.push(
    ...reservedPrefixProblems(types),
    ...structuralKeyProblems(properties, relations),
    ...resolved.problems,
    ...assigned.problems,
    ...meaningKindProblems(properties),
    // Only the key a meaning is assigned to: a second one is already reported above.
    ...meaningShapeProblems(
      properties.filter(({ definition: { key, meaning } }) =>
        meaning === undefined ? false : assigned.meanings[meaning][0] === key,
      ),
      typeOf,
    ),
    ...relationMeaningProblems(relations, typeOf, assigned.meanings.validity[0]),
    ...markdownProblems(properties),
    ...maxItemsProblems(properties),
    // A type or the initial status that seems missing may be in a faulty file, which is reported
    // already; so these (like an unknown parent or property in `resolveTypes`) are checked only when
    // every file was read.
    ...(complete ? unknownTypeProblems(new Set(merged.types.firstFile.keys()), properties, relations) : []),
    ...limitProblems(relations, resolved.types, complete),
    ...initialStatusProblems(statuses, folderName, complete),
    ...invalidInitialProblems(statuses),
    ...optionalStatusNotes(types, resolved.types, statuses),
  );
  const definitions = <T>(located: readonly Located<T>[]): T[] => located.map((l) => l.definition);
  return {
    repository: metamodel.repository,
    path: metamodel.path,
    files,
    types: definitions(types),
    properties: definitions(properties),
    relations: definitions(relations),
    statuses: definitions(statuses),
    effectiveTypes: resolved.types,
    typePlaces: new Map(
      types.map(({ definition, file, lineOf }): [MetamodelKey, TypePlace] => [
        definition.key,
        { file, line: lineOf([]) },
      ]),
    ),
    meanings: assigned.meanings,
    valid: !problems.some((p) => p.severity === "error"),
    problems,
  };
};

/**
 * Reads the metamodel files of the working tree from the folder that `layout.metamodel` names.
 * Never throws for faulty files: they become problems and `valid: false`. Only the files directly
 * in the folder are read, not those in subfolders; hidden files (starting with `.`) are skipped.
 * When the folder is the root of the main repository, `reqseq-workspace.yaml` is not a metamodel
 * file; every other `.yaml` file there is. Every problem names the metamodel repository, since the
 * metamodel may lie in its own repository (SR-018) and `file` is relative to it. `reader` reads
 * each file (`MetamodelReader`).
 */
export const loadMetamodel = async (
  layout: WorkspaceLayout,
  reader: MetamodelReader = readYamlFile,
): Promise<Metamodel> => {
  const metamodel = await readMetamodel(layout, reader);
  const { repository } = layout.metamodel;
  return { ...metamodel, problems: metamodel.problems.map((p) => ({ ...p, repository })) };
};
