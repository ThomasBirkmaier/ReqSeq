// Output of the CLI. `--json` prints exactly the command output (SR-019 AK3), `--yaml` all of it as
// YAML; the default is the compact form of `present.ts`, styled only on a terminal (`style.ts`, #988):
// output stays plain text in pipes and logs, and `--json` and `--yaml` are never styled. `--json` and `--yaml` come in pieces (`jsonOutput`, `yamlOutput`), never as one
// string, since an output such as `data.export` at N-036 is larger than V8 holds in one (#277).
import type { CatalogEntry, CommandError } from "@reqseq/core";
import { jsonChunks } from "@reqseq/core";
import { stringify } from "yaml";
import type { PartFlag } from "./fields.js";
import { inputFields } from "./fields.js";
import type { Style } from "./style.js";
import { PLAIN } from "./style.js";
import type { CallSite } from "./present/next.js";
import { isNextSteps, nextLines } from "./present/next.js";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/**
 * The command output as JSON, unchanged (`null` when a command returned nothing), and a line break:
 * the text of `JSON.stringify(output, null, 2)` in chunks of about 1 MB (`jsonChunks` of core).
 */
export function* jsonOutput(output: unknown): Generator<string, void, undefined> {
  yield* jsonChunks(output ?? null, { indent: 2 });
  yield "\n";
}

/** `jsonOutput` as one string (small outputs and tests). */
export const renderJson = (output: unknown): string => [...jsonOutput(output)].join("");

/**
 * `severity  code  SR-036 → D-011  message  repository:file:line` (#252): who first, by the name a
 * person knows, then what, then where; parts that are missing left out. The element by its identifier
 * (`elementIdentifier`, ThomasBirkmaier/ReqSeq-archive#305), else its short ID (`elementShortId`, ThomasBirkmaier/ReqSeq-archive#315), else its UUID; the target
 * the same way when the problem names it (`targetIdentifier`, `targetShortId`, #172). The repository
 * only when the problem names one and has a file (e.g. element files of several repositories,
 * metamodel files). On a terminal (`style`, #988) the severity is coloured by it.
 */
export const renderProblem = (problem: unknown, style: Style = PLAIN): string => {
  const p = isRecord(problem) ? problem : { message: JSON.stringify(problem) };
  const repository = text(p["repository"]);
  const file =
    repository !== "" && text(p["file"]) !== "" ? `${repository}:${text(p["file"])}` : text(p["file"]);
  const line = text(p["line"]);
  const location = file !== "" && line !== "" ? `${file}:${line}` : file;
  const element = text(p["elementIdentifier"]) || text(p["elementShortId"]) || text(p["elementId"]);
  const target = text(p["targetIdentifier"]) || text(p["targetShortId"]);
  const who = target === "" ? element : element === "" ? `→ ${target}` : `${element} → ${target}`;
  const severity = text(p["severity"]);
  return `${[style.severity(severity, severity), text(p["code"]), who, text(p["message"]), location]
    .filter((part) => part !== "")
    .join("  ")}\n`;
};

/**
 * The output of an entry with `textOutput` (ADR-0009, SR-151 AK4): the string of that field alone for
 * stdout, and for stderr the problems as plain lines, without "No problems." and without styling. When the
 * output holds more than the text, the answer and the problems, such as the places `tool.guide` wrote the skill
 * file at (SR-229 AK8), the answer that says it comes first on stderr, so stdout stays the text alone.
 */
export const textOutput = (
  output: unknown,
  field: string,
): { readonly text: string; readonly problems: string } => {
  const record = isRecord(output) ? output : {};
  const problems = Array.isArray(record["problems"]) ? record["problems"] : [];
  const more = Object.keys(record).some((key) => ![field, "answer", "problems"].includes(key));
  const answer = more && typeof record["answer"] === "string" ? `${record["answer"]}\n` : "";
  return {
    text: text(record[field]),
    problems: `${answer}${problems.map((problem) => renderProblem(problem)).join("")}`,
  };
};

/** Findings an output left out of `problems`, by severity (`hidden` of workspace.check, ThomasBirkmaier/ReqSeq-archive#304). */
interface Hidden {
  readonly below: string;
  readonly warning: number;
  readonly info: number;
}

/** `hidden` of an output when it has that shape. */
export const hiddenOf = (output: Readonly<Record<string, unknown>>): Hidden | undefined => {
  const hidden = output["hidden"];
  return isRecord(hidden) &&
    typeof hidden["below"] === "string" &&
    typeof hidden["warning"] === "number" &&
    typeof hidden["info"] === "number"
    ? { below: hidden["below"], warning: hidden["warning"], info: hidden["info"] }
    : undefined;
};

/**
 * The line after the problems: `No problems.` when there are none at all; when the output left
 * findings out (`hidden`), how many, so that no line shown never reads as no findings (ThomasBirkmaier/ReqSeq-archive#304):
 * `No problems at or above error; 3 warnings and 1 info not shown.`, or after shown problems
 * `3 warnings and 1 info below error not shown.`.
 */
export const problemsEnd = (output: Readonly<Record<string, unknown>>, shown: number): string => {
  const hidden = hiddenOf(output);
  const counts = [
    hidden === undefined || hidden.warning === 0
      ? ""
      : `${String(hidden.warning)} warning${hidden.warning === 1 ? "" : "s"}`,
    hidden === undefined || hidden.info === 0 ? "" : `${String(hidden.info)} info`,
  ]
    .filter((part) => part !== "")
    .join(" and ");
  if (hidden === undefined || counts === "") {
    return shown === 0 ? "No problems.\n" : "";
  }
  return shown === 0
    ? `No problems at or above ${hidden.below}; ${counts} not shown.\n`
    : `${counts} below ${hidden.below} not shown.\n`;
};

/**
 * The options of every YAML piece. No aliases: an object that an output holds twice (a test case whose
 * `last` is its newest execution) is written out each time, since an anchor cannot reach from one
 * piece into another (ADR-0009).
 */
export const YAML_OPTIONS = { lineWidth: 0, aliasDuplicateObjects: false } as const;

/**
 * `text` with every line that is not empty indented by two spaces (YAML keeps empty lines empty).
 * Lines end at `\n` only: `yaml` writes U+2028, U+2029 and CR raw inside scalars, and a regular
 * expression with the `m` flag would take them for line ends and change the value.
 */
const indented = (text: string): string =>
  text
    .split("\n")
    .map((line) => (line === "" ? line : `  ${line}`))
    .join("\n");

/**
 * `stringify(value, YAML_OPTIONS)` in pieces: the items of an array one by one; for an object each key
 * on its own, an array under a key item by item. The pieces join to the text of the whole.
 */
export function* yamlPieces(value: unknown): Generator<string, void, undefined> {
  if (Array.isArray(value) && value.length > 0) {
    for (const item of value as readonly unknown[]) {
      yield stringify([item], YAML_OPTIONS);
    }
    return;
  }
  // An object whose fields are all undefined is `{}`, as the whole writes it.
  if (!isRecord(value) || !Object.values(value).some((item) => item !== undefined)) {
    yield stringify(value, YAML_OPTIONS);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (Array.isArray(item) && item.length > 0) {
      // The key line as the whole writes it (quoted where needed), then the items below it. A key
      // over 1024 characters is an explicit `? key` there; output keys are schema names, never so long.
      yield `${stringify({ [key]: [null] }, YAML_OPTIONS).split("\n")[0] ?? ""}\n`;
      for (const entry of item as readonly unknown[]) {
        yield indented(stringify([entry], YAML_OPTIONS));
      }
    } else if (item !== undefined) {
      yield stringify({ [key]: item }, YAML_OPTIONS);
    }
  }
}

/** `--yaml`: the output without `problems` as YAML, then one line per problem; in pieces. */
export function* yamlOutput(output: unknown): Generator<string, void, undefined> {
  if (!isRecord(output)) {
    if (output !== undefined) {
      yield* yamlPieces(output);
    }
    return;
  }
  const { problems, ...rest } = output;
  if (Object.keys(rest).length > 0) {
    yield* yamlPieces(rest);
  }
  if (Array.isArray(problems)) {
    for (const problem of problems as readonly unknown[]) {
      yield renderProblem(problem);
    }
    yield problemsEnd(output, problems.length);
  }
}

/** `yamlOutput` as one string (small outputs and tests). */
export const renderYaml = (output: unknown): string => [...yamlOutput(output)].join("");

/**
 * The message of an `input.invalid` with each field named as it is typed on this command line (ThomasBirkmaier/ReqSeq-archive#309):
 * `<path>` for an argument, `--package` for a flag, `--x or --no-x` for a missing boolean flag (#2680). Core names fields by their input name and starts
 * each violation's message with it (`details.errors[].field`); only that name is respelled, the rest
 * of the text is core's (ADR-0002 rule 3). Fields only `--input` carries keep their input name, and so
 * does the whole value of a `key=value` flag: the flag always gives an object, so a wrong value there
 * came from `--input`, and core's JSON example fits it (#1831). The CLI may add the command line form
 * of a flag: a sort key that `--input` gave wrong (its part flag not in `given`) names
 * `--sort <by>[:asc|desc]`.
 */
export const spelledMessage = (
  error: CommandError,
  entry: CatalogEntry,
  given: ReadonlySet<string> = new Set(),
): string => {
  const violations = error.details?.["errors"];
  if (error.code !== "input.invalid" || !Array.isArray(violations)) {
    return error.message;
  }
  const fields = new Map(inputFields(entry).map((f) => [f.name, f]));
  // Rebuilt from the violations, never by replacing text: a value may hold `$&` or a field name.
  const spelled = (violations as unknown[]).filter(isRecord).map((v) => {
    const name = text(v["field"]);
    const said = text(v["message"]);
    // `refs[0]`, `selection.ids` -> the field the command line has: `refs`, `selection`.
    const top = name.replace(/[.[].*$/, "");
    const field = fields.get(top);
    if (
      field === undefined ||
      field.use === "input-only" ||
      !said.startsWith(name) ||
      (field.entries && name === top)
    ) {
      return said;
    }
    if (field.use === "parts") {
      // `selection.ids[0]` -> `--ids[0]`: the part flag whose path the name starts with (#149).
      const atOf = (p: PartFlag): string => [top, ...p.path].join(".");
      const part = field.parts.find(
        (p) => p.role !== "key" && name.startsWith(atOf(p)) && /^($|[.[])/.test(name.slice(atOf(p).length)),
      );
      if (part === undefined) {
        return said;
      }
      // A sort key is typed as `<by>[:asc|desc]` here, not as the object of the input (#1831).
      const form =
        part.role === "sort" && !given.has(part.flag)
          ? ` (on the command line --${part.flag} <by>[:asc|desc])`
          : "";
      return `--${part.flag}${said.slice(atOf(part).length)}${form}`;
    }
    // A missing boolean flag is given as `--x` or `--no-x` (#2680).
    const flag =
      field.kind === "boolean" && !field.array && v["keyword"] === "required"
        ? `--${field.flag} or --no-${field.flag}`
        : `--${field.flag}`;
    return `${field.use === "positional" ? `<${field.flag}>` : flag}${said.slice(top.length)}`;
  });
  return `Invalid input for ${entry.name}: ${spelled.join("; ")}`;
};

/**
 * The line `cause: <name>: <message>` of an `internal` error with `details.cause` (#1794), else "". The code
 * stands before the message when the message does not start with it (`cause: Error: EACCES: ...`).
 */
const causeLine = (error: CommandError): string => {
  const cause = error.details?.["cause"];
  if (error.code !== "internal" || !isRecord(cause)) {
    return "";
  }
  const code = text(cause["code"]);
  const message = text(cause["message"]);
  const parts = [text(cause["name"]), message.startsWith(code) ? "" : code, message].filter((p) => p !== "");
  return `cause: ${parts.join(": ")}\n`;
};

/** The characters that turn the direction of text (Unicode bidirectional marks, embeddings and isolates). */
const DIRECTION_MARKS: ReadonlySet<number> = new Set([
  0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
]);

/**
 * Foreign text for a terminal: every control character but a line break and a tab, and every character that turns
 * the direction of text, written as an escape (`\x1b`, `\u202e`), so a client's error output can neither move the
 * cursor nor change the colours or the order of what follows (SR-265 AK8).
 */
export const escapedText = (value: string): string => {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const control = (code < 0x20 && char !== "\n" && char !== "\t") || (code >= 0x7f && code <= 0x9f);
    const direction = DIRECTION_MARKS.has(code);
    out += control
      ? `\\x${code.toString(16).padStart(2, "0")}`
      : direction
        ? `\\u${code.toString(16).padStart(4, "0")}`
        : char;
  }
  return out;
};

/** The program and arguments of an earlier entry on one line, each word with a blank in double quotes. */
const programLine = (previous: Readonly<Record<string, unknown>>): string =>
  [previous["command"], ...(Array.isArray(previous["args"]) ? (previous["args"] as unknown[]) : [])]
    .filter((word): word is string => typeof word === "string")
    .map((word) => (/\s/.test(word) ? `"${word}"` : word))
    .join(" ");

/**
 * For each client that was not done (`details.clients` of `clients.not-done`, SR-265 AK8), below the error and
 * escaped (`escapedText`): the earlier entry `previous`, so the user can restore it, and the error output of its
 * command, whole.
 */
const errorOutputLines = (error: CommandError): string => {
  const clients = error.details?.["clients"];
  if (!Array.isArray(clients)) {
    return "";
  }
  return clients
    .filter((client): client is Readonly<Record<string, unknown>> => isRecord(client))
    .filter((client) => client["done"] === false)
    .map((client) => {
      const name = text(client["client"]);
      const previous = client["previous"];
      const earlier = isRecord(previous)
        ? `earlier entry of ${name}: ${escapedText(programLine(previous))}\n`
        : "";
      const output =
        typeof client["errorOutput"] === "string"
          ? `error output of ${name}:\n${escapedText(client["errorOutput"].replaceAll("\r\n", "\n")).replace(/\n$/, "")}\n`
          : "";
      return `${earlier}${output}`;
    })
    .join("");
};

/**
 * An error for stderr: the error object as JSON with `--json`, else `error <code>: <message>`, where
 * `message` is the text for people (default the error's own; see `spelledMessage`), and for an `internal`
 * error the line with its cause, then the earlier entries and the error output of the clients' commands
 * (`errorOutputLines`); with a
 * `site`, the next steps of `details.next` as calls (SR-226 AK1).
 */
export const renderError = (
  error: CommandError,
  json: boolean,
  message = error.message,
  site?: CallSite,
): string => {
  if (json) {
    return `${JSON.stringify(error.toJSON())}\n`;
  }
  // The next steps of the error (SR-226 AK1) as calls, after its line.
  const next = error.details?.["next"];
  const steps = site !== undefined && isNextSteps(next) ? nextLines(next, site) : [];
  return `error ${error.code}: ${message}\n${causeLine(error)}${errorOutputLines(error)}${steps.map((line) => `${line}\n`).join("")}`;
};

/** Exit code 1 when the output has an error finding or reports `ok: false` (ADR-0009), else 0. */
export const outcomeExitCode = (output: unknown): 0 | 1 => {
  if (!isRecord(output)) {
    return 0;
  }
  const problems = output["problems"];
  const errorFinding =
    Array.isArray(problems) && problems.some((p: unknown) => isRecord(p) && p["severity"] === "error");
  return output["ok"] === false || errorFinding ? 1 : 0;
};
