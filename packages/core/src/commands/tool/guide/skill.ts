// The skill file `managing-requirements` of SR-229 AK7: an Agent Skills file with the workflows of AK7 as numbered
// steps, written by `tool.guide` with `skill` (and with `write` at its places of D-079, guide/skill-file.ts). It is
// built from the catalog only, never from a workspace, so it holds no name of a
// metamodel and is the same for every workspace of one ReqSeq version. Every command appears both ways, as
// the MCP tool and as the command-line call (`renderCall`). The rules of AK5 and AK13 and the pipeline
// paragraph of AK11 stay in the agent guide; the skill points to it. The one exception is the rule that
// project rules go first (`SKILL_PRECEDENCE`), which the skill states at its start, before the first workflow.
// The first workflow sets up the workspace (AK17), with a paragraph on when it applies; the first step names the
// releases as text and the key `reqseq-version` of the workspace file, never its value (AK7).
// The second skill file, `following-practices` (SR-257), has a fixed text (guide/practices.ts); both share the
// frontmatter of this file (`withFrontmatter`) and its places (`SKILL_PLACES`, D-079).
//
// The frontmatter carries the version of the tool and a checksum over the file (`skillChecksum`), so
// ReqSeq replaces only a file it wrote itself that nobody changed (AK8).
import { createHash } from "node:crypto";
import { PRODUCT_VERSION, RELEASES } from "../../../product.js";
import type { CommandName } from "../../../catalog.js";
import type { CatalogEntry } from "../../../runtime/contracts.js";
import type { GuideCall } from "./calls.js";
import { renderCall } from "./calls.js";
import { METAMODEL_CHANGES } from "./text.js";

/** The name of the skill of AK7, which is also the name of its folder (D-079). */
export const SKILL_NAME = "managing-requirements";

/** The name of the skill of SR-257, which is also the name of its folder (D-079). */
export const PRACTICES_SKILL_NAME = "following-practices";

/** The skill files of D-079, by name. */
export type SkillName = typeof SKILL_NAME | typeof PRACTICES_SKILL_NAME;

/** One place of D-079: the skill file that belongs there, and the file relative to the root, with `/`. */
export interface SkillPlace {
  readonly skill: SkillName;
  readonly file: string;
}

/** The place of `skill` in the skills folder of `client` (D-079). */
const place = (skill: SkillName, client: ".claude" | ".agents"): SkillPlace => ({
  skill,
  file: `${client}/skills/${skill}/SKILL.md`,
});

/**
 * The places of the skill files relative to the Git root, or to the workspace folder without Git, in the order of
 * D-079: each skill file where Claude Code looks, then where other clients look. Both places of one skill file get
 * the same content.
 */
export const SKILL_PLACES = [
  place(SKILL_NAME, ".claude"),
  place(SKILL_NAME, ".agents"),
  place(PRACTICES_SKILL_NAME, ".claude"),
  place(PRACTICES_SKILL_NAME, ".agents"),
] as const;

/** The files of `SKILL_PLACES`, in their order. */
export const SKILL_FILES = [
  SKILL_PLACES[0].file,
  SKILL_PLACES[1].file,
  SKILL_PLACES[2].file,
  SKILL_PLACES[3].file,
] as const;

/** What the skill does and when it applies, in third person (AK7: at most 1,024 characters). */
export const SKILL_DESCRIPTION =
  "Works with needs, requirements, acceptance criteria, tests and evidence in a ReqSeq workspace. Use when setting up a workspace, creating a requirement, implementing a requirement up to its evidence, changing an element whose status is not the initial status, changing the metamodel, or checking the workspace before finishing a piece of work.";

/** The headings of the workflows of AK7, in their order. */
export const SKILL_WORKFLOWS = [
  "Set up the workspace",
  "Create a requirement",
  "Implement a requirement up to its evidence",
  "Check before finishing",
  "Change an element whose status is not the initial status",
  "Change the metamodel",
] as const;

/** The sentence at the start of the skill, before the first workflow (AK7): project rules go first (AK5). */
export const SKILL_PRECEDENCE = "Project rules take precedence over this skill and the agent guide.";

/** The value of `metadata.generator` that marks a file ReqSeq wrote. */
const GENERATOR = "ReqSeq";

const VERSION_LINE = /^ {2}reqseq-version: "([^"\n]*)"$/m;
const CHECKSUM_LINE = /^ {2}reqseq-checksum: "sha256:([0-9a-f]*)"$/m;
const GENERATOR_LINE = `  generator: "${GENERATOR}"`;

/** The checksum line with an empty value, as the canonical form holds it. */
const BLANK_CHECKSUM = `  reqseq-checksum: "sha256:"`;

/**
 * The checksum a skill file states and the one its content has: SHA-256 over the canonical form, which is
 * the text without a byte order mark, with LF line endings, and with the value of the checksum line blanked
 * to `sha256:`, as UTF-8 bytes. So a checkout with CRLF line endings keeps the file ReqSeq's own. One
 * function computes it for a new file and checks it for an existing one.
 */
export const skillChecksum = (text: string): { readonly stated?: string; readonly actual: string } => {
  const lf = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const stated = CHECKSUM_LINE.exec(lf)?.[1];
  const canonical = lf.replace(CHECKSUM_LINE, BLANK_CHECKSUM);
  const actual = createHash("sha256").update(canonical, "utf8").digest("hex");
  return stated === undefined ? { actual } : { stated, actual };
};

/** What a file at the place of the skill is (AK8, AK10). */
export type SkillIdentity =
  | { readonly own: false }
  /** Written by ReqSeq: its version, and whether its checksum still matches (`intact`). */
  | { readonly own: true; readonly version: string; readonly intact: boolean };

/** Whether `text` is a skill file ReqSeq wrote, by the marks of its frontmatter, and whether it is unchanged. */
export const identifySkill = (text: string): SkillIdentity => {
  const lf = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const end = lf.startsWith("---\n") ? lf.indexOf("\n---\n", 3) : -1;
  const frontmatter = end === -1 ? "" : lf.slice(0, end + 1);
  const version = VERSION_LINE.exec(frontmatter)?.[1];
  const { stated, actual } = skillChecksum(lf);
  if (!frontmatter.split("\n").includes(GENERATOR_LINE) || version === undefined || stated === undefined) {
    return { own: false };
  }
  return { own: true, version, intact: stated === actual };
};

/** A version `major.minor.patch` with an optional pre-release after `-`; build metadata after `+` is ignored. */
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Compares two numbers written without leading zeros, of any length: by length, then digit by digit. */
const compareNumbers = (a: string, b: string): number =>
  a.length === b.length ? (a < b ? -1 : a > b ? 1 : 0) : Math.sign(a.length - b.length);

/** Compares two pre-release identifiers as Semantic Versioning does: numbers by value and below words. */
const compareIdentifier = (a: string, b: string): number => {
  const numeric = (s: string): boolean => /^\d+$/.test(s);
  if (numeric(a) && numeric(b)) {
    return compareNumbers(a, b);
  }
  if (numeric(a) !== numeric(b)) {
    return numeric(a) ? -1 : 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Compares two versions as Semantic Versioning orders them (a pre-release before its release):
 * negative when `a` is older, 0 when equal, positive when newer; undefined when one is no such version.
 */
export const compareVersions = (a: string, b: string): number | undefined => {
  const [x, y] = [VERSION.exec(a), VERSION.exec(b)];
  if (x === null || y === null) {
    return undefined;
  }
  for (const i of [1, 2, 3]) {
    const order = compareNumbers(String(x[i]), String(y[i]));
    if (order !== 0) {
      return order;
    }
  }
  const [p, q] = [x[4]?.split("."), y[4]?.split(".")];
  if (p === undefined || q === undefined) {
    return p === q ? 0 : p === undefined ? 1 : -1;
  }
  const first = p
    .map((part, i) => (i < q.length ? compareIdentifier(part, String(q[i])) : 0))
    .find((o) => o !== 0);
  if (first !== undefined) {
    return first;
  }
  return Math.sign(p.length - q.length);
};

/** The impact check of AK12 for `subject`, with its commands. */
const impactCheck = (both: (call: GuideCall) => string, subject: string): string =>
  [
    `Check the impact first, as the agent guide describes it, for ${subject}:`,
    `read it with the targets of its relations and references (${both({ command: "element.get", input: { ref: "<element>" } })})`,
    `and its open hints (${both({ command: "hint.list", input: { ref: "<element>" } })}),`,
    `query its affected elements (${both({ command: "trace.affected", input: { ref: "<element>" } })}),`,
    `search for each new or changed term and for its identifier (${both({ command: "element.search", input: { query: "<term>" } })}),`,
    `and read what you find against the change, with the records (${both({ command: "evidence.list", input: { ref: "<requirement>" } })}).`,
  ].join(" ");

/** The required fields of `command`'s input as placeholders: `<field>` for text, `false` for a boolean. */
const requiredPlaceholders = (
  command: CommandName,
  entries: readonly CatalogEntry[],
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    entries
      .filter((entry) => entry.name === command)
      .flatMap((entry) => {
        const { properties, required } = entry.input as {
          readonly properties: Readonly<Record<string, { readonly type?: unknown }>>;
          readonly required: readonly string[];
        };
        return Object.entries(properties)
          .filter(([field]) => required.includes(field))
          .map(([field, schema]) => [field, schema.type === "boolean" ? false : `<${field}>`]);
      }),
  );

/** The paragraph before the steps of a workflow, where it has one: when "Set up the workspace" applies (AK17). */
const intro = (
  both: (call: GuideCall) => string,
): Partial<Record<(typeof SKILL_WORKFLOWS)[number], string>> => ({
  "Set up the workspace": `This workflow applies while the workspace has no element yet, which About ReqSeq shows with the number of elements (${both({ command: "tool.info" })}). After that, a definition of the metamodel can be removed only while no element uses it.`,
});

/** The body of the skill: its first step, then the workflows of AK7, each as numbered steps. */
const skillBody = (
  both: (call: GuideCall) => string,
  entries: readonly CatalogEntry[],
): readonly string[] => {
  const guide = { command: "tool.guide" } as const;
  const check = both({ command: "workspace.check" });
  const degree = both({ command: "evidence.degree" });
  const changes = METAMODEL_CHANGES.map((command) =>
    both({ command, input: requiredPlaceholders(command, entries) }),
  ).join("; ");
  const again = `Read the agent guide again (${both(guide)}), because it names the types and statuses of the changed metamodel.`;
  const intros = intro(both);
  const steps: Readonly<Record<(typeof SKILL_WORKFLOWS)[number], readonly string[]>> = {
    "Set up the workspace": [
      `Read the metamodel: ${both({ command: "metamodel.get" })}.`,
      "Ask the person what kind of project it is, and which elements it needs besides needs and requirements.",
      "Propose a change of the metamodel with its rationale, or say that the metamodel fits.",
      "Wait for the person's explicit decision, as the rules of the agent guide say.",
      `Carry out the decision with the commands for it: ${changes}.`,
      `Check the workspace: ${check}.`,
      again,
    ],
    "Create a requirement": [
      impactCheck(both, "each element the new requirement will point to, such as its need"),
      `Create the need if it is missing, then the requirement with its acceptance criteria and its verification method: ${both({ command: "element.create", input: { type: "<type>", title: "<title>" } })}.`,
      `Relate the requirement to what it derives from: ${both({ command: "relation.add", input: { source: "<requirement>", kind: "<derivation>", target: "<target>" } })}.`,
      `Check the workspace: ${check}.`,
    ],
    "Implement a requirement up to its evidence": [
      impactCheck(both, "the requirement"),
      `Read the requirement and the reference of each acceptance criterion: ${both({ command: "element.get", input: { ref: "<requirement>" } })}.`,
      "Write one test per acceptance criterion, with the reference of its criterion in its name, as the agent guide shows.",
      `Run the tests with JUnit XML output and enrich the result into a new file in an evidence location: ${both({ command: "evidence.enrichJunit", input: { file: "<junit.xml>", item: "<item>", output: "<evidence location>/<run>.xml" } })}. Give all files of one run the same \`date\`, or a passed test can hide a failed one (\`--date\` on the command line).`,
      `For an acceptance criterion with another verification method than test, record the check: ${both({ command: "evidence.record", input: { ref: "<requirement>", kind: "verification", result: "<result>", method: "<method>", item: "<item>", criteria: ["<criterion key>"] } })}. Without \`criteria\` it counts for every criterion.`,
      `Check the verification degree: ${degree}.`,
    ],
    "Check before finishing": [
      `Check the workspace: ${check}.`,
      `Check the verification degree (${degree}) and list the requirements without a passed test (${both({ command: "evidence.withoutPassedTest" })}).`,
      "Name each problem and each gap you found when you report the work.",
    ],
    "Change an element whose status is not the initial status": [
      impactCheck(both, "the element"),
      `Ask the person before the change, as the rules of the agent guide say, and name both ways: change the element (${both({ command: "element.update", input: { ref: "<element>" } })}), or supersede it with a successor (${both({ command: "element.supersede", input: { ref: "<element>", status: "<status>", successor: "<successor>" } })}).`,
      "Carry out the way the person chose, through the commands.",
      `Check the workspace: ${check}.`,
      "If the check reports a hint that the element has changed since its status was set, name it to the person and do not end it yourself, as the rules of the agent guide say.",
    ],
    "Change the metamodel": [
      `Read the metamodel (${both({ command: "metamodel.get" })}), then propose the change with its rationale to the person.`,
      "Wait for the person's explicit decision, as the rules of the agent guide say.",
      `Carry out the decision with the command for it: ${changes}.`,
      `Check the workspace: ${check}.`,
      again,
    ],
  };
  return [
    "# Managing requirements with ReqSeq",
    "",
    `${SKILL_PRECEDENCE} Each command is named as the MCP tool, then as the command-line call; both do the same. The other rules for working with ReqSeq are in the agent guide and apply to every step; this skill does not repeat them.`,
    "",
    "## First",
    "",
    `1. Read the agent guide: ${renderCall(guide, "mcp", entries)} or ${renderCall(guide, "cli", entries)}. It names the types, statuses and evidence locations of this workspace and the rules. If neither is reachable, tell the person that ReqSeq is not connected and ask them to install it or to connect it (${both({ command: "workspace.connectAgent" })}); do not work on the requirements without the guide. ReqSeq is released at ${RELEASES}; the ReqSeq version to install is the one under \`reqseq-version\` in the workspace file \`reqseq-workspace.yaml\`, where it pins one.`,
    ...SKILL_WORKFLOWS.flatMap((heading) => [
      "",
      `## ${heading}`,
      "",
      ...(intros[heading] === undefined ? [] : [intros[heading], ""]),
      ...steps[heading].map((step, index) => `${String(index + 1)}. ${step}`),
    ]),
  ];
};

/**
 * A skill file as Markdown with `body`: LF line endings, a final newline, and the frontmatter with its name, its
 * description, the version of the tool and the checksum over the file (AK7, SR-257 AK4).
 */
export const withFrontmatter = (
  name: SkillName,
  description: string,
  version: string,
  body: readonly string[],
): string => {
  const text = [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    "metadata:",
    GENERATOR_LINE,
    `  reqseq-version: ${JSON.stringify(version)}`,
    BLANK_CHECKSUM,
    "---",
    "",
    ...body,
  ].join("\n");
  const blank = `${text}\n`;
  return blank.replace(BLANK_CHECKSUM, `  reqseq-checksum: "sha256:${skillChecksum(blank).actual}"`);
};

/** The skill file `managing-requirements` as Markdown (AK7). */
export const skillFile = (entries: readonly CatalogEntry[], version: string = PRODUCT_VERSION): string => {
  const both = (call: GuideCall): string =>
    `${renderCall(call, "mcp", entries)} or ${renderCall(call, "cli", entries)}`;
  return withFrontmatter(SKILL_NAME, SKILL_DESCRIPTION, version, skillBody(both, entries));
};
