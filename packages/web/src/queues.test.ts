import { describe, expect, it, vi } from "vitest";

/** The answers of the commands the queues read, each held until the test lets it go. */
const pending: { command: string; resolve: (value: unknown) => void; reject: (error: unknown) => void }[] =
  [];
vi.mock("./api.js", () => ({
  call: (command: string) =>
    new Promise((resolve, reject) => {
      pending.push({ command, resolve, reject });
    }),
  ReqSeqError: class extends Error {
    readonly code: string;
    readonly details: unknown;

    constructor(_status: number, body: { code: string; message: string; details?: unknown }) {
      super(body.message);
      this.code = body.code;
      this.details = body.details;
    }
  },
}));

const { ReqSeqError } = await import("./api.js");
const { queueData, queueOf } = await import("./queues.js");
const { store } = await import("./store.js");

/** Lets the first `count` held answers go, with `degreeTotal` as the verification degree's total. */
const answer = (count: number, degreeTotal: number, coverage?: unknown, hints: unknown[] = []): void => {
  for (const { command, resolve, reject } of pending.splice(0, count)) {
    if (command === "evidence.coverage" && coverage instanceof Error) {
      reject(coverage);
      continue;
    }
    resolve(
      command === "evidence.degree"
        ? {
            degree: {
              total: degreeTotal,
              counts: { open: 0, verified: 0, indirect: 0, failed: 0, outdated: 0 },
            },
          }
        : command === "hint.list"
          ? { hints, total: hints.length }
          : { levels: [] },
    );
  }
};

const refusal = (meaning: string): Error =>
  new ReqSeqError(
    422,
    {
      code: "metamodel.meaning-unassigned",
      message: `No relation kind of the metamodel has the meaning ${meaning}.`,
      details: { meaning, list: "relations", command: "evidence.coverage" },
    },
    "evidence.coverage",
  );

describe("queueData", () => {
  it("does not hand a read of an older load of the store to a newer one", async () => {
    store.epoch = 1;
    const older = queueData();
    const calls = pending.length;
    store.epoch = 2;
    const newer = queueData();
    expect(pending).toHaveLength(2 * calls);
    answer(calls, 1);
    answer(calls, 2);
    expect((await older).epoch).toBe(1);
    const read = await newer;
    expect(read.epoch).toBe(2);
    expect(read.degree.degree.total).toBe(2);
    expect(await queueData()).toBe(read);
  });

  it("keeps ReqSeq's message when it refuses the coverage for want of a derivation, and shows it on the queue", async () => {
    store.epoch = 3;
    const read = queueData();
    answer(pending.length, 0, refusal("derivation"));
    const data = await read;
    expect(data.coverage).toBeUndefined();
    expect(data.coverageRefused).toBe("No relation kind of the metamodel has the meaning derivation.");
    expect(queueOf("needs-without")?.empty?.()).toBe(data.coverageRefused);
    expect(
      queueOf("needs-without")
        ?.groups()
        .flatMap((g) => g.rows),
    ).toEqual([]);
  });

  it("fails on any other refusal of the coverage", async () => {
    store.epoch = 4;
    const read = queueData();
    answer(pending.length, 0, refusal("requirement"));
    await expect(read).rejects.toThrow("meaning requirement");
  });

  it("lists the elements changed since their status was set with their status and the date of the status version", async () => {
    store.epoch = 5;
    store.mm = {
      ...store.mm,
      statuses: [{ key: "accepted", name: "Accepted" }],
    };
    store.byId = new Map([
      ["a", { id: "a", shortId: "SR-aaaaaa", type: "sr", status: "accepted", title: "A" }],
      ["b", { id: "b", shortId: "SR-bbbbbb", type: "sr", status: "accepted", title: "B" }],
    ] as never);
    const hint = (elementId: string, storedDate: string | null): unknown => ({
      code: "element.changed-since-status",
      severity: "warning",
      message: "",
      elementId,
      storedDate,
    });
    const read = queueData();
    answer(pending.length, 0, undefined, [hint("a", "2026-11-12T12:00:00Z"), hint("b", null)]);
    await read;
    expect(
      queueOf("changed-since-status")
        ?.groups()
        .flatMap((g) => g.rows)
        .map((r) => [r.id, r.meta]),
    ).toEqual([
      ["a", "Accepted, status version from 12 Nov 2026"],
      ["b", "Accepted"],
    ]);
  });
});
