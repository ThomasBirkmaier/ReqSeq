// Cross-access scenarios of trace.chain, in addition to the default one (cross-access.test.ts).
import { expect } from "vitest";
import type { Result } from "../../scenario.js";
import { scenariosOf } from "../../scenario.js";
import {
  CHAIN,
  CRITERION_OUT_OF_VIEW_CORE,
  EVIDENCE,
  IDENTIFIERS,
  MISSING_TARGETS,
  ORPHANED_CHAIN,
  WITH_VAULT,
} from "../../fixtures.js";

scenariosOf("trace.chain", [
  {
    name: "the validation records of the root need, an inconclusive one with its reason (#646)",
    fixture: { fixture: "SR-172/inconclusive" },
    input: { ref: "N-00a001", direction: "up" },
    expect: "output",
  },
  {
    name: "the chain of a need named by its identifier, each node with its identifier (ThomasBirkmaier/ReqSeq-archive#305)",
    fixture: IDENTIFIERS,
    input: { ref: "N-001" },
    expect: "output",
  },
  {
    name: "a need down to its component requirements, with gaps (SR-022)",
    fixture: CHAIN,
    input: { ref: "N-00a001" },
    expect: "output",
  },
  {
    name: "up from a component requirement to a requirement without a parent, marked as a gap",
    fixture: ORPHANED_CHAIN,
    input: { ref: "CR-00c003", direction: "up" },
    tag: "[SR-022/AK-s38c]",
    expect: "output",
    check: (results) => {
      const output = (results["core"]?.outcome as { output: { gaps: { id: string; kind: string }[] } })
        .output;
      expect(output.gaps).toEqual([
        { id: "5c0e1d2a-0022-4022-8022-00000000b004", repository: "system", kind: "no-parent" },
      ]);
    },
  },
  {
    name: "a requirement that only a variant holds is not in the core's view, no evidence gap (#674)",
    fixture: CHAIN,
    input: { ref: "SR-00b002", view: "core" },
    tag: "[SR-022/AK-g8js]",
    expect: "output",
    check: (results) => {
      const output = (
        results["core"]?.outcome as { output: { gaps: unknown[]; names?: { shortId: string }[] } }
      ).output;
      expect([output.gaps, output.names?.map((n) => n.shortId)]).toEqual([
        [
          {
            id: "5c0e1d2a-0022-4022-8022-00000000b002",
            repository: "system",
            kind: "not-in-view",
            views: ["5c0e1d2a-0022-4022-8022-00000000d001"],
          },
        ],
        ["SR-00b002", "VAR-00d001"],
      ]);
    },
  },
  ...[
    { ref: "SR-0000d3", view: "VAR-0000a1", where: "in a variant" },
    { ref: "SR-0000d1", view: undefined, where: "without a chosen variant (the core)" },
  ].map(({ ref, view, where }) => ({
    name: `no evidence gap ${where} at a requirement whose only record there counts for no criterion`,
    fixture: CRITERION_OUT_OF_VIEW_CORE,
    input: { ref, direction: "down", ...(view === undefined ? {} : { view }) },
    tag: "[SR-022/AK-hr58]",
    expect: "output" as const,
    check: (results: Readonly<Record<string, Result>>) => {
      for (const [access, result] of Object.entries(results)) {
        const output = (result.outcome as { output: { nodes: { shortId: string }[]; gaps: unknown[] } })
          .output;
        // Its one record in the view names only a criterion that does not hold there.
        expect([access, output.nodes.map((n) => n.shortId), output.gaps]).toEqual([access, [ref], []]);
      }
    },
  })),
  {
    name: "the chain of a requirement with an executed and a skipped test case and an inspection (SR-033)",
    fixture: EVIDENCE,
    input: { ref: "SR-e88fb3" },
    expect: "output",
  },
  {
    name: "one page of a chain up and down (SR-082 AK4, spec-frage ThomasBirkmaier/ReqSeq-archive#290)",
    fixture: CHAIN,
    input: { ref: "SR-00b001", limit: 2, offset: 1 },
    expect: "output",
  },
  {
    name: "up from a component requirement to depth 1, in the core view",
    fixture: CHAIN,
    input: { ref: "CR-00c002", direction: "up", maxDepth: 1, view: "core" },
    expect: "output",
  },
  {
    name: "a cycle and a parent in a repository that is not here (SR-022 AK4, SR-006)",
    fixture: {
      fixture: "SR-022/chain",
      git: true,
      files: {
        "reqseq-workspace.yaml": WITH_VAULT,
        "components/CR-00000000c001.md":
          "---\nid: 5c0e1d2a-0022-4022-8022-00000000c001\ntype: component-requirement\nstatus: draft\ntitle: Count anemometer turns\n" +
          "derives-from:\n" +
          "  - { id: 5c0e1d2a-0022-4022-8022-00000000b001, version: n1:0000000000000000 }\n" +
          "  - { id: 5c0e1d2a-0022-4022-8022-00000000c002, version: n1:0000000000000000 }\n" +
          "  - { id: 5c0e1d2a-0022-4022-8022-00000000f001, version: n1:0000000000000000, repository: vault }\n" +
          "---\n",
      },
    },
    input: { ref: "SR-00b001" },
    expect: "output",
  },
  {
    name: "no relation kind with the meaning derivation (SR-013 AK3)",
    fixture: MISSING_TARGETS,
    root: "system",
    input: { ref: "SR-c4d5e6" },
    expect: "error",
  },
  { name: "unknown reference", fixture: CHAIN, input: { ref: "SR-ffffff" }, expect: "error" },
  {
    name: "view of no variant",
    fixture: CHAIN,
    input: { ref: "N-00a001", view: "N-00a002" },
    expect: "error",
  },
  {
    name: "the chain of one copy of a UUID two files share, by repository and file (SR-088, #821)",
    fixture: { fixture: "SR-088/copied-file", git: true },
    root: "system",
    input: {
      ref: "948a10f1-05c3-4212-bd19-00606ccf2661",
      repository: "system",
      file: "copies/N-00606ccf2661.md",
    },
    expect: "output",
  },
]);
