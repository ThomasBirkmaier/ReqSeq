// element.mentions (SR-272) in the performance suite (ADR-0011) on the generated workspace of N-036 with
// 50,000 elements and 200,000 relations and 1,000 glossary terms with two synonyms each. SR-272 names no
// time limit, so the times are recorded only: the first call (the trie of names is built), a call while a
// text is written, one after a save (the trie is built again), and given texts at the limit of SR-272 AK6.
import type { LargeFixtureWorkspace, VersionFunction } from "@reqseq/testkit";
import { generateLargeWorkspace, measure, perfSize, writeLargeWorkspace } from "@reqseq/testkit";
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CommandOutput } from "../../src/catalog.js";
import { invoke } from "../../src/runtime/invoke.js";
import { warmWorkspace } from "../../src/runtime/warm.js";
import { Workspace } from "../../src/runtime/workspace.js";

// The size of the run (#2037): N-036's 50,000 elements and 200,000 relations unless REQSEQ_PERF_ELEMENTS is set.
const { elements: ELEMENTS, relations: RELATIONS } = perfSize();
const TERMS = 1000;
/** The versions stored in relations do not matter here: nothing compares them. */
const VERSION: VersionFunction = () => "n1:0000000000000000";

const GLOSSARY = `reqseq-metamodel: 1
types:
  - { key: term, name: Term, prefix: T, properties: [title, synonyms], required: [title] }
properties:
  - { key: synonyms, name: Synonyms, kind: text, many: true, meaning: synonyms }
`;

const termOf = (i: number): string =>
  `---\nid: 27227200-0000-4000-8000-${i.toString(16).padStart(12, "0")}\ntype: term\ntitle: Begriff${String(i)}x\nsynonyms: [Wort${String(i)}x, Neues Wort${String(i)}x]\n---\n`;

/** About 2 KB of text with a link, emphasis, code and one term, as someone writes it. */
const WRITTEN =
  `Das Tool zeigt den Begriff7x mit *allen* Angaben, die \`element.get\` nennt, siehe [Liste](https://example.org).\n\n`.repeat(
    18,
  );

describe("element.mentions with 50,000 elements and 200,000 relations (SR-272, N-036)", () => {
  let fixture: LargeFixtureWorkspace | undefined;
  let workspace: Workspace | undefined;

  beforeAll(async () => {
    fixture = await writeLargeWorkspace(
      generateLargeWorkspace({ version: VERSION, elements: ELEMENTS, relations: RELATIONS }),
    );
    const root = fixture.workspaceRoot;
    await fs.writeFile(path.join(root, "metamodel", "terms.yaml"), GLOSSARY);
    await fs.mkdir(path.join(root, "terms"));
    await Promise.all(
      Array.from({ length: TERMS }, (_, i) =>
        fs.writeFile(path.join(root, "terms", `T-${String(i)}.md`), termOf(i)),
      ),
    );
    workspace = new Workspace(root);
    await warmWorkspace(workspace);
  }, 600_000);

  afterAll(async () => {
    await workspace?.close();
    await fixture?.cleanup();
  });

  it("records finding mentions the first time, while writing, after a save and at the limit", async () => {
    const opened = workspace;
    if (opened === undefined) {
      throw new Error("no workspace");
    }
    const basis = "SR-272, N-036 (recorded; no time limit)";
    const mentions = async (texts: readonly string[]): Promise<CommandOutput<"element.mentions">> =>
      (await invoke(
        "element.mentions",
        { texts },
        { workspace: opened },
      )) as CommandOutput<"element.mentions">;
    const { result: first } = await measure(
      "mentions: first call (names built), 2 KB",
      () => mentions([WRITTEN]),
      {
        basis,
      },
    );
    expect(first.mentions).toHaveLength(18);
    await measure("mentions: one text of 2 KB while writing", () => mentions([WRITTEN]), { basis });
    const { element, fileSha256 } = (await invoke(
      "element.get",
      { ref: "27227200-0000-4000-8000-000000000001" },
      { workspace: opened },
    )) as { element: { id: string }; fileSha256: string };
    await invoke(
      "element.update",
      { ref: element.id, title: "Anders", expectedFileSha256: fileSha256 },
      { workspace: opened },
    );
    await measure("mentions: one text of 2 KB after a save (names built again)", () => mentions([WRITTEN]), {
      basis,
    });
    const large = WRITTEN.repeat(Math.floor(262_144 / Buffer.byteLength(WRITTEN)));
    const { result } = await measure("mentions: one text at the limit (256 KB)", () => mentions([large]), {
      basis,
    });
    expect(result.mentions.length).toBeGreaterThan(1000);
  });
});
