// How-to pages (SR-140 AK3): each shows its task in the CLI, the API and MCP, in a section `## CLI`, `## API` and
// `## MCP`; where the task is not possible in an access, its section says so. A page may have a section `## Web UI`
// before them, where the web UI offers the task. The names a section uses must exist in this build: API paths with their
// body fields (`http` blocks in `## API`) and MCP tools with their arguments (`json` blocks with a `name` in `## MCP`),
// and the input of each call must match the input schema of its command, so a reader's call is not refused for its form.
import { COMMANDS_PATH } from "@reqseq/api";
import type { CatalogEntry, Contracts } from "@reqseq/core";
import { toolName } from "@reqseq/mcp";
import type { GeneratedContracts } from "./access.js";
import { ACCESSES } from "./access-tabs.js";
import type { GuidePage } from "./examples.js";

/** The folder of the how-to pages below docs/guide/. */
export const HOW_TO_FOLDER = "how-to";

/** The section headings of the accesses, in this order. */
export { ACCESSES };

/** The sections every how-to page has: those of the accesses but the web UI. */
export const REQUIRED_ACCESSES: readonly string[] = ACCESSES.filter((access) => access !== "Web UI");

/** What the accesses of this build offer: the input fields of each command. */
export interface AccessNames {
  /** Command name to the fields of its input (the MCP tool's input schema). */
  readonly inputs: ReadonlyMap<string, ReadonlySet<string>>;
  /** Why the input schema of a command refuses `input`, one text per error; none when it takes it. */
  readonly violations: (command: string, input: unknown) => readonly string[];
}

type InputError = NonNullable<ReturnType<Contracts["validator"]>["errors"]>[number];

/** `<fileSha256 of the answer>`: a page's stand-in for a value of an earlier answer, which no pattern takes. */
const isPlaceholder = ({ keyword, data }: InputError): boolean =>
  keyword === "pattern" && /<[^<>]+>/.test(String(data));

/** The part of the contracts of core that checks an input (`Contracts.validator`). */
export type InputValidators = Pick<Contracts, "validator">;

/** The names of the accesses: the commands with an API path and an MCP tool. */
export function accessNames(
  commands: readonly CatalogEntry[],
  generated: GeneratedContracts,
  contracts: InputValidators,
): AccessNames {
  const inputs = new Map<string, ReadonlySet<string>>();
  for (const { name } of commands) {
    const tool = generated.mcpTools.tools.find((candidate) => candidate.name === toolName(name));
    if (tool !== undefined && generated.openapi.paths[`${COMMANDS_PATH}/${name}`] !== undefined) {
      inputs.set(name, new Set(Object.keys(tool.inputSchema?.properties ?? {})));
    }
  }
  return {
    inputs,
    violations: (command, input) => {
      const valid = contracts.validator(command, "input");
      // A copy: the validator fills defaults in.
      valid(structuredClone(input));
      return (valid.errors ?? [])
        .filter((error) => !isPlaceholder(error))
        .map((error) => `${error.instancePath} ${String(error.message)}`.trim());
    },
  };
}

/** The level-2 sections of a page by heading, each with its lines (fenced blocks included). */
function sections(text: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current: string[] | undefined;
  let fence: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark !== undefined && (fence === undefined || line.trim() === fence)) {
      fence = fence === undefined ? mark : undefined;
    }
    const heading = fence === undefined && mark === undefined ? /^## (.+?)\s*$/.exec(line)?.[1] : undefined;
    if (heading !== undefined) {
      current = [];
      found.set(heading, current);
    } else {
      current?.push(line);
    }
  }
  return found;
}

/**
 * The fenced blocks of `lang` in the lines of a section, each as its text. The fence may be longer than three
 * characters or use `~`, and attributes may follow the language (`title="..."`), so no such block is passed over.
 */
function fenced(lines: readonly string[], lang: string): string[] {
  const found: string[] = [];
  let open: { fence: string; lines: string[] } | undefined;
  for (const line of lines) {
    const text = line.trim();
    if (open === undefined) {
      const fence = new RegExp(`^(\`{3,}|~{3,})${lang}(?:\\s.*)?$`).exec(text)?.[1];
      open = fence === undefined ? undefined : { fence, lines: [] };
    } else if (text === open.fence) {
      found.push(open.lines.join("\n"));
      open = undefined;
    } else {
      open.lines.push(line);
    }
  }
  return found;
}

/** The JSON of a block, or the problem that it is no JSON. */
function parseJson(where: string, text: string): { value: unknown } | { problem: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (error) {
    return { problem: `${where}: no valid JSON: ${(error as Error).message}` };
  }
}

/** The problems of an input for `command`: fields it does not have, else what its input schema refuses. */
function fieldProblems(where: string, command: string, input: unknown, names: AccessNames): string[] {
  const fields = names.inputs.get(command);
  if (fields === undefined) {
    return [`${where}: no command ${command} in the API and MCP`];
  }
  const given = input ?? {};
  const unknown = Object.keys(given).filter((key) => !fields.has(key));
  return unknown.length > 0
    ? unknown.map((key) => `${where}: ${command} has no input ${key}`)
    : names.violations(command, given).map((text) => `${where}: ${command} refuses its input: ${text}`);
}

/** The problems of an `http` block of `## API`: a request line `POST /v1/commands/<name>`, then an optional body. */
function requestProblems(where: string, block: string, names: AccessNames): string[] {
  const [head = "", ...rest] = block.split("\n");
  const command = new RegExp(`^POST ${COMMANDS_PATH}/(\\S+)$`).exec(head.trim())?.[1];
  if (command === undefined) {
    return [`${where}: an http block starts with POST ${COMMANDS_PATH}/<command>, not "${head}"`];
  }
  // The headers end at the first blank line; the body follows.
  const blank = rest.findIndex((line) => line.trim() === "");
  const body =
    blank < 0
      ? ""
      : rest
          .slice(blank + 1)
          .join("\n")
          .trim();
  const input = parseJson(where, body === "" ? "{}" : body);
  return "problem" in input ? [input.problem] : fieldProblems(where, command, input.value, names);
}

/**
 * The problems of a `json` block of `## MCP` that is a tool call, `{ "name": ..., "arguments": {...} }`; another
 * block, such as a client configuration, has no `name` and is no call.
 */
function toolCallProblems(where: string, block: string, names: AccessNames): string[] {
  const parsed = parseJson(where, block);
  if ("problem" in parsed) {
    return [parsed.problem];
  }
  const call = (parsed.value ?? {}) as { name?: unknown; arguments?: unknown };
  if (call.name === undefined) {
    return [];
  }
  const command = [...names.inputs.keys()].find((name) => toolName(name) === call.name);
  return command === undefined
    ? [`${where}: no MCP tool ${JSON.stringify(call.name)}`]
    : fieldProblems(where, command, call.arguments, names);
}

/** What a how-to page lacks or names wrongly; empty when it shows its task in every access. */
export function howToProblems(page: GuidePage, names: AccessNames): string[] {
  const found = sections(page.text);
  const problems: string[] = [];
  for (const access of REQUIRED_ACCESSES) {
    const lines = found.get(access);
    if (lines === undefined || lines.every((line) => line.trim() === "")) {
      problems.push(
        `${page.path}: no section "## ${access}" with its steps, or why it is not possible there`,
      );
    }
  }
  for (const block of fenced(found.get("API") ?? [], "http")) {
    problems.push(...requestProblems(`${page.path}: ## API`, block, names));
  }
  for (const block of fenced(found.get("MCP") ?? [], "json")) {
    problems.push(...toolCallProblems(`${page.path}: ## MCP`, block, names));
  }
  return problems;
}

/** Checks every how-to page of the guide; throws with all problems. Returns how many pages it checked. */
export function checkHowTos(pages: readonly GuidePage[], names: AccessNames): number {
  const howTos = pages.filter((page) => page.path.startsWith(`${HOW_TO_FOLDER}/`));
  const problems = howTos.flatMap((page) => howToProblems(page, names));
  if (problems.length > 0) {
    throw new Error(`docs: how-to pages\n${problems.join("\n")}`);
  }
  return howTos.length;
}
