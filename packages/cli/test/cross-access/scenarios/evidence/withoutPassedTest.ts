// Cross-access scenarios of evidence.withoutPassedTest, in addition to the default one (cross-access.test.ts).
import { expect } from "vitest";
import { scenariosOf } from "../../scenario.js";
import { CRITERION_OUT_OF_VIEW_ONLY, EVIDENCE, FILTER, MATRIX_EVIDENCE } from "../../fixtures.js";

scenariosOf("evidence.withoutPassedTest", [
  {
    name: "requirements without passed test, from JUnit runs with a skipped test case and an inspection (SR-120)",
    fixture: MATRIX_EVIDENCE,
    input: {},
    expect: "output",
  },
  {
    name: "one page in the order by type and identifier (SR-120)",
    fixture: MATRIX_EVIDENCE,
    input: { limit: 2, offset: 1 },
    expect: "output",
  },
  {
    name: "in a variant view, only the records for it count (SR-120, SR-047)",
    fixture: FILTER,
    input: { view: "VAR-0000c1" },
    expect: "output",
  },
  {
    name: "a requirement whose only passed test in the view counts for no criterion there is not listed",
    fixture: CRITERION_OUT_OF_VIEW_ONLY,
    input: { view: "VAR-0000a1" },
    tag: "[SR-120/AK-g1by]",
    expect: "output",
    check: (results) => {
      for (const [access, result] of Object.entries(results)) {
        const { elements } = (result.outcome as { output: { elements: readonly { shortId: string }[] } })
          .output;
        // SR-0000d3 has its passed test in Coast; SR-0000d1 has none there.
        expect([access, elements.map((e) => e.shortId)]).toEqual([access, ["SR-0000d1"]]);
      }
    },
  },
  {
    name: "a workspace with an evidence location (ThomasBirkmaier/ReqSeq-archive#535)",
    fixture: EVIDENCE,
    input: {},
    expect: "output",
  },
  {
    name: "a view that is no variant gives the same error",
    fixture: EVIDENCE,
    input: { view: "SR-e88fb3" },
    expect: "error",
  },
]);
