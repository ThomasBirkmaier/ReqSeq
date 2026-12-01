// The findings about the pinned ReqSeq version that `workspace.check` and `workspace.status` report (SR-255 AK2,
// AK3), with the step "Pin ReqSeq version" (`workspace.pinVersion`, SR-226), so both commands give the same:
// - `workspace.pinned-version-mismatch` (warning, AK2): the workspace file pins a ReqSeq version that is not the
//   running one, character for character. The message names both, says whether the running ReqSeq version is older
//   or newer (the first of the three numbers that differ decides, compared as numbers), and says to install the
//   pinned one with its release page as text (`releasePage`, no connection, SR-078). Only when the running ReqSeq
//   version is newer does it give the step, and the message says to run it only once everyone working on the
//   workspace and the pipeline use this ReqSeq version. A running ReqSeq version not of the form x.y.z gets both
//   versions without older or newer, and no step.
// - `workspace.pinned-version-missing` (info, AK3): the workspace file pins no ReqSeq version; the step unless the
//   running ReqSeq version is not of the form x.y.z. A restricted check does not report it (`restricted`).
// The step is dropped by the commands when a severity selection hides its finding, and by `invoke` while write
// commands are refused (SR-226 AK5, `whileReadOnly: refuse` of `workspace.pinVersion`).
import type { Problem } from "../catalog.js";
import type { NextStep } from "../generated/types.js";
import { PINNED_VERSION_PATTERN, releasePage } from "../product.js";
import { WORKSPACE_FILE } from "./workspace-file.js";

/** The step "Pin ReqSeq version" (SR-255 AK2, AK3). */
export const PIN_VERSION_STEP: NextStep = { command: "workspace.pinVersion", input: {}, open: [] };

/** A finding about the pinned ReqSeq version and, when it names one, its step. */
export interface PinnedVersionFinding {
  readonly problem: Problem;
  readonly next?: NextStep;
}

/**
 * Negative when `a` is older than `b`, positive when newer: the first of the three numbers that differ decides,
 * compared as numbers. Both have the form x.y.z and differ.
 */
const order = (a: string, b: string): number => {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  const at = x.findIndex((n, i) => n !== y[i]);
  return Number(x[at]) - Number(y[at]);
};

/** The warning of AK2: `pinned` is not `running`. */
const mismatch = (pinned: string, running: string): PinnedVersionFinding => {
  const install = `install ReqSeq ${pinned} (release page: ${releasePage(pinned)})`;
  const base = `${WORKSPACE_FILE} pins ReqSeq version ${pinned}, and this is ReqSeq ${running}`;
  const problem = (message: string): Problem => ({
    code: "workspace.pinned-version-mismatch",
    severity: "warning",
    file: WORKSPACE_FILE,
    message,
  });
  if (!PINNED_VERSION_PATTERN.test(running)) {
    return { problem: problem(`${base}: ${install}`) };
  }
  if (order(running, pinned) < 0) {
    return { problem: problem(`${base}, older than the pinned one: ${install}`) };
  }
  return {
    problem: problem(
      `${base}, newer than the pinned one: ${install}, or run "Pin ReqSeq version" only once everyone working on the workspace and the pipeline use ReqSeq ${running}`,
    ),
    next: PIN_VERSION_STEP,
  };
};

/**
 * The finding about the pinned ReqSeq version `pinned` (`reqseq-version` of the workspace file, undefined when it pins
 * none) for the running ReqSeq version `running`: undefined when they are the same, or when none is pinned and the
 * check is `restricted` (SR-092).
 */
export const pinnedVersionFinding = (
  pinned: string | undefined,
  running: string,
  restricted: boolean,
): PinnedVersionFinding | undefined => {
  if (pinned === undefined) {
    if (restricted) {
      return undefined;
    }
    const problem: Problem = {
      code: "workspace.pinned-version-missing",
      severity: "info",
      file: WORKSPACE_FILE,
      message: `${WORKSPACE_FILE} pins no ReqSeq version`,
    };
    return PINNED_VERSION_PATTERN.test(running) ? { problem, next: PIN_VERSION_STEP } : { problem };
  }
  return pinned === running ? undefined : mismatch(pinned, running);
};
