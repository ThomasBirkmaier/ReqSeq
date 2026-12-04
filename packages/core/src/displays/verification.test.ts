import { describe, expect, it } from "vitest";
import { criterionStatuses, verificationLabel } from "./verification.js";

describe("verificationLabel", () => {
  it("words the status alone without counted criteria, in both forms", () => {
    expect(verificationLabel({ status: "indirect" }, "long")).toBe("indirect");
    expect(verificationLabel({ status: "indirect" }, "short")).toBe("indirect");
  });

  it("counts the verified criteria: long with the ones not verified by number and key, short as a count", () => {
    const cell = {
      status: "open" as const,
      criteria: {
        verified: 1,
        total: 3,
        notVerified: [{ criterion: 2, key: "k7f3" }, { criterion: 3 }],
      },
    };
    expect(verificationLabel(cell, "long")).toBe("open, 1 of 3 criteria, AK2 (k7f3), AK3 not verified");
    expect(verificationLabel(cell, "short")).toBe("open · 1 of 3");
    expect(verificationLabel({ status: "verified", criteria: { verified: 3, total: 3 } }, "long")).toBe(
      "verified, 3 of 3 criteria",
    );
  });

  it("[SR-031/AK-br0b] names the criteria that do not hold in the view in the long form, with or without a share", () => {
    const notApplying = [{ criterion: 2, key: "k7f3" }];
    const cell = { status: "verified" as const, criteria: { verified: 1, total: 1 }, notApplying };
    expect(verificationLabel(cell, "long")).toBe("verified, 1 of 1 criteria, AK2 (k7f3) not applying");
    expect(verificationLabel(cell, "short")).toBe("verified · 1 of 1");
    expect(verificationLabel({ status: "open", notApplying }, "long")).toBe("open, AK2 (k7f3) not applying");
    expect(verificationLabel({ status: "open", notApplying }, "short")).toBe("open");
  });
});

describe("criterionStatuses", () => {
  it("gives each criterion the status of its verification row, and open where no record bears on it (#2234)", () => {
    const rows = [
      { kind: "verification" as const, criterion: 2, status: "failed" as const },
      { kind: "validation" as const, criterion: 1, status: "validated" as const },
      { kind: "verification" as const, criterion: 1, status: "verified" as const },
    ];
    expect(criterionStatuses(rows, 3)).toEqual(["verified", "failed", "open"]);
    expect(criterionStatuses([], 2)).toEqual(["open", "open"]);
  });
});
