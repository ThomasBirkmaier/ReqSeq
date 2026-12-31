// The skill file `following-practices` of SR-257: an Agent Skills file with a fixed text that tells an agent how it
// finds and keeps the ways of working of the project in the workspace `reqseq-practices/` before an act in the Git
// repository (AK1, AK2), that the rules of the project go first and the practices win over the agent guide only for its
// rules for writing requirements, how the practices are taken into a repository, and what to do when none applies or
// a call fails (AK3). The text is English and the same for every workspace: the folder `reqseq-practices`, the type
// key `moment` and the words for topic and tool rules are fixed texts of the tool, and nothing is read from a workspace
// (AK4). Its commands are command-line calls with `--workspace reqseq-practices` (AK2), each a command of the catalog
// (SR-229 AK6). Its frontmatter carries the version of the tool and the checksum, as the skill file
// `managing-requirements` does (`withFrontmatter`).
import { PRODUCT_VERSION } from "../../../product.js";
import { PRACTICES_SKILL_NAME, withFrontmatter } from "./skill.js";

/** What the skill does and when it applies, in third person (SR-257 AK1: at most 1,024 characters). */
export const PRACTICES_DESCRIPTION =
  "Keeps the ways of working of a practices workspace in reqseq-practices/. Use before every act in the Git repository, such as writing or changing code or adding a dependency, when the Git repository has a folder reqseq-practices/ with a reqseq-workspace.yaml.";

/** The body of the skill (SR-257 AK1 to AK3). */
const BODY = [
  "# Following practices",
  "",
  "The folder `reqseq-practices/` is a ReqSeq workspace with the rules this project keeps for its work. Run ReqSeq with `--workspace reqseq-practices`, in the pinned ReqSeq version under `reqseq-version` in `reqseq-practices/reqseq-workspace.yaml`, where it pins one.",
  "",
  "A moment is an act of the agent that changes the Git repository; every rule derives from the moments it applies at.",
  "",
  "1. Find the moment that matches what you are about to do: `reqseq element list --workspace reqseq-practices --where-type moment`.",
  "2. Read the rules of that moment: `reqseq trace related children --refs <moment> --workspace reqseq-practices`, then `reqseq element get <rule> --workspace reqseq-practices` for each. A topic rule says what must hold; the tool rules below it are this project's means for it.",
  "3. Keep every rule in what you change; its acceptance criteria say how a reader sees that it holds.",
  "",
  "If no moment matches what you are about to do, or its moment has no rule, no practice applies to it. If the folder `reqseq-practices/` is missing, this skill does not apply; do not create the folder on your own. If a call fails, tell a person and go on by the rules of the project.",
  "",
  'The rules of the project itself (CLAUDE.md, README, its process for requirements, tests and changes) take precedence; the practices add to them and never replace a step of the project. The practices take precedence over the ReqSeq agent guide only for the numbered rules in its section "Writing requirements": where a practice covers the same point as one of these rules, the practice holds; what no practice covers stays as the agent guide says. In everything else the practices do not take precedence over the agent guide: even for a practice, do not rewrite existing requirements without asking.',
  "",
  "Taking the practices into a repository is a change of its own: it sets up every tool rule and fixes or justifies each finding, so that every later change only keeps that state.",
] as const;

/** The skill file `following-practices` as Markdown (SR-257), with `version` in its frontmatter. */
export const practicesSkillFile = (version: string = PRODUCT_VERSION): string =>
  withFrontmatter(PRACTICES_SKILL_NAME, PRACTICES_DESCRIPTION, version, BODY);
