// html.export, the notes of an element directly under its text (SR-232 AK10): the Markdown properties of its type with
// one value and no built-in meaning, in the type's order, inherited ones first; on a requirement before the acceptance
// criteria, on a package page before the package's elements. Every other property stays as in AK1.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

const WIND = "e8df96ea-a168-4d90-8d65-6328cee88fb3";
const GUSTS = "3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c";
const NEED = "aaaa1111-1111-4111-8111-00000000a001";
const PKG = "aaaa1111-1111-4111-8111-00000000b001";
const MEMO = "aaaa1111-1111-4111-8111-00000000d001";
const V = "version: n1:0000000000000000";

// `explanation` comes from the parent type, `rationale` from the type itself; `notes` is a Markdown list, `remark`
// no Markdown.
const METAMODEL = `reqseq-metamodel: 1
types:
  - { key: base, name: Base, prefix: B, abstract: true, meaning: requirement, properties: [title, spec-id, explanation] }
  - key: system-requirement
    name: System Requirement
    prefix: SR
    extends: base
    properties: [rationale, notes, remark, acceptance-criteria, packages]
    required: [title]
  - { key: need, name: Need, prefix: N, meaning: need, properties: [title, packages], required: [title] }
  - { key: package, name: Package, prefix: PKG, meaning: package, properties: [title, rationale], required: [title] }
properties:
  - { key: title, name: Title, kind: text, meaning: title }
  - { key: spec-id, name: Spec ID, kind: text, meaning: identifier }
  - { key: explanation, name: Explanation, kind: text, markdown: true }
  - { key: rationale, name: Rationale, kind: text, markdown: true }
  - { key: notes, name: Notes, kind: text, many: true, markdown: true }
  - { key: remark, name: Remark, kind: text }
  - { key: acceptance-criteria, name: Acceptance Criteria, kind: text, many: true, meaning: acceptance-criteria }
  - { key: packages, name: Package, kind: relation, many: true, target-types: [package], meaning: packages }
relations: []
statuses:
  - { key: draft, name: Draft, initial: true }
`;

const file = (id: string, type: string, front: string, body: string): string =>
  `---\nid: ${id}\ntype: ${type}\n${front}---\n\n${body}\n`;

const FILES: Readonly<Record<string, string>> = {
  "metamodel/standard-model.yaml": METAMODEL,
  // The file names the rationale before the explanation; the page follows the type.
  "requirements/SR-6328cee88fb3.md": file(
    WIND,
    "system-requirement",
    [
      "title: Show wind speed",
      "spec-id: SR-001",
      "rationale: Pilots **ask** for it.",
      "explanation: Measured at the mast.",
      "notes:",
      "  - First *note*.",
      "remark: As *written*.",
      "acceptance-criteria:",
      "  - Given wind, then it shows.",
      "packages:",
      `  - { id: ${PKG}, ${V}, title: Display }`,
      "",
    ].join("\n"),
    "The station shows the wind speed.",
  ),
  // Empty values show nowhere.
  "requirements/SR-1d2e3f4a5b6c.md": file(
    GUSTS,
    "system-requirement",
    'title: Show gusts\nrationale: ""\nexplanation:\nnotes: []\n',
    "Gusts.",
  ),
  // A Markdown property the type does not have.
  "needs/N-00000000a001.md": file(
    NEED,
    "need",
    "title: See the wind\nrationale: Asked *by* pilots.\n",
    "Need.",
  ),
  // An element of a type the metamodel does not know.
  "memos/MEMO-00000000d001.md": file(MEMO, "memo", "title: A memo\nrationale: Kept *as* written.\n", "Memo."),
  "packages/PKG-00000000b001.md": file(
    PKG,
    "package",
    "title: Display\nrationale: One *place*.\n",
    "The display.",
  ),
};

const contentOf = (page: string): string =>
  page
    .slice(page.indexOf('<div class="sl-markdown-content">'), page.indexOf("</div><footer"))
    .replace(/<svg[^]*?<\/svg>/gu, "");

describe("html.export shows the notes of an element under its text (SR-232 AK10)", () => {
  it("[SR-232/AK-tjqc] shows each filled note under the text in the type's order, before the criteria and a package's elements, and every other property as in AK1", async () => {
    const fixture = await createFixtureWorkspace({ fixture: "SR-001/two-elements", files: FILES });
    onTestFinished(() => fixture.cleanup());
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    await invoke("html.export", { output: "site" }, { workspace });
    const read = async (id: string): Promise<string> =>
      contentOf(await fs.readFile(fixture.path(`site/elements/${id}.html`), "utf8"));

    // The inherited explanation first, then the rationale; both before the criteria.
    const wind = await read(WIND);
    expect(wind).toContain(
      '<section class="rq-text"><p>The station shows the wind speed.</p></section>' +
        '<section class="rq-note"><h2 id="note-explanation">Explanation</h2><p>Measured at the mast.</p></section>' +
        '<section class="rq-note"><h2 id="note-rationale">Rationale</h2><p>Pilots <strong>ask</strong> for it.</p></section>' +
        '<section class="rq-criteria">',
    );
    // Not among the properties, where a Markdown list and a property without Markdown stay.
    expect(wind).toContain(
      '<section class="rq-properties"><h2 id="properties">Properties</h2><dl><dt>Notes</dt><dd><ul><li><p>First <em>note</em>.</p></li></ul></dd><dt>Remark</dt><dd><p>As *written*.</p></dd></dl></section>',
    );

    // On a package page before the package's elements.
    expect(await read(PKG)).toContain(
      '<section class="rq-text"><p>The display.</p></section>' +
        '<section class="rq-note"><h2 id="note-rationale">Rationale</h2><p>One <em>place</em>.</p></section>' +
        '<section class="rq-package"><h2 id="elements">Elements</h2>',
    );

    // A Markdown property the type lacks, and a property of an unknown type, stay with the properties.
    for (const [id, text] of [
      [NEED, "Asked <em>by</em> pilots."],
      [MEMO, "Kept <em>as</em> written."],
    ] as const) {
      const page = await read(id);
      expect(page).not.toContain("rq-note");
      expect(page).toContain(`<dt>Rationale</dt><dd><p>${text}</p></dd>`);
    }

    // Empty values: no note and no property.
    const gusts = await read(GUSTS);
    expect(gusts).not.toContain("rq-note");
    expect(gusts).not.toContain("rq-properties");
  });
});
