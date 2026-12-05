// html.export, the evidence records at each acceptance criterion (SR-232 AK3) and the open hints above the text
// (SR-232 AK4) of an element's page.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { escapeHtml } from "../../html-export/markdown.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

const ID = (tail: string): string => `43043043-0000-4000-8000-0000000000${tail}`;
const R = ID("e5");
/** K2 of the example: excluded in A (c1), no criteria. */
const K2 = ID("a2");

/** The example of SR-043 with acceptance criteria in its metamodel and an evidence location. */
const FILES: Readonly<Record<string, string>> = {
  "reqseq-workspace.yaml":
    "reqseq-workspace: 1\nname: Weather station\nrepositories:\n" +
    '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }\n' +
    "metamodel: { repository: system, path: metamodel }\nevidence:\n  - { repository: system, path: evidence }\n",
  "metamodel/model.yaml": `reqseq-metamodel: 1
types:
  - { key: need, name: Need, prefix: N, meaning: need, properties: [title] }
  - { key: system-requirement, name: System Requirement, prefix: SR, meaning: requirement, properties: [title, validity, acceptance-criteria] }
  - { key: decision, name: Decision, prefix: D, properties: [title] }
  - { key: variant, name: Variant, prefix: VAR, meaning: variant, properties: [title] }
  - { key: package, name: Package, prefix: PKG, meaning: package, properties: [title] }
properties:
  - { key: title, name: Title, kind: text, meaning: title }
  - { key: validity, name: Validity, kind: relation, many: true, target-types: [variant], meaning: validity }
  - { key: acceptance-criteria, name: Acceptance Criteria, kind: text, many: true, meaning: acceptance-criteria }
relations:
  - { key: derives-from, name: Derives from, inverse-name: Derived by, meaning: derivation }
  - { key: replaces, name: Replaces, inverse-name: Replaced by, source-types: [system-requirement], target-types: [system-requirement], meaning: replacement }
  - { key: excludes, name: Excludes, inverse-name: Excluded by, source-types: [variant], target-types: [system-requirement], meaning: exclusion }
statuses:
  - { key: draft, name: Draft, initial: true }
  - { key: obsolete, name: Obsolete, invalid: true }
`,
  "requirements/SR-0000000000e5.md":
    `---\nid: ${R}\ntype: system-requirement\nstatus: draft\ntitle: Show the wind\n` +
    'acceptance-criteria:\n  - { key: kred, text: "Given wind, then it shows." }\n  - { key: kdas, text: "Given calm, then 0 shows." }\n' +
    "---\n\nThe station shows the wind.\n",
};

/** A Markdown verification record of `element` at `version`. */
const record = (
  element: string,
  version: string,
  fields: {
    result: string;
    date: string;
    variant?: string;
    criteria?: string;
    testCase?: string;
    method?: string;
  },
): string =>
  "---\nreqseq-record: 1\nkind: verification\n" +
  `element: ${element}\nversion: ${version}\nmethod: ${fields.method ?? "test"}\n` +
  (fields.variant === undefined ? "" : `variant: ${ID(fields.variant)}\n`) +
  (fields.criteria === undefined ? "" : `criteria: [${fields.criteria}]\n`) +
  (fields.testCase === undefined ? "" : `test-case: ${fields.testCase}\n`) +
  `item: build-47\nresult: ${fields.result}\ndate: ${fields.date}\n---\n`;

const versionOf = async (workspace: Workspace, id: string): Promise<string> =>
  String(
    ((await invoke("element.get", { ref: id }, { workspace })) as CommandOutput<"element.get">).element
      .version,
  );

/** The content slot of a page, without the icons of its copy buttons. */
const contentOf = (page: string): string =>
  page
    .slice(page.indexOf('<div class="sl-markdown-content">'), page.indexOf("</div><footer"))
    .replace(/<svg[^]*?<\/svg>/gu, "");

describe("html.export shows the evidence records at each acceptance criterion (SR-232 AK3)", () => {
  it("[SR-232/AK-z2fm] lists the records that bear each criterion's status by test case or method, result, date and views, one line for one execution in several views", async () => {
    const fixture = await createFixtureWorkspace({ fixture: "SR-043/example", files: FILES, git: true });
    onTestFinished(() => fixture.cleanup());
    const first = new Workspace(fixture.root);
    const r = await versionOf(first, R);
    const k2 = await versionOf(first, K2);
    await first.close();
    const D = "2026-11-02T10:00:00Z";
    const records: Readonly<Record<string, string>> = {
      // One execution of a test case in the core and in A: one line.
      "evidence/wind-core.md": record(R, r, {
        result: "passed",
        date: D,
        criteria: "kred",
        testCase: "wind shows",
      }),
      "evidence/wind-a.md": record(R, r, {
        result: "passed",
        date: D,
        criteria: "kred",
        testCase: "wind shows",
        variant: "c1",
      }),
      // An older run bears nothing.
      "evidence/wind-old.md": record(R, r, {
        result: "failed",
        date: "2026-11-01T10:00:00Z",
        criteria: "kred",
        testCase: "wind shows",
      }),
      // A result that differs: each view its own line, the core first, although the variant's file comes first.
      "evidence/calm-core.md": record(R, r, {
        result: "passed",
        date: D,
        criteria: "kdas",
        testCase: "calm",
      }),
      "evidence/calm-b.md": record(R, r, {
        result: "failed",
        date: D,
        criteria: "kdas",
        testCase: "calm",
        variant: "c2",
      }),
      // Without criterion and test case: at each criterion, by its method.
      "evidence/all.md": record(R, r, { result: "passed", date: D, method: "inspection" }),
      // Without criteria: at the requirement.
      "evidence/k2-core.md": record(K2, k2, { result: "passed", date: D }),
      "evidence/k2-b.md": record(K2, k2, { result: "failed", date: D, variant: "c2" }),
    };
    for (const [file, text] of Object.entries(records)) {
      await fixture.write(file, text);
    }
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    await invoke("html.export", { output: "site" }, { workspace });
    const page = contentOf(await fs.readFile(fixture.path(`site/elements/${R}.html`), "utf8"));
    expect(page).toContain(
      "<p>Given wind, then it shows.</p>" +
        '<details class="rq-evidence"><summary>Evidence records (2)</summary><ul>' +
        '<li><code dir="auto">wind shows</code> <span class="rq-legend">test · passed · 2026-11-02T10:00:00Z · core, VAR-0000c1</span></li>' +
        '<li>inspection <span class="rq-legend">passed · 2026-11-02T10:00:00Z · core</span></li></ul></details></li>',
    );
    expect(page).toContain(
      "<p>Given calm, then 0 shows.</p>" +
        '<details class="rq-evidence"><summary>Evidence records (3)</summary><ul>' +
        '<li><code dir="auto">calm</code> <span class="rq-legend">test · passed · 2026-11-02T10:00:00Z · core</span></li>' +
        '<li><code dir="auto">calm</code> <span class="rq-legend">test · failed · 2026-11-02T10:00:00Z · VAR-0000c2</span></li>' +
        '<li>inspection <span class="rq-legend">passed · 2026-11-02T10:00:00Z · core</span></li></ul></details></li>',
    );
    expect(page).not.toContain("2026-11-01");
    expect(page).not.toContain('id="evidence-records"');
    const k2Page = contentOf(await fs.readFile(fixture.path(`site/elements/${K2}.html`), "utf8"));
    expect(k2Page).toContain(
      '<section class="rq-evidence"><h2 id="evidence-records">Evidence records</h2><ul>' +
        '<li>test <span class="rq-legend">failed · 2026-11-02T10:00:00Z · VAR-0000c2</span></li>' +
        '<li>test <span class="rq-legend">passed · 2026-11-02T10:00:00Z · core</span></li></ul></section>',
    );
    // An element without records shows none.
    const k1Page = contentOf(await fs.readFile(fixture.path(`site/elements/${ID("a1")}.html`), "utf8"));
    expect(k1Page).not.toContain("rq-evidence");
  });
});

describe("html.export shows the open hints above the text (SR-232 AK4)", () => {
  it("[SR-232/AK-q95d] shows each element's open hints as hint.list gives them for it, above its text", async () => {
    const fixture = await createFixtureWorkspace({ fixture: "SR-026/hints", git: true });
    onTestFinished(() => fixture.cleanup());
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    const output = (await invoke(
      "html.export",
      { output: "site" },
      { workspace },
    )) as CommandOutput<"html.export">;
    let withHints = 0;
    for (const { id } of output.exportedElements) {
      const listed = (await invoke("hint.list", { ref: id }, { workspace })) as CommandOutput<"hint.list">;
      const page = contentOf(await fs.readFile(fixture.path(`site/elements/${id}.html`), "utf8"));
      if (listed.hints.length === 0) {
        expect(page).not.toContain("Open hints");
        continue;
      }
      withHints += 1;
      const items = listed.hints.map((hint) => `<li>${escapeHtml(hint.message)}</li>`).join("");
      expect(page).toContain(
        '</dl><aside aria-label="Open hints" class="starlight-aside starlight-aside--caution rq-hints"><p class="starlight-aside__title" aria-hidden="true">Open hints</p>' +
          `<div class="starlight-aside__content"><ul>${items}</ul></div></aside><section class="rq-text">`,
      );
    }
    expect(withHints).toBeGreaterThan(1);
  });

  it("[SR-232/AK-q95d] shows the hint of an element changed since its status was set (SR-175) with its dates, as hint.list gives it", async () => {
    const fixture = await createFixtureWorkspace({
      fixture: "SR-001/two-elements",
      git: true,
      files: {
        "requirements/SR-6328cee88fb3.md":
          "---\nid: e8df96ea-a168-4d90-8d65-6328cee88fb3\ntype: system-requirement\nstatus: approved\ntitle: Show wind speed\n" +
          "status-version: n2:0123456789abcdef\n---\n\nThe station shows the current wind speed.\n",
      },
    });
    onTestFinished(() => fixture.cleanup());
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    await invoke("html.export", { output: "site" }, { workspace });
    const id = "e8df96ea-a168-4d90-8d65-6328cee88fb3";
    const listed = (await invoke("hint.list", { ref: id }, { workspace })) as CommandOutput<"hint.list">;
    const [hint] = listed.hints.filter((h) => h.code === "element.changed-since-status");
    expect(hint?.message).toContain(": status version from no date, current version from ");
    const page = contentOf(await fs.readFile(fixture.path(`site/elements/${id}.html`), "utf8"));
    expect(page).toContain(`<li>${escapeHtml(String(hint?.message))}</li>`);
  });
});

describe("html.export shows each acceptance criterion with its validity (SR-232 AK3, AK11)", () => {
  /**
   * R with a criterion only in A (c1), one without validity, one not in A, and one whose validity names an entry without
   * UUID (another form, SR-261 AK4: it holds wherever R holds).
   */
  const withValidity = (): Readonly<Record<string, string>> => ({
    ...FILES,
    "requirements/SR-0000000000e5.md":
      `---\nid: ${R}\ntype: system-requirement\nstatus: draft\ntitle: Show the wind\n` +
      "acceptance-criteria:\n" +
      `  - { key: kred, text: "Given wind at the coast, then it shows.", only-in: [{ id: ${ID("c1")}, title: Coast }] }\n` +
      '  - { key: kdas, text: "Given calm, then 0 shows." }\n' +
      `  - { key: kfoo, text: "Given fog, then it warns.", not-in: [{ id: ${ID("c1")} }] }\n` +
      '  - { key: kbad, text: "Given hail, then it warns.", only-in: [{ title: Elsewhere }] }\n' +
      "---\n\nThe station shows the wind.\n",
  });

  /** The list item of the criterion whose text is `text`, up to the next criterion. */
  const criterionItem = (page: string, text: string): string => {
    const end = page.indexOf(text);
    const start = page.lastIndexOf('<li><p class="rq-criterion', end);
    return page.slice(start, page.indexOf("</details></li>", end) + "</details></li>".length);
  };

  it("[SR-232/AK-z2fm] puts a record without criterion at each criterion that holds in its view", async () => {
    const fixture = await createFixtureWorkspace({
      fixture: "SR-043/example",
      files: withValidity(),
      git: true,
    });
    onTestFinished(() => fixture.cleanup());
    const first = new Workspace(fixture.root);
    const r = await versionOf(first, R);
    await first.close();
    const D = "2026-11-02T10:00:00Z";
    for (const [file, fields] of [
      ["evidence/core.md", { result: "passed", date: D, method: "inspection" }],
      ["evidence/a.md", { result: "passed", date: D, variant: "c1", testCase: "in A" }],
      ["evidence/b.md", { result: "failed", date: D, variant: "c2", testCase: "in B" }],
    ] as const) {
      await fixture.write(file, record(R, r, fields));
    }
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    await invoke("html.export", { output: "site" }, { workspace });
    const page = contentOf(await fs.readFile(fixture.path(`site/elements/${R}.html`), "utf8"));
    const a =
      '<li><code dir="auto">in A</code> <span class="rq-legend">test · passed · 2026-11-02T10:00:00Z · VAR-0000c1</span></li>';
    const b =
      '<li><code dir="auto">in B</code> <span class="rq-legend">test · failed · 2026-11-02T10:00:00Z · VAR-0000c2</span></li>';
    const core = '<li>inspection <span class="rq-legend">passed · 2026-11-02T10:00:00Z · core</span></li>';
    // Only in A: the record of A only.
    expect(criterionItem(page, "Given wind at the coast")).toContain(
      `<summary>Evidence records (1)</summary><ul>${a}</ul>`,
    );
    // Without validity: every view's record.
    expect(criterionItem(page, "Given calm")).toContain(
      `<summary>Evidence records (3)</summary><ul>${b}${a}${core}</ul>`,
    );
    // Not in A: all but A's.
    expect(criterionItem(page, "Given fog")).toContain(
      `<summary>Evidence records (2)</summary><ul>${b}${core}</ul>`,
    );
  });

  it("[SR-232/AK-mb2p] names each criterion's validity and the verification status only of the views it holds in", async () => {
    const fixture = await createFixtureWorkspace({
      fixture: "SR-043/example",
      files: withValidity(),
      git: true,
    });
    onTestFinished(() => fixture.cleanup());
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    await invoke("html.export", { output: "site" }, { workspace });
    const page = contentOf(await fs.readFile(fixture.path(`site/elements/${R}.html`), "utf8"));
    expect(page).toContain(
      '<strong>AK1</strong> <code>kred</code> <span class="rq-criterion-validity">only in VAR-0000c1</span> ' +
        '<span class="rq-criterion-status" title="VAR-0000c1: open">',
    );
    // No validity: no words for it, the status of the core and every variant.
    expect(page).toContain(
      '<strong>AK2</strong> <code>kdas</code> <span class="rq-criterion-status" title="core: open · VAR-0000c1: open · VAR-0000c2: open · VAR-0000c3: open">',
    );
    expect(page).toContain(
      '<strong>AK3</strong> <code>kfoo</code> <span class="rq-criterion-validity">not in VAR-0000c1</span> ' +
        '<span class="rq-criterion-status" title="core: open · VAR-0000c2: open · VAR-0000c3: open">',
    );
    // An entry without UUID as "?", as element.get gives the validity; it holds wherever R holds.
    expect(page).toContain(
      '<strong>AK4</strong> <code>kbad</code> <span class="rq-criterion-validity">only in ?</span> ' +
        '<span class="rq-criterion-status" title="core: open · VAR-0000c1: open · VAR-0000c2: open · VAR-0000c3: open">',
    );
  });
});
