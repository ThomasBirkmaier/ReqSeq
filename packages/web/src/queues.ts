// The work queues: each shows exactly what one ReqSeq command returns, grouped for reading. The data of all of
// them is read once per load of the store (`queueData`); an area adds a queue with `addQueue`.
import type { EvidenceCoverageOutput, EvidenceDegreeOutput, Problem } from "@reqseq/core";
import { ReqSeqError, call } from "./api.js";
import type { Child } from "./dom.js";
import {
  cap,
  hasMeaning,
  isInitial,
  isInvalid,
  isNeed,
  isReq,
  initialStatus,
  needWords,
  relKind,
  settledStatuses,
  settledWords,
  statusName,
  typeName,
  typePlural,
} from "./meaning.js";
import type { ElementPart } from "./store.js";
import { allPages, PAGE } from "./pages.js";
import { dateText } from "./dates.js";
import { el, hasVariants, listAll, store, verificationOf, viewSelection } from "./store.js";

/** A row of a queue: the element and what the queue says about it. */
export interface QueueRow {
  readonly id: string;
  /** Title and IDs where the store has no such element (a hint names it). */
  readonly fallback?: Pick<ElementPart, "identifier" | "shortId" | "title">;
  readonly meta?: Child;
  /** What ReqSeq reports about the element in this queue; its page shows the messages above the element. */
  readonly problems?: readonly Problem[];
  /** The same in words, where the queue comes from no hint or problem. */
  readonly note?: string;
}

export interface QueueGroup {
  readonly title: string | null;
  readonly rows: readonly QueueRow[];
}

export interface Queue {
  readonly key: string;
  readonly title: () => string;
  /** The name in the rail, where it differs from the title. */
  readonly short?: () => string;
  readonly sub: () => string;
  /** Its rows show that something is broken. */
  readonly warn?: boolean;
  /** How many rows the overview shows of it. */
  readonly head?: number;
  /** What its page says when it has no rows, where it differs from "Nothing here right now.". */
  readonly empty?: () => string | undefined;
  /**
   * What takes an element out of the queue, which its page offers first: a status (the default), evidence, the form
   * of the element, or marking its links as reviewed.
   */
  readonly settledBy?: "status" | "evidence" | "edit" | "links";
  readonly groups: () => readonly QueueGroup[];
}

/** What the queues read, once per load of the store. */
export interface QueueData {
  readonly epoch: number;
  readonly degree: EvidenceDegreeOutput;
  readonly hints: readonly Problem[];
  /** Left out where ReqSeq refuses the coverage: no relation kind has the meaning derivation (#2667). */
  readonly coverage: EvidenceCoverageOutput | undefined;
  /** ReqSeq's message when it refuses the coverage for that reason (SR-013 AK3). */
  readonly coverageRefused?: string;
  readonly settledOpen: readonly string[];
}

let data: QueueData | undefined;
/** The read that runs, with the load of the store it reads for. */
let loading: { readonly epoch: number; readonly data: Promise<QueueData> } | undefined;

/** ReqSeq refuses the coverage because no relation kind has the meaning derivation (SR-013 AK3). */
const derivationMissing = (error: unknown): error is ReqSeqError =>
  error instanceof ReqSeqError &&
  error.code === "metamodel.meaning-unassigned" &&
  typeof error.details === "object" &&
  error.details !== null &&
  (error.details as { meaning?: unknown }).meaning === "derivation";

/** The data of the queues for the store as it is loaded now. */
export async function queueData(): Promise<QueueData> {
  if (data?.epoch === store.epoch) {
    return data;
  }
  const epoch = store.epoch;
  // A read for an older load of the store is not reused: it reads what the store no longer shows.
  if (loading?.epoch !== epoch) {
    const selection = viewSelection();
    const settled = settledStatuses(store.mm);
    const variant = hasVariants() && store.view !== "core" ? { variant: store.view } : {};
    const read = Promise.all([
      call("evidence.degree", { selection }),
      allPages(
        (offset) => call("hint.list", { limit: PAGE, offset, ...variant }),
        (page) => page.hints.length,
      ),
      call("evidence.coverage", { selection }).then(
        (coverage) => ({ coverage }),
        (error: unknown) => {
          if (derivationMissing(error)) {
            return { coverage: undefined, coverageRefused: error.message };
          }
          throw error;
        },
      ),
      settled.length === 0
        ? Promise.resolve([])
        : listAll({
            fields: ["title"],
            selection: {
              ...selection,
              where: {
                all: [
                  { status: settled },
                  { verification: ["failed", "open"], ...(hasVariants() ? { variant: store.view } : {}) },
                ],
              },
            },
          }),
    ]).then(([degree, hints, coverage, open]) => ({
      epoch,
      degree,
      hints: hints.flatMap((page) => page.hints),
      ...coverage,
      settledOpen: open.flatMap((page) => page.partial ?? []).map((e) => e.id),
    }));
    loading = { epoch, data: read };
    void read
      .catch(() => undefined)
      .finally(() => {
        if (loading?.data === read) {
          loading = undefined;
        }
      });
  }
  const read = await loading.data;
  // Only the read of the newest load becomes the queues' data.
  if (read.epoch === store.epoch) {
    data = read;
  }
  return read;
}

/** Whether the rows of the queues can be asked for: their data was read, maybe for an earlier load. */
export const isRead = (): boolean => data !== undefined;

const current = (): QueueData => {
  if (data === undefined) {
    throw new Error("The queues are read before their data");
  }
  return data;
};

/** One row per element with a hint of `code`, in ReqSeq's order. */
const hintRows = (code: string, meta: (hints: readonly Problem[]) => Child): QueueRow[] => {
  const by = new Map<string, Problem[]>();
  for (const hint of current().hints) {
    if (hint.code === code && hint.elementId !== undefined) {
      by.set(hint.elementId, [...(by.get(hint.elementId) ?? []), hint]);
    }
  }
  return [...by].map(([id, hints]) => {
    const first = hints[0];
    return {
      id,
      ...(first?.elementShortId === undefined
        ? {}
        : {
            fallback: {
              shortId: first.elementShortId,
              ...(first.elementIdentifier === undefined ? {} : { identifier: first.elementIdentifier }),
              ...(first.elementTitle === undefined ? {} : { title: first.elementTitle }),
            },
          }),
      meta: meta(hints),
      problems: hints,
    };
  });
};

const single = (rows: readonly QueueRow[]): readonly QueueGroup[] => [{ title: null, rows }];

const isFailed = (id: string): boolean => verificationOf(id)?.status === "failed";

const criteriaMeta = (id: string): string => {
  const v = verificationOf(id);
  return [
    isFailed(id) ? "Failed" : "",
    v?.total === undefined ? "" : `${String(v.verified)} of ${String(v.total)} criteria verified`,
  ]
    .filter((part) => part !== "")
    .join(", ");
};

const queues = new Map<string, Queue>();

export function addQueue(queue: Queue): void {
  queues.set(queue.key, queue);
}

export const queueOf = (key: string): Queue | undefined => queues.get(key);
/** The queues in the order of the overview. */
export const allQueues = (): readonly Queue[] => [...queues.values()];
export const rowsOf = (queue: Queue): readonly QueueRow[] => queue.groups().flatMap((g) => g.rows);

/** The code of the hint of an element whose content changed since its status was set (SR-175 AK4). */
export const CHANGED_SINCE_STATUS = "element.changed-since-status";

addQueue({
  key: "changed-since-status",
  title: () => "Changed since its status was set",
  sub: () =>
    "Each of these changed after its status was set. Read it and set the status again if the change is right.",
  warn: true,
  head: 5,
  // Which elements are listed is ReqSeq's rule (the hint), not the page's. The date is that of the status version:
  // when the content that got the status was committed, not when the status was set; left out without one.
  groups: () =>
    single(
      hintRows(CHANGED_SINCE_STATUS, (hints) => {
        const status = statusName(store.mm, el(hints[0]?.elementId ?? "")?.status);
        const date = hints[0]?.storedDate;
        return cap(
          [status, typeof date === "string" ? `status version from ${dateText(date)}` : ""]
            .filter((part) => part !== "")
            .join(", "),
        );
      }),
    ),
});

addQueue({
  key: "evidence-outdated",
  title: () => "Evidence outdated",
  sub: () => "Each of these changed after it was last checked. Run its tests again or record a new check.",
  warn: true,
  head: 5,
  settledBy: "evidence",
  groups: () => single(hintRows("evidence.outdated", () => "Checked in an older version")),
});

addQueue({
  key: "approved-no-evidence",
  title: () => `${settledWords(store.mm)}, not fully verified`,
  // In the rail a long list of status names would wrap; "Not fully verified" says the same there.
  short: () =>
    settledStatuses(store.mm).length > 1
      ? "Not fully verified"
      : `${settledWords(store.mm)}, not fully verified`,
  sub: () =>
    `${settledWords(store.mm)} elements with at least one criterion without passed evidence for the current version.`,
  settledBy: "evidence",
  // What only has outdated evidence is in "Evidence outdated". A failed check is the worst, so it comes first.
  groups: () =>
    single(
      current()
        .settledOpen.filter((id) => store.verification.get(id)?.verification !== undefined)
        .sort((a, b) => Number(isFailed(b)) - Number(isFailed(a)))
        .map((id) => {
          const meta = criteriaMeta(id);
          return meta === "" ? { id } : { id, meta, note: `${meta}.` };
        }),
    ),
});

addQueue({
  key: "missing-relation",
  title: () => "Missing a required relation",
  sub: () =>
    "These have fewer relations of a kind than the metamodel requires. Edit the element to add them.",
  warn: true,
  settledBy: "edit",
  groups: () =>
    single(
      hintRows("relation.too-few", (hints) =>
        hints
          .map(
            (hint) =>
              `${relKind(store.mm, hint.key ?? "")?.name ?? hint.key ?? ""} ${typeName(store.mm, hint.targetType).toLowerCase()}: ${String(hint.count ?? 0)} of at least ${String(hint.limit ?? 0)}`,
          )
          .join("; "),
      ),
    ),
});

addQueue({
  key: "links",
  title: () => "Links to review",
  sub: () =>
    "Relations and references whose target changed after they were made. Check that the element still fits, then mark them as reviewed.",
  settledBy: "links",
  groups: () =>
    single(
      hintRows("relation.outdated", (hints) =>
        hints
          .map(
            (hint) =>
              `${hint.targetIdentifier ?? hint.targetTitle ?? hint.targetShortId ?? ""} changed since it was linked`,
          )
          .join(", "),
      ),
    ),
});

addQueue({
  key: "needs-without",
  title: () => `${cap(needWords(store.mm))} not yet covered`,
  sub: () => `${cap(needWords(store.mm))} that nothing derives from yet.`,
  empty: () => current().coverageRefused,
  groups: () =>
    single(
      (current().coverage?.levels ?? [])
        .filter((level) => isNeed(store.mm, level.type))
        .flatMap((level) => level.elements.withoutChildren)
        .filter((id) => !isInvalid(store.mm, el(id)?.status))
        .map((id) => ({ id, meta: "Nothing derives from it yet", note: "Nothing derives from it yet." })),
    ),
});

/** Requirement types first, then needs, then the rest, with variants and packages last. */
const typeRank = (type: string | undefined): number =>
  isReq(store.mm, type)
    ? 0
    : isNeed(store.mm, type)
      ? 1
      : hasMeaning(store.mm, type, "variant") || hasMeaning(store.mm, type, "package")
        ? 3
        : 2;

const toDecide = () =>
  [...store.byId.values()].filter(
    (e) => isInitial(store.mm, e.status) && !hasMeaning(store.mm, e.type, "package"),
  );

addQueue({
  key: "drafts",
  // Elements in the status new elements get (the metamodel marks it initial), without the packages: a package holds
  // elements and says nothing to decide; its page and its list still show and set its status.
  title: () => {
    const name = statusName(store.mm, initialStatus(store.mm));
    return `${name === "Draft" ? "Drafts" : name} to decide`;
  },
  sub: () => {
    const count = toDecide().length;
    return `${String(count)} still ${statusName(store.mm, initialStatus(store.mm))}. Read one, then decide or leave it.`;
  },
  empty: () => "Nothing left to decide.",
  head: 5,
  groups: () => {
    const by = new Map<string, QueueRow[]>();
    for (const e of toDecide()) {
      const type = e.type ?? "";
      by.set(type, [...(by.get(type) ?? []), { id: e.id }]);
    }
    return [...by]
      .sort((a, b) => typeRank(a[0]) - typeRank(b[0]))
      .map(([type, rows]) => ({ title: typePlural(store.mm, type), rows }));
  },
});

/** How many elements `queue` lists. */
export const countOf = (queue: Queue): number => rowsOf(queue).length;

/** The phrase of the verification degree, as ReqSeq counts it. */
export const degreeOf = (): EvidenceDegreeOutput["degree"] => current().degree.degree;
