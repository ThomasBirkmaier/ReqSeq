// workspace.check with more findings than fit as arguments of one call (N-036: 50,000 elements can
// give hundreds of thousands of findings, e.g. after one typo in the metamodel). The superseded-
// validity state is replaced by a cheap stub with 250,000 problems; spreading them into `push`
// would overflow the stack.
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommandOutput, Problem } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

const { MANY } = vi.hoisted(() => ({ MANY: 250_000 }));

vi.mock("../../variants/index.js", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const { defineWorkspaceState } = await import("../../runtime/workspace.js");
  const problems: readonly Problem[] = Array.from({ length: MANY }, (_, i) => ({
    code: "variant.superseded-in-validity",
    severity: "warning",
    message: `finding ${String(i)}`,
  }));
  return {
    ...original,
    supersededValidityProblemsState: defineWorkspaceState("many-findings", () => Promise.resolve(problems)),
  };
});

describe("workspace.check with many findings", () => {
  it("[SR-019/AK-pt9j] reports more than 200,000 findings without overflowing the stack", async () => {
    const fixture = await createFixtureWorkspace({ fixture: "SR-072/supersede" });
    onTestFinished(() => fixture.cleanup());
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    const out = (await invoke(
      "workspace.check",
      { failOn: "warning" },
      { workspace },
    )) as CommandOutput<"workspace.check">;
    expect(out.ok).toBe(false);
    // Besides them, the fixture's one requirement without a parent (SR-022 AK6), its three
    // requirements without criterion keys (SR-204), its missing evidence location (SR-230 AK1) and the info that it
    // pins no ReqSeq version (SR-255 AK3).
    const many = out.problems.filter((p) => p.code === "variant.superseded-in-validity");
    expect(out.problems.length - many.length).toBe(6);
    expect(many).toHaveLength(MANY);
    expect(many.at(-1)?.message).toBe(`finding ${String(MANY - 1)}`);
  });
});
