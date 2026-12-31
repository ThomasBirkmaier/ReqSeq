// A reference in text the editor changes, saved with `element.update` (ADR-0022): it keeps its stored version, and an
// outdated one its hint, also with the repository after the version.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../catalog.js";
import { invoke } from "../runtime/invoke.js";
import { readFirst } from "../runtime/read-first.test-helper.js";
import { Workspace } from "../runtime/workspace.js";
import { typed } from "./edits.test-helper.js";
import { readForEdit } from "./read.js";
import { writeFromEdit } from "./write.js";

const N = "5e025a7d-2b4f-4c61-9d08-0a0000000009";
const A = "5e025a7d-2b4f-4c61-9d08-0b0000000009";
const A_FILE = "requirements/SR-0b0000000009.md";
const OLD = "n1:0123456789abcdef";
const DESTINATION = `reqseq:${N}?version=${OLD}&repository=supplier`;

const WORKSPACE =
  "reqseq-workspace: 1\nname: Weather station\nrepositories:\n" +
  '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }\n' +
  '  - { name: supplier, url: "git@git.example.com:ws/supplier.git", path: supplier }\n' +
  "metamodel: { repository: system, path: metamodel }\n";

it("an outdated reference with a repository keeps its version and its hint in a changed paragraph", async () => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-025/outdated",
    files: {
      "reqseq-workspace.yaml": WORKSPACE,
      "supplier/needs/N-0a0000000009.md": `---\nid: ${N}\ntype: need\nstatus: approved\ntitle: See the wind\n---\n\nThe wind.\n`,
      [A_FILE]: `---\nid: ${A}\ntype: system-requirement\nstatus: draft\ntitle: Show wind speed\nrequirement-type: functional\n---\n\nShow _the_ [wind](${DESTINATION}).\n`,
    },
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  const hintsOfA = async (): Promise<unknown[]> => {
    const input = { kind: ["relation.outdated"] };
    const { hints } = (await invoke("hint.list", input, { workspace })) as CommandOutput<"hint.list">;
    return hints.map(({ hintId }) => hintId).filter((id) => id?.includes(A) === true);
  };
  const before = await hintsOfA();
  expect(before).toEqual([expect.stringContaining(`${N}?version=${OLD}&repository=supplier`)]);

  const { element } = (await invoke(
    "element.get",
    { ref: A },
    { workspace },
  )) as CommandOutput<"element.get">;
  const stored = element.text ?? "";
  const { blocks } = readForEdit(stored);
  const text = writeFromEdit(
    stored,
    blocks.map((block) => typed(block, "last")),
  ).edit.source;
  expect(text).toContain(`Show *the* [wind](${DESTINATION}). neu`);
  await invoke("element.update", await readFirst({ ref: A, text }, { workspace }), { workspace });

  expect(await fs.readFile(fixture.path(A_FILE), "utf8")).toContain(`(${DESTINATION}). neu`);
  expect(await hintsOfA()).toEqual(before);
});
