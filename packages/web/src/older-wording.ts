// What an element said when it was linked or got its status, set against what it says now. ReqSeq keeps the version of
// that time and no text; a baseline that holds the element in exactly this version has the text, so its comparison
// (`baseline.compare`) shows the difference. Without such a baseline only the date of the change is known.
import type { Problem } from "@reqseq/core";
import type { OutputOf } from "./api.js";
import { call } from "./api.js";
import { PAGE, allPages } from "./pages.js";
import { store } from "./store.js";

type Baseline = OutputOf<"baseline.list">["baselines"][number];
export type Difference = OutputOf<"baseline.compare">["difference"];

/** What is known of the change that a problem reports. */
export interface Change {
  /** When the element changed; missing for a change that is not committed or that Git cannot tell. */
  readonly date?: string;
  /** What is different, and the baseline that has the wording from before. */
  readonly older?: { readonly baseline: string; readonly difference: Difference };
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

/** The newest baseline with the wording from before, and how it differs from the one of now. */
async function olderOf(p: Problem): Promise<Change["older"]> {
  if (p.storedVersion === undefined) {
    return undefined;
  }
  const { id, repository } = changed(p);
  const wanted = entryKey(id, repository, p.storedVersion);
  const { baselines } = await call("baseline.list");
  for (const baseline of [...baselines].sort((a, b) => b.date.localeCompare(a.date))) {
    if ((await versionsIn(baseline)).has(wanted)) {
      const { difference } = await call("baseline.compare", { baseline: baseline.name, ref: id });
      return { baseline: baseline.name, difference };
    }
  }
  return undefined;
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

/** Reads the change that `p` reports; what ReqSeq refuses, such as a commit that is not here, is left out. */
export function readChange(p: Problem): Promise<Change> {
  const key = changeKey(p);
  const read =
    running.get(key) ??
    Promise.all([olderOf(p).catch(() => undefined), dateOf(p).catch(() => undefined)])
      .then(([older, date]): Change => {
        const change = {
          ...(older === undefined ? {} : { older }),
          ...(date === undefined ? {} : { date }),
        };
        known.set(key, change);
        return change;
      })
      .finally(() => running.delete(key));
  running.set(key, read);
  return read;
}

/** How long a page waits for the change that it shows open; what takes longer is read when a person asks for it. */
const WAIT_MS = 400;

/**
 * Reads the changes that the lines of a page report: `first`, which stands open, before the page is drawn where that
 * takes no time worth noticing, and the others in `later` after it, so that they are there when a person opens them.
 */
export async function prepareChanges(first: Problem | undefined, later: readonly Problem[]): Promise<void> {
  if (store.byId.size > PAGE) {
    return;
  }
  const reading =
    first === undefined || knownChange(first) !== undefined ? Promise.resolve() : readChange(first);
  void reading.then(() => Promise.all(later.filter((p) => knownChange(p) === undefined).map(readChange)));
  await Promise.race([
    reading,
    new Promise((resolve) => {
      setTimeout(resolve, WAIT_MS);
    }),
  ]);
}
