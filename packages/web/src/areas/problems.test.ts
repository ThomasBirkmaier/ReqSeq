import type { Problem } from "@reqseq/core";
import { describe, expect, it } from "vitest";
import { dateTimeText } from "../dates.js";
import type { ElementPart } from "../store.js";
import { store } from "../store.js";
import { countSentence, groupsOf, isNote, readable } from "./problems.js";

const problem = (message: string, more: Partial<Problem> = {}): Problem => ({
  code: "element.invalid",
  severity: "warning",
  message,
  ...more,
});

/** Fills the store with elements by short ID and identifier, as `load` does: the first one of a name is in `byRef`. */
const known = (...elements: readonly (readonly [string, string?])[]): void => {
  const parts = elements.map(
    ([shortId, identifier]) => ({ id: shortId, shortId, identifier }) as unknown as ElementPart,
  );
  const byRef = new Map<string, ElementPart>();
  for (const e of parts) {
    for (const ref of [e.shortId, e.identifier ?? e.shortId]) {
      byRef.set(ref.toLowerCase(), byRef.get(ref.toLowerCase()) ?? e);
    }
  }
  store.byRef = byRef;
  store.shared = new Map(
    parts.flatMap((e) => {
      const same = parts.filter((x) => x.identifier !== undefined && x.identifier === e.identifier);
      return same.length > 1 ? [[(e.identifier ?? "").toLowerCase(), same] as const] : [];
    }),
  );
};

describe("readable", () => {
  it("shows the identifier in place of each short ID, once where the message names it too", () => {
    known(["SR-c6d88e", "SR-209"], ["P2X-0b0036", "REQ 7"], ["VAR-2c0d8b", "VAR-003"]);
    expect(readable(problem("Relation from SR-c6d88e points to P2X-0b0036; successor: SR-c6d88e"))).toBe(
      "Relation from SR-209 points to REQ 7; successor: SR-209",
    );
    expect(readable(problem("SR-c6d88e for variant VAR-2c0d8b (VAR-003) is outdated."))).toBe(
      "SR-209 for variant VAR-003 is outdated.",
    );
  });

  it("leaves a short ID without an identifier, a shared identifier, a file name and other words as they are", () => {
    known(["SR-c6d88e", "SR-209"], ["N-111111"], ["N-222222", "TWICE"], ["N-333333", "TWICE"]);
    const text =
      "Type (Type) of N-111111: TWICE is also on N-222222, N-333333, in 2026-12-01-SR-c6d88e-test.md and SR-c6d88e.md";
    expect(readable(problem(text))).toBe(text);
  });

  it("leaves an identifier that has the form of a short ID as it is, shared or not", () => {
    known(["SR-896ace", "REQ-000123"], ["SR-111111", "REQ-000123"], ["SR-222222", "REQ-000124"]);
    expect(readable(problem("The identifier REQ-000123 is also on SR-111111; REQ-000124 is SR-222222"))).toBe(
      "The identifier REQ-000123 is also on SR-111111; REQ-000124 is REQ-000124",
    );
  });

  it("shows a time stamp as a date, and keeps the commit beside it", () => {
    known();
    const at = "2026-12-31T21:51:56Z";
    expect(readable(problem(`the metamodel changed on ${at} (07c13a3752b7)`))).toBe(
      `the metamodel changed on ${dateTimeText(at)} (07c13a3752b7)`,
    );
  });

  it("takes the identifier the problem names for an element the store does not have", () => {
    known();
    expect(
      readable(
        problem("SR-c6d88e points to N-9c0d1e", {
          elementShortId: "SR-c6d88e",
          elementIdentifier: "SR-209",
          targetShortId: "N-9c0d1e",
          targetIdentifier: "PLAT-1",
        }),
      ),
    ).toBe("SR-209 points to PLAT-1");
  });
});

describe("groupsOf", () => {
  it("puts the messages of an element together, the group with the most severe one first", () => {
    const a = problem("a", { elementId: "A" });
    const b = problem("b", { elementId: "B" });
    const none = problem("no element");
    const worse = problem("b again", { elementId: "B", severity: "error" });
    expect(groupsOf([a, b, none, worse])).toEqual([
      { id: "B", problems: [b, worse] },
      { id: "A", problems: [a] },
      { id: undefined, problems: [none] },
    ]);
  });
});

describe("isNote", () => {
  it("folds an info that asks for nothing, not one that names something to do", () => {
    const info = (code: Problem["code"]): boolean => isNote(problem("m", { code, severity: "info" }));
    expect(info("metamodel.optional-status")).toBe(true);
    expect(info("evidence.open-requirements")).toBe(true);
    for (const code of [
      "workspace.repository-missing",
      "workspace.skill-missing",
      "workspace.skill-older-version",
      "workspace.pinned-version-missing",
      "evidence.folder-missing",
      "git.unavailable",
    ] as const) {
      expect(info(code), code).toBe(false);
    }
    expect(isNote(problem("a warning", { code: "metamodel.optional-status" }))).toBe(false);
  });
});

describe("countSentence", () => {
  it("counts the elements, and apart from them the messages about none", () => {
    const a = problem("a", { elementId: "A" });
    const b = problem("b", { elementId: "B" });
    const none = problem("no element");
    expect(countSentence([], "error")).toBe("No errors");
    expect(countSentence([a, a], "warning")).toBe("1 element has warnings");
    expect(countSentence([a, b], "warning")).toBe("2 elements have warnings");
    expect(countSentence([none], "warning")).toBe("1 warning");
    expect(countSentence([a, b, none], "warning")).toBe(
      "2 elements have warnings, and 1 warning is not about an element",
    );
  });
});
