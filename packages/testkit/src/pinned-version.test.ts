import { describe, expect, it } from "vitest";
import { withoutMissingPin, withoutMissingPinOf } from "./index.js";

const MISSING = { code: "workspace.pinned-version-missing", severity: "info" };
const MISMATCH = { code: "workspace.pinned-version-mismatch", severity: "warning" };
const CYCLE = { code: "trace.cycle", severity: "warning", elementId: "e2" };
const PIN = { command: "workspace.pinVersion" };
const LIST = { command: "element.list" };

describe("the info that no ReqSeq version is pinned (#2591)", () => {
  it("leaves out the info and keeps every other problem in its order", () => {
    expect(withoutMissingPin([CYCLE, MISSING, MISMATCH])).toEqual([CYCLE, MISMATCH]);
  });

  it("leaves out the info with its step, and next when no other step is left", () => {
    expect(withoutMissingPinOf({ ok: true, problems: [MISSING, CYCLE], next: [PIN, LIST] })).toEqual({
      ok: true,
      problems: [CYCLE],
      next: [LIST],
    });
    expect(withoutMissingPinOf({ problems: [MISSING], next: [PIN] })).toEqual({ problems: [] });
    expect(withoutMissingPinOf({ problems: [MISSING] })).toEqual({ problems: [] });
  });

  it("keeps an output without the info as it is, the step of a mismatch too", () => {
    const mismatch = { problems: [MISMATCH], next: [PIN] };
    expect(withoutMissingPinOf(mismatch)).toBe(mismatch);
    const none = { problems: [CYCLE] };
    expect(withoutMissingPinOf(none)).toBe(none);
  });
});
