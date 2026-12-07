// The command catalog is the only place where ReqSeq has program logic (ADR-0002).
// CLI, API, MCP server and app are generic adapters that call `invoke` (runtime/invoke.ts).
// See packages/core/README.md for how a command is written and registered.
import type { CommandCatalog, CommandErrorObject, CommandTypes, Problem } from "./generated/types.js";
import type { Workspace } from "./runtime/workspace.js";

// Types of the schemas are generated (generated/types.ts, `pnpm contracts:generate`, ADR-0003).
export type { CommandErrorObject, Problem };

/** JSON Schema (2020-12) as plain object. The schema files in schemas/ are the source. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** Whether a command only reads or also writes files in the working tree. Never Git (D-036). */
export type CommandEffect = CommandCatalog["commands"][number]["effect"];

/** Name of a catalog command, `group.action`. */
export type CommandName = keyof CommandTypes;

/** Input of a catalog command as `run` gets it: validated, with `default` values filled in. */
export type CommandInput<N extends CommandName> = CommandTypes[N]["input"];

/**
 * `T` without `answer`, for each member of a union (the outputs of `oneOf`); unlike `Omit`, it keeps the
 * named properties of a type with an index signature (`data.export`, whose output is a `$ref`).
 */
type WithoutAnswer<T> = T extends unknown
  ? { [K in keyof T as K extends "answer" ? never : K]: T[K] }
  : never;

/**
 * Output of a catalog command as its `run` gives it: without `answer`, which `invoke` adds from the
 * command's `answer` (SR-224 AK1).
 */
export type CommandOutput<N extends CommandName> = WithoutAnswer<CommandTypes[N]["output"]>;

/** Output of a catalog command as `invoke` gives it to every access, checked against the catalog in tests and debug builds. */
export type InvokedOutput<N extends CommandName> = CommandTypes[N]["output"];

/** Code of a command error (`common.schema.json#/$defs/error`). */
export type CommandErrorCode = CommandErrorObject["code"];

/** Machine-readable details of an error, e.g. the failed schema checks of `input.invalid`. */
export type CommandErrorDetails = NonNullable<CommandErrorObject["details"]>;

/**
 * Implementation of one command. Only the name and `run` live here; summary, effect, stage,
 * `implements` and the input and output schemas come from `schemas/commands/<name>.json`, so they
 * cannot drift from the contract. Product commands use `defineCommand`, which types `In` and `Out`
 * from the catalog; tests with test-only catalogs write the types themselves.
 */
export interface CommandDefinition<In, Out> {
  /** Name of the catalog entry, `group.action`; the file is `commands/<group>/<action>.ts`. */
  readonly name: string;
  /** Gets input that already passed the catalog input schema, with defaults applied. */
  readonly run: (ctx: CommandContext, input: In) => Promise<Out>;
  /**
   * The elements of the output field the catalog marks `x-elements: "answer"`, over all pages, without
   * building a page (`selection.output`, SR-224 AK5). Every command with such a field has it; `run` and
   * `outputElements` share the step that finds the elements, so a page never holds an element it lacks.
   */
  readonly outputElements?: (ctx: CommandContext, input: In) => Promise<OutputElements>;
  /**
   * The elements a number of the output marked `x-elements: "selection"` counts, over all pages, for
   * `selection.output.count` (SR-224 AK4); `count` is checked against the catalog. Every read command with
   * such a number has it (commands/registry.test.ts); `run` and this share the step that collects the
   * elements and the rule that sorts them, so each number of `run` is the size of what this gives. An entry
   * the output does not have gives no elements.
   */
  readonly countedElements?: (ctx: CommandContext, input: In, count: OutputCount) => Promise<OutputElements>;
  /**
   * The answer of an output (SR-224 AK1): one English sentence on what the command found,
   * counted or did, built from the output (with the short IDs `invoke` adds) and the input alone, so it
   * is the same through every access; no time relative to reading it. `invoke` puts it first in the
   * output as `answer`. `names` names what the metamodel defines, and the elements of the input, as
   * people read them. Every product command has one (`CatalogCommand`). It is optional only for the
   * commands of a test-only catalog (`defineTestCommand`), whose output schemas need no `answer`:
   * without it `invoke` gives the output as `run` returns it, which the output schemas of the product
   * catalog, all requiring `answer`, refuse.
   */
  answer?(output: Out, input: In, names: AnswerNames): string;
}

/**
 * How an answer names what the metamodel defines (SR-224 AK1): by the name people read, as problem
 * messages do (`System Requirement SR-0000b1`), never by its key.
 */
export interface AnswerNames {
  /** The name of the type `key` in the metamodel; the key itself for a type it does not have. */
  type(key: string): string;
  /**
   * The element `ref` names (a UUID, short ID or identifier, with the `repository` and `file` of `copy`
   * when the command takes them, as `resolveRef` does) as a sentence names it: by its identifier, else
   * its short ID, so a UUID and a short ID give the same sentence (#1998); `ref` as given when it names
   * no one element, or the states the command resolved it with are no longer there.
   */
  element(
    ref: string,
    copy?: { readonly repository?: string | undefined; readonly file?: string | undefined },
  ): string;
}

/** What `outputElements` gives: the elements, each once, in any order, and whether the output is `incomplete` (SR-006 AK2). */
export interface OutputElements {
  /**
   * By repository and UUID, as `selection.output` matches them with the elements of the store; with `file`
   * (a record of the store), only that copy of a UUID found twice (SR-088), so a number that counts one copy
   * lists one.
   */
  readonly elements: readonly { readonly id: string; readonly repository: string; readonly file?: string }[];
  readonly incomplete: boolean;
  /**
   * The view the elements were counted in, for a number that depends on one (a verification degree, #1915),
   * shaped as `View` of the variants block, which `catalog` does not import.
   */
  readonly view?:
    | { readonly kind: "core" }
    | { readonly kind: "variant"; readonly variant: { readonly id: string; readonly repository: string } };
}

/**
 * A number of an output named for `selection.output.count` (SR-224 AK4): its path as `outputFields` gives it,
 * and one key per list it is in, outermost first (runtime/output-count.ts).
 */
export interface OutputCount {
  readonly field: string;
  readonly key: readonly Readonly<Record<string, unknown>>[];
}

/**
 * Whether `entry` of a list of an output is the one `key` names by the key fields `fields` of the list: each
 * has the same value in both, compared by type, a field neither has included (runtime/output-count.ts).
 */
export const matchesKey = (
  entry: unknown,
  key: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): boolean =>
  typeof entry === "object" &&
  entry !== null &&
  fields.every((field) => (entry as Readonly<Record<string, unknown>>)[field] === key[field]);

/**
 * Runs the read command `command` with `input` for `selection.output` and gives its `outputElements`, as `invoke`
 * would run it: the same input check and defaults, the same local path rule, the caller's signal, and no
 * recorded access (SR-117). Errors keep their code and name their fields under `selection.output.input`.
 */
export type OutputElementsReader = (
  command: string,
  input: unknown,
  count?: { readonly field: string; readonly key?: readonly Readonly<Record<string, unknown>>[] },
) => Promise<OutputElements>;

/** Implementation of the catalog command `N`, typed from its catalog schemas. */
export interface CatalogCommand<N extends CommandName> extends CommandDefinition<
  CommandInput<N>,
  CommandOutput<N>
> {
  readonly name: N;
  answer(output: CommandOutput<N>, input: CommandInput<N>, names: AnswerNames): string;
}

/** Any command, whatever its input and output types (what the registry stores). */
export type AnyCommand = CommandDefinition<never, unknown>;

/**
 * Where the workspace of an MCP server comes from (SR-161 AK5): the start option it was named or searched with,
 * the list of recently opened workspaces at or after the start, or a switch (SR-271), with the time where AK5
 * asks for one. `WorkspaceSource` keeps it.
 */
export type WorkspaceOrigin = NonNullable<CommandOutput<"tool.info">["workspace"]["origin"]>;

/** Everything a command may touch. `invoke` creates one per call. */
export interface CommandContext {
  /** State of the workspace the call is for (metamodel, elements, caches); one object per root. */
  readonly workspace: Workspace;
  /** Aborted when the caller goes away (closed window, cancelled request). */
  readonly signal: AbortSignal;
  /**
   * The local path rule of the call's access (SR-142). `invoke` checks the `localPath` fields of the
   * input itself; a command passes every further path it takes from file content (an image a ReqIF
   * file names, the target of a mapping) through `check` before it reads or writes there.
   */
  readonly localPaths: LocalPaths;
  /** The output elements of another read command, for `selection.output` (`OutputElementsReader`); `invoke` builds it per call. */
  readonly readOutputElements: OutputElementsReader;
  /**
   * Where the workspace comes from: set only for a call through the MCP server that names one
   * (`InvokeContext.origin`), so that only `tool.info` over MCP names it (SR-161 AK5).
   */
  readonly origin?: WorkspaceOrigin;
}

/** A local path and the input field (or file content) it comes from, as `LocalPaths.check` names it. */
export interface LocalPathUse {
  /** The input name (`file`, `changedFiles[1]`), or what a derived path comes from. */
  readonly field: string;
  /** Absolute, or relative to the workspace root. */
  readonly path: string;
}

/**
 * Through the command line and the app every local path is accepted; through any other access (API,
 * MCP server) only one inside the repositories of the workspace (SR-142, ADR-0009). `check` rejects
 * with `input.invalid` naming every refused path, before anything is read or written there.
 */
export interface LocalPaths {
  check(uses: readonly LocalPathUse[]): Promise<void>;
  /**
   * The home folder that `~` at the start of a typed path stands for (`~`, `~/…`, and `~\…` on Windows):
   * set only in the app, whose prompt has no shell to expand it (SR-143). `invoke` expands the `localPath`
   * fields of the input with it before the command runs;
   * without it `~` is an ordinary name (the command line, whose shell expands it, and API and MCP).
   */
  readonly home?: string;
  /**
   * Set only for a command that takes every local path through an access that confines the others (the web UI's
   * `workspace.init`, `UNCONFINED_COMMANDS` of `invoke`): the rule of that access for the workspace the command
   * creates, which a further file it writes beside that workspace passes (SR-227 AK8, SR-248 AK4).
   */
  readonly confinedTo?: (workspace: Workspace) => LocalPaths;
}

/**
 * What kind of failure a code is, so every adapter maps codes with one table (ADR-0009 "Errors"):
 * - `input`: the request itself is wrong (fix the input and retry).
 * - `not-found`: something the request names does not exist (element, workspace, folder).
 * - `conflict`: the request is fine, but the state of the workspace or a file refuses it.
 * - `unavailable`: a tool ReqSeq needs is missing on this machine (Git).
 * - `not-implemented`: the command is in the catalog, but this version does not implement it yet (ThomasBirkmaier/ReqSeq-archive#303).
 * - `internal`: a bug in ReqSeq, or a call aborted by its caller (`details.aborted`).
 *
 * CLI: `internal` is exit code 3, every other class exit code 2 (ThomasBirkmaier/ReqSeq-archive#124). API and MCP: ThomasBirkmaier/ReqSeq-archive#125.
 */
export type CommandErrorClass =
  "input" | "not-found" | "conflict" | "unavailable" | "not-implemented" | "internal";

/** The class of every code; the `Record` type makes a new code of the schema fail to compile until it is classified. */
export const COMMAND_ERROR_CLASSES: Readonly<Record<CommandErrorCode, CommandErrorClass>> = {
  "input.invalid": "input",
  "ref.unknown": "not-found",
  "ref.ambiguous": "input",
  "workspace.not-found": "not-found",
  "workspace.fixed": "conflict",
  "workspace.read-only": "conflict",
  "element.read-only": "conflict",
  "element.not-found": "not-found",
  "metamodel.meaning-unassigned": "conflict",
  "relation.not-allowed": "input",
  "variant.nested": "input",
  "baseline.uncommitted-changes": "conflict",
  "baseline.exists": "conflict",
  "file.exists": "conflict",
  "reqif.invalid": "input",
  "reqif.unmapped": "input",
  "reqif.conflict": "conflict",
  "git.unavailable": "unavailable",
  "git.commit-not-found": "not-found",
  "file.changed-on-disk": "conflict",
  "file.faulty": "conflict",
  "file.read-only": "conflict",
  "file.not-regular": "conflict",
  "file.folder-missing": "not-found",
  "agent.app-translocated": "conflict",
  "agent.path-unsupported": "conflict",
  "agent.cli-missing": "conflict",
  "command.not-implemented": "not-implemented",
  internal: "internal",
};

/** The class of an error code (COMMAND_ERROR_CLASSES). */
export const errorClass = (code: CommandErrorCode): CommandErrorClass => COMMAND_ERROR_CLASSES[code];

/**
 * A real error of a command call (not a finding: findings are returned as `problems`).
 * Every adapter maps `code` the same way (ADR-0002 rule 4, ADR-0009).
 */
export class CommandError extends Error {
  readonly code: CommandErrorCode;
  readonly details: CommandErrorDetails | undefined;

  constructor(
    code: CommandErrorCode,
    message: string,
    details?: CommandErrorDetails,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CommandError";
    this.code = code;
    this.details = details;
  }

  /** The error object as the schema defines it; `cause` and the stack stay internal. */
  toJSON(): CommandErrorObject {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details };
  }
}

/**
 * `error` when it is a `CommandError`, for a command that turns a refusal into a problem and goes
 * on; any other error is a bug and is thrown again.
 */
export const commandErrorOrThrow = (error: unknown): CommandError => {
  if (error instanceof CommandError) {
    return error;
  }
  throw error;
};

/**
 * Define the implementation of a catalog command; the file default-exports the result (see
 * commands/index.ts). The name picks the catalog entry, which types `input` and the result of `run`:
 * `defineCommand({ name: "workspace.status", run: async (ctx, input) => ... })`.
 */
export const defineCommand = <N extends CommandName>(def: CatalogCommand<N>): CatalogCommand<N> => def;

/** A catalog command whose module is imported on its first call (`lazyCommand`). */
export interface LazyCommand<N extends CommandName> extends CatalogCommand<N> {
  /** Imports the module once and gives its command; the registry test checks it against the file. */
  readonly load: () => Promise<CatalogCommand<N>>;
}

/**
 * Register a command whose module is imported on its first call, for commands whose dependencies
 * would slow down every start (#178): `lazyCommand("reqif.import", () => import("./reqif/import.js"))`.
 * The module's default export must be the command `N`, which the types check. An import that could
 * not find or read the module is not kept, so the next call tries again; Node itself keeps a module
 * whose evaluation threw and rethrows that error.
 */
export const lazyCommand = <N extends CommandName>(
  name: N,
  importModule: () => Promise<{ readonly default: CatalogCommand<N> }>,
): LazyCommand<N> => {
  let loading: Promise<CatalogCommand<N>> | undefined;
  let loaded: CatalogCommand<N> | undefined;
  const load = (): Promise<CatalogCommand<N>> => {
    loading ??= importModule().then(
      (module) => {
        loaded = module.default;
        return module.default;
      },
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    );
    return loading;
  };
  return {
    name,
    load,
    run: async (ctx, input) => (await load()).run(ctx, input),
    outputElements: async (ctx, input) => {
      const { outputElements } = await load();
      if (outputElements === undefined) {
        throw new Error(`command ${name} gives no output elements`);
      }
      return outputElements(ctx, input);
    },
    countedElements: async (ctx, input, count) => {
      const { countedElements } = await load();
      if (countedElements === undefined) {
        throw new Error(`command ${name} gives no counted elements`);
      }
      return countedElements(ctx, input, count);
    },
    // `invoke` asks for the answer only after `run`, which loaded the module.
    answer: (output, input, names) => {
      if (loaded === undefined) {
        throw new Error(`command ${name} is asked for its answer before it ran`);
      }
      return loaded.answer(output, input, names);
    },
  };
};

/**
 * Define a command for a test-only catalog (`loadContracts({ catalog })`), whose names are not in the
 * generated `CommandTypes`: input and output types are given, `ctx` is typed as for `defineCommand`.
 * `defineTestCommand<EchoInput, EchoOutput>({ name: "test.echo", run: async (ctx, input) => ... })`.
 * For tests only; product commands use `defineCommand`.
 */
export const defineTestCommand = <In, Out>(def: CommandDefinition<In, Out>): CommandDefinition<In, Out> =>
  def;

// The names of the catalog groups for people (#2201): the command line's help and the docs command index
// show them in place of the keys before the dot of a command name; a group named by a glossary term uses its
// english-term (#1428).

/** The name for people of each catalog group, by its key. */
export const CATALOG_GROUP_NAMES: Readonly<Record<string, string>> = {
  workspace: "Workspace",
  tool: "ReqSeq",
  metamodel: "Metamodel",
  element: "Elements",
  relation: "Relations",
  trace: "Traceability",
  hint: "Hints",
  filter: "Saved filters",
  perspective: "Perspectives",
  evidence: "Verification",
  data: "Data",
  variant: "Variants",
  baseline: "Baselines",
  reqif: "ReqIF",
  html: "HTML export",
};

const GROUP_NAMES = new Map(Object.entries(CATALOG_GROUP_NAMES));

/** The name for people of the catalog group `key`, or the key itself for a group without one (test commands). */
export const catalogGroupName = (key: string): string => GROUP_NAMES.get(key) ?? key;
