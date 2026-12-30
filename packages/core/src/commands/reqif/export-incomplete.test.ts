// reqif.export while a repository of the workspace is not on this machine (SR-006 AK2): each kind of
// export is marked incomplete, as `html.export` and `data.export` are. The own model on
// fixtures/SR-052/package; the statements and the source's model on fixtures/SR-058/statements.
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

type Exported = CommandOutput<"reqif.export"> & { readonly answer: string };

const WITH_VAULT = [
  "reqseq-workspace: 1",
  "name: Weather station",
  "repositories:",
  '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }',
  '  - { name: vault, url: "git@git.example.com:ws/vault.git", path: ../vault }',
  "metamodel: { repository: system, path: metamodel }",
  "",
].join("\n");
const SOURCE_MODEL_MAPPING = [
  "reqseq-reqif-mapping: 1",
  "source: { name: Kunde A }",
  "types: [{ source: ot-req, type: system-requirement }]",
  "source-model:",
  "  datatypes: [{ identifier: dt-string, kind: string, max-length: '1000' }]",
  "  types: [{ identifier: ot-req, attributes: [{ identifier: ad-text, long-name: ReqIF.Text, datatype: dt-string }] }]",
  "",
].join("\n");

const exported = async (
  fixture: string,
  input: Record<string, unknown>,
  files: Readonly<Record<string, string>>,
): Promise<Exported> => {
  const made = await createFixtureWorkspace({ fixture, files });
  onTestFinished(() => made.cleanup());
  const workspace = new Workspace(made.root);
  onTestFinished(() => workspace.close());
  return (await invoke("reqif.export", { output: "out.reqif", ...input }, { workspace })) as Exported;
};

describe("reqif.export while a repository is missing", () => {
  it.each([
    { kind: "ReqSeq's own model", fixture: "SR-052/package", input: {} },
    {
      kind: "statements",
      fixture: "SR-058/statements",
      input: { mapping: "reqif/kunde-a.yaml", statements: true },
    },
    {
      kind: "the source's model",
      fixture: "SR-058/statements",
      input: { mapping: "reqif/model.yaml", sourceModel: true },
    },
  ])("[SR-006/AK-q0f4] marks an export in $kind incomplete", async ({ fixture, input }) => {
    const files = { "reqif/model.yaml": SOURCE_MODEL_MAPPING };
    const output = await exported(fixture, input, { ...files, "reqseq-workspace.yaml": WITH_VAULT });
    expect(output.incomplete).toBe(true);
    expect(output.answer).toContain("; incomplete, as a repository is not available");
    const complete = await exported(fixture, input, files);
    expect(complete.incomplete).toBe(false);
    expect(complete.answer).not.toContain("incomplete");
  });
});
