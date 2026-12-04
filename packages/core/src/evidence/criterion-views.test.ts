// The criteria of a requirement in one view by their own validity (D-020, SR-261) and the status
// counted from them (SR-031 AK2, AK6, AK14 to AK16; SR-205 AK5): `criterionHoldsIn`,
// `ElementCriteria.inView`, `positionsInView`, `ownVerificationOf`, `criterionStatusesOf` and
// `bearingRecords`. The commands are tested in commands/evidence/criterion-views.test.ts.
import { describe, expect, it } from "vitest";
import { forms } from "../model/version-forms.test-helper.js";
import type { View } from "../variants/index.js";
import { bearingRecords } from "./bearing.js";
import { criterionHoldsIn, elementCriteria, plainCriteria } from "./criteria.js";
import type { EvidenceRecord } from "./record.js";
import { criterionStatusesOf, ownVerificationOf, positionsInView } from "./status.js";

const P = "26126126-0000-4000-8000-0000000000";
const ELEMENT = `${P}e1`;
const A = `${P}a1`;
const B = `${P}b2`;
const C = `${P}c3`;
const CURRENT = "n1:1111111111111111";
const OLDER = "n1:0000000000000000";
const CORE: View = { kind: "core" };
const view = (id: string): View => ({ kind: "variant", variant: { id, repository: "system" } });
const OWNER = { repository: "system" };

const entry = (id: string) => ({ id, version: "n2:0000000000000000", title: id.slice(-2) });

/** R1 of the example set of SR-261: AK1 without validity, AK2 only in A, AK3 not in B. */
const R1 = [
  { key: "kone", text: "First." },
  { key: "ktwo", text: "Second.", "only-in": [entry(A)] },
  { key: "kthr", text: "Third.", "not-in": [entry(B)] },
];

const criteria = (items: readonly unknown[] = R1) => elementCriteria(ELEMENT, items, undefined, OWNER);

const record = (result: EvidenceRecord["result"], more: Partial<EvidenceRecord> = {}): EvidenceRecord => ({
  element: ELEMENT,
  version: CURRENT,
  kind: "verification",
  method: "test",
  item: "build-1",
  result,
  date: "2026-12-01T10:00:00Z",
  ...more,
});

const own = (
  records: readonly EvidenceRecord[],
  at: View,
  items: readonly unknown[] = R1,
  independent = false,
) => ownVerificationOf(records, forms(CURRENT), at, independent, criteria(items));

describe("the holding rule (D-020, SR-261 AK4)", () => {
  it("holds without validity everywhere, only-in in the variants named and not in the core, not-in in the core and the other variants", () => {
    const [one, two, three] = R1;
    expect([CORE, view(A), view(B), view(C)].map((v) => criterionHoldsIn(one, OWNER, v))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect([CORE, view(A), view(B), view(C)].map((v) => criterionHoldsIn(two, OWNER, v))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect([CORE, view(A), view(B), view(C)].map((v) => criterionHoldsIn(three, OWNER, v))).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });

  it("holds wherever the requirement holds with a validity of another form, and asks the given entry reader", () => {
    const malformed = [
      { key: "kbth", text: "Both.", "only-in": [entry(A)], "not-in": [entry(B)] },
      { key: "kemp", text: "Empty.", "only-in": [] },
      { key: "knon", text: "No list.", "only-in": entry(A) },
      { key: "knid", text: "No id.", "only-in": [{ title: "Coast" }] },
    ];
    for (const item of malformed) {
      expect(criterionHoldsIn(item, OWNER, CORE)).toBe(true);
      expect(criterionHoldsIn(item, OWNER, view(B))).toBe(true);
    }
    // An entry the reader does not resolve (as the check of #2772 may for a missing variant): holds everywhere.
    expect(criterionHoldsIn(R1[1], OWNER, CORE, () => undefined)).toBe(true);
  });

  it("gives one shared object per set of holding criteria, and the same for every view where all hold", () => {
    const of = criteria();
    expect(of.inView(view(C))).toBe(of.inView(CORE));
    expect(of.inView(view(A))).not.toBe(of.inView(CORE));
    expect(of.inView(view(A))).toMatchObject({ holding: undefined, positions: [1, 2, 3], count: 3 });
    expect(of.inView(CORE)).toEqual({
      holding: [true, false, true],
      positions: [1, 3],
      count: 2,
      notApplying: [
        {
          criterion: 2,
          key: "ktwo",
          text: "Second.",
          validity: { kind: "only-in", variants: [entry(A)] },
        },
      ],
    });
    // Without any validity, every view is the same object.
    const plain = criteria(["One.", "Two."]);
    expect(plain.inView(view(A))).toBe(plain.inView(CORE));
    expect(plainCriteria(2).inView(CORE).notApplying).toBeUndefined();
  });
});

describe("the records that count in a view (SR-031 AK6, AK11, AK12, AK14, AK15)", () => {
  it("keeps only the holding positions; a record naming only others does not count, nor one naming any criterion where none holds", () => {
    const of = criteria();
    const at = (rec: EvidenceRecord, v: View) => positionsInView(rec, forms(CURRENT), of, of.inView(v));
    expect(at(record("passed"), CORE)).toBeUndefined();
    expect(at(record("passed", { criteria: ["kone", "ktwo"] }), CORE)).toEqual([1]);
    expect(at(record("passed", { criteria: ["kone", "kthr"] }), CORE)).toEqual([1, 3]);
    expect(at(record("passed", { criteria: ["ktwo"] }), CORE)).toBeNull();
    // A key no criterion carries still counts as a record (AK12).
    expect(at(record("passed", { criteria: ["kxyz"] }), CORE)).toEqual([]);
    // Where every criterion holds, as without validity.
    expect(at(record("passed", { criteria: ["ktwo"] }), view(A))).toEqual([2]);
    // Where none holds (AK15): only a record naming none counts.
    const none = criteria([{ key: "kfiv", text: "Only C.", "only-in": [entry(C)] }]);
    expect(
      positionsInView(record("passed", { criteria: ["kxyz"] }), forms(CURRENT), none, none.inView(CORE)),
    ).toBeNull();
    expect(positionsInView(record("passed"), forms(CURRENT), none, none.inView(CORE))).toBeUndefined();
  });
});

describe("the status in a view (SR-031)", () => {
  it("[SR-031/AK-fnvr] is verified when every criterion that holds in the view has a passed newest record, whatever the others have", () => {
    // In B only AK1 holds.
    expect(own([record("passed", { variant: B, criteria: ["kone"] })], view(B))).toEqual({
      status: "verified",
      criteria: { verified: 1, total: 1 },
      notApplying: [
        { criterion: 2, key: "ktwo", text: "Second.", validity: { kind: "only-in", variants: [entry(A)] } },
        { criterion: 3, key: "kthr", text: "Third.", validity: { kind: "not-in", variants: [entry(B)] } },
      ],
    });
    // In A all three hold: one record for AK1 leaves the others open.
    expect(own([record("passed", { variant: A, criteria: ["kone"] })], view(A))).toMatchObject({
      status: "open",
      criteria: { verified: 1, total: 3 },
    });
  });

  it("[SR-031/AK-r51q] counts a record that names no criterion for every criterion that holds in its view", () => {
    expect(own([record("passed", { variant: A })], view(A))).toEqual({
      status: "verified",
      criteria: { verified: 3, total: 3 },
    });
    expect(own([record("passed")], CORE)).toMatchObject({
      status: "verified",
      criteria: { verified: 2, total: 2 },
    });
    expect(criterionStatusesOf([record("passed")], forms(CURRENT), CORE, false, criteria())).toEqual([
      "verified",
      undefined,
      "verified",
    ]);
  });

  it("[SR-031/AK-ypb6] does not count a record that names only criteria that do not hold there, neither as current nor as older; one that also names holding ones counts for those", () => {
    // Only AK2, which does not hold in the core: the core has no counted record (open, not verified).
    expect(own([record("passed", { criteria: ["ktwo"] })], CORE)).toMatchObject({
      status: "open",
      criteria: { verified: 0, total: 2 },
    });
    // Of an older version: not outdated either.
    expect(own([record("passed", { criteria: ["ktwo"], version: OLDER })], CORE)).toMatchObject({
      status: "open",
    });
    // A failed one that does not count does not fail it.
    expect(
      own([record("passed"), record("failed", { criteria: ["ktwo"], date: "2026-12-02T10:00:00Z" })], CORE)
        .status,
    ).toBe("verified");
    // Mixed: counts for AK1 only.
    expect(own([record("passed", { criteria: ["kone", "ktwo"] })], CORE)).toMatchObject({
      status: "open",
      criteria: { verified: 1, total: 2, notVerified: [{ criterion: 3, key: "kthr" }] },
    });
    expect(
      criterionStatusesOf(
        [record("passed", { criteria: ["kone", "ktwo"] })],
        forms(CURRENT),
        CORE,
        false,
        criteria(),
      ),
    ).toEqual(["verified", undefined, "open"]);
  });

  it("[SR-031/AK-xzn1] counts like a requirement without criteria where none holds: only a record that names none", () => {
    const r3 = [{ key: "kfiv", text: "Only C.", "only-in": [entry(C)] }];
    const notApplying = [
      { criterion: 1, key: "kfiv", text: "Only C.", validity: { kind: "only-in", variants: [entry(C)] } },
    ];
    expect(own([record("passed", { criteria: ["kfiv"] })], CORE, r3)).toEqual({
      status: "open",
      notApplying,
    });
    expect(own([record("passed"), record("failed", { criteria: ["kxyz"] })], CORE, r3)).toEqual({
      status: "verified",
      notApplying,
    });
    expect(own([], CORE, r3)).toEqual({ status: "open", notApplying });
    expect(criterionStatusesOf([record("passed")], forms(CURRENT), CORE, false, criteria(r3))).toEqual([
      undefined,
    ]);
  });

  it("[SR-031/AK-br0b] names the criteria that do not hold as not applying, and counts only the others in the share", () => {
    const result = own([record("failed", { criteria: ["kthr"] })], CORE);
    expect(result).toEqual({
      status: "failed",
      criteria: {
        verified: 0,
        total: 2,
        notVerified: [
          { criterion: 1, key: "kone", text: "First." },
          { criterion: 3, key: "kthr", text: "Third.", validity: { kind: "not-in", variants: [entry(B)] } },
        ],
      },
      notApplying: [
        { criterion: 2, key: "ktwo", text: "Second.", validity: { kind: "only-in", variants: [entry(A)] } },
      ],
    });
    // Shared without records: the same object on every call with the same criteria.
    const of = criteria();
    const first = ownVerificationOf([], forms(CURRENT), CORE, false, of);
    expect(ownVerificationOf([], forms(CURRENT), CORE, false, of)).toBe(first);
    expect(first).toMatchObject({ status: "open", criteria: { verified: 0, total: 2 } });
  });

  it("[SR-173/AK-h2j9] counts a record without variant of a variant-independent repository in a variant for the criteria that hold there, also when they do not hold in the core", () => {
    const records = [record("passed", { criteria: ["ktwo"] })];
    expect(own(records, view(A), R1, true)).toMatchObject({ criteria: { verified: 1, total: 3 } });
    expect(own(records, CORE, R1, true)).toMatchObject({
      status: "open",
      criteria: { verified: 0, total: 2 },
    });
  });
});

describe("the records that bear the status (SR-032 AK3)", () => {
  it("leaves out a record that names only criteria that do not hold in its view, and where none holds one that names any", () => {
    const records = [
      record("passed", { criteria: ["ktwo"] }),
      record("passed", { criteria: ["kone"], date: "2026-11-01T10:00:00Z" }),
      record("passed", { variant: A, criteria: ["ktwo"] }),
    ];
    expect(bearingRecords(records, forms(CURRENT), criteria(), false)).toEqual([1, 2]);
    const r3 = [{ key: "kfiv", text: "Only C.", "only-in": [entry(C)] }];
    expect(
      bearingRecords(
        [record("passed", { criteria: ["kfiv"] }), record("passed")],
        forms(CURRENT),
        criteria(r3),
      ),
    ).toEqual([1]);
  });
});
