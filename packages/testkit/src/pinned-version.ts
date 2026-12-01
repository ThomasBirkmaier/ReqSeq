// Since #2591, a full workspace.check and workspace.status report an info at the workspace file when it pins no
// ReqSeq version (SR-255 AK3), with "Pin ReqSeq version" (`workspace.pinVersion`) as next step. Most fixtures pin
// none, and a fixture cannot pin the running ReqSeq version for good, since it changes with each release. So the
// tests about other findings leave the info and its step apart, as `withoutVerificationGaps` does for SR-230.
import type { ProblemLike } from "./no-parent.js";

/** The problem code of the info that no ReqSeq version is pinned (SR-255 AK3). */
export const PIN_MISSING_CODE = "workspace.pinned-version-missing";

/** The command of the step "Pin ReqSeq version". */
const PIN_COMMAND = "workspace.pinVersion";

/** An output of workspace.check or workspace.status, as far as these helpers read it. */
interface WithPinFinding {
  readonly problems?: readonly ProblemLike[];
  readonly next?: readonly { readonly command: string }[];
}

/** `problems` without the info that no ReqSeq version is pinned. */
export const withoutMissingPin = <P extends ProblemLike>(problems: readonly P[]): P[] =>
  problems.filter((p) => p.code !== PIN_MISSING_CODE);

/**
 * `output` without the info that no ReqSeq version is pinned and, when it had that info, without the step "Pin ReqSeq
 * version" (`next` left out when no other step is left); any other output as it is.
 */
export const withoutMissingPinOf = <O extends WithPinFinding>(output: O): O => {
  if (output.problems?.some((p) => p.code === PIN_MISSING_CODE) !== true) {
    return output;
  }
  const { next, ...rest } = output;
  const steps = (next ?? []).filter((step) => step.command !== PIN_COMMAND);
  return {
    ...rest,
    problems: withoutMissingPin(output.problems),
    ...(steps.length === 0 ? {} : { next: steps }),
  } as unknown as O;
};
