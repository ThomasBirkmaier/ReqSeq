// reqif.export (SR-052; ADR-0013 "Export"): the elements of a selection (query/selection.ts,
// SR-101) as one ReqIF 1.2 file at `output`, in the order of the list (`orderedSelection`), planned
// by reqif/export.ts and written by `writeReqif` in chunks. The file is new, or replaces a ReqIF file,
// an XML file whose root element is `REQ-IF` (SR-207 AK1), that is unchanged since it was read
// (`writeFileAtomic`, SR-207 AK2); no status is changed (D-030).
//
// - Images (ADR-0013 "Export"): each image a text embeds that is there (`imageLinks`) is copied to
//   `<output stem>-images/<element file stem>/<name>` next to the output, a name taken twice in one
//   element folder with `-2`, `-3`, ...; the `object` names it relative to the output. A copy is new,
//   or replaces an unchanged earlier file that is an image by its content (SR-207 AK3, `isImage`);
//   one with the same bytes is left as it is. A missing image
//   keeps its link as the text has it. `files` lists the copies.
// - Refused before anything is written: two selected elements with one UUID (`ref.ambiguous`,
//   SR-088: the file would name one IDENTIFIER twice, ReqIF 1.2 §10.8.32), a content the writer
//   refuses (`reqif.invalid` naming each problem), an element or image file changed since it was
//   read (`file.changed-on-disk`), an output in a `.git` folder, in any case and through links
//   (`input.invalid`, D-036), an output that is no ReqIF file (`file.faulty` naming why), and
//   missing folders above the output that the model's `foldersAbove` refuses (SR-207 AK5, AK6):
//   outside the repositories of the workspace a missing folder (`file.folder-missing`).
// - Missing folders above the output in a repository (SR-207 AK4) are created after every refusal,
//   before the first image copy; an error after that removes each of them that is empty (AK7), and
//   each folder of the image copies that it created and left empty.
// - Statements (SR-058): with `statements` and `mapping`, the elements whose `source` is the
//   mapping's source, narrowed by `selection`, in the order of the list, each by its source
//   IDENTIFIER (`source-identifier`) with only its statement (reqif/statements.ts) as text
//   (`statementText`: a choice by its name, a list joined); no images.
//   Refused: no `mapping` or a mapping without `statement` (`input.invalid`), an element of the
//   source without a source IDENTIFIER (`input.invalid`), two with one (`ref.ambiguous`).
// - Omitted properties (SR-059, reqif/omit.ts): the mapping's `omit-properties` and `omitProperties`
//   are left out of the file; with `mapping`, the input is added to the mapping, which is checked
//   unchanged before the output is written and saved after it (`files` lists it last). A target
//   outside the export is a stub (SR-059 AK2, reqif/export.ts).
// - Source model (SR-158): with `sourceModel` and `mapping`, the same elements of the source as for
//   statements, refused the same way, written in the source's model (reqif/source-export.ts), with
//   or without statements; no images. Refused before anything is written: no `mapping`, a mapping
//   without `source-model` (`input.invalid`). `omitProperties` is saved in the mapping as above.
// - `incomplete` (SR-006 AK2): a repository of the workspace is not on this machine, in every kind of
//   export.
// - Not yet: `profile` (SR-101 profiles of a mapping); `omitProperties` with `statements`, which carry
//   no properties. Each refuses with `input.invalid` naming itself.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { CommandInput, CommandOutput, Problem } from "../../catalog.js";
import { CommandError, defineCommand } from "../../catalog.js";
import {
  createFolder,
  createFolders,
  readElementText,
  readFileSnapshot,
  removeEmptyFolders,
  replaceRefusal,
  sha256,
  writeFileAtomic,
} from "../../files/index.js";
import type { CountedElement, MetamodelProperty, ReqifMappingFile } from "../../generated/types.js";
import { meaningUnassigned, propertyWithMeaning } from "../../metamodel/index.js";
import type { ElementRecord, ShortIds, TargetItem } from "../../model/index.js";
import {
  UNDATED_CODES,
  foldersAbove,
  ignoredBy,
  imageLink,
  imageLinks,
  resolveTarget,
} from "../../model/index.js";
import { PRODUCT_VERSION } from "../../product.js";
import type { SelectionContext } from "../../query/index.js";
import { orderedSelection, resolveSelection, sortProblems, sortValuesFor } from "../../query/index.js";
import type { ExportedElement } from "../../reqif/export.js";
import { planExport } from "../../reqif/export.js";
import {
  checkOmissions,
  exportOmissions,
  problemText,
  readMappingFile,
  saveOmissions,
  writeReqif,
} from "../../reqif/index.js";
import type { ReqifWritable } from "../../reqif/index.js";
import type { StatementsPlan } from "../../reqif/statements.js";
import { planStatements } from "../../reqif/statements.js";
import { planSourceExport } from "../../reqif/source-export.js";
import type { RepositoryLocation, WorkspaceLayout } from "../../workspace/index.js";
import { refuseGitAt, workspaceLayoutState } from "../../workspace/index.js";
import { counted, incompleteNote, problemsNote, sentence } from "../answer.js";

/**
 * The warnings of the order of a stored sort (`sort.incomplete`), without those on missing version dates, which only
 * `element.list` gives of a sort (SR-254 AK1, SR-075 AK5).
 */
const sortProblemsOf = (values: Parameters<typeof sortProblems>[0]): Problem[] =>
  sortProblems(values).filter((problem) => !UNDATED_CODES.has(problem.code));

/** An image copy: its source file and SHA-256 when it was read, and its path relative to the output folder. */
interface ImageCopy {
  readonly folder: string;
  readonly file: string;
  readonly sha256: string;
  readonly target: string;
}

/**
 * The `data` of each image `text` of `record` embeds that is there, by its link path, with the copies
 * it needs added to `copies` (see the file comment).
 */
const imageCopies = async (
  layout: WorkspaceLayout,
  repository: RepositoryLocation,
  record: ElementRecord,
  text: string,
  folder: string,
  copies: ImageCopy[],
): Promise<Map<string, string>> => {
  const stem = path.posix.basename(record.file, ".md");
  const data = new Map<string, string>();
  const names = new Map<string, string>();
  for (const link of imageLinks(record.file, text, ignoredBy(layout))) {
    const file = link.names.join("/");
    const read = link.missing ? undefined : await readFileSnapshot(repository.folder, file);
    if (read?.kind !== "read") {
      continue;
    }
    const base = path.posix.basename(link.path);
    const extension = path.posix.extname(base);
    let name = base;
    for (let n = 2; names.has(name.toLowerCase()); n++) {
      name = `${base.slice(0, base.length - extension.length)}-${String(n)}${extension}`;
    }
    names.set(name.toLowerCase(), file);
    const target = `${folder}/${stem}/${name}`;
    copies.push({ folder: repository.folder, file, sha256: read.snapshot.sha256, target });
    data.set(link.path, target.split("/").map(encodeURIComponent).join("/"));
  }
  return data;
};

/** Writes `copy` below `root` (see the file comment). */
const writeCopy = async (root: string, copy: ImageCopy, command: string): Promise<void> => {
  const read = await readFileSnapshot(copy.folder, copy.file);
  if (read.kind !== "read" || sha256(read.bytes) !== copy.sha256) {
    throw new CommandError(
      "file.changed-on-disk",
      `Not exported: the image ${copy.file} changed since it was read; run the export again`,
      { command, file: copy.file },
    );
  }
  await createFolder(root, path.posix.dirname(copy.target));
  const before = await readFileSnapshot(root, copy.target);
  if (before.kind === "read" && before.snapshot.sha256 === copy.sha256) {
    return;
  }
  // A place that cannot be read was refused before any copy (`refuseCopyTargets`); one that became
  // so since then fails in `writeFileAtomic`, which never replaces what it did not read.
  await writeFileAtomic(root, copy.target, read.bytes, before.kind === "read" ? before.snapshot : null, {
    kind: "image",
  });
};

/**
 * Refuses before any copy is written when a place a copy goes holds a file it may not replace: an
 * earlier file is replaced only when it is an image by its content (SR-207 AK3), and one that
 * cannot be read is not replaced. `writeFileAtomic` checks again right before each replace.
 */
const refuseCopyTargets = async (
  outputFolder: string,
  copies: readonly ImageCopy[],
  command: string,
): Promise<void> => {
  for (const copy of copies) {
    const there = await readFileSnapshot(outputFolder, copy.target);
    const why =
      there.kind === "problem"
        ? there.missing
          ? undefined
          : `cannot be replaced: ${there.problem.message}`
        : there.snapshot.sha256 === copy.sha256
          ? undefined
          : replaceRefusal("image", copy.target, there.bytes);
    if (why !== undefined) {
      throw new CommandError("file.faulty", `Not exported: ${copy.target} ${why}`, {
        command,
        fields: ["output"],
      });
    }
  }
};

/** `absolute` relative to the workspace `root` when it lies inside, else as it is. */
const shown = (root: string, absolute: string): string => {
  const relative = path.relative(root, absolute);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
    ? absolute
    : relative.split(path.sep).join("/");
};

/** The inputs this version does not take yet, each when it asks for something. */
const notYet = (input: CommandInput<"reqif.export">): string[] => [
  ...(input.profile === undefined ? [] : ["profile"]),
  ...(input.statements === true && (input.omitProperties ?? []).length > 0 ? ["omitProperties"] : []),
];

/** The export time: now, in UTC, to the second. */
const exportTime = (now: Date): string => `${now.toISOString().slice(0, 19)}Z`;

/**
 * The statement `value` of property `definition` as text (SR-058): a text as stored, a choice by the
 * name of its choice, a number, date or truth value as written, the items of a list joined by
 * `, `; undefined when there is none.
 */
const statementText = (definition: MetamodelProperty | undefined, value: unknown): string | undefined => {
  const one = (item: unknown): string | undefined => {
    if (typeof item !== "string" && typeof item !== "number" && typeof item !== "boolean") {
      return undefined;
    }
    const text = String(item);
    return definition?.choices?.find((c) => c.key === text)?.name ?? text;
  };
  const texts = (Array.isArray(value) ? value : [value]).flatMap((item) => one(item) ?? []);
  const text = texts.join(", ");
  return text === "" ? undefined : text;
};

/** The key of the property with origin meaning `meaning`, which the statements export needs. */
const originKey = (
  meaning: "source" | "source-identifier",
  metamodel: Parameters<typeof propertyWithMeaning>[0],
): string => {
  const found = propertyWithMeaning(metamodel, meaning);
  if (found === undefined) {
    throw meaningUnassigned(meaning, "reqif.export");
  }
  return found.key;
};

type Statement = NonNullable<ReqifMappingFile["statement"]>;

/** The `statement` of `mapping` (at `mappingPath`), which a statements export needs (see the file comment). */
const statementOf = (
  mapping: ReqifMappingFile,
  mappingPath: string,
  metamodel: Parameters<typeof propertyWithMeaning>[0],
): Statement => {
  const command = "reqif.export";
  const { statement } = mapping;
  if (statement === undefined) {
    throw new CommandError(
      "input.invalid",
      `mapping: ${mappingPath} names no statement; add statement: { property, attribute } for the attribute of the source that takes it`,
      { command, fields: ["mapping"] },
    );
  }
  // checkMapping found the property in the metamodel.
  if (metamodel.properties.find((p) => p.key === statement.property)?.kind === "relation") {
    throw new CommandError(
      "input.invalid",
      `mapping: statement.property ${statement.property} holds relations, which have no statement text; name a text or choice property`,
      { command, fields: ["mapping"] },
    );
  }
  return statement;
};

/** The elements of the source of a mapping, each with its source IDENTIFIER (see the file comment). */
interface SourceRecords {
  readonly selected: Awaited<ReturnType<typeof resolveSelection>>;
  readonly mapping: ReqifMappingFile;
  readonly records: readonly ElementRecord[];
  /** The warnings of the order (`sort.incomplete`, a stored sort by `versionDate`). */
  readonly sortProblems: readonly Problem[];
  readonly identifierKey: string;
}

/**
 * The elements of the selection whose source is that of the mapping at `mappingPath`, in the order
 * of the list (see the file comment).
 */
const sourceRecords = async (
  ctx: SelectionContext,
  layout: WorkspaceLayout,
  input: CommandInput<"reqif.export">,
  mappingPath: string,
): Promise<SourceRecords> => {
  const command = "reqif.export";
  const selected = await resolveSelection(ctx, input.selection ?? {}, command);
  const { metamodel } = selected;
  const { mapping } = await readMappingFile(layout, metamodel, ctx.workspace.root, mappingPath, command);
  const sourceKey = originKey("source", metamodel);
  const identifierKey = originKey("source-identifier", metamodel);
  const source = mapping.source.name;
  const values = await sortValuesFor(ctx.workspace, selected, undefined);
  const records = (
    await orderedSelection(ctx.workspace, selected, command, undefined, values)
  ).elements.filter((record) => record.data[sourceKey] === source);
  const without = records.filter((record) => typeof record.data[identifierKey] !== "string");
  if (without.length > 0) {
    throw new CommandError(
      "input.invalid",
      `Not exported: no ${identifierKey} on ${without.map((r) => selected.shortIds.of(r)).join(", ")} of source ${source}, so the source cannot match them; leave these elements out of the selection`,
      { command, fields: ["selection"] },
    );
  }
  const byIdentifier = new Map<string, ElementRecord>();
  for (const record of records) {
    const identifier = String(record.data[identifierKey]);
    const earlier = byIdentifier.get(identifier);
    if (earlier !== undefined) {
      throw new CommandError(
        "ref.ambiguous",
        `Not exported: ${selected.shortIds.of(earlier)} and ${selected.shortIds.of(record)} both have ${identifierKey} ${identifier} of source ${source}; leave all but one out of the selection`,
        { command, id: identifier },
      );
    }
    byIdentifier.set(identifier, record);
  }
  return { selected, mapping, records, identifierKey, sortProblems: sortProblemsOf(values) };
};

/** Refuses two `records` with one UUID (`ref.ambiguous`, SR-088): the file would name one IDENTIFIER twice. */
const refuseSharedUuids = (records: readonly ElementRecord[], command: string): void => {
  const ids = new Set<string>();
  for (const record of records) {
    if (ids.has(record.id)) {
      throw new CommandError(
        "ref.ambiguous",
        `Not exported: ${record.id} is the UUID of several selected element files (element.duplicate-id); give the copy a new UUID`,
        { command, id: record.id },
      );
    }
    ids.add(record.id);
  }
};

/** A planned statements export with the elements it exports and those of them without a statement (SR-224 AK4). */
interface PlannedStatements {
  readonly plan: StatementsPlan;
  readonly exported: readonly ElementRecord[];
  readonly without: readonly ElementRecord[];
  readonly shortIds: ShortIds;
  /** Whether a repository of the workspace is not on this machine. */
  readonly incomplete: boolean;
  readonly sortProblems: readonly Problem[];
}

/** The statements of the elements of the source of the mapping at `mappingPath` (see the file comment), planned. */
const statementsOf = async (
  ctx: SelectionContext,
  layout: WorkspaceLayout,
  input: CommandInput<"reqif.export">,
  mappingPath: string,
): Promise<PlannedStatements> => {
  const { selected, mapping, records, identifierKey, sortProblems } = await sourceRecords(
    ctx,
    layout,
    input,
    mappingPath,
  );
  const statement = statementOf(mapping, mappingPath, selected.metamodel);
  const definition = selected.metamodel.properties.find((p) => p.key === statement.property);
  const elements = records.map((record) => ({
    id: record.id,
    identifier: String(record.data[identifierKey]),
    statement: statementText(definition, record.data[statement.property]),
  }));
  const plan = planStatements({
    title: layout.name,
    time: exportTime(new Date()),
    header: randomUUID(),
    sourceToolId: `ReqSeq ${PRODUCT_VERSION}`,
    attribute: statement.attribute,
    datatype: statement.datatype ?? "string",
    elements,
  });
  return {
    plan,
    exported: records,
    without: records.filter((_, index) => elements[index]?.statement === undefined),
    shortIds: selected.shortIds,
    incomplete: selected.incomplete,
    sortProblems,
  };
};

/** The elements of a list of the output (SR-224 AK4). */
const listedElements = (shortIds: ShortIds, records: readonly ElementRecord[]): CountedElement[] =>
  records.map((record) => ({ id: record.id, shortId: shortIds.of(record), repository: record.repository }));

/** The text of `record` as read with it, with its repository; `file.changed-on-disk` when it changed since. */
const textsOf = async (
  layout: WorkspaceLayout,
  record: ElementRecord,
  command: string,
): Promise<{ repository: RepositoryLocation; text: string }[]> => {
  const found = [];
  // A selected element lies in exactly one available repository.
  for (const repository of layout.repositories.filter((r) => r.name === record.repository)) {
    const text = await readElementText(repository.folder, record.file, record.snapshot);
    if (text === undefined) {
      throw new CommandError(
        "file.changed-on-disk",
        `Not exported: ${record.file} in repository ${record.repository} changed since it was read; run the export again`,
        { command, file: record.file, repository: record.repository },
      );
    }
    found.push({ repository, text });
  }
  return found;
};

/**
 * The export in the source's model (SR-158, reqif/source-export.ts) of the elements of the source
 * of the mapping at `mappingPath`, with or without statements, written to `absolute`.
 */
const sourceModelExport = async (
  ctx: SelectionContext,
  layout: WorkspaceLayout,
  input: CommandInput<"reqif.export">,
  mappingPath: string,
  absolute: string,
): Promise<CommandOutput<"reqif.export">> => {
  const command = "reqif.export";
  const { selected, mapping, records, identifierKey, sortProblems } = await sourceRecords(
    ctx,
    layout,
    input,
    mappingPath,
  );
  const model = mapping["source-model"];
  if (model === undefined) {
    throw new CommandError(
      "input.invalid",
      `mapping: ${mappingPath} holds no source model; import a delivery of the source through this mapping first`,
      { command, fields: ["mapping"] },
    );
  }
  const omissions = await exportOmissions(
    layout,
    selected.metamodel,
    ctx.workspace.root,
    mappingPath,
    input.omitProperties,
    command,
  );
  refuseSharedUuids(records, command);
  const statement =
    input.statements === true ? statementOf(mapping, mappingPath, selected.metamodel) : undefined;
  const elements = [];
  for (const record of records) {
    // With statements the text is not written.
    const texts = statement === undefined ? await textsOf(layout, record, command) : [{ text: "" }];
    elements.push(
      ...texts.map(({ text }) => ({
        record,
        text,
        identifier: String(record.data[identifierKey]),
        shortId: selected.shortIds.of(record),
      })),
    );
  }
  const plan = planSourceExport({
    metamodel: selected.metamodel,
    mapping,
    model,
    title: layout.name,
    time: exportTime(new Date()),
    header: randomUUID(),
    sourceToolId: `ReqSeq ${PRODUCT_VERSION}`,
    elements,
    omit: omissions.keys,
    statement,
  });
  await checkOmissions(omissions, command);
  await writeOutput(layout, absolute, plan.file, [], command);
  const saved = await saveOmissions(layout, omissions);
  return {
    file: shown(ctx.workspace.root, absolute),
    elements: elements.length,
    relations: 0,
    ...(input.statements === true ? { withoutStatement: plan.withoutStatement.length } : {}),
    exportedElements: listedElements(
      selected.shortIds,
      elements.map(({ record }) => record),
    ),
    elementsWithoutStatement: listedElements(selected.shortIds, plan.withoutStatement),
    files: saved,
    incomplete: selected.incomplete,
    problems: [...plan.problems, ...sortProblems],
  };
};

/**
 * Writes `file` to `absolute` with the image `copies` before it: refused before anything is written
 * when the writer refuses the content (`reqif.invalid`), the output lies in a `.git` folder
 * (`input.invalid`, D-036) or is no file it may replace, such as an XML file that is no ReqIF file
 * (`file.faulty`, SR-207 AK1).
 */
const writeOutput = async (
  layout: WorkspaceLayout,
  absolute: string,
  file: ReqifWritable,
  copies: readonly ImageCopy[],
  command: string,
): Promise<void> => {
  const outputFolder = path.dirname(absolute);
  const name = path.basename(absolute);
  const written = writeReqif(file);
  if (written.kind === "refused") {
    throw new CommandError(
      "reqif.invalid",
      `Not exported: ${written.problems.slice(0, 5).map(problemText).join("; ")}${written.problems.length > 5 ? `; and ${String(written.problems.length - 5)} more` : ""}`,
      { command, problems: written.problems },
    );
  }
  // D-036: neither the file nor an image copy goes into a `.git` folder, also through a link (#1449).
  await refuseGitAt(outputFolder, absolute);
  for (const copy of copies) {
    await refuseGitAt(
      path.join(outputFolder, path.dirname(copy.target)),
      path.join(outputFolder, copy.target),
    );
  }
  const before = await readFileSnapshot(outputFolder, name);
  if (before.kind === "problem" && !before.missing) {
    throw new CommandError("file.faulty", `output: ${name} cannot be replaced: ${before.problem.message}`, {
      command,
      fields: ["output"],
    });
  }
  // SR-207 AK1: only a ReqIF file is replaced; checked here, before any image copy is written, and
  // again by `writeFileAtomic` right before the replace.
  const refusal = before.kind === "read" ? replaceRefusal("reqif", name, before.bytes) : undefined;
  if (refusal !== undefined) {
    throw new CommandError("file.faulty", `Not exported: ${name} ${refusal}`, {
      command,
      fields: ["output"],
    });
  }
  // SR-207 AK4 to AK6: the missing folders above the file, judged before any image copy, whose
  // folders are created below the output folder.
  const above = await foldersAbove(layout, absolute, {
    shown: name,
    outside: () =>
      new CommandError(
        "file.folder-missing",
        `Not exported: the folder of ${name} does not exist; outside the repositories of the workspace ReqSeq creates no folder`,
        { command, fields: ["output"] },
      ),
  });
  await refuseCopyTargets(outputFolder, copies, command);
  // The folders of the image copies that are not there yet, topmost first: they go on a failure too.
  const imageFolders = [
    ...new Set(
      copies.flatMap((copy) => {
        const names = path.posix.dirname(copy.target).split("/");
        return names.map((_, i) => path.join(outputFolder, ...names.slice(0, i + 1)));
      }),
    ),
  ].sort((a, b) => a.length - b.length);
  const newImageFolders: string[] = [];
  for (const folder of imageFolders) {
    if ((await fs.lstat(folder).catch(() => undefined)) === undefined) {
      newImageFolders.push(folder);
    }
  }
  const created = await createFolders(above, layout.root);
  try {
    for (const copy of copies) {
      await writeCopy(outputFolder, copy, command);
    }
    const { chunks } = written;
    await writeFileAtomic(outputFolder, name, () => chunks, before.kind === "read" ? before.snapshot : null, {
      kind: "reqif",
    });
  } catch (error) {
    // SR-207 AK7: what the export created and left empty goes again.
    await removeEmptyFolders([...created, ...newImageFolders]);
    throw error;
  }
};

export default defineCommand({
  name: "reqif.export",
  answer: (output) =>
    sentence(
      `Exported ${counted(output.elements, "element")} and ${counted(output.relations, "relation")} to ${output.file}`,
      output.withoutStatement === undefined || output.withoutStatement === 0
        ? ""
        : `${counted(output.withoutStatement, "element")} without a statement`,
      incompleteNote(output.incomplete),
      problemsNote(output.problems),
    ),
  run: async (ctx, input): Promise<CommandOutput<"reqif.export">> => {
    const command = "reqif.export";
    const given = notYet(input);
    if (given.length > 0) {
      throw new CommandError(
        "input.invalid",
        `${given.join(", ")}: not available yet in this version; export a selection without ${given.length === 1 ? "it" : "them"}`,
        { command, fields: given },
      );
    }
    const { workspace } = ctx;
    const layout = await workspace.get(workspaceLayoutState);
    const absolute = path.resolve(workspace.root, input.output);
    if (input.sourceModel === true) {
      if (input.mapping === undefined) {
        throw new CommandError(
          "input.invalid",
          "mapping: the source's model is stored in the mapping of that source; name its mapping file",
          { command, fields: ["mapping"] },
        );
      }
      return sourceModelExport(ctx, layout, input, input.mapping, absolute);
    }
    if (input.statements === true) {
      if (input.mapping === undefined) {
        throw new CommandError(
          "input.invalid",
          "mapping: statements go back to the source of a mapping; name its mapping file",
          { command, fields: ["mapping"] },
        );
      }
      const { plan, exported, without, shortIds, incomplete, sortProblems } = await statementsOf(
        ctx,
        layout,
        input,
        input.mapping,
      );
      await writeOutput(layout, absolute, plan.file, [], command);
      return {
        file: shown(workspace.root, absolute),
        elements: plan.file.specObjects.length,
        relations: 0,
        withoutStatement: plan.withoutStatement,
        exportedElements: listedElements(shortIds, exported),
        elementsWithoutStatement: listedElements(shortIds, without),
        files: [],
        incomplete,
        problems: [...sortProblems],
      };
    }
    const selected = await resolveSelection(ctx, input.selection ?? {}, command);
    const values = await sortValuesFor(workspace, selected, undefined);
    const { elements } = await orderedSelection(workspace, selected, command, undefined, values);
    const omissions = await exportOmissions(
      layout,
      selected.metamodel,
      workspace.root,
      input.mapping,
      input.omitProperties,
      command,
    );
    refuseSharedUuids(elements, command);
    const outputFolder = path.dirname(absolute);
    const name = path.basename(absolute);
    const imagesFolder = `${path.basename(name, path.extname(name))}-images`;
    const copies: ImageCopy[] = [];
    const read: ExportedElement[] = [];
    for (const record of elements) {
      for (const { repository, text } of await textsOf(layout, record, command)) {
        const images = await imageCopies(layout, repository, record, text, imagesFolder, copies);
        read.push({ record, text, images });
      }
    }
    const target = (source: ElementRecord, item: TargetItem): ElementRecord | undefined => {
      const match = resolveTarget(selected.store, source.repository, item);
      return match.kind === "found" ? match.element : undefined;
    };
    const plan = planExport({
      metamodel: selected.metamodel,
      title: layout.name,
      time: exportTime(new Date()),
      header: randomUUID(),
      sourceToolId: `ReqSeq ${PRODUCT_VERSION}`,
      elements: read,
      targetType: (source, item) => target(source, item)?.type,
      shortId: (source, item) => {
        const found = target(source, item);
        return found === undefined ? item.id : selected.shortIds.of(found);
      },
      image: ({ record, images }, url) => {
        const link = imageLink(record.file, url, () => false);
        return (link === undefined ? undefined : images.get(link.path)) ?? url;
      },
      omit: omissions.keys,
    });
    await checkOmissions(omissions, command);
    await writeOutput(layout, absolute, plan.file, copies, command);
    const saved = await saveOmissions(layout, omissions);
    return {
      file: shown(workspace.root, absolute),
      elements: read.length,
      relations: plan.relations,
      exportedElements: listedElements(
        selected.shortIds,
        read.map(({ record }) => record),
      ),
      elementsWithoutStatement: [],
      files: [...copies.map((copy) => shown(workspace.root, path.join(outputFolder, copy.target))), ...saved],
      incomplete: selected.incomplete,
      problems: [...sortProblemsOf(values)],
    };
  },
});
