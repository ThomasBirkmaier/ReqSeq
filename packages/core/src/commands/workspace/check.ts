// workspace.check (SR-019; aggregates SR-008, SR-015, SR-016, SR-022 AK6, SR-028, SR-040, SR-072,
// SR-085, SR-086, SR-088, SR-089, SR-090, SR-230 AK1, AK2, AK5 and SR-255 AK2, AK3): every finding of the whole workspace against the metamodel, as
// `problems`, and `ok`, from which the CLI takes its exit code (ADR-0009). Each finding comes from
// the whole-workspace state of its block, which is kept until the element store or the metamodel is
// reset, so a second check of an unchanged workspace reads no file again, except the workspace file
// and metamodel of each repository that is a workspace of its own (#666, read on every call).
//
// - `ok` is false when the workspace has a finding at or above `failOn`, shown or not; the default
//   `error` lets warnings and info pass (ThomasBirkmaier/ReqSeq-archive#304, option 1): a correct
//   workspace keeps hints that cannot be confirmed (the superseded targets of SR-072 AK2), so warnings
//   failing the check meant it never passed. `failOn: warning` gives the exit code 1 that SR-019 AK2
//   and SR-025 AK2 ask for warnings (they get a new version after the spec moves into ReqSeq). The
//   choice is an input of the command, so `ok` is the same on every access (SR-080).
// - `severity` is the lowest severity shown. It only filters `problems`; `ok` is about all findings,
//   so the exit code never depends on it. The findings it leaves out are counted in `hidden`, so that
//   no problem shown never reads as a workspace without findings.
// - Findings are appended one by one: spreading a state into `push` passes every problem as an
//   argument and overflows the stack at some 100,000 problems (N-036: 50,000 elements).
// - While the metamodel is not valid (SR-011 AK3), every state that checks against it is empty
//   (ThomasBirkmaier/ReqSeq-archive#208; assumption of spec question ThomasBirkmaier/ReqSeq-archive#220, option 1): its errors are reported, together with the
//   file findings (SR-008) and duplicate IDs (SR-088), which need no metamodel. Otherwise one typo
//   would report every property of every element as unknown. `ok` stays false: the metamodel, or
//   the layout for a missing metamodel folder, has an `error`. States carried over a store change
//   (ThomasBirkmaier/ReqSeq-archive#184) stay empty too (`carryProblems` option `skip`); a reset of the metamodel drops them.
// - `changedFiles` and `changedSince` restrict the check to a merge request (SR-092, `model/changed.ts`;
//   spec question ThomasBirkmaier/ReqSeq-archive#291): the findings of the changed elements and their targets, and those whose
//   target is a changed element. The problems of the layout and the metamodel are always kept, and so
//   is an `info` per repository whose changes are not looked at (no such commit, no Git). The
//   states are still built for the whole workspace (they are kept for the next call); the outdated
//   relations are restricted before their dates are asked for, so only the kept ones cost a walk.
//   `ok` and `checkedElements` are about what the restriction keeps. Of SR-261 AK6, only the warning
//   at a changed requirement is kept, the info never (`keptRestricted`).
// - Outdated relations and references (SR-025), after the states of `FINDING_STATES`: the current
//   versions are checked first (images the watcher does not report, ADR-0008), so the state is built
//   on the versions of now; their state keeps findings, and their problems get the dates of both
//   versions per call (`datedProblems`), since a new commit changes them without a file change.
//   Outdated evidence (SR-025 AK4) has its records from stage 4 on (ThomasBirkmaier/ReqSeq-archive#127 option 1); the problems of
//   reading them and the records of unknown elements are `evidenceProblemsState` (SR-028 AK3). The
//   criteria a record names that its older version does not have are asked of Git per call, after
//   the states (`olderCriterionProblems`, SR-028 AK5); those of the current version are in the state.
// - The core requirements changed or new since a variant's newest baseline (SR-103), after the
//   states and before the outdated relations, are computed on every call (`sinceBaselineProblems`).
// - The elements changed since their status was set (SR-175 AK4, `changedSinceStatusState`) come right before
//   the outdated relations and are dated with them in one call (`datedProblems`), only when warnings are shown;
//   a status version that is no version is a warning of its own state (SR-175 AK12).
// - A repository that is also a workspace of its own with another metamodel (#666,
//   `repositoryMetamodelProblems`): its own metamodel is loaded and compared on every call, since no
//   watcher state covers files of another workspace; only the workspace's metamodel is used.
//   These problems come with those of the metamodel and are always kept.
// - Folders a running watcher cannot watch (`workspace.not-watched`) are left to `workspace.status`:
//   they are about the running process, not about the files.
// - The gaps of verification (SR-230 AK1, AK2, AK5, `evidence/gaps.ts`): no evidence location while a
//   requirement exists (a warning), else the count of the requirements with method test whose status
//   is open in the core (one info), and a warning at the metamodel file per requirement type with elements
//   and without the property of the acceptance criteria; computed per call after SR-103, only in a full check. The info gives only
//   the number; the `element.list` call that lists them is the output's `next` (SR-226), there only while
//   `problems` shows the info, so a severity selection that hides it (SR-019 AK5) drops the step too.
// - The skill files (SR-229 AK10, `tool/guide/skill-check.ts`), per place of D-079: ReqSeq's own skill file with an
//   older version and other content than this version writes at that place (one info per place), and a place where
//   nothing lies while the other place of the same skill file holds ReqSeq's own file (one info per such place); read
//   per call after the gaps, only in a full check.
// - The pinned ReqSeq version (SR-255 AK2, AK3, `workspace/pinned-version.ts`), after the problems of the layout and
//   the metamodel: a pinned ReqSeq version that is not the running one is a warning, kept in a restricted check too
//   (SR-092 AK1); no pinned ReqSeq version is an info of a full check only. Its step "Pin ReqSeq version" goes into
//   `next`, before the step of SR-230 AK2, only while `problems` shows its finding.
// - `durationMs` is left out: it differs between calls, and the same call gives the same output in
//   every access (SR-080 AK2).
import type { CommandContext, CommandInput, CommandOutput, Problem } from "../../catalog.js";
import type { NextStep } from "../../generated/types.js";
import { defineCommand } from "../../catalog.js";
import {
  criterionHoldingProblemsState,
  evidenceProblemsState,
  olderCriterionProblems,
  verificationGaps,
} from "../../evidence/index.js";
import type { VerificationGaps } from "../../evidence/index.js";
import { metamodelState, repositoryMetamodelProblems } from "../../metamodel/index.js";
import {
  changedFiles,
  currentVersions,
  duplicateIdProblemsState,
  duplicateIdentifierProblemsState,
  elementStoreState,
  itemLimitProblemsState,
  criterionKeyProblemsState,
  criterionValidityProblemsState,
  crossRepositoryTitleProblemsState,
  missingTargetProblemsState,
  relationLimitProblemsState,
  relationTypeProblemsState,
  requiredProblemsState,
  restrictTo,
  shortIdState,
  statementProblemsState,
  statusProblemsState,
  statusVersionProblemsState,
  supersededTargetProblemsState,
  unknownProblemsState,
  unresolvedLinkProblemsState,
  valueKindProblemsState,
} from "../../model/index.js";
import {
  changedSinceStatusState,
  datedProblems,
  outdatedEvidenceProblemsState,
  outdatedRelationsState,
  sinceBaselineProblems,
} from "../../hints/index.js";
import type { SinceBaselineContext } from "../../hints/index.js";
import type { Restriction } from "../../model/index.js";
import type { Workspace } from "../../runtime/workspace.js";
import { derivationCycleProblemsState, noParentProblemsState } from "../../trace/index.js";
import {
  nestedVariantsState,
  supersededValidityProblemsState,
  targetNotCoreProblemsState,
} from "../../variants/index.js";
import { PRODUCT_VERSION } from "../../product.js";
import { pinnedVersionFinding, workspaceLayoutState } from "../../workspace/index.js";
import type { PinnedVersionFinding } from "../../workspace/index.js";
import { counted, listed, sentence } from "../answer.js";
import { skillProblems } from "../tool/guide/skill-check.js";

type Severity = Problem["severity"];

const RANK: Readonly<Record<Severity, number>> = { info: 0, warning: 1, error: 2 };

/**
 * The whole-workspace findings after the files themselves, in the order of their SRs. The one list
 * of them: tests that need every finding state take it from here. The outdated relations of SR-025
 * follow them (`outdatedRelationsState`): their state keeps findings, which get their dates per call.
 */
export const FINDING_STATES = [
  requiredProblemsState, // SR-015
  unknownProblemsState, // SR-016
  statusProblemsState, // ThomasBirkmaier/ReqSeq-archive#306
  statusVersionProblemsState, // SR-175 AK12
  statementProblemsState, // #667
  supersededTargetProblemsState, // SR-072
  supersededValidityProblemsState, // SR-040
  nestedVariantsState, // SR-039
  targetNotCoreProblemsState, // SR-041 AK8
  valueKindProblemsState, // SR-085
  itemLimitProblemsState, // SR-171
  criterionKeyProblemsState, // SR-204
  criterionValidityProblemsState, // SR-261 AK4
  criterionHoldingProblemsState, // SR-261 AK6
  relationTypeProblemsState, // SR-086
  relationLimitProblemsState, // SR-152
  duplicateIdProblemsState, // SR-088
  duplicateIdentifierProblemsState, // ThomasBirkmaier/ReqSeq-archive#305
  missingTargetProblemsState, // SR-089
  crossRepositoryTitleProblemsState, // SR-005 AK4
  unresolvedLinkProblemsState, // #176
  derivationCycleProblemsState, // SR-090
  noParentProblemsState, // SR-022 AK6
  evidenceProblemsState, // SR-028
  outdatedEvidenceProblemsState, // SR-025 AK4
] as const;

type Output = CommandOutput<"workspace.check">;

/**
 * SR-261 AK6 in a restricted check (SR-092): the warning of a criterion that holds nowhere only at a
 * changed requirement, the info about the views where none holds never; any other finding as the
 * restriction keeps it.
 */
const keptRestricted = (problem: Problem, restriction: Pick<Restriction, "changed">): boolean => {
  if (problem.code === "element.criteria-hold-nowhere-in-views") {
    return false;
  }
  return (
    problem.code !== "element.criterion-holds-nowhere" ||
    restriction.changed.some(
      (e) => e.id === problem.elementId && e.repository === problem.repository && e.file === problem.file,
    )
  );
};

/**
 * The problems at or above `severity`, and the findings below it counted by severity as `hidden`,
 * only when it leaves out at least one (an error is never left out).
 */
const shownOf = (findings: readonly Problem[], severity: Severity): Pick<Output, "problems" | "hidden"> => {
  const problems: Problem[] = [];
  const left: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const problem of findings) {
    if (RANK[problem.severity] >= RANK[severity]) {
      problems.push(problem);
    } else {
      left[problem.severity] += 1;
    }
  }
  // `severity === "info"` only narrows the type of `below`: at info nothing is left out.
  return left.warning + left.info === 0 || severity === "info"
    ? { problems }
    : { problems, hidden: { below: severity, warning: left.warning, info: left.info } };
};

/**
 * The next steps in this order, each only while `problems` shows its finding (`severity`, SR-019 AK5): "Pin ReqSeq
 * version" of the finding about the pinned ReqSeq version (SR-255 AK2, AK3), then the list of the open requirements
 * of their info (SR-230 AK2).
 */
const stepsOf = (
  pinned: PinnedVersionFinding | undefined,
  gaps: VerificationGaps,
  severity: Severity,
): NextStep[] => {
  const shows = (of: Severity): boolean => RANK[of] >= RANK[severity];
  return [
    ...(pinned?.next !== undefined && shows(pinned.problem.severity) ? [pinned.next] : []),
    ...(gaps.next !== undefined && shows("info") ? [gaps.next] : []),
  ];
};

/** SR-103: computed per call (a new baseline file changes them), not a state; none against an invalid metamodel. */
const sinceBaselineOf = async (
  workspace: Workspace,
  context: Omit<SinceBaselineContext, "workspace" | "shortIds">,
): Promise<readonly Problem[]> =>
  context.metamodel.valid
    ? sinceBaselineProblems({ ...context, workspace, shortIds: await workspace.get(shortIdState) })
    : [];

/** What a check of `input` reads first: the states, the changed files and the restriction to them. */
const checkedOf = async (ctx: CommandContext, input: CommandInput<"workspace.check">) => {
  const layout = await ctx.workspace.get(workspaceLayoutState);
  const metamodel = await ctx.workspace.get(metamodelState);
  const store = await ctx.workspace.get(elementStoreState);
  // Git first: a commit that is not here fails the call before anything is built (SR-092 AK2).
  const changed = await changedFiles(ctx.workspace.root, layout, input, ctx.signal);
  const versions = metamodel.valid ? await currentVersions(ctx.workspace) : undefined;
  const restriction =
    changed === undefined ? undefined : restrictTo(changed, { store, layout, metamodel, versions });
  return { layout, metamodel, store, changed, restriction };
};

export default defineCommand({
  name: "workspace.check",
  answer: (output) => {
    const count = (severity: string): number =>
      output.problems.filter((problem) => problem.severity === severity).length;
    const found = [
      [count("error"), "error"],
      [count("warning") + (output.hidden?.warning ?? 0), "warning"],
      [count("info") + (output.hidden?.info ?? 0), "info"],
    ] as const;
    const parts = found
      .filter(([n]) => n > 0)
      .map(([n, severity]) => (severity === "info" ? `${String(n)} info` : counted(n, severity)));
    const what = parts.length === 0 ? "found no problem" : `found ${listed(parts)}`;
    return sentence(
      output.checkedElements === undefined
        ? `The workspace check ${what}`
        : `Checked ${counted(output.checkedElements, "element")} and ${what}`,
    );
  },
  run: async (ctx, input): Promise<Output> => {
    const { layout, metamodel, store, changed, restriction } = await checkedOf(ctx, input);
    const keeps = (problem: Problem): boolean =>
      restriction === undefined ? true : restriction.keeps(problem) && keptRestricted(problem, restriction);
    // SR-255 AK2, AK3: kept like the layout's problems; the info of AK3 only in a full check.
    const pinned = pinnedVersionFinding(
      layout.file["reqseq-version"],
      PRODUCT_VERSION,
      changed !== undefined,
    );
    const findings: Problem[] = [
      ...layout.problems,
      ...metamodel.problems,
      ...(pinned === undefined ? [] : [pinned.problem]),
      ...(await repositoryMetamodelProblems(layout, metamodel)),
      ...(changed?.problems ?? []),
    ];
    for (const problem of store.problems) {
      if (keeps(problem)) {
        findings.push(problem);
      }
    }
    for (const state of FINDING_STATES) {
      for (const problem of await ctx.workspace.get(state)) {
        if (keeps(problem)) {
          findings.push(problem);
        }
      }
    }
    // Asked on every call: the criteria of records of an older version (SR-028 AK5, of Git) and SR-103.
    // SR-230 AK1, AK2, AK5: only in a full check (`restricted`), at the workspace or metamodel file (`evidence/gaps.ts`).
    const gaps = await verificationGaps(ctx.workspace, {
      layout,
      metamodel,
      store,
      restricted: changed !== undefined,
    });
    const perCall = [
      ...(await olderCriterionProblems(ctx.workspace)),
      ...(await sinceBaselineOf(ctx.workspace, { layout, metamodel, store })),
      ...gaps.problems,
      // SR-229 AK10: only in a full check, at the places of the skill files.
      ...(await skillProblems(ctx.workspace, { restricted: changed !== undefined })),
    ];
    for (const problem of perCall.filter(keeps)) {
      findings.push(problem);
    }
    const lowest = RANK[input.severity];
    // The elements changed since their status was set (SR-175 AK4), then the outdated relations: restricted
    // before their dates are asked, in one call, so a file both target and changed costs one walk.
    const outdated = [
      ...(await ctx.workspace.get(changedSinceStatusState)),
      ...(await ctx.workspace.get(outdatedRelationsState)),
    ].filter((f) => keeps(f.problem));
    // The dates are asked of Git only when the warnings are shown; for `ok` the problems suffice.
    const shown =
      RANK.warning < lowest ? outdated.map((f) => f.problem) : await datedProblems(ctx.workspace, outdated);
    for (const problem of shown) {
      findings.push(problem);
    }
    const shownProblems = shownOf(findings, input.severity);
    const next = stepsOf(pinned, gaps, input.severity);
    return {
      ok: !findings.some((p) => RANK[p.severity] >= RANK[input.failOn]),
      ...shownProblems,
      checkedElements: restriction?.selected.length ?? store.elements.length,
      ...(next.length === 0 ? {} : { next }),
    };
  },
  // The elements `checkedElements` counts (SR-224 AK4): those the restriction keeps, else every element.
  countedElements: async (ctx, input) => {
    const { store, restriction } = await checkedOf(ctx, input);
    return { elements: restriction?.selected ?? store.elements, incomplete: false };
  },
});
