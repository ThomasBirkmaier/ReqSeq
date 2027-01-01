import { describe, expect, it } from "vitest";
import type { DataExportEvidenceRecord } from "@reqseq/core";
import type { EvidenceRow } from "./evidence-words.js";
import {
  itemParts,
  lastChecked,
  testName,
  validationSentence,
  verificationSentence,
} from "./evidence-words.js";

const CASE: EvidenceRow["cases"][number] = { result: "passed", views: ["core"], records: [0] };
const row = (status: EvidenceRow["status"], criterion?: number, cases = [CASE]): EvidenceRow => ({
  kind: "verification",
  ...(criterion === undefined ? {} : { criterion }),
  ...(status === undefined ? {} : { status }),
  cases,
});

describe("the sentence on the verification", () => {
  it.each<readonly [string, readonly EvidenceRow[]]>([
    ["The requirement is verified.", [row("verified")]],
    ["Its criterion is verified.", [row("verified", 1)]],
    ["Both criteria are verified.", [row("verified", 1), row("verified", 2)]],
    ["All three criteria are verified.", [1, 2, 3].map((n) => row("verified", n))],
    // A criterion that holds in no view does not count.
    ["Both criteria are verified.", [row("verified", 1), row(undefined, 2, []), row("verified", 3)]],
    ["Nothing to verify: no criterion applies in any view.", [row(undefined, 1, [])]],
    ["Not verified yet: the requirement has no evidence.", [row("open", undefined, [])]],
    ["Not verified yet: one criterion has no evidence.", [row("open", 1, [])]],
    ["Not verified yet: there is no evidence for any criterion.", [row("open", 1, []), row("open", 2, [])]],
    [
      "Not verified yet: one criterion fails, two have outdated evidence and one has no evidence.",
      [row("failed", 1), row("outdated", 2), row("open", 3, []), row("outdated", 4), row("verified", 5)],
    ],
    ["Not verified yet: two criteria lack evidence in some views.", [row("open", 1), row("open", 2)]],
    [
      "Not verified yet: the requirement as a whole has no evidence.",
      [row("verified", 1), row("open", undefined, [])],
    ],
  ])("%s", (sentence, rows) => {
    expect(verificationSentence(rows)).toBe(sentence);
  });

  it("says that a requirement is verified in the chosen view where only others lack evidence", () => {
    expect(verificationSentence([row("open", 1), row("open", 2), row("verified", 3)], "Core")).toBe(
      "Verified in Core, but not in every view: two criteria lack evidence.",
    );
  });

  it("says that the children verify a requirement without evidence of its own", () => {
    expect(verificationSentence([row("open", 1, []), row("open", 2, [])], undefined, true)).toBe(
      "Verified through its children, without evidence of its own.",
    );
  });

  it("names the view whose children verify a requirement where another view has evidence that fails", () => {
    const rows = [row("failed", 1), row("open", 2, []), row(undefined, 3, [])];
    expect(verificationSentence(rows, "Core", true)).toBe(
      "Verified through its children in Core, but not in every view: one criterion fails and one has no evidence.",
    );
    expect(verificationSentence([row("open", 1, []), row(undefined, 2, [])], "Core", true)).toBe(
      "Verified through its children, without evidence of its own.",
    );
  });

  it("says that a requirement is verified in every view where its children verify it in some of them", () => {
    for (const isIndirect of [true, false]) {
      expect(verificationSentence([row("open", undefined)], "Core", isIndirect, ["Core"])).toBe(
        "Verified in every view, in Core through its children.",
      );
    }
  });

  it("says of a validation what the last check said", () => {
    expect(validationSentence("validated", "need")).toBe("The need is validated.");
    expect(validationSentence("outdated", "need")).toContain("has changed since the last check");
    expect(validationSentence(undefined, "need")).toBe("Not validated yet: there is no evidence.");
  });
});

describe("what was checked last", () => {
  const record = (date: string, item?: string): DataExportEvidenceRecord => ({
    element: "e",
    version: "n2:1",
    kind: "verification",
    result: "passed",
    date,
    ...(item === undefined ? {} : { item }),
  });

  it("names the item once and every system it ran on, not those of an older item", () => {
    const sha = "08f32cc29201889698b0d03d7cbf1d741fcdd09d";
    const got = lastChecked([
      record("2027-01-01T07:14:00Z", `main@${sha} (windows-2025)`),
      record("2027-01-01T07:15:00Z", `main@${sha} (macos-26)`),
      record("2026-12-01T07:15:00Z", "main@old (ubuntu-24.04)"),
    ]);
    expect(got?.text).toMatch(
      /^Last checked 1 Jan 2027, .* with main@08f32cc on macos-26 and windows-2025\.$/,
    );
    expect(got?.item).toBe(`main@${sha} (macos-26)`);
  });

  it("leaves out an item no record names, and says nothing without records", () => {
    expect(lastChecked([record("2027-01-01T12:00:00Z")])?.text).toMatch(
      /^Last checked 1 Jan 2027, \d\d:\d\d\.$/,
    );
    expect(lastChecked([])).toBeUndefined();
  });

  it("takes only brackets at the end of an item for a system", () => {
    expect(itemParts("build (beta) 4")).toEqual({ base: "build (beta) 4" });
    expect(itemParts("build-4 (macos-26)")).toEqual({ base: "build-4", system: "macos-26" });
  });
});

describe("the name of a test", () => {
  const isElement = (id: string): boolean => id.startsWith("SR-");
  it.each([
    ["[SR-1/AK-a] ends", "ends", "ends"],
    ["[SR-1/AK-a] [SR-2] ends", "ends", "ends"],
    ["shell > [SR-1/AK-a] starts", "shell > starts", "starts"],
    ["[SR-1/AK-a] shell > starts", "shell > starts", "shell > starts"],
    ["shows [SR-1] as a link", "shows [SR-1] as a link", "shows [SR-1] as a link"],
    ["[beta] ends", "[beta] ends", "[beta] ends"],
    ["[SR-1]", "[SR-1]", "[SR-1]"],
  ])("%s", (testCase, full, short) => {
    expect(testName(testCase, isElement)).toEqual({ full, short });
  });
});
