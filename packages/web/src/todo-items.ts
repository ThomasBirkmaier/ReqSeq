// What there is to do for an element, from the problems ReqSeq reports about it: one entry for each thing a person
// settles, in the order in which settling one does not undo another. An error comes first and then what is to be written
// in, since both change the element; a linked element that changed can lead to a change too; a status holds for the text
// as it is then, and a check for what was approved. What an entry says is here, how it shows is in `areas/todo.ts`.
import type { Problem } from "@reqseq/core";
import type { ProblemGroupDisplay } from "@reqseq/core/displays";
import { elementProblemGroups } from "@reqseq/core/displays";
import { isNote, readable } from "./areas/problems.js";
import type { Metamodel } from "./meaning.js";
import { isReq, kindName, propLabel, relKind, statusName, typeName } from "./meaning.js";
import { KEYS_MISSING, LINK_OUTDATED, MISSING, NO_PARENT, keysMissing } from "./problem-words.js";
import { CHANGED_SINCE_STATUS } from "./queues.js";
import { el, store } from "./store.js";
import { and } from "./writing/words.js";

export const EVIDENCE_OUTDATED = "evidence.outdated";
const CORE_CHANGED = "variant.core-changed";
const MISSING_TARGET = "relation.missing-target";

/** One thing to do: the problems of one kind, or the changed links to one element. */
export interface Item {
  /** Names the entry among those of its element, also after the page is drawn again. */
  readonly key: string;
  readonly code: string;
  readonly severity: Problem["severity"];
  readonly title: string;
  readonly problems: readonly [Problem, ...Problem[]];
}

/** Whether `code` says that an element changed after something linked to it. */
const isLink = (code: string): boolean => code === LINK_OUTDATED || code === CORE_CHANGED;

const step = ({ code, severity }: ProblemGroupDisplay): number =>
  severity === "error"
    ? 0
    : severity === "info"
      ? 5
      : isLink(code)
        ? 2
        : code === CHANGED_SINCE_STATUS
          ? 3
          : code === EVIDENCE_OUTDATED
            ? 4
            : 1;

/** The problems of `group` apart by the element they point to. */
function byTarget(problems: readonly Problem[]): ReadonlyMap<string, readonly Problem[]> {
  const by = new Map<string, Problem[]>();
  for (const p of problems) {
    const target = `${p.targetRepository ?? ""}/${p.targetId ?? ""}`;
    by.set(target, [...(by.get(target) ?? []), p]);
  }
  return by;
}

const itemOf = (
  { code, severity, title }: ProblemGroupDisplay,
  problems: readonly Problem[],
  key = code,
): Item[] => {
  const [first, ...rest] = problems;
  return first === undefined ? [] : [{ key, code, severity, title, problems: [first, ...rest] }];
};

/** What there is to do for the element with `problems`; what asks for nothing is left out (`isNote`). */
export const itemsOf = (problems: readonly Problem[] = []): readonly Item[] =>
  elementProblemGroups(problems.filter((p) => !isNote(p)))
    .map((group) => ({ group, at: step(group) }))
    .sort((a, b) => a.at - b.at)
    .flatMap(({ group }) =>
      isLink(group.code)
        ? [...byTarget(group.problems)].flatMap(([target, own]) =>
            itemOf(group, own, `${group.code} ${target}`),
          )
        : itemOf(group, group.problems),
    );

/** Whether `item` is a link to review. */
export const isLinkItem = ({ code }: Item): boolean => isLink(code);

/** The name of a type inside a sentence: "system requirement", but "API requirement". */
export const typeWord = (mm: Metamodel, type: string | undefined): string =>
  type === undefined ? "element" : typeName(mm, type).replace(/\p{Lu}(?=\p{Ll})/gu, (c) => c.toLowerCase());

/** An element in the words of a sentence about it: "This requirement", "This need". */
export const thisOne = (mm: Metamodel, type: string | undefined): string =>
  `This ${isReq(mm, type) ? "requirement" : typeWord(mm, type)}`;

/** How an element links to the one that `problem` points to. */
const linkWords = (mm: Metamodel, { code, key, place }: Problem): string =>
  code === CORE_CHANGED
    ? "replaces it"
    : place?.in === "text" || key === undefined
      ? "mentions it"
      : relKind(mm, key)?.meaning === "derivation"
        ? "derives from it"
        : `links to it as “${kindName(mm, key)}”`;

/** Whether the status called `name` is given by approving, as in the standard metamodel. */
export const isApproval = (name: string): boolean => name.toLowerCase() === "approved";

/** Whether the message of ReqSeq holds more than the words for it: which criteria, or the ID of what is missing. */
export const hasMore = ({ code }: Item): boolean => code === EVIDENCE_OUTDATED || code === MISSING_TARGET;

/** What is up, and below it why that matters or what to do; `what` is missing for an entry that says both itself. */
export interface Words {
  readonly title: string;
  readonly what?: string;
}

const quotedTarget = (p: Problem): string | undefined =>
  p.targetTitle === undefined ? undefined : `“${p.targetTitle}”`;

function missingTarget(mm: Metamodel, p: Problem): Words {
  const isText = p.place?.in === "text" || p.key === undefined;
  const links = isText
    ? "It mentions"
    : relKind(mm, p.key)?.meaning === "derivation"
      ? "It derives from"
      : `“${kindName(mm, p.key)}” leads to`;
  const target = quotedTarget(p);
  return {
    title:
      target === undefined
        ? `${links} an element that is not there any more`
        : `${links} ${target}, which is not there any more`,
    what: isText
      ? "Link another element there, or remove the link."
      : "Choose another element, or remove the relation.",
  };
}

/** What the entry `item` of an element of `type` with `status` says; a link is named by the page (`areas/todo.ts`). */
export function wordsOf(item: Item, type: string | undefined, status: string | undefined): Words {
  const { mm } = store;
  const { code, problems, title } = item;
  const [first] = problems;
  if (isLink(code)) {
    return {
      title: `The ${typeWord(mm, el(first.targetId)?.type)} has changed`,
      what: `${thisOne(mm, type)} ${and([...new Set(problems.map((p) => linkWords(mm, p)))])}.`,
    };
  }
  switch (code) {
    case MISSING: {
      const names = problems.flatMap(({ key }) => (key === undefined ? [] : [propLabel(mm, key)]));
      if (names.length !== problems.length) {
        break;
      }
      return {
        title: `Not filled in yet: ${and(names)}`,
        what: `${thisOne(mm, type)} needs ${names.length === 1 ? "it" : "them"} to be complete.`,
      };
    }
    case NO_PARENT:
      return { title: "It derives from nothing yet", what: "Add a relation to what it comes from." };
    case KEYS_MISSING:
      return {
        title: keysMissing(problems),
        what: "A test names a criterion by its key. Edit, then choose Give keys.",
      };
    case MISSING_TARGET:
      if (problems.length === 1) {
        return missingTarget(mm, first);
      }
      break;
    case CHANGED_SINCE_STATUS: {
      const name = statusName(mm, status);
      return isApproval(name)
        ? {
            title: "It has changed since it was approved",
            what: "Read it. If it is right as it is now, approve it again.",
          }
        : {
            title: `It has changed since it was set to ${name}`,
            what: `Read it. If it is right as it is now, set it to ${name} again.`,
          };
    }
    case EVIDENCE_OUTDATED:
      return {
        title: "It has changed since it was last checked",
        what: isReq(mm, type)
          ? "Run its tests again, or record a check by hand."
          : "Check it again and record the result.",
      };
    default:
  }
  return { title: problems.length === 1 ? readable(first) : title };
}
