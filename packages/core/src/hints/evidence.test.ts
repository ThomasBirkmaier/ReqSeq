// Outdated evidence (SR-025 AK4) at core level (decision on ThomasBirkmaier/ReqSeq-archive#127, option 1): stage 4 reads the
// evidence records (SR-028, ThomasBirkmaier/ReqSeq-archive#40); here they are given through `evidenceRecordsState`, and
// `workspace.check` reports the evidence of an element whose newest record is for an older version.
// The CLI test follows with the records in stage 4.
import { createFixtureWorkspace, withoutMissingPinOf, withoutVerificationGaps } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import { forms } from "../model/version-forms.test-helper.js";
import type { CommandOutput, Problem } from "../catalog.js";
import { invoke } from "../runtime/invoke.js";
import { Workspace } from "../runtime/workspace.js";
import type { EvidenceIndex, EvidenceReader, EvidenceRecord } from "../evidence/index.js";
import {
  evidenceIndexState,
  evidenceReadState,
  evidenceRecordsState,
  elementCriteria,
  readEvidence,
} from "../evidence/index.js";
import { loadWorkspaceLayout, workspaceLayoutState } from "../workspace/index.js";
import { metamodelState } from "../metamodel/index.js";
import type { ElementRecord, ShortIds } from "../model/index.js";
import {
  currentVersionOf,
  currentVersionsState,
  elementStoreState,
  NORMAL_FORM,
  shortIdState,
} from "../model/index.js";
import {
  elementEvidenceFindings,
  outdatedEvidenceFindings,
  outdatedEvidenceProblemsState,
  variantLabelOf,
} from "./evidence.js";

type Output = CommandOutput<"workspace.check">;

const P = "5e025a7d-2b4f-4c61-9d08-0";
const A = `${P}b0000000001`;
const B = `${P}b0000000002`;
const N = `${P}a0000000001`;
const V = `${P}c0000000001`;
/** The current versions of A and B in fixtures/SR-025/outdated. */
const A_VERSION = "n1:e73a2cb229cfa29d";
const OLD = "n1:0000000000000000";

/** A workspace on fixtures/SR-025/outdated whose evidence records are `records`. */
const withRecords = async (
  records: readonly EvidenceRecord[],
  files: Readonly<Record<string, string>> = {},
): Promise<Workspace> => {
  const fixture = await createFixtureWorkspace({ fixture: "SR-025/outdated", files });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  const empty = workspace.get(evidenceRecordsState);
  expect(await empty).toEqual([]);
  await workspace.replace(evidenceRecordsState, empty, Promise.resolve(records));
  return workspace;
};

/**
 * `workspace.check` without `evidence.counts-in-no-view`: A applies in Pro only, so its records without
 * variant count in no view (SR-047 AK5, tested in `commands/evidence/per-variant.test.ts`), and without the info that
 * no ReqSeq version is pinned and its step (SR-255 AK3); the answer still counts that info.
 */
const check = async (
  workspace: Workspace,
  input: Readonly<Record<string, unknown>> = {},
): Promise<Output> => {
  const out = (await invoke("workspace.check", input, { workspace })) as Output;
  return withoutMissingPinOf({
    ...out,
    problems: withoutVerificationGaps(out.problems).filter((p) => p.code !== "evidence.counts-in-no-view"),
  });
};

/** The current version of `id` in the form the tool writes. */
const currentOf = async (workspace: Workspace, id: string): Promise<string | undefined> => {
  const versions = await workspace.get(currentVersionsState);
  const record = (await workspace.get(elementStoreState)).byId.get(id)?.[0];
  return record === undefined ? undefined : currentVersionOf(versions, record);
};

const record = (
  element: string,
  version: string,
  date: string,
  more: Partial<EvidenceRecord> = {},
): EvidenceRecord => ({ kind: "verification", element, version, date, result: "passed", ...more });

/**
 * `n` criteria with the keys `kaaa`, `kbbb`, ... in the current version and in every older one, so a
 * number of an older record names the same criterion (SR-031 AK11).
 */
const keyedCriteria = (n: number) => {
  const items = ["kaaa", "kbbb", "kccc"].slice(0, n).map((key) => ({ key, text: key }));
  return elementCriteria(B, items, () => items);
};

describe("outdated evidence (SR-025 AK4)", () => {
  it("[SR-025/AK-tmds] reports the evidence of a requirement whose records all belong to older versions, naming the newest", async () => {
    const workspace = await withRecords([
      record(B, OLD, "2026-01-01T10:00:00Z"),
      record(B, OLD, "2026-01-02T10:00:00Z", { repository: "system", file: "evidence/results.xml", line: 7 }),
    ]);
    const out = await check(workspace);
    // A warning: the check is ok by default and fails with failOn warning (ThomasBirkmaier/ReqSeq-archive#304).
    expect(out.ok).toBe(true);
    expect((await check(workspace, { failOn: "warning" })).ok).toBe(false);
    expect(out.problems).toEqual([
      {
        code: "evidence.outdated",
        severity: "warning",
        message:
          "The newest verification record of System Requirement SR-000002, from 2026-01-02T10:00:00Z, is for an older version",
        repository: "system",
        file: "evidence/results.xml",
        line: 7,
        elementId: B,
        elementShortId: "SR-000002",
        elementRepository: "system",
        elementFile: "requirements/SR-0b0000000002.md",
        view: "core",
        storedVersion: OLD,
        currentVersion: await currentOf(workspace, B),
      },
    ]);
  });

  it("[SR-025/AK-tmds] reports nothing when a record of the current version is older than one of an older version (#201)", async () => {
    // The hint follows the status: verified by the current record.
    const workspace = await withRecords([
      record(A, A_VERSION, "2026-01-01T10:00:00Z"),
      record(A, OLD, "2026-01-02T10:00:00Z"),
    ]);
    expect(await check(workspace)).toEqual({
      answer: "Checked 4 elements and found 3 warnings and 1 info.",
      ok: true,
      problems: [],
      checkedElements: 4,
    });
  });

  it("[SR-025/AK-tmds] reports nothing when the newest record is for the current version", async () => {
    const workspace = await withRecords([
      record(A, OLD, "2026-01-01T10:00:00Z"),
      record(A, A_VERSION, "2026-01-02T10:00:00+02:00"),
    ]);
    expect(await check(workspace)).toEqual({
      answer: "Checked 4 elements and found 3 warnings and 1 info.",
      ok: true,
      problems: [],
      checkedElements: 4,
    });
  });

  it("[SR-025/AK-tmds] [SR-205/AK-m2vv] reports a criterion with records of older versions only while the others are verified (SR-031 AK8), named with number, key and text", async () => {
    // fixtures/SR-031/criteria: SR-0000e3 has AK1 and AK2 passed at its current version, AK3 only at
    // an older one, so its status is outdated (SR-031 AK8); the other requirements are not outdated.
    const fixture = await createFixtureWorkspace({ fixture: "SR-031/criteria" });
    onTestFinished(() => fixture.cleanup());
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    const E3 = "31313131-0000-4000-8000-3131310000e3";
    const status = (await invoke(
      "evidence.status",
      { selection: { ids: [E3] } },
      { workspace },
    )) as CommandOutput<"evidence.status">;
    expect(status.elements[0]?.verification?.[0]?.status).toBe("outdated");
    const out = (await invoke("workspace.check", { failOn: "warning" }, { workspace })) as Output;
    expect(out.ok).toBe(false);
    expect(out.problems.filter((p) => p.code === "evidence.outdated")).toEqual([
      {
        code: "evidence.outdated",
        severity: "warning",
        message:
          "The verification of System Requirement SR-0000e3 is outdated: AK3 (kfro) only has records of older versions, the newest from 2026-11-02T10:00:00Z",
        repository: "system",
        file: "evidence/e3-ak3-older.md",
        line: 1,
        elementId: E3,
        elementShortId: "SR-0000e3",
        elementRepository: "system",
        elementFile: "requirements/SR-3131310000e3.md",
        view: "core",
        storedVersion: "n2:0000000000000000",
        currentVersion: "n2:de10890cdf8c6167",
        // With number, key and text (SR-205 AK2).
        criteria: [{ criterion: 3, key: "kfro", text: "Given frost, then a mark shows." }],
      },
    ]);
  });

  it("[SR-025/AK-tmds] names every criterion with records of older versions only, and none once all are verified", () => {
    const element = { id: B } as Parameters<typeof outdatedEvidenceFindings>[0][number];
    const findings = (records: readonly EvidenceRecord[]): string[] =>
      outdatedEvidenceFindings(
        [element],
        records,
        () => forms(A_VERSION),
        () => "B",
        () => false,
        () => keyedCriteria(3),
      ).map((p) => p.message);
    const two = [
      record(B, A_VERSION, "2026-01-02T00:00:00Z", { criteria: [1] }),
      record(B, OLD, "2026-01-01T00:00:00Z", { criteria: [2] }),
      record(B, OLD, "2026-01-01T01:00:00Z", { criteria: [3] }),
    ];
    expect(findings(two)).toEqual([
      "The verification of B is outdated: AK2 (kbbb), AK3 (kccc) only have records of older versions, the newest from 2026-01-01T01:00:00Z",
    ]);
    expect(findings([...two, record(B, A_VERSION, "2026-01-03T00:00:00Z")])).toEqual([]);
    // The named record is one of an outdated criterion, not a newer older record of a verified one.
    const hints = outdatedEvidenceFindings(
      [element],
      [
        record(B, A_VERSION, "2026-01-03T00:00:00Z", { criteria: [1] }),
        record(B, OLD, "2026-01-02T00:00:00Z", { criteria: [1], file: "evidence/ak1-old.md" }),
        record(B, OLD, "2026-01-01T00:00:00Z", { criteria: [2], file: "evidence/ak2-old.md" }),
      ],
      () => forms(A_VERSION),
      () => "B",
      () => false,
      () => keyedCriteria(2),
    );
    expect(hints.map((p) => [p.message, p.file])).toEqual([
      [
        "The verification of B is outdated: AK2 (kbbb) only has records of older versions, the newest from 2026-01-01T00:00:00Z",
        "evidence/ak2-old.md",
      ],
    ]);
    // An older record that names no criterion holds for the outdated one too, so it is named when newest.
    expect(
      findings([
        record(B, A_VERSION, "2026-01-03T00:00:00Z", { criteria: [1, 2] }),
        record(B, OLD, "2026-01-02T00:00:00Z", { criteria: [3] }),
        record(B, OLD, "2026-01-04T00:00:00Z"),
      ]),
    ).toEqual([
      "The verification of B is outdated: AK3 (kccc) only has records of older versions, the newest from 2026-01-04T00:00:00Z",
    ]);
    // A verification record of the current version that is inconclusive decides nothing, so the
    // status is outdated, but it is not of an older version: there is no record to name.
    expect(findings([record(B, A_VERSION, "2026-01-01T00:00:00Z", { result: "inconclusive" })])).toEqual([]);
  });

  it("[SR-025/AK-tmds] takes the newest record per kind and variant", async () => {
    const workspace = await withRecords([
      record(A, A_VERSION, "2026-01-03T00:00:00Z"),
      record(A, OLD, "2026-01-02T00:00:00Z", { kind: "validation" }),
      record(A, OLD, "2026-01-01T00:00:00Z", { variant: V }),
      record(A, A_VERSION, "2026-01-01T00:00:00Z", { variant: V }),
    ]);
    expect(
      (await workspace.get(outdatedEvidenceProblemsState)).map((p) => [p.elementId, p.message, p.file]),
    ).toEqual([
      [
        A,
        "The newest validation record of System Requirement SR-b0000000001, from 2026-01-02T00:00:00Z, is for an older version",
        undefined,
      ],
    ]);
  });

  it("[SR-025/AK-tmds] counts a record of either normal form of the current version (ADR-0005)", () => {
    const element = { id: B } as Parameters<typeof outdatedEvidenceFindings>[0][number];
    const both = { n1: A_VERSION, n2: "n2:1111111111111111" };
    const label = (): string => "B";
    const unmarked = (): boolean => false;
    expect(
      outdatedEvidenceFindings(
        [element],
        [record(B, both.n2, "2026-01-01T00:00:00Z")],
        () => both,
        label,
        unmarked,
      ),
    ).toEqual([]);
    const outdated = outdatedEvidenceFindings(
      [element],
      [record(B, "n2:2222222222222222", "2026-01-01T00:00:00Z")],
      () => both,
      label,
      unmarked,
    );
    expect(outdated.map((p) => [p.storedVersion, p.currentVersion])).toEqual([
      ["n2:2222222222222222", both[NORMAL_FORM]],
    ]);
  });

  it("[SR-025/AK-tmds] [SR-031/AK-ypb6] counts only the records that count in the view: one naming only a criterion that does not hold there is no outdated evidence", () => {
    const element = { id: B, repository: "system" } as Parameters<typeof outdatedEvidenceFindings>[0][number];
    const label = (): string => "B";
    const unmarked = (): boolean => false;
    const entry = { id: V, version: OLD, title: "Coast" };
    const items = [
      { key: "kaaa", text: "kaaa" },
      { key: "kbbb", text: "kbbb", "only-in": [entry] },
    ];
    const criteria = () => elementCriteria(B, items, () => items, { repository: "system" });
    const find = (records: readonly EvidenceRecord[]) =>
      outdatedEvidenceFindings([element], records, () => forms(A_VERSION), label, unmarked, criteria).map(
        (p) => /from (\S+),/u.exec(p.message)?.[1],
      );
    // Only kbbb, which does not hold in the core: nothing counts there, so the core is open, not outdated.
    expect(find([record(B, OLD, "2026-01-01T00:00:00Z", { criteria: ["kbbb"] })])).toEqual([]);
    // Next to it one for kaaa: outdated, naming that one.
    expect(
      find([
        record(B, OLD, "2026-01-02T00:00:00Z", { criteria: ["kbbb"] }),
        record(B, OLD, "2026-01-01T00:00:00Z", { criteria: ["kaaa"] }),
      ]),
    ).toEqual(["2026-01-01T00:00:00Z"]);
    // Where no criterion holds (a criterion only in the variant, viewed in the core): as without criteria.
    const only = [{ key: "kbbb", text: "kbbb", "only-in": [entry] }];
    const none = () => elementCriteria(B, only, () => only, { repository: "system" });
    expect(
      outdatedEvidenceFindings(
        [element],
        [
          record(B, A_VERSION, "2026-01-02T00:00:00Z", { criteria: ["kbbb"] }),
          record(B, OLD, "2026-01-01T00:00:00Z"),
        ],
        () => forms(A_VERSION),
        label,
        unmarked,
        none,
      ).map((p) => /from (\S+),/u.exec(p.message)?.[1]),
    ).toEqual(["2026-01-01T00:00:00Z"]);
  });

  it("names a variant of the message by its short ID with its identifier, else its UUID (#2527)", () => {
    const variant = { id: V, data: { "spec-id": "VAR-001" } } as unknown as ElementRecord;
    const plain = { id: B, data: {} } as unknown as ElementRecord;
    const store = {
      byId: new Map([
        [V, [variant]],
        [B, [plain]],
      ]),
    };
    const shortIds = {
      of: (e: ElementRecord) => (e.id === V ? "VAR-c0000000001" : "VAR-b0000000002"),
      identifierOf: (e: ElementRecord) => e.data["spec-id"] as string | undefined,
    } as unknown as ShortIds;
    const label = variantLabelOf(store, shortIds);
    expect([label(V), label(B), label(N)]).toEqual(["VAR-c0000000001 (VAR-001)", "VAR-b0000000002", N]);
  });

  it("leaves out records of elements that are not in the store or have no current version", () => {
    const element = { id: B } as Parameters<typeof outdatedEvidenceFindings>[0][number];
    const label = (): string => "B";
    const unmarked = (): boolean => false;
    expect(
      outdatedEvidenceFindings(
        [],
        [record(A, OLD, "2026-01-01T00:00:00Z")],
        () => forms(A_VERSION),
        label,
        unmarked,
      ),
    ).toEqual([]);
    expect(
      outdatedEvidenceFindings(
        [element],
        [record(B, OLD, "2026-01-01T00:00:00Z")],
        () => undefined,
        label,
        unmarked,
      ),
    ).toEqual([]);
    // A tie on the newest date: the record of the current version counts, in either order.
    const tie = [record(B, A_VERSION, "2026-01-01T00:00:00Z"), record(B, OLD, "2026-01-01T00:00:00Z")];
    expect(outdatedEvidenceFindings([element], tie, () => forms(A_VERSION), label, unmarked)).toEqual([]);
    expect(
      outdatedEvidenceFindings([element], [...tie].reverse(), () => forms(A_VERSION), label, unmarked),
    ).toEqual([]);
    // A date that cannot be read counts as the oldest, in either order.
    const unreadable = [record(B, OLD, "not a date"), record(B, A_VERSION, "2026-01-01T00:00:00Z")];
    expect(outdatedEvidenceFindings([element], unreadable, () => forms(A_VERSION), label, unmarked)).toEqual(
      [],
    );
    expect(
      outdatedEvidenceFindings([element], [...unreadable].reverse(), () => forms(A_VERSION), label, unmarked),
    ).toEqual([]);
    // A tie of records of an element that is not in the store decides nothing.
    expect(
      outdatedEvidenceFindings(
        [element],
        [...tie, record(A, OLD, "2026-01-01T00:00:00Z"), record(A, A_VERSION, "2026-01-01T00:00:00Z")],
        () => forms(A_VERSION),
        label,
        unmarked,
      ),
    ).toEqual([]);
    // The newest record of a variant names the variant.
    expect(
      outdatedEvidenceFindings(
        [element],
        [record(B, OLD, "2026-01-01T00:00:00Z", { variant: V })],
        () => forms(A_VERSION),
        label,
        unmarked,
      ).map((p) => p.message),
    ).toEqual([
      `The newest verification record of B for variant ${V}, from 2026-01-01T00:00:00Z, is for an older version`,
    ]);
  });

  it("follows the pooled status of an element of a marked repository: a current record without variant settles a variant (SR-173, #817 Q10)", () => {
    const element = { id: B, repository: "supplier" } as Parameters<
      typeof outdatedEvidenceFindings
    >[0][number];
    const marked = (e: { readonly repository: string }): boolean => e.repository === "supplier";
    const label = (): string => "B";
    const forV = record(B, OLD, "2026-01-02T00:00:00Z", { variant: V });
    const coreCurrent = record(B, A_VERSION, "2026-01-01T00:00:00Z");
    const findings = (records: readonly EvidenceRecord[], independent: typeof marked) =>
      outdatedEvidenceFindings([element], records, () => forms(A_VERSION), label, independent).map(
        (p) => p.message,
      );
    expect(findings([forV, coreCurrent], marked)).toEqual([]);
    // Without the mark the variant's group stands alone (SR-173 AK2).
    expect(findings([forV, coreCurrent], () => false)).toHaveLength(1);
    // A record without variant of an older version does not settle it, nor does a validation record.
    expect(findings([forV, record(B, OLD, "2026-01-01T00:00:00Z")], marked)).toHaveLength(2);
    expect(
      findings([forV, record(B, A_VERSION, "2026-01-01T00:00:00Z", { kind: "validation" })], marked),
    ).toHaveLength(1);
    // The variant passes AK1 at the current version, the core AK2, and AK3 has only an older record
    // without variant: the core is open (AK1 has none there), the pooled variant outdated, and its
    // hint names the variant and the core's record of AK3.
    const located = { repository: "supplier", file: "evidence/ak3.md", line: 1 };
    const pooledHints = outdatedEvidenceFindings(
      [element],
      [
        record(B, A_VERSION, "2026-01-02T00:00:00Z", { variant: V, criteria: [1] }),
        record(B, A_VERSION, "2026-01-02T00:00:00Z", { criteria: [2] }),
        record(B, OLD, "2026-01-01T00:00:00Z", { criteria: [3], ...located }),
      ],
      () => forms(A_VERSION),
      label,
      marked,
      () => keyedCriteria(3),
    );
    expect(pooledHints.map((p) => [p.message, p.file, p.storedVersion])).toEqual([
      [
        `The verification of B for variant ${V} is outdated: AK3 (kccc) only has records of older versions, the newest from 2026-01-01T00:00:00Z`,
        "evidence/ak3.md",
        OLD,
      ],
    ]);
  });

  it("is computed again when the workspace file marks the repository (SR-173)", async () => {
    const workspace = await withRecords([
      record(A, OLD, "2026-01-02T00:00:00Z", { variant: V }),
      record(A, A_VERSION, "2026-01-01T00:00:00Z"),
    ]);
    expect(await workspace.get(outdatedEvidenceProblemsState)).toHaveLength(1);
    const layout = workspace.get(workspaceLayoutState);
    const marked = layout.then((l) => ({
      ...l,
      repositories: l.repositories.map((r) => ({ ...r, variantIndependent: true })),
    }));
    await workspace.replace(workspaceLayoutState, layout, marked);
    expect(await workspace.get(outdatedEvidenceProblemsState)).toEqual([]);
  });

  it("reports nothing against a metamodel that is not valid (ThomasBirkmaier/ReqSeq-archive#208, ThomasBirkmaier/ReqSeq-archive#220)", async () => {
    const workspace = await withRecords([record(A, OLD, "2026-01-01T00:00:00Z")], {
      "metamodel/broken.yaml": "properties: [\n",
    });
    expect(await workspace.get(outdatedEvidenceProblemsState)).toEqual([]);
  });

  it("outdatedEvidenceFindings still reads the records through the moved state", async () => {
    // The whole path the readers of SR-028 and SR-093 take: an evidence file, a reader,
    // `evidenceReadState`, `evidenceRecordsState`, the check (ThomasBirkmaier/ReqSeq-archive#535).
    const fixture = await createFixtureWorkspace({
      fixture: "SR-025/outdated",
      files: {
        "reqseq-workspace.yaml":
          "reqseq-workspace: 1\nname: Weather station\nrepositories:\n" +
          '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }\n' +
          "metamodel: { repository: system, path: metamodel }\nevidence:\n  - { repository: system, path: evidence }\n",
        "evidence/results.xml": "<testsuite/>\n",
      },
    });
    onTestFinished(() => fixture.cleanup());
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    const reader: EvidenceReader = {
      extension: "xml",
      read: (file) => ({
        records: [
          record(B, OLD, "2026-01-01T00:00:00Z", { repository: file.repository, file: file.file, line: 1 }),
        ],
      }),
    };
    const read = workspace.get(evidenceReadState);
    expect((await read).records).toEqual([]);
    await workspace.replace(
      evidenceReadState,
      read,
      readEvidence(await loadWorkspaceLayout(fixture.root), [reader]),
    );
    expect((await check(workspace)).problems.map((p) => [p.code, p.elementId, p.file, p.line])).toEqual([
      ["evidence.outdated", B, "evidence/results.xml", 1],
    ]);
  });

  describe("the hint of one element (element.get) gives what the state gives (ThomasBirkmaier/ReqSeq-archive#698)", () => {
    type Shown = CommandOutput<"element.get">;
    /** The fields of an `evidence.outdated` problem, without what `invoke` adds (`elementShortId`). */
    const fieldsOf = (p: Problem): unknown[] => [
      p.code,
      p.message,
      p.repository,
      p.file,
      p.line,
      p.elementId,
      p.elementRepository,
      p.elementFile,
      p.storedVersion,
      p.currentVersion,
    ];
    const hintsAt = async (workspace: Workspace, id: string): Promise<unknown[][]> =>
      (((await invoke("element.get", { ref: id }, { workspace })) as Shown).element.problems ?? [])
        .filter((p) => p.code === "evidence.outdated")
        .map(fieldsOf);
    const versionOf = async (workspace: Workspace, id: string): Promise<string> =>
      ((await invoke("element.get", { ref: id }, { workspace })) as Shown).element.version ?? "";

    /** The hints `element.get` shows for each element before the state is built, then those of the state. */
    const both = async (
      records: readonly EvidenceRecord[],
      files: Readonly<Record<string, string>> = {},
    ): Promise<[unknown[][], unknown[][]]> => {
      const workspace = await withRecords(records, files);
      const alone: unknown[][] = [];
      for (const id of [N, A, B]) {
        alone.push(...(await hintsAt(workspace, id)));
      }
      expect(workspace.peek(outdatedEvidenceProblemsState)).toBeUndefined();
      const state = (await workspace.get(outdatedEvidenceProblemsState)).map(fieldsOf);
      return [alone, state];
    };

    it("names the variant by its short ID, not its UUID, the same in both paths; an unknown one by its UUID (#2527)", async () => {
      const unknown = `${P}c00000000ff`;
      const [alone, state] = await both([
        record(A, OLD, "2026-01-01T00:00:00Z", { variant: V }),
        record(A, OLD, "2026-01-01T00:00:00Z", { variant: unknown }),
      ]);
      expect(state.map((p) => p[1])).toEqual([
        "The newest verification record of System Requirement SR-b0000000001 for variant VAR-c0000000001, from 2026-01-01T00:00:00Z, is for an older version",
        `The newest verification record of System Requirement SR-b0000000001 for variant ${unknown}, from 2026-01-01T00:00:00Z, is for an older version`,
      ]);
      expect(alone).toEqual(state);
    });

    it("[SR-025/AK-tmds] [SR-047/AK-qncz] [SR-047/AK-kp30] gives none in a view without a verification status, the same in both paths", async () => {
      const records = [
        record(A, OLD, "2026-01-01T00:00:00Z"),
        record(A, OLD, "2026-01-01T00:00:00Z", { variant: V }),
        record(B, OLD, "2026-01-01T00:00:00Z"),
        record(B, OLD, "2026-01-01T00:00:00Z", { variant: V }),
      ];
      /** The element and view of each hint, with `variant` as the file of the variant. */
      const viewsOf = async (variant: string): Promise<unknown[]> => {
        const files = {
          "variants/V-0c0000000001.md": `---\nid: ${V}\ntype: variant\n${variant}---\n\nText.\n`,
        };
        const [alone, state] = await both(records, files);
        expect(alone).toEqual(state);
        const workspace = await withRecords(records, files);
        const kept = await workspace.get(outdatedEvidenceProblemsState);
        const statuses = (
          (await invoke("evidence.status", {}, { workspace })) as CommandOutput<"evidence.status">
        ).elements.flatMap((e) => (e.verification ?? []).map((v) => [e.id, v.view]));
        const hints = kept.map((p) => [p.elementId, p.view]);
        // A hint only where the status is shown.
        for (const hint of hints) {
          expect(statuses).toContainEqual(hint);
        }
        return hints;
      };
      // A applies in the variant only.
      expect(await viewsOf("status: draft\ntitle: Pro\n")).toEqual([
        [A, V],
        [B, "core"],
        [B, V],
      ]);
      expect(await viewsOf("status: obsolete\ntitle: Pro\n")).toEqual([[B, "core"]]);
      // The variant excludes B.
      expect(await viewsOf(`status: draft\ntitle: Pro\nexcludes:\n  - { id: ${B} }\n`)).toEqual([
        [A, V],
        [B, "core"],
      ]);
    });

    it("[SR-026/AK-w590] [SR-025/AK-tmds] names the first record of a tie in the order of the records, not of the index", async () => {
      // Two locations whose repositories are not in name order: the index sorts a tie by repository
      // name, the records (and so the state) keep the order of the workspace file (review of ThomasBirkmaier/ReqSeq-archive#698, S1).
      const at = "2026-01-02T10:00:00Z";
      const [alone, state] = await both([
        record(B, OLD, at, { repository: "zeta", file: "evidence/a.md", line: 1 }),
        record(B, "n1:1111111111111111", at, { repository: "alpha", file: "evidence/b.md", line: 1 }),
      ]);
      expect(state.map((p) => p[2])).toEqual(["zeta"]);
      expect(alone).toEqual(state);
    });

    it("[SR-026/AK-w590] [SR-025/AK-tmds] agrees with the state on generated records (kinds, variants, ties, unknown elements)", async () => {
      const probe = await withRecords([]);
      const current = new Map([
        [N, await versionOf(probe, N)],
        [A, A_VERSION],
        [B, await versionOf(probe, B)],
      ]);
      const unknown = `${P}ff00000000ff`;
      for (let seed = 1; seed <= 12; seed += 1) {
        // A small linear congruential generator: the same records for the same seed.
        let state = seed;
        const next = (n: number): number => {
          state = (state * 1103515245 + 12345) % 2147483648;
          return state % n;
        };
        const pick = <T>(values: readonly T[]): T => values[next(values.length)] as T;
        const records = Array.from({ length: 4 + next(10) }, (_, i): EvidenceRecord => {
          const element = pick([N, A, B, unknown]);
          return record(
            element,
            pick([current.get(element) ?? OLD, OLD, "n1:2222222222222222"]),
            pick(["2026-01-01T00:00:00Z", "2026-01-01T01:00:00+01:00", "2026-01-02T00:00:00Z", "not a date"]),
            {
              kind: pick(["verification", "validation"] as const),
              repository: pick(["zeta", "alpha", "mid"]),
              file: `evidence/${String(seed)}-${String(i)}.md`,
              line: 1 + next(3),
              ...(next(3) === 0 ? { variant: V } : {}),
              result: pick(["passed", "failed"] as const),
            },
          );
        });
        const [alone, expected] = await both(records);
        expect(alone, `seed ${String(seed)}`).toEqual(expected);
      }
    });

    it("looks up only the records of the element shown", async () => {
      const workspace = await withRecords([
        record(A, OLD, "2026-01-02T10:00:00Z", { variant: V }),
        record(B, OLD, "2026-01-02T10:00:00Z"),
      ]);
      const before = workspace.get(evidenceIndexState);
      const index = await before;
      const asked: string[] = [];
      /** The records by element, which may be asked by key but never walked. */
      class Watched extends Map<string, readonly EvidenceRecord[]> {
        override get(id: string): readonly EvidenceRecord[] | undefined {
          asked.push(id);
          return super.get(id);
        }
        override entries(): MapIterator<[string, readonly EvidenceRecord[]]> {
          throw new Error("walked every element");
        }
        override values(): MapIterator<readonly EvidenceRecord[]> {
          throw new Error("walked every element");
        }
      }
      const watched: EvidenceIndex = { ...index, byElement: new Watched(index.byElement) };
      await workspace.replace(evidenceIndexState, before, Promise.resolve(watched));
      const store = await workspace.get(elementStoreState);
      const element = store.byId.get(A)?.[0];
      if (element === undefined) {
        throw new Error("A is not in the store");
      }
      const context = {
        workspace,
        layout: await workspace.get(workspaceLayoutState),
        metamodel: await workspace.get(metamodelState),
        store,
        shortIds: await workspace.get(shortIdState),
      };
      expect(await elementEvidenceFindings(context, element)).toHaveLength(1);
      expect(asked).toEqual([A]);
      // An element without records reads no version and finds nothing.
      const other = store.byId.get(N)?.[0];
      expect(other === undefined ? undefined : await elementEvidenceFindings(context, other)).toEqual([]);
      expect(asked).toEqual([A, N]);
    });

    it("[SR-026/AK-w590] [SR-025/AK-tmds] agrees with the state for two copies of one UUID and a record of one copy's version", async () => {
      // Two copies of one need with different versions (SR-088) and one record of one copy's version.
      // Each copy is checked against its own version: only the other copy is reported, whichever copy
      // the record is of. The hint of one element gives the same. Which version is current for a
      // shared UUID is open (ThomasBirkmaier/ReqSeq-archive#713).
      const COPIED = "948a10f1-05c3-4212-bd19-00606ccf2661";
      const fixture = await createFixtureWorkspace({
        fixture: "SR-088/copied-file",
        files: {
          "system/copies/N-00606ccf2661.md": [
            "---",
            `id: ${COPIED}`,
            "type: need",
            "status: draft",
            "title: Wind speed visible at a glance (copy)",
            "---",
            "",
            "The wind speed is visible from the door.",
            "",
          ].join("\n"),
        },
      });
      onTestFinished(() => fixture.cleanup());
      const workspace = new Workspace(fixture.path("system"));
      onTestFinished(() => workspace.close());
      const versions = await workspace.get(currentVersionsState);
      const copies = versions.store.byId.get(COPIED) ?? [];
      const [first, second] = copies.map((copy) => currentVersionOf(versions, copy) ?? "");
      expect(copies).toHaveLength(2);
      expect(first).not.toEqual(second);
      const context = {
        workspace,
        layout: await workspace.get(workspaceLayoutState),
        metamodel: await workspace.get(metamodelState),
        store: versions.store,
        shortIds: await workspace.get(shortIdState),
      };
      const rows = (problems: readonly Problem[]): unknown[] =>
        problems.map((p) => [p.elementFile, p.storedVersion, p.currentVersion]);
      const cases = [
        { of: first ?? "", other: copies[1], expected: second },
        { of: second ?? "", other: copies[0], expected: first },
      ];
      for (const { of, other, expected } of cases) {
        await workspace.replace(
          evidenceRecordsState,
          workspace.get(evidenceRecordsState),
          Promise.resolve([record(COPIED, of, "2026-01-02T10:00:00Z", { file: "evidence/a.md", line: 1 })]),
        );
        const alone: Problem[] = [];
        for (const copy of copies) {
          alone.push(...(await elementEvidenceFindings(context, copy)).map((f) => f.problem));
        }
        const state = await workspace.get(outdatedEvidenceProblemsState);
        expect(rows(state)).toEqual([[other?.file, of, expected]]);
        expect(rows(alone)).toEqual(rows(state));
      }
    });
  });
});
