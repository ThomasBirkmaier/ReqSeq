# ADR-0016: Strictest compiler settings, strict lint and coverage thresholds

Status: Accepted · Based on: D-051 · In force from the start of coding · Amended 2026-10-27 (ThomasBirkmaier/ReqSeq-archive#537): React components (`.tsx`) are out of the coverage threshold · Amended 2026-10-28 (ThomasBirkmaier/ReqSeq-archive#752): 80 % per adapter package, core stays 100 % · Changed by [ADR-0021](0021-desktop-shell.md) (#2376): gates for the Rust code of the desktop shell · The Electron app (`packages/app`) named here was removed (#2310), and with it every `.tsx` file; the rules for both stay for the record, and `packages/web` (ADR-0020) and `packages/shell` (ADR-0021) have their own

## Context

Agents write almost all of the code and merge on their own (D-051). Gates that a machine checks are the only review that never gets tired. The rule: the strictest warnings, a strict linter and full coverage are mandatory.

## Decision

**Compiler.** `tsconfig.base.json` enables every strictness option TypeScript offers: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `noPropertyAccessFromIndexSignature`, `allowUnreachableCode: false`, `allowUnusedLabels: false`, `forceConsistentCasingInFileNames`, `erasableSyntaxOnly`, `verbatimModuleSyntax`. TypeScript has no warnings, only errors, so every finding fails `pnpm typecheck`.

**Lint.** ESLint with `typescript-eslint` `strictTypeChecked` and `stylisticTypeChecked` (type information through the project service), plus `switch-exhaustiveness-check`, `strict-boolean-expressions`, `explicit-module-boundary-types`, `consistent-type-imports`, `prefer-readonly`, `eqeqeq`, `curly`, `no-console` (product code), `complexity` 15, `max-depth` 4, no `TODO`/`FIXME` comments. `--max-warnings 0`: a warning fails like an error. `eslint-disable` and `@ts-expect-error` need a written reason in the same comment.

**Coverage.** `pnpm test:coverage` (Vitest, v8 provider) must reach **100 % lines, branches, functions and statements per file** in every package except the adapters (`packages/core`, where logic and risk live, `packages/testkit` and any new package), and **80 % aggregated per package** for the adapters `packages/cli`, `packages/api`, `packages/mcp` and, until #2310, the `.ts` modules of `packages/app` (ThomasBirkmaier/ReqSeq-archive#752). Core holds the logic and the risk (ADR-0002); in the thin adapters 100 % mostly produced tests for the number without insight. The product owner weighs quality highly, but not above every cost, and does not want tests written only to reach a number. trace-check stays the hard gate: every acceptance criterion with method Test has a test. CI measures coverage and its thresholds on Ubuntu on every push to a pull request, and on macOS in the platform lane (ADR-0011); on Windows the unit tests run without coverage, because tests of symbolic links, special files and execute bits are skipped there and the per-file 100 % cannot be reached on that system (#304). Below a threshold the job fails. Files that no test loads count as uncovered. The 100 % globs are written as "every package except the four adapters", so a new package is under 100 % without a config change; Vitest skips files that no glob matches.
- Mutation samples are an occasional local check on changed core files when a change is risky, never part of CI (ThomasBirkmaier/ReqSeq-archive#753).
- Coverage ignore comments (`/* v8 ignore ... */`) are allowed only for code that cannot run on the current platform (for example a Windows-only branch on Linux) and only with a reason in the comment. The code review rejects any other use.
- Electron code (`packages/app`, removed by #2310) counted too. Its logic lived in testable modules (`.ts`, 80 % for the package, logic that belongs to core moves there); Playwright tests covered the UI flows. If a part cannot be measured, a `task` issue without SR documents it before it is excluded, and the product owner decides on it there.
- `packages/web`, the pages of the web UI (ADR-0020), is measured and reported but has no threshold, like the `.tsx` components below; Playwright tests per area of the UI are its evidence, and logic it would need belongs in core.
- React components (`.tsx`, all of them in `packages/app`, removed by #2310) are measured and reported, but have no threshold (ThomasBirkmaier/ReqSeq-archive#537). Playwright and the `[SR-xxx/AK-<key>]` tests are the evidence for them; a component test is written where it checks behaviour, never only to reach a coverage number. Logic that a component needs goes into a `.ts` module, which is under the threshold of its package.
- Repository scripts under `scripts/` (export, trace check, contracts) are tooling, not product code. They are linted and tested but not under the 100 % threshold.

**Workflows.** actionlint (with shellcheck on every bash `run:` script) and zizmor (offline) check `.github/` with no open finding (#2608; pins in ADR-0015). A finding is fixed, or suppressed in place with a written reason: an actionlint ignore in `.github/actionlint.yaml`, a `# zizmor: ignore[<audit>]` or `# shellcheck disable=` comment.

**Format.** One formatter per language: Prettier for TypeScript, JavaScript, JSON and YAML, rustfmt for Rust (ADR-0021), shfmt for the shell scripts (#2730).

**Gate.** All of this runs in the required checks `static` (typecheck, lint, format, workflow lint, shell format) and `checks` (unit tests with coverage) of ADR-0011 (#303; from ThomasBirkmaier/ReqSeq-archive#566 to #303 both in `checks`). Agents never lower a threshold, disable a rule globally or add an ignore pattern to get green; such a change is an ADR change announced to the product owner.

## Consequences

- Tests grow with the code from the first line; untested branches are visible in every PR.
- Type-aware lint is slower; acceptable at this size, revisit if lint exceeds a few minutes.
- 100 % coverage proves that code ran, not that it is right. The `[SR-xxx/AK-<key>]` tests and the code review stay the main check.
- Review 2026-10-27 (ThomasBirkmaier/ReqSeq-archive#537): no documented case where a coverage gap alone revealed a real bug; 17 bugs were found in code with 100 % coverage. The gate mostly removed unreachable fallbacks and made edge cases tested. For components it cost about 7k lines of happy-dom mount tests for 3.9k lines of `.tsx`, next to the Playwright tests, so the components left the threshold.

## Rejected

- 90 % or per-package thresholds for core: leave room for untested code exactly where it hurts. Since ThomasBirkmaier/ReqSeq-archive#752 the adapters have a per-package threshold, because they hold no logic of their own (ADR-0002); the `.tsx` components (ThomasBirkmaier/ReqSeq-archive#537) have none.
- Warnings as information only: agents ignore them under time pressure.
