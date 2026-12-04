// Cross-access scenarios of data.export, in addition to the default one (cross-access.test.ts).
import { expect } from "vitest";
import { scenariosOf } from "../../scenario.js";
import { CRITERION_VARIANT, CRITERION_VIEWS, EXPORT } from "../../fixtures.js";

scenariosOf("data.export", [
  {
    name: "the whole workspace with record files",
    fixture: EXPORT,
    root: "system",
    input: {},
    tag: "[SR-061/AK-cjrr]",
    expect: "output",
  },
  {
    name: "a baseline by its file name and a variant view",
    fixture: EXPORT,
    root: "system",
    input: { selection: { baseline: "release-1", view: "VAR-0000c1" } },
    tag: "[SR-061/AK-t65h]",
    expect: "output",
  },
  {
    name: "a baseline in a faulty file",
    fixture: EXPORT,
    root: "system",
    input: { selection: { baseline: "broken" } },
    expect: "error",
  },
  {
    name: "the views of every acceptance criterion and the validity of each criterion an output names (SR-205 AK5)",
    fixture: CRITERION_VIEWS,
    input: {},
    tag: "[SR-205/AK-wwx0]",
    expect: "output",
    check: (results) => {
      const { output } = results["core"]?.outcome as {
        output: {
          elements: {
            shortId: string;
            criterionViews?: { views: string[] }[];
            verification?: { notApplying?: { validity?: { kind: string } }[] }[];
          }[];
        };
      };
      const r1 = output.elements.find((e) => e.shortId === "SR-0000d1");
      const coast = CRITERION_VARIANT("a1");
      expect(r1?.criterionViews?.map((c) => c.views)).toEqual([
        ["core", coast, CRITERION_VARIANT("b2")],
        [coast],
        ["core", coast],
      ]);
      expect(r1?.verification?.[0]?.notApplying?.[0]?.validity?.kind).toBe("only-in");
    },
  },
]);
