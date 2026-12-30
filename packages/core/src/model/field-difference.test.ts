// The field difference of an element between two of its texts (SR-232 AK7), on the standard model of
// fixtures/SR-001/two-elements: criteria by key (by number without one), the properties that count to the version,
// relations without their stored versions, the text in its normal form.
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { Metamodel } from "../metamodel/index.js";
import { metamodelState } from "../metamodel/index.js";
import { Workspace } from "../runtime/workspace.js";
import type { ElementContent } from "./field-difference.js";
import { fieldDifference, fieldName } from "./field-difference.js";

const A = "23200000-0000-4000-8000-0000000000a1";
const B = "23200000-0000-4000-8000-0000000000b1";

const standard = async (): Promise<Metamodel> => {
  const fixture = await createFixtureWorkspace({ fixture: "SR-001/two-elements" });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return workspace.get(metamodelState);
};

const requirement = (data: Record<string, unknown>, text = "The text.\n"): ElementContent => ({
  type: "system-requirement",
  data: { id: B, type: "system-requirement", ...data },
  text,
});

describe("fieldDifference (SR-232 AK7)", () => {
  it("[SR-232/AK-dywy] matches criteria by key, names what counts to the version, and ignores stored target versions", async () => {
    const metamodel = await standard();
    const before = requirement(
      {
        title: "Old title",
        "requirement-type": "functional",
        priority: "high",
        "acceptance-criteria": [
          { key: "k1aa", text: "Shows the speed." },
          { key: "k2bb", text: "Shows the gusts." },
          { key: "k3cc", text: "Same text." },
          "Unkeyed first.",
        ],
        "derives-from": [{ id: A, version: "n2:0000000000000000", title: "Old title of A" }],
        packages: [{ id: A, version: "n2:0000000000000000" }],
      },
      "The text.  \r\n\r\n\r\nSecond line.\n",
    );
    const after = requirement(
      {
        title: "New title",
        "requirement-type": "performance",
        priority: "low",
        "acceptance-criteria": [
          "Unkeyed first, changed.",
          { key: "k3cc", text: "Same text.  " },
          { key: "k1aa", text: "Shows the speed in knots." },
          { key: "k4dd", text: "Shows the direction." },
        ],
        "derives-from": [{ id: A, version: "n2:1111111111111111" }],
        refines: [{ id: A, version: "n2:1111111111111111", repository: "other" }],
      },
      "The text.\n\nSecond line.",
    );
    const difference = fieldDifference(metamodel, before, after);
    // The text differs only in its normal form: no difference. Title and priority do not count to the version.
    expect(difference.text).toBeUndefined();
    expect(difference.properties).toEqual([
      { key: "requirement-type", before: "functional", after: "performance" },
    ]);
    expect(difference.criteria).toEqual([
      {
        key: "k1aa",
        numberBefore: 1,
        numberAfter: 3,
        before: "Shows the speed.",
        after: "Shows the speed in knots.",
      },
      { key: "k2bb", numberBefore: 2, before: "Shows the gusts.", after: undefined },
      // Without key in the old text, by number: its key k4dd was given later.
      {
        key: "k4dd",
        numberBefore: 4,
        numberAfter: 4,
        before: "Unkeyed first.",
        after: "Shows the direction.",
      },
      { numberAfter: 1, before: undefined, after: "Unkeyed first, changed." },
    ]);
    expect(difference.addedRelations).toEqual([{ kind: "refines", id: A, repository: "other" }]);
    expect(difference.removedRelations).toEqual([{ kind: "packages", id: A }]);
    expect(fieldName(metamodel, "derives-from")).toBe("Derives from");
    expect(fieldName(metamodel, "x-unknown")).toBe("x-unknown");
  });

  it("gives the text, compares absent, null and an empty list alike, and shows lists and other values", async () => {
    const metamodel = await standard();
    const difference = fieldDifference(
      metamodel,
      requirement({ "requirement-type": null, "acceptance-criteria": [] }, "Old.\n"),
      requirement({ "acceptance-criteria": [{ key: "k1aa", text: "New." }] }, "New.\n"),
    );
    expect(difference.text).toEqual({ before: "Old.\n", after: "New.\n" });
    expect(difference.properties).toEqual([]);
    expect(difference.criteria).toEqual([{ key: "k1aa", numberAfter: 1, before: undefined, after: "New." }]);
    // A criterion without key does not take the number of one whose key the old text has.
    const moved = fieldDifference(
      metamodel,
      requirement({
        "acceptance-criteria": ["X.", { key: "k1aa", text: "Y." }, { key: "k2bb", text: "Z." }],
      }),
      requirement({ "acceptance-criteria": [{ key: "k1aa", text: "Y." }, "X.", "Z!"] }),
    );
    expect(moved.criteria).toEqual([
      { numberBefore: 1, before: "X.", after: undefined },
      // A key gone from the new text: by number.
      { key: "k2bb", numberBefore: 3, numberAfter: 3, before: "Z.", after: "Z!" },
      { numberAfter: 2, before: undefined, after: "X." },
    ]);
    // A type without criteria; a property list and a value that is no string.
    const need = (data: Record<string, unknown>): ElementContent => ({
      type: "need",
      data: { id: A, type: "need", ...data },
      text: "",
    });
    const needs = fieldDifference(
      metamodel,
      need({ "validation-criteria": ["One.", { odd: 1 }] }),
      need({ "validation-criteria": ["One."], "acceptance-criteria": ["Stray."] }),
    );
    expect(needs.criteria).toEqual([]);
    expect(needs.properties).toEqual([
      { key: "validation-criteria", before: '- One.\n- {"odd":1}', after: "- One." },
    ]);
    const numbers = fieldDifference(
      metamodel,
      requirement({ "requirement-type": 3, "derives-from": [{ title: "No id" }] }),
      requirement({ "requirement-type": "functional" }),
    );
    expect(numbers.properties).toEqual([{ key: "requirement-type", before: "3", after: "functional" }]);
    // Mappings compare by their keys in any order.
    const mapping = fieldDifference(
      metamodel,
      requirement({ "requirement-type": { b: "x ", a: 1 } }),
      requirement({ "requirement-type": { a: 1, b: "x" } }),
    );
    expect(mapping.properties).toEqual([]);
    expect(
      fieldDifference(metamodel, requirement({}), requirement({ "requirement-type": "quality" })).properties,
    ).toEqual([{ key: "requirement-type", before: undefined, after: "quality" }]);
    expect(
      fieldDifference(metamodel, requirement({ "requirement-type": "quality" }), requirement({})).properties,
    ).toEqual([{ key: "requirement-type", before: "quality" }]);
    // A matched criterion without text now is changed, not removed; an empty ID names no target.
    const emptied = fieldDifference(
      metamodel,
      requirement({ "acceptance-criteria": ["A.", null], "derives-from": [{ id: "" }] }),
      requirement({ "acceptance-criteria": [null, "B.", null] }),
    );
    expect(emptied.criteria).toEqual([
      { numberBefore: 1, numberAfter: 1, before: "A.", after: "" },
      { numberBefore: 2, numberAfter: 2, before: "", after: "B." },
      { numberAfter: 3, after: "" },
    ]);
    expect(emptied.removedRelations).toEqual([]);
  });
});

describe("fieldDifference of the versions references store (SR-051 AK5, SR-232 AK7)", () => {
  const see = (version: string, word = "Speed"): string => `See [${word}](reqseq:${A}?version=${version}).`;
  const content = (version: string, word?: string): ElementContent =>
    requirement(
      {
        "acceptance-criteria": [{ key: "k1aa", text: see(version, word) }],
        "requirement-type": see(version, word),
      },
      see(version, word),
    );
  const OLD = "n2:0000000000000000";
  const NEW = "n2:1111111111111111";

  it("[SR-051/AK-v9hv] [SR-232/AK-dywy] a newer version of a reference in the text, a criterion or a property is no difference", async () => {
    expect(fieldDifference(await standard(), content(OLD), content(NEW))).toEqual({
      criteria: [],
      properties: [],
      addedRelations: [],
      removedRelations: [],
    });
  });

  it("[SR-051/AK-v9hv] a changed wording beside it is listed as written, with the stored versions", async () => {
    const difference = fieldDifference(await standard(), content(OLD), content(NEW, "Gusts"));
    const wording = { before: see(OLD), after: see(NEW, "Gusts") };
    expect(difference.text).toEqual(wording);
    expect(difference.criteria).toEqual([{ key: "k1aa", numberBefore: 1, numberAfter: 1, ...wording }]);
    expect(difference.properties).toEqual([{ key: "requirement-type", ...wording }]);
  });
});

describe("fieldDifference of a criterion's own validity (SR-051 AK8)", () => {
  const C = "05105105-0000-4000-8000-0000000000c1";
  const D = "05105105-0000-4000-8000-0000000000d1";
  const c = { id: C, version: "n2:1111111111111111", title: "Coast" };
  const d = { id: D, version: "n2:2222222222222222", title: "Desert" };
  const criteria = (...items: unknown[]): ElementContent => requirement({ "acceptance-criteria": items });

  it("[SR-051/AK-kstp] names a criterion with its old and new validity when the kind or the variants changed, also with its text", async () => {
    const metamodel = await standard();
    const difference = fieldDifference(
      metamodel,
      criteria(
        { key: "kind", text: "Kind.", "only-in": [c] },
        { key: "kset", text: "Set.", "not-in": [c] },
        { key: "kadd", text: "Added validity." },
        { key: "kgone", text: "Removed validity.", "only-in": [d] },
        { key: "ktext", text: "Old wording.", "only-in": [c] },
        { key: "kboth", text: "Old both.", "only-in": [c] },
        { key: "kout", text: "Removed criterion.", "not-in": [d] },
      ),
      criteria(
        { key: "kind", text: "Kind.", "not-in": [c] },
        { key: "kset", text: "Set.", "not-in": [c, d] },
        { key: "kadd", text: "Added validity.", "only-in": [c] },
        { key: "kgone", text: "Removed validity." },
        { key: "ktext", text: "New wording.", "only-in": [c] },
        { key: "kboth", text: "New both.", "only-in": [d] },
        { key: "knew", text: "New criterion.", "only-in": [d] },
      ),
    );
    const only = (...variants: unknown[]) => ({ kind: "only-in", variants });
    const not = (...variants: unknown[]) => ({ kind: "not-in", variants });
    expect(difference.criteria).toEqual([
      {
        key: "kind",
        numberBefore: 1,
        numberAfter: 1,
        before: "Kind.",
        after: "Kind.",
        validityBefore: only(c),
        validityAfter: not(c),
        validityChanged: true,
      },
      {
        key: "kset",
        numberBefore: 2,
        numberAfter: 2,
        before: "Set.",
        after: "Set.",
        validityBefore: not(c),
        validityAfter: not(c, d),
        validityChanged: true,
      },
      // An added validity has no old one, a removed one no new one.
      {
        key: "kadd",
        numberBefore: 3,
        numberAfter: 3,
        before: "Added validity.",
        after: "Added validity.",
        validityAfter: only(c),
        validityChanged: true,
      },
      {
        key: "kgone",
        numberBefore: 4,
        numberAfter: 4,
        before: "Removed validity.",
        after: "Removed validity.",
        validityBefore: only(d),
        validityChanged: true,
      },
      // The wording changed, the validity did not: both named (SR-205 AK5), no marker.
      {
        key: "ktext",
        numberBefore: 5,
        numberAfter: 5,
        before: "Old wording.",
        after: "New wording.",
        validityBefore: only(c),
        validityAfter: only(c),
      },
      {
        key: "kboth",
        numberBefore: 6,
        numberAfter: 6,
        before: "Old both.",
        after: "New both.",
        validityBefore: only(c),
        validityAfter: only(d),
        validityChanged: true,
      },
      { key: "kout", numberBefore: 7, before: "Removed criterion.", validityBefore: not(d) },
      { key: "knew", numberAfter: 7, after: "New criterion.", validityAfter: only(d) },
    ]);
  });

  it("[SR-051/AK-kstp] another order, stored title, version or repository of the variants, or a duplicate, is no difference", async () => {
    const metamodel = await standard();
    const difference = fieldDifference(
      metamodel,
      criteria(
        { key: "kord", text: "Order.", "only-in": [c, d] },
        { key: "kdup", text: "Duplicate.", "not-in": [c] },
        // Another form (SR-261 AK4): none, on one side or both.
        { key: "kbad", text: "Bad.", "only-in": [] },
        { key: "kodd", text: "Odd.", "only-in": [c], "not-in": [d] },
        { key: "kraw", text: "Raw.", "only-in": ["no mapping"] },
      ),
      criteria(
        {
          key: "kord",
          text: "Order.",
          "only-in": [
            { ...d, title: "Dunes" },
            { ...c, version: "n2:9999999999999999", repository: "other" },
          ],
        },
        { key: "kdup", text: "Duplicate.", "not-in": [c, { id: C }] },
        { key: "kbad", text: "Bad." },
        { key: "kodd", text: "Odd.", "only-in": [{ id: C, repository: 7 }] },
        { key: "kraw", text: "Raw.", "only-in": "no list" },
      ),
    );
    expect(difference.criteria).toEqual([]);
  });
});
