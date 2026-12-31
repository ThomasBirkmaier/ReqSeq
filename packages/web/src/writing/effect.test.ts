import { describe, expect, it } from "vitest";
import type { ElementGetOutput } from "@reqseq/core";
import type { OutputOf } from "../api.js";
import type { Effect } from "./effect.js";
import { effectOf, effectWords } from "./effect.js";

/** A hint on evidence: of all of a verification or validation, named by its record, or of some criteria. */
const outdated = (view: string, file = "run", ...keys: string[]): object => ({
  code: "evidence.outdated",
  view,
  file,
  ...(keys.length === 0 ? {} : { criteria: keys.map((key) => ({ key })) }),
});
const changed = { code: "element.changed-since-status" };

const effect = (was: readonly object[], is: readonly object[], affected: readonly string[] = []): Effect =>
  effectOf(
    { element: { problems: was } } as unknown as ElementGetOutput,
    {
      element: { version: "n2:0" },
      affectedElements: affected.map((shortId) => ({ id: shortId, shortId })),
      problems: is,
    } as unknown as OutputOf<"element.update">,
  );
const words = (of: Effect): string => effectWords(of, ({ shortId }) => shortId, "Approved");

describe("what saving does", () => {
  it("is what the dry run reports and the element does not have yet", () => {
    const of = effect([outdated("core")], [outdated("core"), outdated("v1"), outdated("v1"), changed]);
    expect(of).toMatchObject({ outdated: ["v1"], again: [], status: "differs", version: "n2:0" });
    expect(words(of)).toBe("New version: evidence becomes outdated. Approved stays, marked as changed.");
    expect(effect([changed], [changed]).status).toBe("differed");
  });

  it("names up to three affected elements and the number of the rest", () => {
    expect(words(effect([], [], ["A"]))).toBe("New version: A affected.");
    expect(words(effect([], [outdated("core")], ["A", "B"]))).toBe(
      "New version: evidence becomes outdated, A and B affected.",
    );
    expect(words(effect([], [], ["A", "B", "C", "D", "E"]))).toBe(
      "New version: A, B, C and 2 more affected.",
    );
  });

  it("names what fits again when the text is put back", () => {
    expect(words(effect([outdated("core"), changed], []))).toBe(
      "New version: evidence counts again. Approved is no longer marked as changed.",
    );
  });

  it("says that more evidence of a view becomes outdated", () => {
    // The verification was outdated before, the validation is now.
    expect(effect([outdated("core")], [outdated("core"), outdated("core", "review")])).toMatchObject({
      outdated: ["core"],
      again: [],
    });
    // Two criteria were outdated before, now all are.
    const some = outdated("core", "run", "k2", "k3");
    expect(effect([some], [outdated("core")])).toMatchObject({ outdated: ["core"], again: [] });
    expect(effect([some], [outdated("core", "run", "k1", "k2", "k3")]).outdated).toEqual(["core"]);
    expect(effect([some], [some])).toMatchObject({ outdated: [], again: [] });
  });

  it("does not call evidence outdated when less of it is", () => {
    const less = { outdated: [], again: ["core"] };
    expect(effect([outdated("core")], [outdated("core", "run", "k2")])).toMatchObject(less);
    expect(effect([outdated("core", "run", "k1", "k2")], [outdated("core", "run", "k2")])).toMatchObject(
      less,
    );
    expect(effect([outdated("core"), outdated("core", "review")], [outdated("core")])).toMatchObject(less);
  });

  it("says that nothing else changes, also when evidence was outdated before", () => {
    const nothing = "Evidence, status and other elements stay as they are.";
    expect(words(effect([], []))).toBe(nothing);
    expect(words(effect([outdated("core"), changed], [outdated("core"), changed]))).toBe(nothing);
  });
});
