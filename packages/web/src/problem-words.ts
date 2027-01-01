// The problems a person meets while writing requirements, in words of the page: what is up and what to do. ReqSeq's
// message names keys, versions and repositories, which its other users need; where it says more than these words, such
// as dates, the page keeps it in a fold (`OPENS`). Every other problem shows its message.
import type { Problem } from "@reqseq/core";
import { propLabel, statusName } from "./meaning.js";
import { CHANGED_SINCE_STATUS } from "./queues.js";
import { store } from "./store.js";
import { and } from "./writing/words.js";

export const MISSING = "element.missing-required";
export const NO_PARENT = "trace.no-parent";
export const KEYS_MISSING = "element.criterion-key-missing";
export const LINK_OUTDATED = "relation.outdated";

/** The problems that say more on click: which versions, from when. */
export const OPENS: ReadonlySet<string> = new Set([CHANGED_SINCE_STATUS, "evidence.outdated", LINK_OUTDATED]);

/** The problems a person settles by writing something in on the page of the element. */
const WRITTEN_IN: ReadonlySet<string> = new Set([MISSING, NO_PARENT, KEYS_MISSING, "relation.too-few"]);
export const isWrittenIn = ({ code }: Pick<Problem, "code">): boolean => WRITTEN_IN.has(code);

/**
 * Whether `p` is the usual state and no warning: a repository is at another commit than the baseline as soon as work
 * goes on. The check before a baseline leaves it out, and the changes since one say in a note what is compared.
 */
export const isUsual = ({ code }: Pick<Problem, "code">): boolean =>
  code === "baseline.repository-commit-differs";

/** How many acceptance criteria have no key, as `problems` report it. */
export function keysMissing(problems: readonly Problem[]): string {
  const count = problems.reduce((n, p) => n + (p.count ?? 1), 0);
  return count === 1 ? "1 criterion has no key yet" : `${String(count)} criteria have no key yet`;
}

const changedSince = (status: string | undefined): string =>
  `Changed since ${status === undefined ? "its status was set" : `it was set to ${statusName(store.mm, status)}`}. Read it, then set the status again if the change is right.`;

/**
 * What `problems`, all of `code` and about one element, say together; undefined for a kind whose message a page shows
 * as it is. `status` is the status of that element, where the page knows it.
 */
export function plainWords(code: string, problems: readonly Problem[], status?: string): string | undefined {
  switch (code) {
    case MISSING: {
      const names = problems.flatMap(({ key }) => (key === undefined ? [] : [propLabel(store.mm, key)]));
      return names.length === problems.length ? `Not filled in yet: ${and(names)}.` : undefined;
    }
    case NO_PARENT:
      return "It derives from nothing yet.";
    case KEYS_MISSING:
      return `${keysMissing(problems)}. A test names a criterion by its key.`;
    case CHANGED_SINCE_STATUS:
      return changedSince(status);
    case "evidence.outdated":
      return "Changed since it was last checked. Run its tests again or record a new check.";
    case LINK_OUTDATED:
      return "It links to an element that changed afterwards. Check that it still fits.";
    default:
      return undefined;
  }
}
