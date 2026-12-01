import { describe, expect, it } from "vitest";
import { PIN_VERSION_STEP, pinnedVersionFinding } from "./pinned-version.js";

const RELEASES = "https://github.com/ThomasBirkmaier/ReqSeq/releases/tag/v";

describe("the finding about the pinned ReqSeq version (SR-255 AK2, AK3)", () => {
  it("[SR-255/AK-dt1j] names both versions, says the running one is newer, to install the pinned one and when to pin, with the step", () => {
    expect(pinnedVersionFinding("0.9.3", "0.10.0", false)).toEqual({
      problem: {
        code: "workspace.pinned-version-mismatch",
        severity: "warning",
        file: "reqseq-workspace.yaml",
        message: `reqseq-workspace.yaml pins ReqSeq version 0.9.3, and this is ReqSeq 0.10.0, newer than the pinned one: install ReqSeq 0.9.3 (release page: ${RELEASES}0.9.3), or run "Pin ReqSeq version" only once everyone working on the workspace and the pipeline use ReqSeq 0.10.0`,
      },
      next: PIN_VERSION_STEP,
    });
    expect(PIN_VERSION_STEP).toEqual({ command: "workspace.pinVersion", input: {}, open: [] });
  });

  it("[SR-255/AK-dt1j] compares the first of the three numbers that differ as numbers, and gives no step when the running one is older", () => {
    // 1.2.10 is newer than 1.2.9 as numbers, though older as text.
    expect(pinnedVersionFinding("1.2.9", "1.2.10", false)?.next).toEqual(PIN_VERSION_STEP);
    expect(pinnedVersionFinding("1.2.10", "1.2.9", false)).toEqual({
      problem: {
        code: "workspace.pinned-version-mismatch",
        severity: "warning",
        file: "reqseq-workspace.yaml",
        message: `reqseq-workspace.yaml pins ReqSeq version 1.2.10, and this is ReqSeq 1.2.9, older than the pinned one: install ReqSeq 1.2.10 (release page: ${RELEASES}1.2.10)`,
      },
    });
    // The first number that differs decides, not a later one.
    expect(pinnedVersionFinding("2.0.0", "1.9.9", false)?.next).toBeUndefined();
    expect(pinnedVersionFinding("1.0.9", "1.1.0", false)?.next).toEqual(PIN_VERSION_STEP);
  });

  it("[SR-255/AK-dt1j] names both versions without older or newer and gives no step when the running ReqSeq version is not x.y.z", () => {
    expect(pinnedVersionFinding("0.9.3", "0.10.0-dev", false)).toEqual({
      problem: {
        code: "workspace.pinned-version-mismatch",
        severity: "warning",
        file: "reqseq-workspace.yaml",
        message: `reqseq-workspace.yaml pins ReqSeq version 0.9.3, and this is ReqSeq 0.10.0-dev: install ReqSeq 0.9.3 (release page: ${RELEASES}0.9.3)`,
      },
    });
  });

  it("[SR-255/AK-dt1j] [SR-092/AK-jzpz] reports the mismatch in a restricted check too, and nothing for the same version", () => {
    expect(pinnedVersionFinding("0.9.3", "0.10.0", true)?.problem.code).toBe(
      "workspace.pinned-version-mismatch",
    );
    expect(pinnedVersionFinding("0.10.0", "0.10.0", false)).toBeUndefined();
    expect(pinnedVersionFinding("0.10.0", "0.10.0", true)).toBeUndefined();
  });

  it("[SR-255/AK-g2kw] reports a missing pin as info with the step, without the step when the running ReqSeq version is not x.y.z, and not in a restricted check", () => {
    const problem = {
      code: "workspace.pinned-version-missing",
      severity: "info",
      file: "reqseq-workspace.yaml",
      message: "reqseq-workspace.yaml pins no ReqSeq version",
    };
    expect(pinnedVersionFinding(undefined, "0.10.0", false)).toEqual({ problem, next: PIN_VERSION_STEP });
    expect(pinnedVersionFinding(undefined, "0.10.0-dev", false)).toEqual({ problem });
    expect(pinnedVersionFinding(undefined, "0.10.0", true)).toBeUndefined();
  });
});
