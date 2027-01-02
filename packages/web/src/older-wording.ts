// What an element said when it was linked or got its status, set against what it says now. ReqSeq keeps the version of
// that time and no text; a baseline that holds the element in exactly this version has the text, so its comparison
// (`baseline.compare`) shows the difference. Without such a baseline only the date of the change is known.
import type { Problem } from "@reqseq/core";
import type { OutputOf } from "./api.js";
import { call } from "./api.js";
import { PAGE, allPages } from "./pages.js";

type Baseline = OutputOf<"baseline.list">["baselines"][number];
export type Difference = OutputOf<"baseline.compare">["difference"];

/** What is known of the change that a problem reports. */
export interface Change {
  /** When the element changed; missing for a change that is not committed or that Git cannot tell. */
  readonly date?: string;
  /** What is different, and the baseline that has the wording from before. */
  readonly older?: { readonly baseline: string; readonly difference: Difference };
  /** Whether something could not be read, so that older wording can be there all the same. */
  readonly hasFailed: boolean;
}

/** The versions of the elements in each baseline, which never change. */
const held = new Map<string, Promise<ReadonlySet<string>>>();
/** The changes that were read, by the element that changed and its two versions. */
const known = new Map<string, Change>();
const running = new Map<string, Promise<Change>>();

/** The element that changed: the target of a link, else the one the problem is about. */
const changed = ({ targetId, targetRepository, elementId, repository }: Problem) =>
  targetId === undefined
    ? { id: elementId ?? "", repository: repository ?? "" }
    : { id: targetId, repository: targetRepository ?? repository ?? "" };

const entryKey = (id: string, repository: string, version: string): string =>
  `${repository}/${id}/${version}`;

const changeKey = (p: Problem): string => {
  const { id, repository } = changed(p);
  return `${entryKey(id, repository, p.storedVersion ?? "")}/${p.currentVersion ?? ""}`;
};

function versionsIn({ repository, file, name, date }: Baseline): Promise<ReadonlySet<string>> {
  const key = `${repository}/${file}/${date}`;
  let versions = held.get(key);
  if (versions === undefined) {
    versions = allPages(
      (offset) => call("baseline.get", { baseline: name, limit: PAGE, offset }),
      (page) => page.elements.length,
    ).then(
      (pages) =>
        new Set(
          pages
            .flatMap((page) => page.elements)
            .flatMap((e) => (e.version === undefined ? [] : [entryKey(e.id, e.repository ?? "", e.version)])),
        ),
    );
    held.set(key, versions);
    versions.catch(() => held.delete(key));
  }
  return versions;
}

/**
 * The newest baseline with the wording from before, and how it differs from the one of now. A baseline that ReqSeq
 * refuses, such as one of two with the same name, hides none of the others.
 */
async function olderOf(p: Problem): Promise<Pick<Change, "older" | "hasFailed">> {
  let hasFailed = false;
  if (p.storedVersion === undefined) {
    return { hasFailed };
  }
  const { id, repository } = changed(p);
  const wanted = entryKey(id, repository, p.storedVersion);
  const { baselines } = await call("baseline.list");
  for (const baseline of [...baselines].sort((a, b) => b.date.localeCompare(a.date))) {
    try {
      if ((await versionsIn(baseline)).has(wanted)) {
        const { difference } = await call("baseline.compare", { baseline: baseline.name, ref: id });
        return { older: { baseline: baseline.name, difference }, hasFailed };
      }
    } catch {
      hasFailed = true;
    }
  }
  return { hasFailed };
}

/** When the element changed, as `hint.list` gives it for the element `p` is about; `element.get` leaves the date out. */
async function dateOf(p: Problem): Promise<string | undefined> {
  if (p.currentDate !== undefined || p.elementId === undefined) {
    return p.currentDate ?? undefined;
  }
  const { hints } = await call("hint.list", { ref: p.elementId, kind: [p.code], limit: PAGE, offset: 0 });
  return hints.find((x) => changeKey(x) === changeKey(p))?.currentDate ?? undefined;
}

/** The change that `p` reports, if it was read already. */
export const knownChange = (p: Problem): Change | undefined => known.get(changeKey(p));

/** Whether reading the change of `p` can tell more: it was not read, or not all of it, or it was not committed then. */
export const isToRead = (p: Problem): boolean => {
  const change = knownChange(p);
  return change === undefined || change.hasFailed || change.date === undefined;
};

/** Reads the change that `p` reports; what ReqSeq refuses, such as a commit that is not here, is left out. */
export function readChange(p: Problem): Promise<Change> {
  const key = changeKey(p);
  const read =
    running.get(key) ??
    Promise.all([
      olderOf(p).catch((): Awaited<ReturnType<typeof olderOf>> => ({ hasFailed: true })),
      dateOf(p).catch(() => undefined),
    ])
      .then(([older, date]): Change => {
        const change = { ...older, ...(date === undefined ? {} : { date }) };
        known.set(key, change);
        return change;
      })
      .finally(() => running.delete(key));
  running.set(key, read);
  return read;
}
