// The mapping of a file of ReqSeq (REQ-IF-TOOL-ID `reqseq`, SR-052 AK3) when no mapping file is
// given, the same for `reqif.import` and `reqif.analyze` (SR-055 AK1): the source is `source`, else
// the header TITLE (`input.invalid` without either). The mapping file of the source in the mapping
// folder (`mappingTarget`) is used when it exists, with a warning `reqif.mapping-differs` when its
// source name or tool ID differs, and extended by the one-to-one entries (`ownMapping`, own.ts) it
// lacks, with `omit-others` by enumeration values only (SR-169 AK7); else the one-to-one mapping. `save` is the mapping file to write, which only the import does.
import path from "node:path";
import type { Problem } from "../catalog.js";
import { CommandError } from "../catalog.js";
import type { FileSnapshot } from "../files/index.js";
import { readFileSnapshot, renderYamlDocument } from "../files/index.js";
import type { ReqifMappingFile } from "../generated/types.js";
import type { Metamodel } from "../metamodel/index.js";
import type { NewElementFile } from "../model/index.js";
import { titleKeyOrEmpty, workspacePath } from "../model/index.js";
import type { RepositoryLocation, WorkspaceLayout } from "../workspace/index.js";
import type { AnyMapping } from "./mapping.js";
import { MAPPING_KEYS, checkMapping, mappingTarget, readMappingFile } from "./mapping.js";
import type { ReqifFile } from "./model.js";
import { originKeys } from "./origin.js";
import type { OwnMappingFile } from "./own.js";
import { OWN_TOOL_ID, ownMapping } from "./own.js";

/** A mapping file to write: new (written with the elements) or replacing the one read (`expected`). */
export interface SavedMapping {
  readonly repository: RepositoryLocation;
  readonly file: NewElementFile;
  readonly expected?: FileSnapshot;
}

/** The mapping of a file of ReqSeq, and the mapping file to save with the elements. */
export interface OwnMapping {
  readonly mapping: AnyMapping;
  readonly save?: SavedMapping;
  readonly problems: readonly Problem[];
}

/** `mapping` as the YAML of a mapping file, its keys in the schema's order. */
const mappingBytes = (mapping: ReqifMappingFile): Uint8Array => {
  const data: Readonly<Record<string, unknown>> = { ...mapping };
  const ordered = Object.fromEntries(
    MAPPING_KEYS.flatMap((key) => (data[key] === undefined ? [] : [[key, data[key]]])),
  );
  return new TextEncoder().encode(renderYamlDocument(ordered));
};

/**
 * `saved` with the entries of the one-to-one mapping `fresh` it lacks (SR-052 AK3: a later file of
 * the same source needs no mapping by hand): each type, attribute and relation type by its source,
 * and each enumeration value an attribute entry with `values` neither maps nor omits; with
 * `omit-others` only the values (SR-169 AK7). Entries `saved` has stay as they are. Undefined when
 * nothing is added.
 */
const extendedMapping = (saved: ReqifMappingFile, fresh: OwnMappingFile): ReqifMappingFile | undefined => {
  // Set in the callbacks below, so an object: a `let` would read as never changed.
  const found = { added: false };
  // A mapping that leaves out what it does not name gets no new entries, only values (SR-169 AK7).
  const others = saved["omit-others"] === true;
  const missing = <T extends { readonly source: string }>(
    have: readonly T[] = [],
    more: readonly T[],
  ): T[] => {
    const known = new Set(have.map((e) => e.source));
    const rest = more.filter((e) => !known.has(e.source));
    found.added ||= rest.length > 0;
    return [...have, ...rest];
  };
  const freshValues = new Map(fresh.attributes.map((e) => [e.source, e.values ?? {}]));
  const valued = (saved.attributes ?? []).map((entry) => {
    const omitted = new Set(entry["omit-values"] ?? []);
    const values = Object.entries(freshValues.get(entry.source) ?? {}).filter(
      ([value]) => entry.values !== undefined && !(value in entry.values) && !omitted.has(value),
    );
    found.added ||= values.length > 0;
    // An entry with `values` maps to a property, and keeps doing so.
    return values.length === 0
      ? entry
      : ({ ...entry, values: { ...entry.values, ...Object.fromEntries(values) } } as typeof entry);
  });
  // Values go only into entries `saved` has, so `attributes` is never added empty.
  const extended: ReqifMappingFile = others
    ? { ...saved, attributes: valued }
    : {
        ...saved,
        types: missing(saved.types, fresh.types),
        attributes: missing(valued, fresh.attributes),
        relations: missing(saved.relations, fresh.relations),
      };
  return found.added ? extended : undefined;
};

/**
 * The mapping of the file of ReqSeq `file` for `command` without `mapping` (see the file comment):
 * the saved one of the source, extended by what this file adds, or a new one-to-one one.
 */
export const ownMappingOf = async (
  root: string,
  layout: WorkspaceLayout,
  metamodel: Metamodel,
  file: ReqifFile,
  given: string | undefined,
  command: "reqif.import" | "reqif.analyze",
): Promise<OwnMapping> => {
  const source = given ?? file.header.title;
  if (source === undefined || source === "") {
    throw new CommandError(
      "input.invalid",
      "source: the file of ReqSeq has no TITLE; name the source of its elements in source",
      { command, fields: ["source"] },
    );
  }
  const target = await mappingTarget(layout, root, source, undefined, command);
  const keys = originKeys(metamodel);
  const skipped = new Set([titleKeyOrEmpty(metamodel), ...Object.values(keys)]);
  const fresh = ownMapping(file, metamodel, source, skipped);
  const shown = workspacePath(layout, target.repository, target.file);
  const before = await readFileSnapshot(target.repository.folder, target.file);
  if (before.kind === "problem" && !before.missing) {
    throw new CommandError("file.faulty", `mapping: ${shown} cannot be read: ${before.problem.message}`, {
      command,
      repository: target.repository.name,
      file: target.file,
    });
  }
  if (before.kind === "problem") {
    checkMapping(layout, metamodel, fresh, "mapping", command);
    return {
      mapping: fresh,
      save: { repository: target.repository, file: { file: target.file, bytes: mappingBytes(fresh) } },
      problems: [],
    };
  }
  const absolute = path.join(target.repository.folder, target.file);
  const { mapping: saved } = await readMappingFile(layout, metamodel, root, absolute, command);
  const differs = saved.source.name !== source || saved.source["tool-id"] !== OWN_TOOL_ID;
  const problems: Problem[] = differs
    ? [
        {
          code: "reqif.mapping-differs",
          severity: "warning",
          message: `${shown} maps source ${saved.source.name}${saved.source["tool-id"] === undefined ? "" : ` (${saved.source["tool-id"]})`}, not ${source} (${OWN_TOOL_ID}); it is used as it is`,
          repository: target.repository.name,
          file: target.file,
        },
      ]
    : [];
  const extended = extendedMapping(saved, fresh);
  if (extended === undefined) {
    return { mapping: saved, problems };
  }
  checkMapping(layout, metamodel, extended, "mapping", command);
  return {
    mapping: extended,
    save: {
      repository: target.repository,
      file: { file: target.file, bytes: mappingBytes(extended) },
      expected: before.snapshot,
    },
    problems,
  };
};
