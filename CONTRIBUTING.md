# How ReqSeq is built

This repository is built almost entirely by Claude agents, against its own specification in `spec/`. The rules they follow are in [CLAUDE.md](CLAUDE.md), the way of working from need to release in [docs/process.md](docs/process.md), the architecture in [docs/architecture/](docs/architecture/README.md) and the decisions on how to build it in [docs/adr/](docs/adr/).

Each acceptance criterion with the method Test has a test named after it (`[SR-036/AK-k7f3] ...`, with the criterion's key), which `pnpm trace-check` enforces, and every pull request checks `spec/`.

Build and test with Node 22.12 or later and pnpm: `pnpm install`, `pnpm build`, `pnpm test`. The checks a pull request must pass are in [.claude/skills/verify/SKILL.md](.claude/skills/verify/SKILL.md).

| Folder | Content |
|---|---|
| `spec/` | The specification, a ReqSeq workspace. Changed only with ReqSeq, see [spec/README.md](spec/README.md). |
| `docs/guide/` | The user documentation's hand-written pages, built into a site by `packages/docs` (`pnpm docs:build`, ADR-0017) |
| `docs/architecture/`, `docs/adr/` | arc42 (short), architecture decision records |
| `schemas/` | JSON Schemas for all file formats, OpenAPI, MCP tool list |
| `packages/` | `core`, `cli`, `api`, `mcp`, `web` (the pages of the web UI, ADR-0020), `shell` (the desktop shell, ADR-0021), `docs` (the documentation site), `testkit` (shared test helpers) |
| `reqseq-practices/` | The ways of working agents keep, a ReqSeq workspace taken from the practices shelf, see [reqseq-practices/README.md](reqseq-practices/README.md) |
| `verification/` | Records for analysis, inspection and demonstration |
| `toolchain/` | `junit/` connects a test tool that writes JUnit XML (SR-063); `packaging/` builds the release archives; `reqif/` lists the ReqIF 1.2 XSDs that CI downloads and pins by hash for the tests |
| `fixtures/` | Small test data per system requirement, generator for large data sets |
| `scripts/` | `trace-check`, `spec-migrate` (the one-time migration from Logseq), `spec-export` (obsolete) |

## New catalog command

Besides `schemas/commands/<name>.json`, its line in `catalog.header.json` and its implementation in `packages/core/src/commands/` (listed in `index.ts`), a new command needs an entry in these registries, which tests and checks read:

- `SCENARIOS` in `packages/core/src/commands/scenarios.test-helper.ts`: the calls the answer test and the tests of the product rules (no delete, no status change, Git read-only) run; a write command also needs its scenarios in `packages/core/src/commands/no-delete.test.ts`.
- The subject of its access in `packages/core/src/model/activity.test.ts` (SR-117).
- An example input in `schemas/examples/commands/<name>.json`, or a reason in `WITHOUT_EXAMPLE` of `packages/docs/src/command-examples.ts`.
- Each integer output field that counts no elements in `NOT_ELEMENT_COUNTS` of `scripts/contracts/output-checks.mjs`, with its reason; one that counts elements is marked `x-elements` (SR-224 AK4).
- Its cross-access scenarios in `packages/cli/test/cross-access/scenarios/<group>/<command>.ts`.

Then run `pnpm contracts:generate`.

References of the form `ThomasBirkmaier/ReqSeq-archive#N` point to issues and pull requests of an earlier repository that is not public.
