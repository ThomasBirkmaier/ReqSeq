# ReqSeq

ReqSeq is an offline requirements tool (core, CLI, API, MCP server, web UI), built against its own specification in `spec/` until every system requirement is shown by a test. `CONTRIBUTING.md` has the layout, and `docs/process.md` shows the way of working from need to release.

This file is the starting point. It holds the rules that apply to every change, and says where the rest is.

## Before you start

| Before … | read |
| --- | --- |
| a change to `spec/` | skill `spec-change` |
| a wish, a question or a bug that could change an element in `spec/`, before the first question, mockup or card | skill `spec-change` (its steps) and Issues below |
| fixing a bug against an AK | Issues below (bugs take the short path) |
| a step with ReqSeq's commands on `spec/` | skill `managing-requirements` (ReqSeq writes it; `spec-change` and the evidence rule under Traceability go first) |
| every push | skill `verify` |
| opening, reviewing or merging a PR, or a release | skill `merge` |
| architecture work | `docs/architecture/README.md` and the ADRs of your area |
| work in `packages/core` | its README and only the part under its `docs/` you work on (ADR-0008 and ADR-0010 are split the same way) |

Skills are in `.claude/skills/<name>/SKILL.md`. A session that starts outside this checkout may list them as `reqseq:<name>`, or not at all; then read the file. The review is the built-in `/code-review`, plus `/security-review` for file access, the UI server and the desktop shell's host code, or dependencies.

## Sources of truth

- `spec/` is the specification, a ReqSeq workspace. It is German; where a quote is allowed (Repository text), quote it verbatim and do not translate. Read it with `node packages/cli/dist/bin.js element get SR-036 --workspace spec` after `pnpm build`. Change elements and the metamodel with ReqSeq (the metamodel commands of SR-236 to SR-240), in a PR of its own; the header comment of the metamodel, the workspace file and `spec/README.md` are edited by hand (`spec-change`), except the pinned ReqSeq version in the workspace file, which the version PR of a release sets with ReqSeq, the one PR outside a spec PR that changes the workspace file (`merge`, Release).
- Decisions in `spec/decision/` say what to build, and ADRs in `docs/adr/` say how. An ADR never contradicts a decision.
- If a system requirement is unclear, incomplete or contradicts another one, open a `question` issue with the question and your assumption, and carry the assumption in the PR. When the product owner answers, the answer goes into the spec (`spec-change`), and the PR that closes the question names the element. Never resolve a spec question silently in code. Do not create component requirements; they come with the architecture (D-059).
- The SR in `spec/` wins over an issue text; the PR says where they differ.

## Product rules that are easy to break

- ReqSeq never opens network connections (SR-078). Tests run with the network blocked.
- ReqSeq reads Git and never writes to it (D-036).
- ReqSeq never deletes elements. It supersedes them (D-045).
- The status of an element is set only by people; the tool never changes it (D-030). The verification status is computed (SR-031).
- Every function is available in the app, CLI, API and MCP, with the same result (D-029, SR-080). New functions start in `schemas/commands/<name>.json`, listed in `catalog.header.json`, with one implementation in `packages/core/src/commands/`. No logic goes into `cli`, `api` or `mcp` (ADR-0002).
- Performance: the thresholds an AK names hold for 50,000 requirements (N-036). Other rows of the nightly record are for comparison and start no work.
- No backward compatibility for formats, files and outputs, except for stored user data since v0.7.2 (versions, evidence records, baselines). Ask the product owner before writing compatibility code.

## Repository text

- Everything in the repository and on GitHub is English: code, comments, commits, PRs, issues, ADRs, docs and UI texts (UI: D-019). Exceptions: `spec/`, proper names, a verbatim quote of the German spec where a question depends on its wording, and the German spec content the README animation shows (`docs/guide/images/ui-tour.gif`, ADR-0017).
- Business-model topics (licensing terms, prices, revenue, customers, sponsoring, consulting, sales, marketing) never go into this repository, neither into `spec/` nor into issues, PRs, commits, ADRs or docs. A wish with a product function behind it is entered as that function only, worded for the user of the tool. The exception is the license itself: `LICENSE` and the License section of the README hold the terms the product owner gives, word for word, without the reasons or the model behind them.
- State what applies and why, in neutral words: no person, no date of a decision, and no wording like "decided by" or "product owner decision" (in German text likewise no „Entscheidung des Produktverantwortlichen“). Give a reason only where a source states it. Where a reader needs the source, link the issue or PR that settled it; git history shows when. No verbatim chat quotes, no times of chat messages, no project or thread links and no names from the chat. Allowed are the session links in attribution lines and the attribution line the platform requires at the top of a PR body, "Requested by … · project thread" with its link; reviewers do not flag them.
- A bare `#N` is an issue or PR of this repository. A reference to an issue or PR of the repository before the move (2026-10-29 06:00 UTC; this repository starts at #1 then) carries its name, `ThomasBirkmaier/ReqSeq-archive#N` (#338).
- User docs (`docs/guide/`, and the schema and metamodel descriptions the reference is generated from) state only what the spec (glossary, needs, SRs, decisions), an ADR or the code says. A term means what its glossary entry says; take no framing from an issue title or a plausible guess. An SR, decision or ADR cited in the docs says what it is cited for. A statement without such a source is left out, or the gap becomes a `question` issue; where the code contradicts the spec, the docs follow neither until a `bug` or `question` issue settles it.
- English text (UI, commands, messages, docs, schema descriptions) names a glossary term by the `english-term` of its entry or its short form (metamodel), and uses no word that is another term's `english-term` for it (#1428).
- Keep PR texts, issues, plans and docs short: the substance, no filler, no repeated summary.

## Issues

The way of working (picture in `docs/process.md`):

- **One issue is one task that one PR finishes.** A task that needs several PRs becomes an `epic` with sub-issues (`POST /repos/{owner}/{repo}/issues/{n}/sub_issues`); the epic closes when its sub-issues are closed: the PR of the last sub-issue carries `Closes #<epic>` as well.
- **Open an issue only** for a bug shown by a reproduction or a failing test (also a red CI job the PR did not cause, before its re-run: `merge`), an AK of an SR that is not met, an issue of the reviewed cut of a spec change (`spec-change`, step 8), a question for the product owner, or a task the product owner asks for. Anything smaller is fixed in the same PR, or noted in its description. An idea becomes a draft SR in the package of its topic, not an issue (`spec-change` says when). One problem per issue. Nothing creates issues for SRs in bulk.
- **Title:** what is different afterwards (feature, task) or what is wrong (bug), in the user's words, with a distinctive keyword first, about 70 characters, no prefix. A question about an AK: `SR-149 AK1: order of package groups?`
- **Body:** it opens with 1–3 sentences without jargon on what a user notices and why it matters, understandable without other issues or threads. An issue that implements AKs, or a bug that breaks one, has the line `SR: SR-112 (AK1, AK2)` instead of a copy of the AK.
- **Labels:** exactly one type (`bug`, `feature`, `task`, `question`), one area where the main change is (`core`, `cli`, `api`, `mcp`, `app` for the web UI and the desktop shell, `spec`, `dev`), and one priority (`P1` must, `P2` should, `P3` could). `needs-human` while the issue waits for the product owner, `epic` for a cut task, `agent:working` while an agent works on it. The origin (pilot, dogfooding, security review) goes into the text, not into a label. `scripts/labels.sh` is the list; `project-sync` fills the board from the labels, so change labels, never project fields.
- **Milestone:** one per version x.y, plus one per fix release x.y.z the product owner plans; its description states its goal and exit criterion. Every open issue has one. A step of an open epic becomes its sub-issue and has the epic's milestone. A P1 bug (a flake seen a second time included) gets the lowest open version, a fix release x.y.z included, which takes no other issue; any other bug or flake gets the lowest open version x.y, and v1.0 takes no bugs. Any other issue gets the open version whose goal it serves, else the lowest open one. A milestone whose version is released takes no new issue, even while it is still open for acceptance. The product owner moves issues between milestones, and opens the next milestone with its goal and exit criterion when a version x.y is released.
- **Closing:** the merged PR closes its issue with `Closes #`. A close without a PR (duplicate, not planned) needs the product owner's explicit approval and a reason.
- Issues labelled `needs-human` wait. **Before the first change for an issue, set `agent:working` on it** (`gh api -X POST repos/ThomasBirkmaier/ReqSeq/issues/<n>/labels -f 'labels[]=agent:working'`): the board shows an issue "In Progress" only through this label. The workflow `issue-working` also sets it on each open issue a PR closes (`Closes #`) and removes it when the PR is closed. Remove it yourself when you stop without a PR.
- **Bugs take the short path:** a bug without an SR is fixed without a dependency check. A bug against an AK first lists the SR's parents and children (`trace related parents --refs <SR>` and `trace related children --refs <SR>`) and runs one `element search` per term of the AK, then is fixed. A fix that needs an interpretation of the AK wording becomes a `question` (`docs/process.md`).
- If ReqSeq behaves badly while you use it and you can reproduce it, open a `bug` issue with the reproduction and say in the text that it came from own use.

## Traceability

- Commits follow Conventional Commits; the body ends with `Implements: SR-036` (one line per SR, taken from the issue's SR line) and `Refs #<issue>`. The PR body has `Closes #<issue>` and a "Verification" section. The PR title starts with the SR ID only when the PR completes the SR, and its author runs `pnpm trace-check --require SR-036` first; a PR for one task of an SR names the SR in its body only.
- Each acceptance criterion with method Test has a test named `[SR-036/AK-k7f3] ...`, with the criterion key from the element file in `spec/` (`key:` of its entry in `acceptance-criteria`), never its number (SR-029 AK13; `pnpm trace-check` and `evidence enrich-junit` refuse `[SR-036/AK2]`). Prose keeps the number: "SR-036 AK2" in issues, PRs, comments and docs (AK counted from 1 in the order of the spec file). Other methods get a record in `verification/SR-036.md`, which a person confirms at milestone acceptance. ReqSeq computes the verification status from these test names, the CI evidence and the records, not from issues or labels.
- `pnpm trace-check` must pass; it reads no PR text. A PR text must not name an SR ID that is not in `spec/` yet.
- `spec/evidence/ci/` holds the test evidence of the spec, written only by `evidence.yml` through its own pull requests (`verification/README.md`). They merge themselves without an agent review; agents leave them alone and never write there by hand.

## Quality gates (ADR-0016)

Strict typecheck, lint with zero warnings, format, workflow lint (actionlint with shellcheck, and zizmor, with no open finding), and unit test coverage of 100 % per file in every package except the adapters (`core`, `testkit`, new ones) and 80 % per adapter package (`cli`, `api`, `mcp`), the pages of the web UI (`packages/web`) without threshold. CLI e2e, trace-check, offline, cross-access and license and security audit run in CI, and performance at night. Never lower a threshold, switch off a lint rule or a compiler option, or add an ignore to get green. `eslint-disable`, `@ts-expect-error`, `v8 ignore`, `zizmor: ignore` and `shellcheck disable` need a written reason. Check while you work with `pnpm typecheck` and `pnpm vitest run <file> --reporter=dot`; the full list before a push is in `verify`.

## Traps

- GitHub has no GraphQL from cloud sessions, so `gh issue ...` and `gh pr ...` fail with 403, and a hook stops them there. Use the GitHub MCP tools or `gh api repos/ThomasBirkmaier/ReqSeq/...` (REST).
- Hooks in `.claude/settings.json` (`scripts/hooks/`) block hand edits of tool-written files and run Prettier on each edited file. `.mcp.json` starts the ReqSeq MCP from `packages/cli/dist` of the checkout the session starts in (needs `pnpm build` there) and context7 for library docs.
- Do not read `schemas/generated/` or `packages/core/src/generated/` unless you debug the generator. Regenerate them with `pnpm contracts:generate`. Merge `main` into a branch with `pnpm merge:main` (`merge`).
- Keep code platform-neutral (paths via `node:path`, CRLF-safe), because CI checks every ready PR and main on Linux, macOS and Windows.

## How we work

- Plan only risky changes: an ADR or the architecture, a schema or file format, catalog design shared by several SRs, performance, security, and every spec change to the content of an element (a new or superseding element, a changed title, text or acceptance criterion, a new or removed relation; not confirming outdated relations, setting a status, or fixing a typo). Post a plan of about a page on the issue (for a spec change without one, in the thread) and have it reviewed once at effort high before building; for a content change of the spec the plan is a concept with its edge cases, reviewed by an independent second agent before it goes on a decision card. A content change that alters what the app shows or how it is operated is shown to the product owner as a clickable mockup before its wording is approved, unless the product owner waives it, and the issues cut from a spec change are checked against its concept before work on them starts. The steps are in `spec-change`.
- About one focused test per acceptance criterion, plus what the coverage threshold needs. Update the docs the change makes outdated (package README, block file under `packages/core/docs/`, CLI help). Implementation PRs never change `spec/`.
- Opus at effort medium by default; implementing agents run as `implementer` (`.claude/agents/`) where the session lists it. Opus runs at effort high only for the review of a risky plan or concept, the code review of a risky change, and the check of review findings against code and tests (`docs/process.md`). Fable runs only as the read-only agent `fable-reviewer`, started by an Opus thread, in three standing cases: the reading step of a spec review the product owner asks for, the review of the concept of a content change of the spec, and the check of its wording (`spec-change`); and for another reading task when the product owner asks for it, with the date of that request in the agent's prompt. Threads use it for the standing cases without asking; the product owner names Opus in the task to change that.
- An approval covers only the step it was asked for: approving a mockup or a concept does not approve a wording, an issue cut, a status or the implementation. Stop and ask the product owner only when you cannot continue without them, or before a step that cannot be undone, here or on GitHub: deleting an issue, a release, an unmerged branch, or a file outside version control that you did not write; force-pushing or rewriting history; changing branch protection or access. Removing a tracked file in a pull request is an ordinary change. Reading, read-only GitHub calls, the checks of `verify`, retries, re-running failed jobs, `agent:working`, comments on your task's issues and PRs, and the steps of `merge` need no approval. Open points of a wish for the spec follow `spec-change`: ask first.
- **One card for clear recommendations.** When a thread has two or more questions for the product owner at the same time and each has a clear recommendation, it lists them in one message (question, recommendation, reason in one line each) and puts one decision card after it: "Take all recommendations" or "Decide one by one". "Take all recommendations" accepts each listed recommendation as written and nothing more; on "Decide one by one" the thread posts a card per question. A question without a clear recommendation, a choice that changes the goal, a step that cannot be undone, and a status or the acceptance of an element get a card of their own. The card of `spec-change` step 6 stays as it is.
- Agents commit and merge on their own, also for `.claude/`, `.github/`, `schemas/`, `docs/` and this file. `main` requires checks, so every change goes through a pull request: small, one SR each unless SRs are inseparable, branched from `main`, merged on green CI after one review by a second agent whose blocking findings are fixed (`merge`). Every PR is assigned to the product owner (`default-assignee`), which is how they follow it; PRs are opened under their account, so GitHub allows no review request. Rule, skill and doc changes that belong to no SR or code PR are bundled into one PR per half day (ThomasBirkmaier/ReqSeq-archive#722).
