import { setImmediate } from "node:timers";
import { describe, expect, it, vi } from "vitest";
import { takeUnexpected } from "./fail-on-console.mjs";

// The guard itself (#2609): console output and Node warnings in a test are collected and fail it; a spy replaces the
// guard while it is active.
describe("console guard", () => {
  it("collects console output instead of printing it", () => {
    console.info("probe %d", 1);
    console.error("second");
    expect(takeUnexpected()).toEqual(["console.info: probe 1", "console.error: second"]);
  });

  it("collects a Node warning", async () => {
    process.emitWarning("probe warning");
    await new Promise((resolve) => setImmediate(resolve));
    expect(takeUnexpected()).toEqual(["Node warning: Warning: probe warning"]);
  });

  it("lets a test replace a console method with a spy", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    console.error("expected");
    expect(spy).toHaveBeenCalledWith("expected");
    spy.mockRestore();
    expect(takeUnexpected()).toEqual([]);
  });
});
