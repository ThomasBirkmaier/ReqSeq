// Confirming hints (SR-027, D-042): "Wenn ein Mensch einen Hinweis auf eine geänderte Fassung
// bestätigt, muss das Tool die neue Fassung in die betroffene Datei schreiben." `hint.confirm`
// takes hint IDs (`hint-id.ts`, SR-025) and writes the current version of each target into the
// relation item or inline reference the ID names (AK1, SR-102 AK1), and nothing else but the
// current titles of the same-repository relation targets of the written file (decision on spec
// question ThomasBirkmaier/ReqSeq-archive#307: `writeElementFiles` refreshes them on every write, `withCurrentTitles`).
//
// - Which hints: an ID is confirmed when the open outdated relations and references of its source
//   (`outdatedOfShown`, by the rules of the check, SR-025) have its canonical form (`hintIdOf` of
//   the parsed ID, so parameter order and percent-encoding do not matter). The source is the record
//   of the element store with the repository, file and UUID the ID names. Items of one list that
//   share the ID (the same target written twice by hand) are confirmed together.
// - What is written: a relation item gets the text of its `version` scalar replaced, in its own
//   quoting (`set-scalar` of `files/edit.ts`), and its `title` set to the target's current title
//   when the target is in the same repository (`withCurrentTitles`, decision on ThomasBirkmaier/ReqSeq-archive#307); other keys,
//   comments and layout stay. This works for relation kinds and for relation-valued properties
//   (validity, packages; ADR-0004), as a list or a single target. An inline reference gets only the value of its first `version=`
//   parameter replaced; label and other parameters stay.
// - Several hints (AK2), each as if confirmed on its own: a write can change the version of its
//   source (ADR-0005: the text counts), so a hint of the same call whose target is such a source
//   gets the version the target has after this call, not the one before. That is its current
//   version: a confirmation changes only `version` values of relation items, the `version=`
//   parameters of inline references and the titles of relation targets, and none of them is part
//   of the n2 version of its source (ADR-0005 "Normal form 2": relation targets count by `id` only,
//   `version=` parameters are removed), so one plan with the current versions settles chains and
//   rings of references alike (#166, #1328). One write per file. Every check comes before the first write
//   (`assertElementWritable`, `readUnchanged`); `writeElementFiles` writes, restores on a failure and
//   records the writes in the element store.
// - IDs that confirm nothing are problems, not a failure of the call, so the other IDs still count:
//   `hint.not-confirmable` (error) for an ID of no confirmable hint (only version hints can be
//   confirmed, D-042; every other hint, for example an unknown property, has no hint ID and goes
//   away when its cause is fixed; spec question ThomasBirkmaier/ReqSeq-archive#299), and for the IDs of a file the writer cannot
//   change in place (a version held by a YAML alias or anchor, or in the block text of a criterion
//   that is a single mapping instead of a list item): that file is not written, the others are;
//   `hint.not-found` (warning, exit code 0) for an ID of that form that no open hint has (confirmed
//   already, the target changed again, the relation or the file is gone).
// - `kind` takes only the codes this command knows (its input schema): the confirmable ones, the
//   since-baseline ones and that of an element changed since its status was set (SR-175 AK4); any other is
//   `input.invalid`, as no hint of it can be confirmed.
// - The hint of an element changed since its status was set (SR-175 AK7) has no hint ID and is refused with its
//   reason as `hint.not-confirmable`: for `kind` naming its code (with `ref`, `target` or `all`), for an ID
//   starting with it, and for `ref` without `kind` naming an element that has it (computed for that element
//   alone). Unlike the since-baseline hints, the other hints of the same selection are confirmed as usual, also
//   with `all`, whose `expected` then counts only the confirmable hints (the status hints have no hint ID and are
//   never selected).
// - A core requirement changed or new since a variant's baseline (SR-103 AK5) has no hint ID and is
//   refused with the reason, only a new baseline of the variant settles it (D-042), as
//   `hint.not-confirmable`: for `kind` naming its code, for an ID starting with it, and for `ref`
//   without `kind` naming a variant with such open hints (computed for that variant alone). The
//   warning of an empty selection is then left out, as it would contradict the refusal. `target`
//   is not checked for them: it would compute every variant.
// - All hints of one element (ThomasBirkmaier/ReqSeq-archive#310): `ref` selects the open hints its file stores, `target` those
//   on relations, inline references and criterion validity entries that point at it (its sources
//   from the incoming index and the criterion entry index, SR-261 AK5, so no walk over the store,
//   N-036), both together those of `ref` that point at `target`; `kind`
//   narrows the selection to some codes. These are the hints `hint.list` gives with a hint ID for
//   that element, found as an ID is (`outdatedOfShown`). The selected IDs join `hintIds`: one set,
//   each ID once, confirmed together as AK2 asks ("mehrere ausgewählte Hinweise"); `confirmed`
//   names the given IDs first, then the selected ones. A selection that finds no open hint to
//   confirm is a `hint.not-found` warning, and so is an empty `hintIds` alone. No `hintIds`, `ref`
//   or `target`, or `kind` without `ref` or `target`, is `input.invalid`: a call never confirms
//   every hint of the workspace by accident. (This rule is not in the input schema: an `anyOf` at
//   the root of a tool input schema is refused by some MCP clients.)
// - All hints of some codes (#644): `all` selects the findings of `outdatedRelationsState` (the state
//   hint.list reads, so its current versions are built once, N-036) with a code of `kind` and a hint
//   ID, after a person reviewed them with hint.list. It needs `kind` and `expected` and goes with
//   neither `ref` nor `target`; a since-baseline code in its `kind` is refused with its reason before the count
//   and nothing is written (SR-103 AK5). `expected` (any
//   selection) is the number of hints the call confirms, as hint.list counts them;
//   another number refuses the call before anything is written, so hints that came with a pull
//   after the review are never confirmed unseen (D-042).
//   A selected ID that a given ID names in another spelling is listed once, as given.
// - Only element files are written: never Git (D-036), never a status (SR-087 AK2), nothing is
//   deleted (D-045). The command is refused while the workspace is read-only (ADR-0002 rule 5).
import { isDeepStrictEqual } from "node:util";
import { Scalar, isScalar } from "yaml";
import type { CommandName, Problem } from "../catalog.js";
import { CommandError, commandErrorOrThrow } from "../catalog.js";
import type { FrontmatterEdit, ParsedFile, ScalarValue } from "../files/index.js";
import { criterionText, isCriterionMapping } from "../model/criterion-items.js";
import { editElementFile } from "../files/index.js";
import { metamodelState } from "../metamodel/index.js";
import type { ElementRecord } from "../model/index.js";
import {
  CHANGED_SINCE_STATUS_CODE,
  assertElementWritable,
  criterionEntryIndexOf,
  criterionEntrySourcesOf,
  currentVersionsOf,
  elementStoreState,
  incomingFor,
  incomingTo,
  resolveRef,
  shortIdState,
  writtenElement,
} from "../model/index.js";
import { currentVersions } from "../model/current-versions.js";
import { inlineReferences } from "../model/references.js";
import { oneValueNote } from "../runtime/input-errors.js";
import type { ElementFileWrite, UnchangedElement } from "../model/write.js";
import { readUnchanged, writeElementFiles } from "../model/write.js";
import type { Workspace } from "../runtime/workspace.js";
import { workspaceLayoutState } from "../workspace/index.js";
import type { HintTarget } from "./hint-id.js";
import { statusHintOf } from "./changed-since-status.js";
import { hintIdOf, parseHintId } from "./hint-id.js";
import type { Candidate, ShownContext } from "./outdated.js";
import { outdatedOfShown, outdatedRelationsState } from "./outdated.js";
import { SINCE_BASELINE_CODES, sinceBaselineProblems } from "./since-baseline.js";
import { commandTitle } from "../runtime/command-titles.js";

const COMMAND: CommandName = "hint.confirm";

/** The input `hint.confirm` takes (see the file comment). */
export interface ConfirmInput {
  readonly hintIds?: readonly string[];
  readonly ref?: string;
  readonly target?: string;
  readonly kind?: readonly string[];
  readonly all?: boolean;
  readonly expected?: number;
}

/** What `hint.confirm` did. */
export interface ConfirmedHints {
  /** The IDs confirmed, each once: those of `hintIds` in the order given, then those `ref` and `target` selected. */
  readonly confirmed: string[];
  /** The written files, relative to the workspace root, `/` as separator. */
  readonly files: string[];
  /** One problem per ID that confirmed nothing. */
  readonly problems: Problem[];
}

/** One parsed ID and the open hints of its source that have it (at least one). */
interface Found {
  /** The IDs as given that name it. */
  readonly ids: string[];
  readonly target: HintTarget;
  readonly candidates: readonly Candidate[];
  /** The first of them (a link has only one). */
  readonly first: Candidate;
}

/** One source to write: the file as read and the hints confirmed in it. */
interface Source {
  readonly unchanged: UnchangedElement;
  readonly found: Found[];
}

const NOT_CONFIRMABLE = `only a hint on a changed version (relation.outdated or variant.core-changed, with its hintId in ${commandTitle("hint.list")}) is confirmed, by writing the current version; other hints go away when what they report is changed`;

/**
 * The note on the value as given (`oneValueNote`) right after the refused value, before the reason, so a
 * long reason does not hide it (#2427): `; <note>; `, or `: ` without one.
 */
const noteFirst = (note: string): string => (note === "" ? ": " : `${note}; `);

const notConfirmable = (
  id: string,
  reason = `${id} is no ID of a hint that can be confirmed${noteFirst(oneValueNote(id))}${NOT_CONFIRMABLE}`,
): Problem => ({
  code: "hint.not-confirmable",
  severity: "error",
  message: reason,
  hintId: id,
});

/** The refusal of a since-baseline code (SR-103 AK5), given as `kind` or as the start of an ID. */
const sinceBaselineRefusal = (given: string, code: string, note = ""): Problem => ({
  code: "hint.not-confirmable",
  severity: "error",
  message: `${given} is not confirmed${noteFirst(note)}a ${code} hint is settled only by a new baseline of its variant (${commandTitle("baseline.create")} with the view of the variant), not by confirming it`,
});

/** Why the hint of SR-175 AK4 is not confirmed. */
const STATUS_ENDS = `an ${CHANGED_SINCE_STATUS_CODE} hint ends only when a person sets the status of the element again (${commandTitle("element.setStatus")}), the element is superseded, or its content is changed back to its status version, not by confirming it`;

/** The refusal of the hint of an element changed since its status was set (SR-175 AK7, D-042). */
const statusRefusal = (given: string, note = ""): Problem => ({
  code: "hint.not-confirmable",
  severity: "error",
  message: `${given} is not confirmed${noteFirst(note)}${STATUS_ENDS}`,
});

/** The refusal of `kind` for each since-baseline code it names; with `all` nothing is written then (SR-103 AK5). */
const sinceBaselineKindRefusals = (kind: readonly string[] = []): Problem[] =>
  [...new Set(kind)]
    .filter((code) => SINCE_BASELINE_CODES.has(code))
    .map((code) => sinceBaselineRefusal(`kind ${code}`, code));

/**
 * The refusals of `kind`: each since-baseline code, and the code of SR-175 AK4, whose refusal leaves the other
 * hints of the selection to be confirmed as usual (SR-175 AK7, SR-027 AK2).
 */
const kindRefusals = (kind: readonly string[] = []): Problem[] => [
  ...sinceBaselineKindRefusals(kind),
  ...(kind.includes(CHANGED_SINCE_STATUS_CODE) ? [statusRefusal(`kind ${CHANGED_SINCE_STATUS_CODE}`)] : []),
];

/** The refusal of the hint of SR-175 AK4 at the element `ref` names, when `kind` is not given and it has one. */
const refusalAtElement = async (context: ShownContext, input: ConfirmInput): Promise<Problem[]> => {
  if (input.ref === undefined || input.kind !== undefined) {
    return [];
  }
  const record = resolveRef(context.store, context.shortIds, input.ref);
  const entry = (await currentVersionsOf(context.workspace, [record])).get(record);
  const hint = statusHintOf(record, entry, context.metamodel, context.shortIds);
  return hint === undefined
    ? []
    : [{ ...statusRefusal(`The open hint at ${context.shortIds.of(record)}`), elementId: record.id }];
};

/** The refusal of the since-baseline hints at the variant `ref` names, when `kind` is not given (see the file comment). */
const refusalAtVariant = async (context: ShownContext, input: ConfirmInput): Promise<Problem[]> => {
  if (input.ref === undefined || input.kind !== undefined) {
    return [];
  }
  const record = resolveRef(context.store, context.shortIds, input.ref);
  const hints = await sinceBaselineProblems(context, [record]);
  const codes = [...new Set(hints.map((h) => h.code))].join(", ");
  return hints.length === 0
    ? []
    : [
        {
          code: "hint.not-confirmable",
          severity: "error",
          message: `${String(hints.length)} open hints at ${context.shortIds.of(record)} (${codes}) are not confirmed: they are settled only by a new baseline of the variant (${commandTitle("baseline.create")} with the view of the variant), not by confirming them`,
          elementId: record.id,
        },
      ];
};

/** The problems before any ID is looked at: the since-baseline refusals, else the warning of an empty selection. */
const firstProblems = async (
  context: ShownContext,
  input: ConfirmInput,
  selection: Problem[],
): Promise<Problem[]> => {
  const refused = [
    ...kindRefusals(input.kind),
    ...(await refusalAtVariant(context, input)),
    ...(await refusalAtElement(context, input)),
  ];
  return refused.length > 0 ? refused : selection;
};

/** The refusal of `id`, which has no hint ID form: of a since-baseline code or of SR-175 AK4 when it starts with one. */
const refusalOf = (id: string): Problem => {
  const startsWith = (c: string): boolean => id === c || id.startsWith(`${c}/`);
  const code = [...SINCE_BASELINE_CODES].find(startsWith);
  if (code !== undefined) {
    return { ...sinceBaselineRefusal(id, code, oneValueNote(id)), hintId: id };
  }
  return startsWith(CHANGED_SINCE_STATUS_CODE)
    ? { ...statusRefusal(id, oneValueNote(id)), hintId: id }
    : notConfirmable(id);
};

const notFound = (id: string, target: HintTarget): Problem => ({
  code: "hint.not-found",
  severity: "warning",
  message: `No open hint has the ID ${id}, so nothing was written for it: it is confirmed already, or the relation, its target or the file changed since; ${commandTitle("hint.list")} gives the open hints`,
  repository: target.sourceRepository,
  file: target.file,
  elementId: target.source,
  targetId: target.target,
  hintId: id,
});

/**
 * The frontmatter edits of the relation items and criterion validity entries (SR-261 AK5) of
 * `found`: the `version` of each item or entry, nothing else.
 */
const itemEdits = (found: readonly Found[]): FrontmatterEdit[] =>
  found.flatMap(({ candidates }) =>
    candidates.flatMap((candidate): FrontmatterEdit[] => {
      const value = candidate.finding.current;
      if (candidate.paths !== undefined) {
        return candidate.paths.map(([key, ...rest]) => ({
          kind: "set-scalar",
          key,
          path: [...rest, "version"],
          value,
        }));
      }
      const { path } = candidate;
      if (path === undefined) {
        return [];
      }
      const [key, index] = path;
      const at = index === undefined ? ["version"] : [index, "version"];
      return [{ kind: "set-scalar", key, path: at, value }];
    }),
  );

/** The destination with the value of its first `version=` parameter replaced by `version`. */
const withVersion = (destination: string, version: string): string => {
  const query = destination.indexOf("?") + 1;
  const params = destination.slice(query).split("&");
  const at = params.findIndex((p) => p.startsWith("version="));
  return `${destination.slice(0, query)}${params.toSpliced(at, 1, `version=${version}`).join("&")}`;
};

/**
 * The version each reference of `found` in the text (`property` undefined) or in the property
 * `property` (SR-127) is to get, by its place: target, repository, stored version and `n`.
 */
const versionsToWrite = (found: readonly Found[], property: string | undefined): Map<string, string> => {
  const current = new Map<string, string>();
  for (const { target, first } of found) {
    if (target.kind === "reference" && target.property === property) {
      const place = JSON.stringify([target.target, target.repository ?? null, target.version]);
      current.set(`${place}#${String(target.occurrence)}`, first.finding.current);
    }
  }
  return current;
};

/**
 * `text` with the version of the references named in `current` replaced: the `n`-th link with the
 * target, repository and stored version the ID names, counted as `outdated.ts` counts. `seen` holds
 * the counts so far, so the values of one property are counted as one text.
 */
const confirmedReferences = (
  text: string,
  current: ReadonlyMap<string, string>,
  seen: Map<string, number>,
): string => {
  const parts: string[] = [];
  let last = 0;
  for (const reference of inlineReferences(text)) {
    const place = JSON.stringify([reference.id, reference.repository ?? null, reference.version ?? null]);
    const occurrence = (seen.get(place) ?? 0) + 1;
    seen.set(place, occurrence);
    const version = current.get(`${place}#${String(occurrence)}`);
    if (version !== undefined) {
      parts.push(text.slice(last, reference.start), withVersion(reference.destination, version));
      last = reference.end;
    }
  }
  parts.push(text.slice(last));
  return parts.join("");
};

/**
 * The body with the versions of the inline references of `found` replaced; undefined when `found`
 * names no reference of the text.
 */
const confirmedText = (body: string, found: readonly Found[]): string | undefined => {
  const current = versionsToWrite(found, undefined);
  return current.size === 0 ? undefined : confirmedReferences(body, current, new Map());
};

/** The text of the scalar at `path` of the frontmatter as written in the file, with its quotes. */
const sourceOf = (file: ParsedFile, path: readonly (string | number)[]): string | undefined => {
  const node: unknown = file.document.getIn(path, true);
  if (!isScalar(node)) {
    return undefined;
  }
  // A scalar of a parsed document has its range.
  const [start, end] = node.range as [number, number, number];
  return file.frontmatter.slice(start, end);
};

/** Whether `a` and `b` hold the same inline references (what they link to, and how). */
const sameLinks = (a: string, b: string): boolean => {
  const destinations = (text: string): string[] => inlineReferences(text).map((r) => r.destination);
  return isDeepStrictEqual(destinations(a), destinations(b));
};

/** Whether the value at `path` of the frontmatter is a block scalar (`|`, `>`), which `set-scalar` does not edit. */
const isBlockScalar = (file: ParsedFile, path: readonly (string | number)[]): boolean => {
  const node: unknown = file.document.getIn(path, true);
  return isScalar(node) && (node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED);
};

/** A block scalar of `fallback`: the value, or the text of the criterion, at `index` of `key` gets `text`. */
interface BlockValue {
  readonly key: string;
  /** The position in the list; undefined for one value. */
  readonly index: number | undefined;
  /** Whether it is the text of a criterion mapping (SR-204). */
  readonly keyed: boolean;
  readonly text: string;
}

/** The edits for the references in properties marked `markdown` (SR-127): most as `set-scalar`, the rest as `fallback`. */
interface PropertyEdits {
  readonly scalar: FrontmatterEdit[];
  readonly fallback: BlockValue[];
}

/**
 * The edits of the block scalars of `fallback` on `written`, the file after the other edits: an item
 * is rebuilt from that file, so the versions just written into it (the entries of a criterion's
 * validity, SR-261 AK5) stay. A mapping that is no list item, written so by hand, is refused: the
 * writer could only rewrite it in another form, and a confirmation changes nothing else (SR-027 AK1).
 */
const blockEdits = (written: ParsedFile, fallback: readonly BlockValue[]): FrontmatterEdit[] =>
  fallback.map(({ key, index, keyed, text }): FrontmatterEdit => {
    if (index === undefined) {
      if (keyed) {
        throw new CommandError(
          "file.faulty",
          `Not written: ${key} is a single mapping with a block text (| or >); write the value as a list`,
          { key },
        );
      }
      return { kind: "set", key, value: text };
    }
    const item = ((written.data as Readonly<Record<string, unknown>>)[key] as readonly unknown[])[index];
    return {
      kind: "replace-item",
      key,
      index,
      value: keyed ? { ...(item as Record<string, ScalarValue>), text } : text,
    };
  });

/**
 * The edits for the references of `found` in properties marked `markdown` (SR-127): per value that
 * holds one, the value with the new versions. A value is written by `set-scalar`, which rewrites
 * only that scalar in its own quoting (SR-027 AK1). A block scalar (`|`, `>`) cannot be, so its
 * value is a `fallback` edit: the item replaced (a list) or the key set (one value), as one line,
 * built from the file after the other edits (`blockEdits`).
 * The two kinds are applied one after the other, as `set-scalar` allows no other edit of its key.
 */
const propertyEdits = (file: ParsedFile, found: readonly Found[]): PropertyEdits => {
  const keys = new Set(
    found.flatMap(({ target }) =>
      target.kind === "reference" && target.property !== undefined ? [target.property] : [],
    ),
  );
  const data = file.data as Readonly<Record<string, unknown>>;
  const scalar: FrontmatterEdit[] = [];
  const fallback: BlockValue[] = [];
  for (const key of keys) {
    const current = versionsToWrite(found, key);
    const value = data[key];
    const list = Array.isArray(value);
    const seen = new Map<string, number>();
    const items = (list ? value : [value]) as unknown[];
    items.forEach((item, index) => {
      const counted = new Map(seen);
      const keyed = isCriterionMapping(item);
      const old = criterionText(item);
      const text = typeof old === "string" ? confirmedReferences(old, current, seen) : old;
      if (text === old) {
        return;
      }
      // The text of a criterion with its key is the scalar at `text` in its mapping (SR-204).
      const path = [...(list ? [key, index] : [key]), ...(keyed ? ["text"] : [])];
      const place = [...(list ? [index] : []), ...(keyed ? ["text"] : [])];
      if (isBlockScalar(file, path)) {
        fallback.push({ key, index: list ? index : undefined, keyed, text: text as string });
        return;
      }
      // The scalar as written, with the versions replaced in it: its quoting stays, whatever it is.
      const written = sourceOf(file, path);
      const source = written === undefined ? undefined : confirmedReferences(written, current, counted);
      const same = source !== undefined && sameLinks(source, text as string);
      scalar.push({
        kind: "set-scalar",
        key,
        path: place,
        value: text as string,
        ...(same ? { source } : {}),
      });
    });
  }
  return { scalar, fallback };
};

/** The new bytes of `source`: the current version of each target of its hints written. */
const planned = (source: Source): Uint8Array => {
  const { unchanged, found } = source;
  const { file } = unchanged.current;
  const body = confirmedText(file.body, found);
  const { scalar, fallback } = propertyEdits(file, found);
  const { bytes } = editElementFile(file, {
    edits: [...itemEdits(found), ...scalar],
    ...(body === undefined ? {} : { body }),
  });
  if (fallback.length === 0) {
    return bytes;
  }
  // The block scalars, now that the other scalars of their keys are written.
  const { file: written } = writtenElement(unchanged.repository.name, bytes, file.snapshot);
  return editElementFile(written, { edits: blockEdits(written, fallback) }).bytes;
};

/** A source planned: its new bytes. */
interface Planned {
  readonly source: Source;
  readonly bytes: Uint8Array;
}

/** A source the writer cannot change in place, with its error. */
interface Failed {
  readonly source: Source;
  readonly error: CommandError;
}

/**
 * The bytes of every source (see the file comment), each planned once with the current versions of
 * the targets of its hints. A source the writer cannot change in place is left out, with the error
 * (`CommandError`) of the writer: that does not depend on the versions written.
 */
const plan = (
  sources: ReadonlyMap<ElementRecord, Source>,
): { bytes: Map<ElementRecord, Planned>; failed: Map<ElementRecord, Failed> } => {
  const failed = new Map<ElementRecord, Failed>();
  const bytes = new Map<ElementRecord, Planned>();
  for (const [record, source] of sources) {
    try {
      bytes.set(record, { source, bytes: planned(source) });
    } catch (error) {
      failed.set(record, { source, error: commandErrorOrThrow(error) });
    }
  }
  return { bytes, failed };
};

/** `input.invalid` for an input that selects no hint: no IDs, no `ref`, no `target`, or `kind` alone. */
const invalidInput = (message: string, fields: string[]): CommandError =>
  new CommandError("input.invalid", message, { command: COMMAND, fields });

const assertSelects = (input: ConfirmInput): void => {
  const byElement = input.ref !== undefined || input.target !== undefined;
  if (input.all === true) {
    if (byElement) {
      throw invalidInput("all selects the hints of the whole workspace: give it without ref and target", [
        "all",
      ]);
    }
    if (input.kind === undefined) {
      throw invalidInput(
        `all needs kind: the codes of the hints a person reviewed (the kind filter of ${commandTitle("hint.list")})`,
        ["kind"],
      );
    }
    if (input.expected === undefined) {
      throw invalidInput(
        `all needs expected: the total of ${commandTitle("hint.list")} with the confirmable codes of kind, as reviewed`,
        ["expected"],
      );
    }
    return;
  }
  if (!byElement && input.hintIds === undefined) {
    throw invalidInput(
      `Give hintIds, ref or target: which hints to confirm (${commandTitle("hint.list")} gives the open ones)`,
      ["hintIds", "ref", "target"],
    );
  }
  if (!byElement && input.kind !== undefined) {
    throw invalidInput("kind narrows the hints of ref, target or all: give one of them", ["kind"]);
  }
};

/** The number of hints to confirm, as hint.list counts them, against `expected`: refused, nothing written, when they differ. */
const assertExpected = (input: ConfirmInput, count: number): void => {
  if (input.expected !== undefined && input.expected !== count) {
    const uncounted =
      input.kind?.includes(CHANGED_SINCE_STATUS_CODE) === true
        ? `; the ${CHANGED_SINCE_STATUS_CODE} hints are not counted, since they cannot be confirmed (${STATUS_ENDS})`
        : "";
    throw new CommandError(
      "input.invalid",
      `expected: the call now confirms ${String(count)} hints, not ${String(input.expected)}${uncounted}; nothing was written. List them again with ${commandTitle("hint.list")}`,
      { command: COMMAND, fields: ["expected"], expected: input.expected, count, reason: "count-changed" },
    );
  }
};

/**
 * The elements whose files store relations, inline references or criterion validity entries to
 * `target`, each once, in index order.
 */
const sourcesOf = (context: ShownContext, target: ElementRecord): ElementRecord[] => {
  const index = incomingFor(context.workspace, context.store, context.metamodel);
  return [
    ...new Set([
      ...incomingTo(index, target.repository, target.id).map((link) => link.source),
      // The criterion validities that name it (SR-261 AK5), which the incoming index does not hold.
      ...criterionEntrySourcesOf(criterionEntryIndexOf(context.store, context.metamodel), [target.id]),
    ]),
  ];
};

/**
 * The IDs of the open hints `ref` and `target` select, narrowed by `kind` (see the file comment);
 * `all` takes them from the whole workspace; undefined when the input selects by none of the three. A ref that names no element, or several, fails as
 * everywhere (`ref.unknown`, `ref.ambiguous`).
 */
const selectedIds = async (
  context: ShownContext,
  input: ConfirmInput,
  openOf: (record: ElementRecord) => Promise<Candidate[]>,
): Promise<string[] | undefined> => {
  const { store, shortIds } = context;
  if (input.all === true) {
    const kinds = new Set(input.kind);
    // As hint.list: an image the watcher did not report is looked at first.
    await currentVersions(context.workspace);
    return (await context.workspace.get(outdatedRelationsState))
      .filter((finding) => kinds.has(finding.problem.code))
      .map((finding) => finding.hintId);
  }
  const source = input.ref === undefined ? undefined : resolveRef(store, shortIds, input.ref);
  const target = input.target === undefined ? undefined : resolveRef(store, shortIds, input.target);
  const sources =
    source !== undefined ? [source] : target !== undefined ? sourcesOf(context, target) : undefined;
  if (sources === undefined) {
    return undefined;
  }
  const kinds = input.kind === undefined ? undefined : new Set(input.kind);
  const ids: string[] = [];
  for (const record of sources) {
    for (const { finding } of await openOf(record)) {
      if (
        (target === undefined || finding.target === target) &&
        (kinds === undefined || kinds.has(finding.problem.code))
      ) {
        ids.push(finding.hintId);
      }
    }
  }
  return ids;
};

/** The warning for a selection by `ref` or `target` that finds no open hint to confirm, or for no hint ID at all. */
const nothingSelected = (input: ConfirmInput): Problem => {
  const about = [
    input.ref === undefined ? undefined : `about ${input.ref}`,
    input.target === undefined ? undefined : `pointing at ${input.target}`,
    input.kind === undefined ? undefined : `of kind ${input.kind.join(", ")}`,
    input.all === true ? "in the workspace" : undefined,
  ].filter((part) => part !== undefined);
  return {
    code: "hint.not-found",
    severity: "warning",
    message:
      about.length === 0
        ? `No hint ID is given, so nothing was written; ${commandTitle("hint.list")} gives the open hints`
        : `No open hint ${about.join(" ")} can be confirmed, so nothing was written for it; ${commandTitle("hint.list")} gives the open hints`,
  };
};

/** The canonical form of a hint ID (`hintIdOf`), or the ID itself when it has no hint ID form. */
const canonicalOf = (id: string): string => {
  const target = parseHintId(id);
  return target === undefined ? id : hintIdOf(target);
};

/**
 * The IDs to confirm: `hintIds` as given, then the selected ones (canonical) that no given ID names in
 * any spelling, so no hint is listed twice in `confirmed`; the warning of an empty selection, or of
 * an empty `hintIds` without a selection.
 */
const idsToConfirm = async (
  context: ShownContext,
  input: ConfirmInput,
  openOf: (record: ElementRecord) => Promise<Candidate[]>,
): Promise<{ readonly ids: string[]; readonly hints: number; readonly problems: Problem[] }> => {
  const given = [...new Set(input.hintIds)];
  const selected = await selectedIds(context, input, openOf);
  const named = new Set(given.map(canonicalOf));
  const empty = selected === undefined ? given.length === 0 : selected.length === 0;
  const added = (selected ?? []).filter((id) => !named.has(id));
  return {
    ids: [...given, ...new Set(added)],
    // As hint.list counts: a relation written twice is two hints with one ID.
    hints: given.length + added.length,
    problems: empty ? [nothingSelected(input)] : [],
  };
};

/** `hint.confirm`: confirms the hints `hintIds` names and those `ref` and `target` select (see the file comment). */
export const confirmHints = async (workspace: Workspace, input: ConfirmInput): Promise<ConfirmedHints> => {
  assertSelects(input);
  // A since-baseline code in kind with all is refused with its reason (SR-103 AK5) before the count,
  // which it never matches, and nothing of the workspace is written.
  const refusedKinds = input.all === true ? sinceBaselineKindRefusals(input.kind) : [];
  return refusedKinds.length > 0
    ? { confirmed: [], files: [], problems: refusedKinds }
    : confirmSelected(workspace, input);
};

/** `confirmHints` after the checks of the input alone. */
const confirmSelected = async (workspace: Workspace, input: ConfirmInput): Promise<ConfirmedHints> => {
  const [layout, metamodel, store, shortIds] = await Promise.all([
    workspace.get(workspaceLayoutState),
    workspace.get(metamodelState),
    workspace.get(elementStoreState),
    workspace.get(shortIdState),
  ]);
  const context: ShownContext = { workspace, layout, metamodel, store, shortIds };
  // The confirmable IDs by their source record, in the order of their first ID; by canonical ID.
  const bySource = new Map<ElementRecord, Map<string, Found>>();
  // The open outdated relations and references of each source, computed once.
  const open = new Map<ElementRecord, Promise<Candidate[]>>();
  const openOf = (record: ElementRecord): Promise<Candidate[]> => {
    const known = open.get(record) ?? outdatedOfShown(context, record);
    open.set(record, known);
    return known;
  };
  const selection = await idsToConfirm(context, input, openOf);
  const { ids } = selection;
  assertExpected(input, selection.hints);
  const problems = await firstProblems(context, input, selection.problems);
  for (const id of ids) {
    const target = parseHintId(id);
    if (target === undefined) {
      problems.push(refusalOf(id));
      continue;
    }
    const canonical = hintIdOf(target);
    const record = (store.byId.get(target.source) ?? []).find(
      (r) => r.repository === target.sourceRepository && r.file === target.file,
    );
    const candidates =
      record === undefined ? [] : (await openOf(record)).filter((c) => c.finding.hintId === canonical);
    const [first] = candidates;
    if (record === undefined || first === undefined) {
      problems.push(notFound(id, target));
      continue;
    }
    const found = bySource.get(record) ?? new Map<string, Found>();
    bySource.set(record, found);
    // Another spelling of an ID given before names the same items: they are written once.
    found.set(canonical, { ids: [...(found.get(canonical)?.ids ?? []), id], target, candidates, first });
  }
  // Every check before the first write.
  const sources = new Map<ElementRecord, Source>();
  for (const [record, found] of bySource) {
    assertElementWritable(metamodel, record);
    sources.set(record, {
      unchanged: await readUnchanged(workspace, layout, record),
      found: [...found.values()],
    });
  }
  const { bytes, failed } = plan(sources);
  const writes: ElementFileWrite[] = [];
  const confirmedIds = new Set<string>();
  for (const { source, bytes: planned } of bytes.values()) {
    writes.push({ ...source.unchanged, bytes: planned });
    for (const { ids } of source.found) {
      ids.forEach((id) => confirmedIds.add(id));
    }
  }
  for (const [record, { source, error }] of failed) {
    for (const id of source.found.flatMap((f) => f.ids)) {
      problems.push(
        notConfirmable(
          id,
          `${id} is not confirmed: ${record.file} cannot be changed in place (${error.message}); correct the file by hand`,
        ),
      );
    }
  }
  const written = await writeElementFiles(workspace, layout, writes, { titles: { metamodel, store } });
  return {
    confirmed: ids.filter((id) => confirmedIds.has(id)),
    files: written.map((w) => w.file),
    problems,
  };
};
