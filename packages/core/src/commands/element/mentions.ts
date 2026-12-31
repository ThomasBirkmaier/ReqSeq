// element.mentions (SR-272): the places where a text names an element without a reference to it, in the text
// and the Markdown properties of an element, or in given texts (AK6). What counts as a mention is in
// query/mentions.ts, the names in query/mention-names.ts and the reading of Markdown in query/mention-text.ts.
//
// - Without the meaning synonyms or identifier the other names are found and nothing is reported (AK8,
//   SR-013 AK3).
// - The element is read from its file as it is now, as element.get reads it, also with given texts, so an
//   element that cannot be read is refused either way (AK6).
// - The limits of the given texts do not hold for the texts of an element.
// - The Markdown parser comes with it, so the command is imported on its first call (`lazyCommand`, #178).
import type { CommandInput, CommandOutput } from "../../catalog.js";
import { CommandError, defineCommand } from "../../catalog.js";
import { elementText } from "../../files/index.js";
import { findType, keyDefinition, markdownKeysOf } from "../../metamodel/index.js";
import { criterionText } from "../../model/criterion-items.js";
import { identifierField, readNamedElement, titleKeyOf } from "../../model/index.js";
import type { MentionNames } from "../../query/mention-names.js";
import { mentionNamesState } from "../../query/mention-names.js";
import type { NamedElement } from "../../query/mentions.js";
import { mentionsIn } from "../../query/mentions.js";
import type { WorkspaceLayout } from "../../workspace/index.js";
import { workspaceLayoutState } from "../../workspace/index.js";
import type { Workspace } from "../../runtime/workspace.js";
import { counted, incompleteNote, sentence } from "../answer.js";

type Output = Omit<CommandOutput<"element.mentions">, "answer">;
type Input = CommandInput<"element.mentions">;
type Place =
  | { readonly field: "text" }
  | {
      readonly field: "properties";
      readonly property: string;
      readonly propertyName: string;
      readonly entry?: number;
    }
  | { readonly field: "texts"; readonly number: number };

/** A text to check and where it stands. */
interface Checked {
  readonly place: Place;
  readonly text: string;
}

/** The most bytes in UTF-8 of all given texts together (AK6). */
const MAX_BYTES = 262_144;

const invalid = (reason: string, details: Record<string, unknown>): CommandError =>
  new CommandError("input.invalid", `Invalid input for element.mentions: ${reason}`, {
    command: "element.mentions",
    ...details,
  });

/** Refuses what the schema cannot: neither an element nor texts, a copy of no element, and too many bytes. */
const check = ({ ref, texts, repository, file }: Input): void => {
  if (ref === undefined && texts === undefined) {
    throw invalid("give ref, the element whose texts are checked, or texts", { reason: "nothing-to-check" });
  }
  if (ref === undefined && (repository !== undefined || file !== undefined)) {
    throw invalid("repository and file pick a copy of the element ref names, so they need ref", {
      reason: "copy-without-ref",
    });
  }
  const size = (texts ?? []).reduce((sum, text) => sum + Buffer.byteLength(text, "utf8"), 0);
  if (size > MAX_BYTES) {
    throw invalid(
      `texts have ${String(size)} bytes in UTF-8 together, more than the limit of ${String(MAX_BYTES)}`,
      { reason: "texts-too-large", size, limit: MAX_BYTES },
    );
  }
};

/** The text and the Markdown properties of the element `ref` names, in the order of SR-174 AK3, and its UUID. */
const ownTexts = async (
  workspace: Workspace,
  layout: WorkspaceLayout,
  names: MentionNames,
  ref: string,
  { repository, file: path }: Input,
): Promise<{ readonly id: string; readonly checked: readonly Checked[] }> => {
  const { metamodel, store, shortIds } = names;
  const copy = { repository, file: path };
  const { record, file } = await readNamedElement({ workspace, layout, store, shortIds }, ref, copy);
  const markdown = markdownKeysOf(metamodel);
  const ofType = findType(metamodel, record.type)?.properties ?? [];
  const keys = [...new Set([...ofType, ...Object.keys(record.data)])].filter((key) => markdown.has(key));
  const properties = keys.flatMap((property) => {
    const propertyName = String(keyDefinition(metamodel, property)?.definition.name);
    const value = record.data[property];
    const entries = Array.isArray(value)
      ? value.map((item: unknown, i) => ({ text: criterionText(item), entry: { entry: i + 1 } }))
      : [{ text: value, entry: {} }];
    return entries.flatMap(({ text, entry }): Checked[] =>
      typeof text === "string"
        ? [{ text, place: { field: "properties", property, propertyName, ...entry } }]
        : [],
    );
  });
  return {
    id: record.id,
    checked: [{ text: elementText(file.body), place: { field: "text" } }, ...properties],
  };
};

/** An element of a mention as the output gives it. */
const describe = (names: MentionNames, { record, foundBy }: NamedElement) => {
  const titleKey = titleKeyOf(names.metamodel);
  const title = titleKey === undefined ? undefined : record.data[titleKey];
  return {
    id: record.id,
    repository: record.repository,
    shortId: names.shortIds.of(record),
    ...identifierField(names.shortIds, record),
    type: record.type,
    title: typeof title === "string" ? title : "",
    foundBy: [...foundBy],
  };
};

export default defineCommand({
  name: "element.mentions",
  answer: (output) =>
    sentence(
      `Found ${counted(output.mentions.length, "mention")} without a reference`,
      incompleteNote(output.incomplete),
    ),
  run: async (ctx, input): Promise<Output> => {
    check(input);
    const { workspace } = ctx;
    const [layout, names] = await Promise.all([
      workspace.get(workspaceLayoutState),
      workspace.get(mentionNamesState),
    ]);
    const own =
      input.ref === undefined
        ? { id: undefined, checked: [] }
        : await ownTexts(workspace, layout, names, input.ref, input);
    const checked =
      input.texts === undefined
        ? own.checked
        : input.texts.map((text, i): Checked => ({ text, place: { field: "texts", number: i + 1 } }));
    const found = await mentionsIn(names, checked, own.id, ctx.signal);
    return {
      mentions: found.map(({ from, mention: { start, end, words, elements } }) => ({
        ...from.place,
        start,
        end,
        words,
        elements: elements.map((element) => describe(names, element)),
      })),
      incomplete: layout.repositories.some((r) => !r.available),
    };
  },
});
