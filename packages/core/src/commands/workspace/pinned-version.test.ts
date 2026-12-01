// The pinned ReqSeq version in workspace.check and workspace.status (SR-255 AK2, AK3, SR-092 AK1): the finding, and
// the step "Pin ReqSeq version" only while it is shown and write commands are not refused. The messages for every
// order of the versions are in `workspace/pinned-version.test.ts`; here the running ReqSeq version is newer than
// 0.1.0 and older than 99999.0.0.
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput, Problem } from "../../catalog.js";
import { PRODUCT_VERSION } from "../../product.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

type Check = CommandOutput<"workspace.check">;
type Status = CommandOutput<"workspace.status"> & { readonly answer: string };

const WORKSPACE_FILE =
  'reqseq-workspace: 1\nname: Weather station\nrepositories:\n  - { name: system, url: "git@git.example.com:ws/system.git", main: true }\nmetamodel: { repository: system, path: metamodel }\n';
const ELEMENT = "requirements/SR-1d2e3f4a5b6c.md";
const PIN = { command: "workspace.pinVersion", input: {}, open: [] };

/** The two-element fixture, committed, with `extra` appended to its workspace file. */
const opened = async (extra: string, metamodel = "metamodel"): Promise<Workspace> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-001/two-elements",
    files: {
      "reqseq-workspace.yaml": `${WORKSPACE_FILE.replace("path: metamodel", `path: ${metamodel}`)}${extra}`,
    },
    git: true,
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return workspace;
};

const check = async (workspace: Workspace, input: Record<string, unknown> = {}): Promise<Check> =>
  (await invoke("workspace.check", input, { workspace })) as Check;
const status = async (workspace: Workspace): Promise<Status> =>
  (await invoke("workspace.status", {}, { workspace })) as Status;

/** The findings about the pinned ReqSeq version, as code and severity. */
const pinned = (problems: readonly Problem[] | undefined): [string, string][] =>
  (problems ?? [])
    .filter((p) => p.code.startsWith("workspace.pinned-version-"))
    .map((p) => [p.code, p.severity]);

/** The steps "Pin ReqSeq version" among `next`. */
const pinSteps = (next: readonly { readonly command: string }[] | undefined): unknown[] =>
  (next ?? []).filter((step) => step.command === "workspace.pinVersion");

describe("a pinned ReqSeq version other than the running one (SR-255 AK2)", () => {
  it("[SR-255/AK-dt1j] warns at the workspace file in check and status, with the step when the running ReqSeq version is newer", async () => {
    const workspace = await opened("reqseq-version: 0.1.0\n");
    const full = await check(workspace);
    const warning = full.problems.find((p) => p.code === "workspace.pinned-version-mismatch");
    expect(warning).toEqual({
      code: "workspace.pinned-version-mismatch",
      severity: "warning",
      file: "reqseq-workspace.yaml",
      message: `reqseq-workspace.yaml pins ReqSeq version 0.1.0, and this is ReqSeq ${PRODUCT_VERSION}, newer than the pinned one: install ReqSeq 0.1.0 (release page: https://github.com/ThomasBirkmaier/ReqSeq/releases/tag/v0.1.0), or run "Pin ReqSeq version" only once everyone working on the workspace and the pipeline use ReqSeq ${PRODUCT_VERSION}`,
    });
    // The step comes first, before the one of the open requirements (SR-230 AK2); no command is blocked.
    expect(full.next?.[0]).toEqual(PIN);
    expect(full.ok).toBe(true);
    const shown = await status(workspace);
    expect(shown.problems?.filter((p) => p.code === "workspace.pinned-version-mismatch")).toEqual([warning]);
    expect(shown.next).toEqual([PIN]);
  });

  it("[SR-255/AK-dt1j] warns without the step when the running ReqSeq version is older", async () => {
    const workspace = await opened("reqseq-version: 99999.0.0\n");
    const full = await check(workspace);
    expect(pinned(full.problems)).toEqual([["workspace.pinned-version-mismatch", "warning"]]);
    expect(full.problems.find((p) => p.code === "workspace.pinned-version-mismatch")?.message).toContain(
      `this is ReqSeq ${PRODUCT_VERSION}, older than the pinned one: install ReqSeq 99999.0.0`,
    );
    expect(pinSteps(full.next)).toEqual([]);
    const shown = await status(workspace);
    expect(pinned(shown.problems)).toEqual([["workspace.pinned-version-mismatch", "warning"]]);
    expect(shown.next).toBeUndefined();
  });

  it("[SR-255/AK-dt1j] drops the step when the severity selection hides the warning (SR-019 AK5)", async () => {
    const workspace = await opened("reqseq-version: 0.1.0\n");
    const errors = await check(workspace, { severity: "error" });
    expect(pinned(errors.problems)).toEqual([]);
    expect(errors.next).toBeUndefined();
    const warnings = await check(workspace, { severity: "warning" });
    expect(pinned(warnings.problems)).toEqual([["workspace.pinned-version-mismatch", "warning"]]);
    expect(warnings.next).toEqual([PIN]);
  });

  it("[SR-255/AK-dt1j] [SR-092/AK-jzpz] warns in a check restricted to changed elements as well, with the step", async () => {
    const workspace = await opened("reqseq-version: 0.1.0\n");
    const restricted = await check(workspace, { changedFiles: [ELEMENT] });
    expect(pinned(restricted.problems)).toEqual([["workspace.pinned-version-mismatch", "warning"]]);
    expect(restricted.next).toEqual([PIN]);
    const since = await check(workspace, { changedSince: "HEAD" });
    expect(pinned(since.problems)).toEqual([["workspace.pinned-version-mismatch", "warning"]]);
  });

  it("[SR-255/AK-dt1j] warns without the step while write commands are refused (SR-011 AK3, SR-226 AK5)", async () => {
    const workspace = await opened("reqseq-version: 0.1.0\n", "missing");
    const full = await check(workspace);
    expect(pinned(full.problems)).toEqual([["workspace.pinned-version-mismatch", "warning"]]);
    expect(full.next).toBeUndefined();
    const shown = await status(workspace);
    expect(shown.readOnly).toBe(true);
    expect(pinned(shown.problems)).toEqual([["workspace.pinned-version-mismatch", "warning"]]);
    expect(shown.next).toBeUndefined();
  });

  it("reports nothing and names no step when the running ReqSeq version is pinned", async () => {
    const workspace = await opened(`reqseq-version: ${PRODUCT_VERSION}\n`);
    const full = await check(workspace);
    expect(pinned(full.problems)).toEqual([]);
    expect(pinSteps(full.next)).toEqual([]);
    const shown = await status(workspace);
    expect(pinned(shown.problems)).toEqual([]);
    expect(shown.next).toBeUndefined();
  });
});

describe("no pinned ReqSeq version (SR-255 AK3)", () => {
  it("[SR-255/AK-g2kw] reports an info at the workspace file in a full check and in status, with the step", async () => {
    const workspace = await opened("");
    const info = {
      code: "workspace.pinned-version-missing",
      severity: "info",
      file: "reqseq-workspace.yaml",
      message: "reqseq-workspace.yaml pins no ReqSeq version",
    };
    const full = await check(workspace);
    expect(full.problems.filter((p) => p.code === info.code)).toEqual([info]);
    expect(full.next?.[0]).toEqual(PIN);
    const shown = await status(workspace);
    expect(shown.problems).toEqual([info]);
    expect(shown.next).toEqual([PIN]);
    expect(shown.answer).toBe("Workspace Weather station has 1 repository, 1 available; 1 problem.");
  });

  it("[SR-255/AK-g2kw] drops the step when the severity selection hides the info, and reports nothing in a restricted check", async () => {
    const workspace = await opened("");
    const warnings = await check(workspace, { severity: "warning" });
    expect(pinned(warnings.problems)).toEqual([]);
    expect(warnings.hidden?.info).toBeGreaterThan(0);
    expect(pinSteps(warnings.next)).toEqual([]);
    const restricted = await check(workspace, { changedFiles: [ELEMENT] });
    expect(pinned(restricted.problems)).toEqual([]);
    expect(restricted.next).toBeUndefined();
  });

  it("[SR-255/AK-g2kw] reports the info without the step while write commands are refused", async () => {
    const workspace = await opened("", "missing");
    const full = await check(workspace);
    expect(pinned(full.problems)).toEqual([["workspace.pinned-version-missing", "info"]]);
    expect(full.next).toBeUndefined();
    const shown = await status(workspace);
    expect(pinned(shown.problems)).toEqual([["workspace.pinned-version-missing", "info"]]);
    expect(shown.next).toBeUndefined();
  });
});
