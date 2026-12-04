// Cross-access scenarios of workspace.check, in addition to the default one (cross-access.test.ts).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { FixtureOptions } from "@reqseq/testkit";
import { defaultFixturesDir } from "@reqseq/testkit";
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf, templateSetup } from "../../scenario.js";
import {
  CRITERION_CHECKS,
  CRITERION_VARIANT,
  EVIDENCE,
  IDENTIFIERS,
  MISSING_TARGETS,
  OBSOLETE_SOURCE,
  CRITERION_VIEWS,
  ORPHANED_CHAIN,
  STATUS_CHANGED,
  VARIANT_EVIDENCE,
  pinOther,
  replaceOnce,
} from "../../fixtures.js";

/** One finding of each kind (SR-019), then a second commit that changes one requirement (SR-092). */
const SECOND_COMMIT: FixtureOptions = { fixture: "SR-019/findings", git: true };
templateSetup(SECOND_COMMIT, async (ws) => {
  const file = ws.path("requirements/SR-b00000000004.md");
  await fs.appendFile(file, "Changed in a second commit.\n");
  await ws.commit();
});

/** CRITERION_VIEWS with a record for Mountain (b2) that names only AK2 (ktwo) of SR-0000d1, which holds only in Coast (SR-047 AK8). */
const CRITERIA_OUT_OF_VIEW: FixtureOptions = {
  ...CRITERION_VIEWS,
  files: {
    "evidence/mountain-ktwo.md":
      "---\nreqseq-record: 1\nkind: verification\nelement: 26126126-0000-4000-8000-0000000000d1\n" +
      "version: n2:d34c9e129eb2c7e0\nmethod: test\nvariant: 26126126-0000-4000-8000-0000000000b2\n" +
      "item: build-261\nresult: passed\ndate: 2026-12-02T10:00:00Z\ncriteria: [ktwo]\n---\n",
  },
};

/** Two system requirements whose standard model gives no property the meaning acceptance-criteria (SR-230 AK5). */
const NO_CRITERIA_PROPERTY: FixtureOptions = {
  fixture: "SR-001/two-elements",
  files: {
    "metamodel/standard-model.yaml": replaceOnce(
      readFileSync(
        path.join(defaultFixturesDir, "SR-001/two-elements/metamodel/standard-model.yaml"),
        "utf8",
      ),
      "    meaning: acceptance-criteria\n",
      "",
    ),
  },
};

/** The workspace file of SR-019/findings with `extra` appended: a pinned ReqSeq version (SR-255). */
const findingsPinning = (extra: string): FixtureOptions => ({
  fixture: "SR-019/findings",
  git: true,
  files: {
    "reqseq-workspace.yaml": `${readFileSync(path.join(defaultFixturesDir, "SR-019/findings/reqseq-workspace.yaml"), "utf8")}${extra}`,
  },
});

/** The findings about the pinned ReqSeq version and the commands of the next steps, the same in every access. */
const pinnedOf = (results: Record<string, Result>): unknown => {
  const { output } = results["core"]?.outcome as {
    output: { problems: Record<string, unknown>[]; next?: { command: string }[] };
  };
  return {
    problems: output.problems
      .filter((p) => String(p["code"]).startsWith("workspace.pinned-version-"))
      .map((p) => [p["code"], p["severity"], p["file"]]),
    next: (output.next ?? []).map((step) => step.command),
  };
};

/** Statuses per type (#306): a status outside the type, one on a type without statuses, a missing one. */
const STATUSES: FixtureOptions = { fixture: "enabler-306/statuses-per-type", git: true };
/** STATUSES with a glossary term type whose only status is invalid, and a term without status (SR-017 AK3). */
const RETIRABLE: FixtureOptions = {
  ...STATUSES,
  files: {
    "metamodel/model.yaml": replaceOnce(
      replaceOnce(
        readFileSync(
          path.join(defaultFixturesDir, "enabler-306/statuses-per-type/metamodel/model.yaml"),
          "utf8",
        ),
        "properties:\n  - key: title",
        "  - { key: glossary-term, name: Glossary Term, prefix: GT, properties: [title], statuses: [retired] }\n\nproperties:\n  - key: title",
      ),
      "  - { key: superseded, name: Superseded, invalid: true }\n",
      "  - { key: superseded, name: Superseded, invalid: true }\n  - { key: retired, name: Retired, invalid: true }\n",
    ),
    "elements/GT-000000fff001.md":
      "---\nid: 6f6f6f6f-6666-4666-8666-000000fff001\ntype: glossary-term\ntitle: Baseline\n---\n",
  },
};

/** The status findings of one access's output, as code, severity, short ID and file. */
const statusFindings = (result: Result | undefined): (string | undefined)[][] =>
  (
    result?.outcome as {
      output: { problems: { code: string; severity: string; elementShortId?: string; file?: string }[] };
    }
  ).output.problems
    .filter((p) =>
      ["element.status-not-allowed", "element.missing-status", "metamodel.optional-status"].includes(p.code),
    )
    .map((p) => [p.code, p.severity, p.elementShortId, p.file]);

/** The source of fixtures/SR-005/cross-repository, obsolete, with a title on its relation into `platform`. */
const CROSS_REPOSITORY_TITLE: FixtureOptions = {
  fixture: "SR-005/cross-repository",
  files: {
    "system/requirements/SR-1a3c5e7b9d0f.md": [
      "---",
      "id: 8f1e3d5c-7b9a-4c2e-a4f6-1a3c5e7b9d0f",
      "type: system-requirement",
      "status: obsolete",
      "title: Show gusts in red",
      "requirement-type: functional",
      "acceptance-criteria:",
      "  - Given a gust, when it is measured, then the display shows it in red.",
      "derives-from:",
      "  - { id: 4c1d9e7a-8b2f-4a3c-9d5e-6f7a8b9c0d1e, version: n1:1111111111111111, repository: platform, title: Gusts stand out }",
      "---",
      "",
      "The display shows gusts in red.",
      "",
    ].join("\n"),
  },
};

/** ReqSeq's own skill file of version 0.0.1 with a body this version does not write, its checksum intact (SR-229 AK10). */
const OLD_SKILL = ((): string => {
  const blank = [
    "---",
    "name: managing-requirements",
    'description: "An older skill."',
    "metadata:",
    '  generator: "ReqSeq"',
    '  reqseq-version: "0.0.1"',
    '  reqseq-checksum: "sha256:"',
    "---",
    "",
    "# Managing requirements with ReqSeq",
    "",
  ].join("\n");
  const sum = createHash("sha256").update(blank, "utf8").digest("hex");
  return blank.replace('"sha256:"', `"sha256:${sum}"`);
})();

/** The findings of `results` with one of `codes`: code, severity, element tail, criterion key, file. */
const criterionFindings = (results: Record<string, Result>, codes: readonly string[]): unknown[] => {
  const { output } = results["core"]?.outcome as { output: { problems: Record<string, unknown>[] } };
  return output.problems
    .filter((p) => codes.includes(String(p["code"])))
    .map((p) => [
      p["code"],
      p["severity"],
      String(p["elementId"]).slice(-2),
      (p["criteria"] as { key?: string }[] | undefined)?.[0]?.key,
      p["file"],
    ]);
};

scenariosOf("workspace.check", [
  {
    tag: "[SR-175/AK-jwr8]",
    name: "an element changed since its status was set fails the check with failOn warning",
    fixture: STATUS_CHANGED,
    input: { failOn: "warning" },
    expect: "output",
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const { ok, problems } = (outcome as { output: { ok: boolean; problems: Record<string, unknown>[] } })
          .output;
        expect(ok, access).toBe(false);
        expect(
          problems.filter((p) => p["code"] === "element.changed-since-status").map((p) => p["storedVersion"]),
          access,
        ).toEqual(["n2:0123456789abcdef"]);
      }
    },
  },
  {
    name: "an older skill file of ReqSeq with other content is one info with the call that renews it (#1920), and the empty other place one info with the call that creates it",
    fixture: {
      fixture: "SR-001/two-elements",
      files: { ".claude/skills/managing-requirements/SKILL.md": OLD_SKILL },
    },
    input: {},
    tag: "[SR-229/AK-gmk1]",
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: { problems: Record<string, unknown>[] } })
        .output;
      expect(
        problems
          .filter((p) => String(p["code"]).startsWith("workspace.skill-"))
          .map((p) => [p["code"], p["severity"], p["file"], String(p["message"]).split("; ")[1]]),
      ).toEqual([
        [
          "workspace.skill-older-version",
          "info",
          ".claude/skills/managing-requirements/SKILL.md",
          "`reqseq tool guide --skill --write` renews it",
        ],
        // The other place holds nothing (SR-229 AK10); nor do the places of following-practices, so they get none.
        [
          "workspace.skill-missing",
          "info",
          ".agents/skills/managing-requirements/SKILL.md",
          "`reqseq tool guide --skill --write` creates it",
        ],
      ]);
    },
  },
  {
    name: "an older skill file of ReqSeq gives no skill finding while the workspace file pins another ReqSeq version",
    fixture: {
      fixture: "SR-001/two-elements",
      files: { ".claude/skills/managing-requirements/SKILL.md": OLD_SKILL },
    },
    input: {},
    tag: "[SR-229/AK-gmk1]",
    expect: "output",
    prepare: (copy) => pinOther(copy.root),
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const { problems } = (outcome as { output: { problems: Record<string, unknown>[] } }).output;
        const codes = problems.map((p) => String(p["code"]));
        expect(
          codes.filter((code) => code.startsWith("workspace.skill-")),
          access,
        ).toEqual([]);
      }
    },
  },
  {
    name: "a workspace with requirements and no evidence location gets one warning at the workspace file (#1921)",
    fixture: { fixture: "SR-001/two-elements" },
    input: {},
    tag: "[SR-230/AK-qymg]",
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: { problems: Record<string, unknown>[] } })
        .output;
      expect(
        problems.filter((p) => p["code"] === "evidence.no-location").map((p) => [p["severity"], p["file"]]),
      ).toEqual([["warning", "reqseq-workspace.yaml"]]);
    },
  },
  {
    name: "the requirements with method test whose verification status is open in the core, counted in one info with the call that lists them as next step (#1921, #2189)",
    fixture: { fixture: "SR-126/matrix" },
    input: {},
    tag: "[SR-230/AK-k09q]",
    expect: "output",
    check: (results) => {
      const { problems, next } = (
        results["core"]?.outcome as { output: { problems: Record<string, unknown>[]; next?: unknown } }
      ).output;
      expect(
        problems
          .filter((p) => p["code"] === "evidence.open-requirements")
          .map((p) => [p["severity"], p["file"], p["message"]]),
      ).toEqual([
        [
          "info",
          "reqseq-workspace.yaml",
          "2 requirement(s) with the verification method test have the verification status open in the core",
        ],
      ]);
      // "Pin ReqSeq version" of the info that the fixture pins none comes first (SR-255 AK3).
      expect(next).toEqual([
        { command: "workspace.pinVersion", input: {}, open: [] },
        {
          command: "element.list",
          // `openRequirementsWhere("verification-method")` of core's `evidence/gaps.ts`.
          input: {
            selection: {
              where: {
                all: [
                  { not: { invalid: true } },
                  { verification: ["open"] },
                  {
                    any: [
                      { property: "verification-method", op: "eq", value: "test" },
                      { property: "verification-method", op: "missing" },
                    ],
                  },
                ],
              },
            },
          },
          open: [],
        },
      ]);
    },
  },
  {
    name: "a severity selection that hides the info of the open requirements drops its next step too (#2189)",
    fixture: { fixture: "SR-126/matrix" },
    input: { severity: "warning" },
    tag: "[SR-230/AK-k09q]",
    expect: "output",
    check: (results) => {
      const output = (results["core"]?.outcome as { output: Record<string, unknown> }).output;
      expect(output["next"]).toBeUndefined();
      // With the info that no ReqSeq version is pinned, whose step goes too (SR-255 AK3).
      expect(output["hidden"]).toMatchObject({ below: "warning", info: 2 });
    },
  },
  {
    name: "a requirement type without a property with the meaning acceptance-criteria gets one warning at its metamodel file (#2536)",
    fixture: NO_CRITERIA_PROPERTY,
    input: {},
    tag: "[SR-230/AK-rhtg]",
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: { problems: Record<string, unknown>[] } })
        .output;
      expect(
        problems
          .filter((p) => p["code"] === "evidence.no-criteria-property")
          .map((p) => [p["severity"], p["repository"], p["file"], p["line"], p["message"]]),
      ).toEqual([
        [
          "warning",
          "system",
          "metamodel/standard-model.yaml",
          34,
          "Type system-requirement has no property with the meaning acceptance-criteria, so the evidence records of its requirements count for the whole requirement and not per acceptance criterion; the type needs a property with that meaning: give the property of its acceptance criteria that meaning, kind text and many, and add it to the type",
        ],
      ]);
    },
  },
  {
    name: "a title on a relation into another repository is a warning with file and line, also from an obsolete source",
    fixture: CROSS_REPOSITORY_TITLE,
    root: "system",
    input: {},
    tag: "[SR-005/AK-gx7c]",
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as {
          output: { problems: { code: string; file?: string; line?: number }[] };
        }
      ).output;
      expect(
        output.problems
          .filter((p) => p.code === "relation.cross-repository-title")
          .map((p) => [p.file, p.line]),
      ).toEqual([["requirements/SR-1a3c5e7b9d0f.md", 10]]);
    },
  },
  {
    name: "an outdated reference of an obsolete source is no finding (SR-025 AK5)",
    fixture: OBSOLETE_SOURCE,
    input: {},
    tag: "[SR-025/AK-n45t]",
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as { output: { problems: { code: string; elementId?: string }[] } }
      ).output;
      const sources = output.problems.filter((p) => p.code === "relation.outdated").map((p) => p.elementId);
      expect(sources).toContain("26a0b000-0000-4000-8000-0000000000b1");
      expect(sources).not.toContain("26a0b000-0000-4000-8000-0000000000b8");
    },
  },
  {
    name: "a record for a variant that replaces its requirement counts in no view and is a finding (SR-047 AK5)",
    fixture: VARIANT_EVIDENCE,
    input: {},
    tag: "[SR-047/AK-y6zf]",
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as {
          output: { problems: { code: string; file?: string; targetId?: string }[] };
        }
      ).output;
      expect(
        output.problems
          .filter((p) => p.code === "evidence.counts-in-no-view")
          .map((p) => [p.file, p.targetId]),
      ).toEqual([["evidence/k1-a.md", "43043043-0000-4000-8000-0000000000a1"]]);
    },
  },
  {
    name: "a record that names only criteria not holding in its view is a finding (SR-047 AK8)",
    fixture: CRITERIA_OUT_OF_VIEW,
    input: {},
    tag: "[SR-047/AK-j8z4]",
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as {
          output: {
            problems: { code: string; file?: string; view?: string; criteria?: { key?: string }[] }[];
          };
        }
      ).output;
      expect(
        output.problems
          .filter((p) => p.code === "evidence.criteria-not-applying")
          .map((p) => [p.file, p.view, p.criteria?.map((c) => c.key)]),
      ).toEqual([["evidence/mountain-ktwo.md", "26126126-0000-4000-8000-0000000000b2", ["ktwo"]]]);
    },
  },
  {
    name: "a validation record of a use case, neither need nor requirement, is a finding (SR-038 AK5)",
    fixture: { fixture: "SR-038/validation", git: true },
    input: {},
    tag: "[SR-038/AK-f98s]",
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as {
          output: { problems: { code: string; targetId?: string; message?: string }[] };
        }
      ).output;
      expect(
        output.problems
          .filter((p) => p.code === "evidence.kind-mismatch")
          .map((p) => [p.targetId, p.message?.startsWith("The validation record") === true]),
      ).toEqual([
        // N1: its verification record (#628); U1: its validation record (AK5).
        ["38383838-3838-4838-8838-00000000a001", false],
        ["38383838-3838-4838-8838-00000000e001", true],
      ]);
    },
  },
  {
    name: "a repository whose own metamodel counts another property to the version (#666)",
    fixture: { fixture: "SR-004/own-metamodel", git: ["system", "fuel"] },
    root: "system",
    input: {},
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as { output: { problems: { code: string; severity: string }[] } }
      ).output;
      expect(
        output.problems.filter((p) => p.code === "workspace.metamodel-mismatch").map((p) => p.severity),
      ).toEqual(["warning"]);
    },
  },
  {
    name: "a requirement without a parent is a hint with its ID",
    fixture: ORPHANED_CHAIN,
    input: {},
    tag: "[SR-022/AK-bb3n]",
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as {
          output: { problems: { code: string; severity: string; elementId?: string }[] };
        }
      ).output;
      expect(
        output.problems.filter((p) => p.code === "trace.no-parent").map((p) => [p.severity, p.elementId]),
      ).toEqual([["warning", "5c0e1d2a-0022-4022-8022-00000000b004"]]);
    },
  },
  {
    name: "relations above a maximum and below a minimum of the metamodel, with count and limit",
    fixture: { fixture: "SR-152/limits" },
    input: {},
    tag: "[SR-152/AK-f9rt]",
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: { problems: Record<string, unknown>[] } })
        .output;
      // AK1 the maximum, AK2 the minimum (no line without the key), AK4 none for based-on.
      expect(
        problems
          .filter((p) => p["key"] !== undefined)
          .map((p) => [
            p["code"],
            p["elementShortId"],
            p["key"],
            p["targetType"],
            p["count"],
            p["limit"],
            p["line"],
          ]),
      ).toEqual([
        ["relation.too-many", "SR-c00001", "derives-from", "use-case", 2, 1, 6],
        ["relation.too-few", "SR-c00002", "derives-from", "need", 0, 1, undefined],
        ["relation.too-few", "SR-c00003", "derives-from", "need", 0, 1, 6],
      ]);
    },
  },
  {
    name: "a list property with more entries than its max-items, with count and limit",
    fixture: { fixture: "SR-171/max-items" },
    input: {},
    tag: "[SR-171/AK-qqsg]",
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: { problems: Record<string, unknown>[] } })
        .output;
      // SR-c00002 holds the most allowed and seven keywords, which have no max-items (AK2).
      expect(
        problems
          .filter((p) => p["key"] !== undefined)
          .map((p) => [p["code"], p["elementShortId"], p["key"], p["count"], p["limit"], p["line"]]),
      ).toEqual([["element.too-many-items", "SR-c00001", "acceptance-criteria", 4, 3, 6]]);
    },
  },
  {
    name: "a workspace with an evidence location (ThomasBirkmaier/ReqSeq-archive#535)",
    fixture: EVIDENCE,
    input: {},
    expect: "output",
  },
  {
    name: "duplicate identifiers within a type, also in another case, a warning at each element naming the other file (ThomasBirkmaier/ReqSeq-archive#305)",
    tag: "[SR-088/AK-ng0m]",
    fixture: {
      ...IDENTIFIERS,
      files: {
        "requirements/SR-0000000b0038.md":
          "---\nid: 30500000-0000-4000-8000-0000000b0038\ntype: system-requirement\nstatus: draft\ntitle: Twin\nspec-id: sr-036\n---\n",
      },
    },
    input: {},
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as {
          output: { problems: { code: string; severity: string; file?: string; message: string }[] };
        }
      ).output;
      expect(
        output.problems
          .filter((p) => p.code === "element.duplicate-identifier")
          .map((p) => [p.severity, p.file, /is also on System Requirement (\S+)/.exec(p.message)?.[1]]),
      ).toEqual([
        ["warning", "requirements/SR-0000000b0036.md", "requirements/SR-0000000b0038.md"],
        ["warning", "requirements/SR-0000000b0038.md", "requirements/SR-0000000b0036.md"],
      ]);
    },
  },
  {
    name: "a status the type does not have is a warning with element and status, the file stays",
    tag: "[SR-017/AK-n63m]",
    fixture: STATUSES,
    input: {},
    expect: "output",
    check: (results) => {
      expect(
        statusFindings(results["core"]).filter(([code]) => code === "element.status-not-allowed"),
      ).toEqual([
        ["element.status-not-allowed", "warning", "D-ddd002", "elements/D-000000ddd002.md"],
        ["element.status-not-allowed", "warning", "SR-bbb002", "elements/SR-000000bbb002.md"],
        ["element.status-not-allowed", "warning", "T-eee002", "elements/T-000000eee002.md"],
      ]);
    },
  },
  {
    name: "an element without status is a warning, except of a type with only invalid statuses, which gets one info",
    tag: "[SR-017/AK-c9yr]",
    fixture: RETIRABLE,
    input: {},
    expect: "output",
    check: (results) => {
      expect(
        statusFindings(results["core"]).filter(([code]) => code !== "element.status-not-allowed"),
      ).toEqual([
        ["metamodel.optional-status", "info", undefined, "metamodel/model.yaml"],
        ["element.missing-status", "warning", "SR-bbb003", "elements/SR-000000bbb003.md"],
      ]);
    },
  },
  {
    name: "reqseq: links whose target is no UUID, with the element they name (#176)",
    fixture: {
      fixture: "SR-004/one-repository",
      git: true,
      files: {
        "requirements/SR-0000000b0176.md":
          "---\nid: 17600000-0000-4000-8000-0000000b0176\ntype: system-requirement\nstatus: draft\ntitle: Linking\n---\n\nSee [wind](reqseq:SR-e88fb3) and [gone](reqseq:SR-999999).\n",
      },
    },
    input: {},
    expect: "output",
  },
  {
    name: "a reqseq: reference outside a Markdown link and outside code, with file and line (#633)",
    tag: "[SR-021/AK-kh0r]",
    fixture: {
      fixture: "SR-004/one-repository",
      git: true,
      files: {
        "requirements/SR-0000000b0633.md":
          "---\nid: 63300000-0000-4000-8000-0000000b0633\ntype: system-requirement\nstatus: draft\ntitle: Confirms\n---\n\n- reqseq:SR-e88fb3\n- `reqseq:SR-e88fb3` and [wind](reqseq:SR-e88fb3)\n",
      },
    },
    input: {},
    expect: "output",
  },
  {
    name: "a reference-style reqseq: link, warned once per definition with file and line (#844)",
    fixture: {
      fixture: "SR-004/one-repository",
      git: true,
      files: {
        "requirements/SR-0000000b0844.md":
          "---\nid: 84400000-0000-4000-8000-0000000b0844\ntype: system-requirement\nstatus: draft\ntitle: Confirms\n---\n\nSee [wind][w] and [w].\n\n[w]: reqseq:SR-e88fb3\n\n`[c]: reqseq:SR-e88fb3`\n",
      },
    },
    input: {},
    expect: "output",
  },
  {
    name: "a requirement with a statement but no text, with file and line (#667)",
    fixture: {
      fixture: "SR-004/one-repository",
      git: true,
      files: {
        "requirements/SR-0000000a0667.md":
          "---\nid: 66700000-0000-4000-8000-0000000a0667\ntype: system-requirement\nstatus: draft\ntitle: Rounding\nstatement: The mass is rounded to 0.001 kg.\n---\n",
      },
    },
    input: {},
    expect: "output",
    check: (results) => {
      const { problems } = (results["core"]?.outcome as { output: { problems: Record<string, unknown>[] } })
        .output;
      expect(problems).toContainEqual(
        expect.objectContaining({
          code: "element.statement-without-text",
          file: "requirements/SR-0000000a0667.md",
          line: 6,
        }),
      );
    },
  },
  {
    name: "one finding of each kind",
    fixture: { fixture: "SR-019/findings", git: true },
    input: {},
    expect: "output",
  },
  {
    name: "errors only",
    fixture: { fixture: "SR-019/findings", git: true },
    input: { severity: "error" },
    expect: "output",
  },
  {
    name: "warnings fail with failOn warning, errors only shown (ThomasBirkmaier/ReqSeq-archive#304)",
    fixture: { fixture: "SR-085/value-kinds" },
    root: "system",
    input: { severity: "error", failOn: "warning" },
    expect: "output",
  },
  {
    name: "warnings alone are ok by default (ThomasBirkmaier/ReqSeq-archive#304)",
    fixture: { fixture: "SR-085/value-kinds" },
    root: "system",
    input: {},
    expect: "output",
  },
  {
    name: "info only, a repository missing",
    fixture: MISSING_TARGETS,
    root: "system",
    input: {},
    expect: "output",
  },
  {
    name: "info fails with failOn info (ThomasBirkmaier/ReqSeq-archive#304)",
    fixture: MISSING_TARGETS,
    root: "system",
    input: { failOn: "info", severity: "warning" },
    expect: "output",
  },
  { name: "unknown failOn (ThomasBirkmaier/ReqSeq-archive#304)", input: { failOn: "hint" }, expect: "error" },
  {
    name: "restricted to changed files (SR-092)",
    fixture: { fixture: "SR-019/findings", git: true },
    input: { changedFiles: ["requirements/SR-b00000000002.md", "needs/N-a00000000002.md"] },
    expect: "output",
  },
  {
    name: "restricted to changes since the commit before (SR-092)",
    fixture: SECOND_COMMIT,
    input: { changedSince: "HEAD~1" },
    expect: "output",
  },
  {
    // A pinned ReqSeq version older than the running one: a warning and "Pin ReqSeq version" first among the next
    // steps, the same in every access (SR-255 AK2, AK6).
    name: "a pinned ReqSeq version older than the running one",
    tag: "[SR-255/AK-dt1j] [SR-255/AK-bsww]",
    fixture: findingsPinning("reqseq-version: 0.1.0\n"),
    input: {},
    expect: "output",
    check: (results) => {
      expect(pinnedOf(results)).toEqual({
        problems: [["workspace.pinned-version-mismatch", "warning", "reqseq-workspace.yaml"]],
        next: ["workspace.pinVersion"],
      });
    },
  },
  {
    // A pinned ReqSeq version newer than the running one: the warning without a step.
    name: "a pinned ReqSeq version newer than the running one",
    tag: "[SR-255/AK-dt1j] [SR-255/AK-bsww]",
    fixture: findingsPinning("reqseq-version: 99999.0.0\n"),
    input: {},
    expect: "output",
    check: (results) => {
      expect(pinnedOf(results)).toEqual({
        problems: [["workspace.pinned-version-mismatch", "warning", "reqseq-workspace.yaml"]],
        next: [],
      });
    },
  },
  {
    // The restricted check reports the warning about the pinned ReqSeq version too (SR-092 AK1, SR-255 AK2).
    name: "restricted to changed files with a pinned ReqSeq version older than the running one",
    tag: "[SR-092/AK-jzpz] [SR-255/AK-dt1j] [SR-255/AK-bsww]",
    fixture: findingsPinning("reqseq-version: 0.1.0\n"),
    input: { changedFiles: ["requirements/SR-b00000000002.md"] },
    expect: "output",
    check: (results) => {
      expect(pinnedOf(results)).toEqual({
        problems: [["workspace.pinned-version-mismatch", "warning", "reqseq-workspace.yaml"]],
        next: ["workspace.pinVersion"],
      });
    },
  },
  {
    // No pinned ReqSeq version: an info with "Pin ReqSeq version" in a full check, the same in every access
    // (SR-255 AK3, AK6).
    name: "no pinned ReqSeq version",
    tag: "[SR-255/AK-g2kw] [SR-255/AK-bsww]",
    fixture: findingsPinning(""),
    input: {},
    expect: "output",
    check: (results) => {
      expect(pinnedOf(results)).toEqual({
        problems: [["workspace.pinned-version-missing", "info", "reqseq-workspace.yaml"]],
        next: ["workspace.pinVersion"],
      });
    },
  },
  {
    name: "a commit that is not here (SR-092 AK2)",
    input: { changedSince: "0123456789abcdef0123456789abcdef01234567" },
    expect: "error",
  },
  {
    tag: "[SR-261/AK-sz9x]",
    name: "a criterion validity on a missing variant is a missing target, one with both kinds an error at the criterion",
    fixture: CRITERION_CHECKS,
    input: {},
    expect: "output",
    check: (results) => {
      expect(
        criterionFindings(results, ["element.criterion-validity-invalid", "relation.missing-target"]),
      ).toEqual([
        ["relation.missing-target", "error", "e1", "kone", "requirements/SR-0000000000e1.md"],
        ["element.criterion-validity-invalid", "error", "e1", "ktwo", "requirements/SR-0000000000e1.md"],
      ]);
    },
  },
  {
    tag: "[SR-261/AK-s8q1]",
    name: "a criterion that holds in no view is a warning, the views where none of its criteria holds an info",
    fixture: CRITERION_CHECKS,
    input: {},
    expect: "output",
    check: (results) => {
      expect(
        criterionFindings(results, [
          "element.criterion-holds-nowhere",
          "element.criteria-hold-nowhere-in-views",
        ]),
      ).toEqual([
        // SR-0000d3 and SR-0000e3 have one criterion, not in Coast: none holds in Coast.
        [
          "element.criteria-hold-nowhere-in-views",
          "info",
          "d3",
          undefined,
          "requirements/SR-0000000000d3.md",
        ],
        ["element.criterion-holds-nowhere", "warning", "e2", "kthr", "requirements/SR-0000000000e2.md"],
        [
          "element.criteria-hold-nowhere-in-views",
          "info",
          "e2",
          undefined,
          "requirements/SR-0000000000e2.md",
        ],
        [
          "element.criteria-hold-nowhere-in-views",
          "info",
          "e3",
          undefined,
          "requirements/SR-0000000000e3.md",
        ],
      ]);
      const { output } = results["core"]?.outcome as { output: { problems: Record<string, unknown>[] } };
      expect(
        output.problems.find((p) => p["code"] === "element.criteria-hold-nowhere-in-views")?.["views"],
      ).toEqual([CRITERION_VARIANT("a1")]);
    },
  },
]);
