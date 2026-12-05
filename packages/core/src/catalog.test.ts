import fs from "node:fs";
import path from "node:path";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import type {
  CatalogCommand,
  CommandContext,
  CommandDefinition,
  CommandEffect,
  CommandErrorClass,
  CommandErrorCode,
  CommandInput,
  CommandName,
  CommandOutput,
  InvokedOutput,
} from "./catalog.js";
import {
  COMMAND_ERROR_CLASSES,
  CommandError,
  commandErrorOrThrow,
  defineCommand,
  defineTestCommand,
  errorClass,
  lazyCommand,
} from "./catalog.js";
import type { CommandTypes, ElementListInput, WorkspaceStatusOutput } from "./generated/types.js";
import { loadContracts } from "./runtime/contracts.js";

const schemasDir = path.join(import.meta.dirname, "..", "..", "..", "schemas");

interface ErrorDef {
  readonly properties: { readonly code: { readonly enum: readonly string[] } };
}
const common = JSON.parse(fs.readFileSync(path.join(schemasDir, "common.schema.json"), "utf8")) as {
  readonly $defs: { readonly error: ErrorDef };
};

/** Every code of the generated union; the `Record` type of COMMAND_ERROR_CLASSES makes it exhaustive. */
const errorCodes = Object.keys(COMMAND_ERROR_CLASSES) as CommandErrorCode[];

describe("command definitions", () => {
  it("defines test-only commands with given types and returns them unchanged", () => {
    const def = defineTestCommand<{ readonly n: number }, string>({
      name: "test.count",
      run: (ctx, input) => {
        expectTypeOf(ctx).toEqualTypeOf<CommandContext>();
        expectTypeOf(input).toEqualTypeOf<{ readonly n: number }>();
        return Promise.resolve(String(input.n));
      },
    });
    expectTypeOf(def).toEqualTypeOf<CommandDefinition<{ readonly n: number }, string>>();
    expect(defineTestCommand(def)).toBe(def);
  });

  it("returns the definition unchanged, typed from the catalog entry its name picks", () => {
    const status = defineCommand({
      name: "workspace.status",
      answer: (output) => `Workspace ${output.name}.`,
      run: (_ctx, input) => {
        expectTypeOf(input).toEqualTypeOf<CommandInput<"workspace.status">>();
        return Promise.resolve({
          name: "w",
          repositories: [],
          metamodel: { repository: "w", path: "metamodel", valid: true },
          evidence: [],
          readOnly: false,
          problems: [],
        });
      },
    });
    expectTypeOf(status).toEqualTypeOf<CatalogCommand<"workspace.status">>();
    expectTypeOf(status.run).returns.toEqualTypeOf<Promise<CommandOutput<"workspace.status">>>();
    const def: CatalogCommand<"workspace.status"> = {
      name: "workspace.status",
      run: status.run,
      answer: (output, input, names) => status.answer(output, input, names),
    };
    expect(defineCommand(def)).toBe(def);
  });

  it("types input and output of every catalog command from the generated types", () => {
    expectTypeOf<CommandName>().toEqualTypeOf<keyof CommandTypes>();
    expectTypeOf<"element.list">().toExtend<CommandName>();
    expectTypeOf<"test.echo">().not.toExtend<CommandName>();
    expectTypeOf<CommandInput<"element.list">>().toEqualTypeOf<ElementListInput>();
    // A catalog `default` makes the property required: the input validator fills it in.
    expectTypeOf<ElementListInput["limit"]>().toEqualTypeOf<number>();
    // Also through $ref: filter.schema.json#/$defs/sortKey has `order` with a default.
    expectTypeOf<NonNullable<ElementListInput["sort"]>[number]["order"]>().toEqualTypeOf<"asc" | "desc">();
    expectTypeOf<ElementListInput>().pick<"withText">().toEqualTypeOf<{ readonly withText?: boolean }>();
    // `run` gives the output without `answer`, which `invoke` adds (SR-224 AK1).
    expectTypeOf<InvokedOutput<"workspace.status">>().toEqualTypeOf<WorkspaceStatusOutput>();
    expectTypeOf<CommandOutput<"workspace.status">>().toEqualTypeOf<Omit<WorkspaceStatusOutput, "answer">>();
    expectTypeOf<CommandEffect>().toEqualTypeOf<"read" | "write-files">();
    expectTypeOf<Parameters<CatalogCommand<"element.list">["run"]>>().toEqualTypeOf<
      [CommandContext, ElementListInput]
    >();
    // The checks above hold at compile time (`pnpm typecheck`); at run time, the command files the types come from.
    const commandFiles = fs.readdirSync(path.join(schemasDir, "commands"));
    expect(commandFiles).toContain("element.list.json");
    expect(commandFiles).not.toContain("test.echo.json");
  });
});

describe("CommandError", () => {
  it("commandErrorOrThrow gives a CommandError back and throws any other error again", () => {
    const refused = new CommandError("input.invalid", "No");
    expect(commandErrorOrThrow(refused)).toBe(refused);
    const bug = new TypeError("bug");
    expect(() => commandErrorOrThrow(bug)).toThrow(bug);
  });

  it("carries code and message", () => {
    const err = new CommandError("element.not-found", "No element SR-123456");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("CommandError");
    expect(err.code).toBe("element.not-found");
    expect(err.message).toBe("No element SR-123456");
    expect(err.details).toBeUndefined();
    expect(err.toJSON()).toEqual({ code: "element.not-found", message: "No element SR-123456" });
  });

  it("carries details and cause; the cause stays out of the error object", () => {
    const cause = new Error("disk");
    const err = new CommandError("internal", "failed", { command: "x.y" }, { cause });
    expect(err.details).toEqual({ command: "x.y" });
    expect(err.cause).toBe(cause);
    expect(JSON.parse(JSON.stringify(err))).toEqual({
      code: "internal",
      message: "failed",
      details: { command: "x.y" },
    });
  });

  it("serialises to the error object of common.schema.json", () => {
    const contracts = loadContracts({
      catalog: {
        "reqseq-catalog": 1,
        commands: [
          {
            name: "test.fail",
            title: "Test command",
            summary: "Always fails (test only).",
            effect: "read",
            stage: 1,
            implements: ["SR-080"],
            arguments: [],
            input: { type: "object" },
            output: { type: "object", $ref: "../common.schema.json#/$defs/error" },
          },
        ],
      },
    });
    const valid = contracts.validator("test.fail", "output");
    expect(valid(new CommandError("input.invalid", "bad").toJSON())).toBe(true);
    expect(valid(new CommandError("internal", "bad", { errors: [] }).toJSON())).toBe(true);
  });

  it("has the generated type of exactly the codes of common.schema.json#/$defs/error", () => {
    expectTypeOf(COMMAND_ERROR_CLASSES).toEqualTypeOf<
      Readonly<Record<CommandErrorCode, CommandErrorClass>>
    >();
    expect(errorCodes).toEqual(common.$defs.error.properties.code.enum);
  });
});

describe("error classes", () => {
  it("classify exactly the error codes, in schema order", () => {
    expect(errorCodes).toEqual(common.$defs.error.properties.code.enum);
  });

  it("map each code to the table of ADR-0009", () => {
    const byClass = (cls: string): string[] => errorCodes.filter((code) => errorClass(code) === cls);
    expect(byClass("input")).toEqual([
      "input.invalid",
      "ref.ambiguous",
      "relation.not-allowed",
      "variant.nested",
      "reqif.invalid",
      "reqif.unmapped",
    ]);
    expect(byClass("not-found")).toEqual([
      "ref.unknown",
      "workspace.not-found",
      "element.not-found",
      "git.commit-not-found",
      "file.folder-missing",
    ]);
    expect(byClass("conflict")).toEqual([
      "workspace.read-only",
      "element.read-only",
      "metamodel.meaning-unassigned",
      "baseline.uncommitted-changes",
      "baseline.exists",
      "file.exists",
      "reqif.conflict",
      "file.changed-on-disk",
      "file.faulty",
      "file.read-only",
      "file.not-regular",
      "agent.app-translocated",
      "agent.path-unsupported",
      "agent.cli-missing",
      "clients.not-done",
    ]);
    expect(byClass("unavailable")).toEqual(["git.unavailable"]);
    expect(byClass("not-implemented")).toEqual(["command.not-implemented"]);
    expect(byClass("internal")).toEqual(["internal"]);
  });
});

describe("lazyCommand", () => {
  const status = defineCommand({
    name: "workspace.status",
    run: (_ctx, input) => Promise.resolve({ input } as never),
    answer: (output, _input, names) => `Answer to ${JSON.stringify(output)} for ${names.type("need")}.`,
  });
  // `run` only passes the context on, so any object stands for it here.
  const ctx = {} as CommandContext;

  it("imports the module once, on the first call, also for calls at the same time (#178)", async () => {
    const importModule = vi.fn(() => Promise.resolve({ default: status }));
    const command = lazyCommand("workspace.status", importModule);
    expect(command.name).toBe("workspace.status");
    expect(importModule).not.toHaveBeenCalled();
    const input = {} as CommandInput<"workspace.status">;
    const [first, second] = await Promise.all([command.run(ctx, input), command.run(ctx, input)]);
    expect(first).toEqual({ input });
    expect(second).toEqual({ input });
    expect(await command.load()).toBe(status);
    expect(importModule).toHaveBeenCalledTimes(1);
  });

  it("gives the answer of the loaded module, and refuses before the module ran (SR-224 AK1)", async () => {
    const command = lazyCommand("workspace.status", () => Promise.resolve({ default: status }));
    const output = { name: "w" } as CommandOutput<"workspace.status">;
    const input = {} as CommandInput<"workspace.status">;
    const names = { type: (key: string) => `${key} by name`, element: (ref: string) => ref };
    expect(() => command.answer(output, input, names)).toThrow(
      "command workspace.status is asked for its answer before it ran",
    );
    await command.run(ctx, input);
    expect(command.answer(output, input, names)).toBe('Answer to {"name":"w"} for need by name.');
  });

  it("tries the import again after it failed", async () => {
    const importModule = vi
      .fn<() => Promise<{ readonly default: typeof status }>>()
      .mockRejectedValueOnce(new Error("not there"))
      .mockResolvedValue({ default: status });
    const command = lazyCommand("workspace.status", importModule);
    // Two calls at the same time share the failed import; the next call imports again.
    const failed = await Promise.allSettled([command.load(), command.load()]);
    expect(failed.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await command.load()).toBe(status);
    expect(importModule).toHaveBeenCalledTimes(2);
  });

  it("passes outputElements on to the module, and fails when the module has none (#1873)", async () => {
    const elements = { elements: [{ id: "a", repository: "system" }], incomplete: false };
    const listing = defineCommand({ ...status, outputElements: () => Promise.resolve(elements) });
    const input = {} as CommandInput<"workspace.status">;
    const lazy = lazyCommand("workspace.status", () => Promise.resolve({ default: listing }));
    expect(await lazy.outputElements?.(ctx, input)).toBe(elements);
    const without = lazyCommand("workspace.status", () => Promise.resolve({ default: status }));
    await expect(without.outputElements?.(ctx, input)).rejects.toThrow(
      "command workspace.status gives no output elements",
    );
  });

  it("passes countedElements on to the module, and fails when the module has none (#1915)", async () => {
    const elements = { elements: [{ id: "a", repository: "system" }], incomplete: false };
    const counting = defineCommand({ ...status, countedElements: () => Promise.resolve(elements) });
    const input = {} as CommandInput<"workspace.status">;
    const count = { field: "n", key: [] };
    const lazy = lazyCommand("workspace.status", () => Promise.resolve({ default: counting }));
    expect(await lazy.countedElements?.(ctx, input, count)).toBe(elements);
    const without = lazyCommand("workspace.status", () => Promise.resolve({ default: status }));
    await expect(without.countedElements?.(ctx, input, count)).rejects.toThrow(
      "command workspace.status gives no counted elements",
    );
  });
});
