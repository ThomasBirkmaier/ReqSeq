# @reqseq/core

All program logic of ReqSeq (ADR-0002). CLI, API, MCP server and app are adapters that only call `invoke`.

## Calling a command (adapters)

```ts
import { CommandError, Workspace, invoke } from "@reqseq/core";

const workspace = new Workspace(root); // one object per workspace root, kept for the process
try {
  const output = await invoke("element.get", { ref: "SR-46fb54" }, { workspace, signal });
} catch (error) {
  if (error instanceof CommandError) {
    // error.toJSON() is common.schema.json#/$defs/error: { code, message, details? }
  }
}
```

`invoke(name, input, { workspace, signal?, access?, origin? })`:

1. Looks up the implementation. A catalog command without implementation gives `command.not-implemented` ("Command X is not implemented yet"), a name outside the catalog `input.invalid` ("Unknown command: X").
2. Copies the input, fills in `default` values from the catalog schema and validates it with Ajv against the entry's `input` schema in `schemas/commands/<name>.json`. `$ref`s like `../common.schema.json#/$defs/uuid` resolve against `schemas/*.schema.json`. A mismatch gives `input.invalid` with `details.errors` (`path`, `keyword`, `message`, `params` per check). `run` is not called.
3. Through every access but `cli` and `app` (`UNCONFINED_ACCESSES`), the local paths of the input (every `localPath` field of its schema, `runtime/local-path-fields.ts`) must lie inside the repositories of the workspace (SR-142, `workspace/local-paths.ts`, ADR-0009 "Local paths"), else `input.invalid` with `details.reason` `outside-repositories`, and `run` is not called. `UNCONFINED_COMMANDS` names the exceptions per access: through `ui` (the web UI, ADR-0020) `workspace.listFolder` and `workspace.init` take any path. Without `access` nothing is confined.
4. A `write-files` command whose catalog entry has `whileReadOnly: "refuse"` is refused with `workspace.read-only` while the workspace is read-only (`src/metamodel/access.ts`, SR-011 AK3; ADR-0002 rule 5); `details.problems` gives the reasons, and `run` is not called. `whileReadOnly: "allow"` (`workspace.init`, which creates the workspace) runs.
5. Runs the command through `Workspace.runCommand`: `write-files` commands of one workspace run one after the other, each starting once the one before it has ended, so calls that arrive at the same time (API, MCP server, app) read what the one before wrote and no change of a successful call is lost (SR-166, #686); read commands do not wait. Calls `run(ctx, input)` with `ctx = { workspace, signal, localPaths, readOutputElements, origin? }` (`origin`, where the workspace comes from, only when the access is `mcp` and the call names one, `ORIGIN_ACCESSES`, SR-161 AK5; `localPaths.check` confines a path the command derives from file content the same way, and does nothing for `cli` and `app`; `readOutputElements` runs another read command for `selection.output`, with `selection.output.count` the elements of one of its numbers, which a command marked `"selection"` gives through `countedElements`, ADR-0002 rule 4), then, for an output whose schema has a `next` list of `common.schema.json#/$defs/nextStep`, leaves out each next step in the workspace of the call whose command is refused while that workspace is read-only (`withRunnableSteps`, `runnableSteps` of `src/metamodel/access.ts`, SR-226; a step in another workspace, such as the new one of `workspace.init`, is the command's to check; an optional `next` with no step left is left out), then gives each problem of the output that names an element (`elementId`) the short ID of that element (`elementShortId`, ThomasBirkmaier/ReqSeq-archive#315; `runtime/element-short-ids.ts`) and, when it has one, its identifier (`elementIdentifier`, ThomasBirkmaier/ReqSeq-archive#305); the same for the target it names (`targetId`: `targetShortId`, `targetIdentifier`, #172; only for a target the producer resolved, which names its repository in `targetRepository`, so a target is never guessed). Where an output holds problems follows from its output schema (every reference to `common.schema.json#/$defs/problem`, `problemLocator`), never from the command name, so no command adds the field itself. The short IDs are those the workspace has built, else built in memory from its element store and metamodel when both are built (a check against an invalid metamodel needs no short IDs of its own); nothing is read, and the field is left out when the store or the metamodel is not built or the element is not in the store (ADR-0008). Problems kept in workspace states are not changed: a changed output is a copy. Last, the output gets the command's answer first, as `answer` (SR-224 AK1): `answer(output, input)` of the command builds it from that output and the input alone, so it is the same through every access.
6. Maps failures: a thrown `CommandError` passes through unchanged; anything else becomes `internal` with the message `Internal error in X` and `details.cause`: the name, the Node code and the first line of the message of the original error, absolute paths replaced by `<workspace>/…` or `<path>` (`internalError` and `internalCause` in `runtime/internal-cause.ts`, which adapters use for a failure outside `invoke` too; ADR-0009). The original error, its stack included, is only in `cause`, never in what adapters send. An abort (the signal fired, or an `AbortError`) is `internal` with `details.aborted: true` (ADR-0009).
7. With output validation on (`REQSEQ_VALIDATE_OUTPUT=1`, always in tests via `vitest.config.ts`, and in debug builds) the output is checked against the entry's `output` schema; a mismatch is `internal`.
8. `access` names the access the call comes through (`cli`, `api`, `mcp`, `app`, `ui`; each adapter passes its own). Through `mcp` (`ORIGIN_ACCESSES`) alone, `invoke` hands the command `origin`, where the workspace comes from (SR-161 AK5); through every other access it is dropped. `AccessName` is not the `access` enum of `activity.schema.json`: `ui` is never written there, because it is not followed. After a successful call through the API or the MCP server (`FOLLOWED_ACCESSES`) on a workspace with a cache folder, the element the call names is recorded in the background as the last access of the copy (SR-117, `model/activity.ts`, `docs/model-store.md` "Agent activity"). Recording never changes the output or the error and nothing waits for it.

Findings are never thrown: commands return them as `problems` (`common.schema.json#/$defs/problem`). Adapters map a `CommandError` code with `errorClass(code)` (`input`, `not-found`, `conflict`, `unavailable`, `not-implemented`, `internal`; the table is `COMMAND_ERROR_CLASSES`); how each class becomes an exit code, HTTP status or MCP tool error is ADR-0009.

`cacheFolder(root)` (workspace block, `src/workspace/cache.ts`) is the cache folder of a working copy, `<OS cache>/reqseq/<sha256 of the canonical root>` (absolute, symbolic links resolved, lower case on Windows; ADR-0008, SR-081 AK2); `writeCacheFile(folder, name, text)` writes a private file there (mode 0600, through `writePrivateFile` of the files block), e.g. `api.json` of the local API (ADR-0009), `readCacheFile` reads one back (`undefined` when missing) and `removeCacheFile` removes one (through `removePrivateFile`). `lockCacheFile(folder, name)` takes the lock `<name>.lock` next to a cache file (`lockPrivateFile` of the files block, `src/files/lock.ts`: exclusive create, mode 0600, with the process ID and `created`; stale when that process does not run (`processRuns`) or `created` is more than `LOCK_STALE_MS` away from now; one breaker at a time through `<name>.lock.break`) and resolves `undefined` while another process holds it, also while a lock file its folder still lists cannot be opened (EPERM or EBUSY; on Windows pending deletion or held open, #1944): a refused create is tried up to three times and then counts as held, a refused read is dated by the file's modification time, so a young lock counts as held and an old one is broken and taken; `release()` removes only its own lock and never rejects.

`jsonChunks(value, { indent: 0 | 2 })` (files block, `src/files/json-text.ts`, #277) gives exactly the text of `JSON.stringify(value, null, indent || undefined)` in chunks of about 1 MB (`JSON_CHUNK_LENGTH`), never one string of the whole, for outputs larger than V8 holds in one string (about 512 MB; `data.export` at N-036). It descends by size: every plain object and array is walked, and a subtree goes to the native `JSON.stringify` once `jsonByteLength(subtree, atMost)` (UTF-8 bytes of the compact JSON, counted with an early stop) says it fits one chunk. It follows `JSON.stringify`'s rules (`toJSON(key)`, left-out values, `TypeError` for BigInt and cycles); a value that gives no text gives no chunk. Adapters write the chunks one by one; `writeFileAtomic` takes them as a function that gives a new iterable per pass.

`jsonLines(output, entry.jsonLines)` (files block, `src/files/json-lines.ts`, #319) gives the JSON Lines of an output whose catalog entry has `jsonLines` (ADR-0002 rule 1): per item of the named top-level array one compact JSON object and LF, the named top-level fields first (those the output gives), then the item's keys; one native `JSON.stringify` per line, joined into chunks of about 1 MB. The CLI (`--jsonl`) and the API (`Accept: application/x-ndjson`) send these bytes; `data.export` is the only such command, and an evaluation selects (SR-061 AK2) instead of exporting everything.

`findWorkspaceRoot(start)` (workspace block, `src/workspace/root.ts`) returns the nearest folder from `start` upwards that holds `reqseq-workspace.yaml` (`WORKSPACE_FILE`), or `undefined`; adapters use it when no workspace is given (ADR-0009). `PRODUCT_NAME` and `PRODUCT_VERSION` come from the root `package.json` (embedded by `pnpm contracts:generate`), so every access reports the same version. `contracts.schemas` are the schemas that `$ref`s of the catalog resolve against; adapters that read input schemas (CLI flags) use them.

Adapters share one runtime per process: `getCommandRuntime()` returns it (created with the defaults on first use) with the catalog (`contracts.commands`, for CLI subcommands, API routes and MCP tools) and the implemented commands (`commands`). `configureCommandRuntime(options)` sets it, e.g. with `validateOutput`: adapters configure before the first call; replacing it later is for tests. `createCommandRuntime({ commands, contracts, validateOutput })` builds a separate one with other implementations or another catalog (`loadContracts({ catalog })`); tests use it for test-only commands.

## Writing a command (SR work)

1. The catalog entry exists in `schemas/commands/<name>.json` (name, `title` for people, summary, effect, for a write command `whileReadOnly` with its reason, stage, implements, `arguments`, input and output schema), and its name is in `order` of `schemas/commands/catalog.header.json`, by convention at the end of its group. `title` is the MCP tool title and the heading of the command's reference page; `arguments` lists every top-level input field once, the required ones first, with the source a prompt completes it from (`{ field, complete, of? }`, ADR-0002 rule 1, checked by `scripts/contracts/catalog-checks.mjs`). Changing it is a contract change (ADR-0002 rule 1). The history of an entry before the split into one file per command (#528) is in `git log -- schemas/commands/catalog.json`.
2. Write `src/commands/<group>/<action>.ts`:

   ```ts
   import { defineCommand } from "../../catalog.js";

   export default defineCommand({
     name: "element.get",
     answer: (output, _input, names) => sentence(`${named(output.element)} is of type ${names.type(output.element.type)}`),
     run: async (ctx, input) => {
       // input: ElementGetInput, the result must be ElementGetOutput; both come from the catalog.
       const store = ctx.workspace.get(elementStore); // per-workspace state, see below
       // ...
     },
   });
   ```

   The definition has only `name`, `answer` and `run`. `answer` gives the answer of an output (SR-224 AK1): one English sentence on what the command found, counted or did, from the output (with the short IDs `invoke` adds) and the input only, with no time relative to reading it, naming a type by its name in the metamodel and an element of the input by its identifier or short ID through `names` (`AnswerNames`), never a type by its key; `invoke` puts it first in the output, so `run` returns the output without it (`CommandOutput<N>`; the output with it is `InvokedOutput<N>`). The words the sentences share are in `src/commands/answer.ts`. Summary, effect and schemas come from the catalog, so they cannot drift. The name picks the catalog entry, and `input` and the result of `run` get its generated types (`CommandInput<"element.get">`, `CommandOutput<"element.get">`; see "Generated types"), so a command never writes its own interfaces for them. `input` has already passed the schema, with defaults filled in. The compiler reports extra properties in the result only where it checks object literals against a declared type: write the return type (`Promise<CommandOutput<"element.get">>`) to get that; otherwise the output check in tests catches them. Tests with a test-only catalog use `defineTestCommand<In, Out>({ name, run })`, which takes the types instead of a catalog name; without `answer`, `invoke` gives such a command's output as `run` returns it.
3. Import it in `src/commands/index.ts` and add it to `commands` (sorted by name). A command whose dependencies would slow down every start (the ReqIF commands and their Markdown converter) is listed as `lazyCommand(name, () => import("./group/action.js"))` instead, which imports its module on the first call (#178). Every `.ts` file in a group folder is taken as a command, so helpers belong in the blocks (`src/model/`, `src/metamodel/`, ...), not next to the commands.
4. `src/commands/registry.test.ts` checks that files, the list and the catalog agree: every file is registered under the name of its path (a lazy entry by the module it imports), every implementation has a catalog entry, and every catalog command of a completed stage (`COMPLETED_STAGES`) has exactly one implementation. Stages 1–6 ended with v0.6 and are all in `COMPLETED_STAGES`; milestones add nothing there.
5. Errors: `throw new CommandError("element.not-found", "No element SR-46fb54", { ref })`. Codes are `CommandErrorCode`, the generated union of `common.schema.json#/$defs/error`; a new code goes into the schema (then `pnpm contracts:generate`) and into `COMMAND_ERROR_CLASSES` in the same PR (its `Record<CommandErrorCode, ...>` type does not compile until the code is classified). Problems use `ProblemCode` from `#/$defs/problemCode` the same way.

## Workspace state

All state lives in the `Workspace` object of its root (ADR-0002 rule 7); there are no globals, so two copies of a workspace never share anything (SR-081). A block defines its state at module level and gets it lazily:

```ts
import { defineWorkspaceState } from "../runtime/workspace.js";

// Async state: create returns a Promise; every caller gets the same one, a rejected one is dropped.
export const metamodelState = defineWorkspaceState("metamodel", (ws) => loadMetamodel(ws.root));

export const modelState = defineWorkspaceState("model", async (ws) => buildModel(await ws.get(metamodelState)), {
  dependsOn: [metamodelState], // reset of the metamodel resets the model too
  dispose: async (model) => (await model).stopWatcher(), // on reset and close, only after a successful build
});

await ctx.workspace.get(modelState); // created on first use, then kept
await ctx.workspace.reset(metamodelState); // e.g. after the watcher saw a change: drops metamodel and model
await workspace.close(); // adapters, when the workspace is closed: disposes everything
```

`new Workspace(root, { cacheFolder })` reads nothing; with `cacheFolder` (the CLI passes `cacheFolder(root)`) the element store is loaded through the model cache there (below), without it every load reads all files and nothing is written outside the working tree (the default for tests). State is built when a command first asks for it. `reset` and `close` remove the values at once and then dispose them one by one, dependents first (independent states newest first). They wait for pending async builds and skip builds that rejected, so they never fail with a build's error. Every disposal runs even if one fails; then they reject with an `AggregateError`. A `get` during a reset may build new state while the old one is still being disposed. A rejected async build is dropped without resetting its dependents. After `close`, `get` throws. `peek(key)` gives the current value without building it; `replace(key, from, to)` sets a new value only while the current one is still `from`, resets the dependents and then disposes `from` (the watcher's file-by-file update of the store, SR-007).

## Generated types

`src/generated/types.ts` holds the TypeScript types of all schemas and catalog commands, written by `pnpm contracts:generate` (`scripts/contracts/types.mjs`) and checked by `pnpm contracts:check`; never edit it, never write a type by hand that mirrors a schema (ADR-0003). `@reqseq/core` exports all of them.

- File formats: `WorkspaceFile`, `MetamodelFile`, `ElementFile`, `BaselineFile`, `DataExportFile`, ... (root of `schemas/<name>.schema.json`).
- `$defs`: shared ones of `common.schema.json` by their name (`Uuid`, `ShortId`, `ElementRef`, `Version`, `Key`, `Problem`, `ProblemCode`, ...; renamed where a name would shadow a global: `error` is `CommandErrorObject`, `date`/`dateTime` are `IsoDate`/`IsoDateTime`, `selection` is `ElementSelection`), others prefixed with their file (`FilterCondition`, `MetamodelType`, `WorkspaceRepository`, `DataExportElement`).
- Commands: `<Group><Action>Input` and `...Output` (`ElementGetInput`), and `CommandTypes` from name to both. `catalog.ts` builds on it: `CommandName`, `CommandInput<N>`, `CommandOutput<N>`, `CatalogCommand<N>`, `CommandErrorCode`, `CatalogEntry` (`runtime/contracts.ts`, from `catalog.meta.schema.json`).
- An input type is what `run` gets: a property with a `default` is required (`ElementListInput.limit` is `number`), because the input validator fills it in, also through `$ref` and `allOf`. A referenced `$defs` entry that reaches a default is used in inputs as `<Name>WithDefaults` (`FilterSortKeyWithDefaults`, `order` required); the plain type stays for outputs and files. Below `anyOf`/`oneOf` (and in `if`/`then`/`else`) the type keeps such properties optional; Ajv may still fill them, which optional covers.
- Formats, patterns and lengths are not types: a `Uuid` is a `string`. Values come from validated input or from the command itself; the output check in tests catches the rest.

## Blocks

One file per block, so you read only the area you work on. Update the file of the block you change.

- [Workspace block (`src/workspace/`)](docs/workspace.md)
- [Metamodel block (`src/metamodel/`)](docs/metamodel.md)
- Model block (`src/model/`): [store, watcher, short IDs, current versions](docs/model-store.md), [value kinds, required properties, statuses, metamodel changes](docs/model-checks.md), [writing, reading, status, bulk update, supersede, relations](docs/model-write.md), [superseded targets, duplicates, relation targets and types](docs/model-findings.md)
- [Checking the whole workspace (`workspace.check`, SR-019)](docs/workspace-check.md)
- [Variants block (`src/variants/`)](docs/variants.md)
- [Trace block (`src/trace/`)](docs/trace.md)
- [Graph block (`src/graph/`)](docs/graph.md)
- [Query block (`src/query/`)](docs/query.md)
- [Hints block (`src/hints/`)](docs/hints.md)
- Evidence block (`src/evidence/`): [records, folders, state, index](docs/evidence-records.md), [status and degree](docs/evidence-status.md), [views and export](docs/evidence-views.md)
- [Baselines block (`src/baselines/`): reading, creating, showing and comparing baseline files](docs/baselines.md)
- ReqIF block (`src/reqif/`): [model and parser](docs/reqif.md), [mapping files](docs/reqif-mapping.md)
- [Displays block (`src/displays/`, `@reqseq/core/displays`): the display models the web UI and the HTML export share](docs/displays.md)
- HTML export block (`src/html-export/`): [pages, safe content and the export folder](docs/html-export.md)
- [Markdown of the editor (`src/markdown-edit/`, `@reqseq/core/markdown-edit`)](docs/markdown-edit.md)
- [Git reader (`src/git/reader.ts`)](docs/git.md)
- [Docs-site block (`src/docs-site/`): the offline documentation site, request to file, CSP](docs/docs-site.md)
- [Version date (`src/model/version-date.ts`)](docs/version-date.md)

## Schemas at runtime

`loadContracts()` uses `src/generated/contracts.json`: all `schemas/*.schema.json`, the catalog meta schema and the catalog in one JSON module, written by `pnpm contracts:generate` and checked by `pnpm contracts:check`. So the package needs no `schemas/` folder at run time (ADR-0014) and works from `src/` without a build. After changing a schema or the catalog, run `pnpm contracts:generate`. Validation uses the Ajv options of `scripts/contracts/load.mjs` plus ajv-formats, except that the bundled schemas and catalog are not checked against their meta-schemas again at run time: `pnpm schemas:check` does it on every pull request, and the validators are built on first use, so a start pays for neither (#178). A catalog passed in (tests) is still checked. The title of every problem kind (SR-224 AK6) is not in the bundle but on its own, as `src/generated/problem-titles.json`, and exported as `@reqseq/core/problem-titles` (`problemTitle`), so the display models, and through them the pages of the web UI, head a group of problems by it without loading the schemas.

## Tests

Tests that need a workspace on disk use `createFixtureWorkspace` from `@reqseq/testkit` (files, fixture cases, Git repositories with deterministic commits); see `fixtures/README.md`. Only `testkit` spawns `git` for tests; in `core` only the `git` module may spawn processes and only `files` writes to disk.
