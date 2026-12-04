// SR-175 (AK4, AK5, AK6, AK7, AK8, AK9, AK12, AK14, AK15): the hint of an element changed since its status was
// set, its dates in workspace.check and hint.list, its ends, its refusal in hint.confirm, the cases without a
// hint, and the warning about a status version that is no version. Fixture SR-001/two-elements (standard model:
// draft initial, approved, obsolete invalid; `rationale` does not count to the version, the text does).
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput, Problem } from "../catalog.js";
import { invoke } from "../runtime/invoke.js";
import { Workspace } from "../runtime/workspace.js";

const WIND = { id: "e8df96ea-a168-4d90-8d65-6328cee88fb3", file: "requirements/SR-6328cee88fb3.md" };
const GUSTS = { id: "3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c", file: "requirements/SR-1d2e3f4a5b6c.md" };
const OTHER = { id: "0b7c6e1a-1111-4222-8333-444455556666", file: "requirements/SR-444455556666.md" };
const METAMODEL = "metamodel/standard-model.yaml";
const CODE = "element.changed-since-status";
const INVALID = "element.status-version-invalid";

/** A system requirement with its required properties, a rationale (does not count) and `extra` frontmatter lines. */
const element = (id: string, status: string, extra = "", text = "Some text."): string =>
  `---\nid: ${id}\ntype: system-requirement\nstatus: ${status}\ntitle: Other\nrequirement-type: functional\nrationale: Why.\nacceptance-criteria:\n  - Given a gust, then the station shows it.\n${extra}---\n\n${text}\n`;

interface Opened {
  readonly fixture: FixtureWorkspace;
  readonly workspace: Workspace;
}

const open = async (
  options: { readonly files?: Readonly<Record<string, string>>; readonly git?: boolean } = {},
): Promise<Opened> => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-001/two-elements",
    files: { [OTHER.file]: element(OTHER.id, "draft"), ...options.files },
    ...(options.git === true ? { git: true } : {}),
  });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { fixture, workspace };
};

/** `opened` with a new workspace, for files changed by hand. */
const reopen = (opened: Opened): Opened => {
  const workspace = new Workspace(opened.fixture.root);
  onTestFinished(() => workspace.close());
  return { fixture: opened.fixture, workspace };
};

const run = async <N extends "workspace.check" | "hint.list" | "hint.confirm" | "element.get">(
  opened: Opened,
  name: N,
  input: object,
): Promise<CommandOutput<N>> =>
  (await invoke(name, input, { workspace: opened.workspace })) as CommandOutput<N>;

const setStatus = (opened: Opened, ref: string, status: string | null): Promise<unknown> =>
  invoke("element.setStatus", { refs: [ref], status }, { workspace: opened.workspace });

/** element.update of `input.ref` on its file as element.get reads it now (SR-166). */
const update = async (opened: Opened, input: Readonly<Record<string, unknown>>): Promise<unknown> => {
  const { fileSha256 } = (await invoke(
    "element.get",
    { ref: input["ref"] },
    { workspace: opened.workspace },
  )) as CommandOutput<"element.get">;
  return invoke(
    "element.update",
    { ...input, expectedFileSha256: fileSha256 },
    { workspace: opened.workspace },
  );
};

const read = (opened: Opened, file: string): Promise<string> =>
  fs.readFile(opened.fixture.path(file), "utf8");

const write = (opened: Opened, file: string, text: string): Promise<void> =>
  fs.writeFile(opened.fixture.path(file), text);

/** The hints of `code` in a check with every warning shown. */
const checked = async (opened: Opened, code: string = CODE): Promise<Problem[]> =>
  (await run(opened, "workspace.check", {})).problems.filter((p) => p.code === code);

/** The hints of `code` in hint.list, whole workspace. */
const listed = async (opened: Opened, code: string = CODE): Promise<Problem[]> =>
  (await run(opened, "hint.list", { kind: [code] })).hints as Problem[];

/** The hints of `code` in hint.list for one element (the path of element.get). */
const listedAt = async (opened: Opened, ref: string, code: string = CODE): Promise<Problem[]> =>
  ((await run(opened, "hint.list", { ref })).hints as Problem[]).filter((p) => p.code === code);

/** The short form of a commit as a message names it. */
const short = (commit: string): string => commit.slice(0, 12);

/** The commit and committer date of HEAD of the fixture. */
const head = async (opened: Opened): Promise<{ readonly commit: string; readonly date: string }> => {
  const [commit = "", seconds = "0"] = (await opened.fixture.git(["log", "-1", "--format=%H %ct"]))
    .trim()
    .split(" ");
  return { commit, date: new Date(Number(seconds) * 1000).toISOString().replace(".000Z", "Z") };
};

/** OTHER approved (its status version recorded), then its text changed by element.update. */
const approvedAndChanged = async (opened: Opened): Promise<void> => {
  await setStatus(opened, OTHER.id, "approved");
  await update(opened, { ref: OTHER.id, text: "Changed text." });
};

describe("the hint of an element changed since its status was set (SR-175 AK4, AK5)", () => {
  it("[SR-175/AK-jwr8] names both versions with their dates and commits in check and hint list, as a warning that fails failOn warning and changes nothing", async () => {
    const opened = await open({ git: true });
    await setStatus(opened, OTHER.id, "approved");
    const recorded = /^status-version: (.*)$/m.exec(await read(opened, OTHER.file))?.[1];
    const approved = await head(opened);
    await opened.fixture.commit(".", "approve");
    await update(opened, { ref: OTHER.id, text: "Changed text." });
    await opened.fixture.commit(".", "change");
    const changed = await head(opened);
    const current = (await run(opened, "element.get", { ref: OTHER.id })).element.version;
    const before = await read(opened, OTHER.file);

    const [hint, ...more] = await checked(opened);
    expect(more).toEqual([]);
    expect(hint).toMatchObject({
      code: CODE,
      severity: "warning",
      repository: "system",
      file: OTHER.file,
      elementId: OTHER.id,
      storedVersion: recorded,
      currentVersion: current,
      storedDate: approved.date,
      currentDate: changed.date,
      storedCommit: approved.commit,
      currentCommit: changed.commit,
    });
    // The text shows the dates, not the versions (D-013).
    const label = (await run(opened, "element.get", { ref: OTHER.id })).element.shortId;
    expect(hint?.message).toBe(
      `${label} has changed since its status Approved was set: status version from ${approved.date} (${short(approved.commit)}), current version from ${changed.date} (${short(changed.commit)})`,
    );
    expect(hint?.message).not.toContain(String(recorded));
    expect(hint?.message).not.toContain(String(current));
    // hint.list gives the same hint, whole and at the element, dated.
    const [fromList] = await listed(opened);
    expect(fromList).toMatchObject({ ...hint, elementTitle: "Other" });
    expect(await listedAt(opened, OTHER.id)).toEqual([fromList]);
    // A warning: ok by default, not with failOn warning (SR-019); the status and the file stay as they are.
    expect((await run(opened, "workspace.check", {})).ok).toBe(true);
    expect((await run(opened, "workspace.check", { failOn: "warning" })).ok).toBe(false);
    expect(await read(opened, OTHER.file)).toBe(before);
  });

  it("[SR-175/AK-jwr8] says why a date is missing: the current version is not committed, or neither is", async () => {
    const opened = await open({ git: true });
    // The version recorded starts at the fixture's commit: the status is not part of it.
    const approved = await head(opened);
    await setStatus(opened, OTHER.id, "approved");
    await opened.fixture.commit(".", "approve");
    await update(opened, { ref: OTHER.id, text: "Changed text." });
    const [hint] = await checked(opened);
    expect(hint).toMatchObject({ storedDate: approved.date, currentDate: null, currentCommit: null });
    expect(hint?.message).toContain(
      `: status version from ${approved.date} (${short(approved.commit)}), current version from no date (not committed, or Git cannot tell)`,
    );

    // The status set on content never committed, then changed again: neither version has a date.
    const fresh = await open({ git: true });
    await update(fresh, { ref: OTHER.id, text: "First text." });
    await approvedAndChanged(fresh);
    const [both] = await checked(fresh);
    expect(both).toMatchObject({ storedDate: null, currentDate: null });
    expect(both?.message).toContain(": neither version has a date (not committed, or Git cannot tell");
  });

  it("[SR-175/AK-jwr8] compares a status version in its own normal form", async () => {
    const opened = await open();
    const forms = (await run(opened, "element.get", { ref: OTHER.id })).element.version;
    expect(forms).toMatch(/^n2:/);
    // A hand-written n1 of other content: a hint, with the current version in n1.
    await setStatus(opened, OTHER.id, "approved");
    const n2 = /^status-version: (.*)$/m.exec(await read(opened, OTHER.file))?.[1] ?? "";
    const text = await read(opened, OTHER.file);
    await write(opened, OTHER.file, text.replace(n2, "n1:0123456789abcdef"));
    const [hint] = await checked(reopen(opened));
    expect(hint).toMatchObject({
      storedVersion: "n1:0123456789abcdef",
      currentVersion: expect.stringMatching(/^n1:/) as unknown,
    });
  });

  it("[SR-175/AK-zy4x] gives the hint without dates and says that Git cannot read the repository", async () => {
    const opened = await open();
    await approvedAndChanged(opened);
    const [hint] = await checked(opened);
    expect(hint).toMatchObject({ code: CODE, storedDate: null, currentDate: null, storedCommit: null });
    expect(hint?.message).toMatch(
      /has changed since its status Approved was set: neither version has a date \(Git cannot read the repository\)$/,
    );
    expect((await listed(opened))[0]?.message).toBe(hint?.message);
  });
});

describe("the hint ends (SR-175 AK6)", () => {
  it("[SR-175/AK-twdf] ends when the status is set again, to any status, when the element is superseded, or when its content is changed back", async () => {
    const opened = await open();
    await approvedAndChanged(opened);
    expect(await listed(opened)).toHaveLength(1);
    // The same status again records the current version.
    await setStatus(opened, OTHER.id, "approved");
    expect(await listed(opened)).toEqual([]);
    // Changed again, then another status.
    await update(opened, { ref: OTHER.id, text: "Changed again." });
    expect(await listed(opened)).toHaveLength(1);
    await setStatus(opened, OTHER.id, "draft");
    expect(await listed(opened)).toEqual([]);
    // Approved, changed and changed back.
    await approvedAndChanged(opened);
    expect(await listed(opened)).toHaveLength(1);
    await update(opened, { ref: OTHER.id, text: "Changed again." });
    expect(await listed(opened)).toEqual([]);
    // Changed and superseded.
    await update(opened, { ref: OTHER.id, text: "Changed once more." });
    expect(await listed(opened)).toHaveLength(1);
    await invoke("element.supersede", { ref: OTHER.id, status: "obsolete" }, { workspace: opened.workspace });
    expect(await listed(opened)).toEqual([]);
  });
});

describe("the hint cannot be confirmed (SR-175 AK7)", () => {
  /**
   * OTHER changed since approved, and with a relation to WIND, whose text then changes: OTHER's relation and the
   * one GUSTS has to WIND are outdated.
   */
  const withOutdatedRelation = async (): Promise<Opened> => {
    const opened = await open();
    await update(opened, { ref: OTHER.id, addRelations: { "derives-from": [WIND.id] } });
    await approvedAndChanged(opened);
    await update(opened, { ref: WIND.id, text: "The station shows the wind speed now." });
    expect((await run(opened, "hint.list", {})).kinds).toEqual(
      expect.arrayContaining([
        { code: CODE, count: 1 },
        { code: "relation.outdated", count: 2 },
      ]),
    );
    return opened;
  };

  const refusal = {
    code: "hint.not-confirmable",
    severity: "error",
    message: expect.stringContaining(
      `an ${CODE} hint ends only when a person sets the status of the element again ("Set status"), the element is superseded, or its content is changed back to its status version, not by confirming it`,
    ) as unknown,
  };

  it("[SR-175/AK-fpz6] refuses it by kind with ref, target or all, and confirms the other hints of the call", async () => {
    const opened = await withOutdatedRelation();
    const byRef = await run(opened, "hint.confirm", { ref: OTHER.id, kind: [CODE, "relation.outdated"] });
    expect(byRef).toMatchObject({
      confirmed: [expect.stringContaining("relation.outdated/")],
      files: [OTHER.file],
      problems: [refusal],
    });
    expect(byRef.problems?.[0]?.message).toMatch(new RegExp(`^kind ${CODE} is not confirmed: `));
    expect(await listed(opened)).toHaveLength(1);

    const again = await withOutdatedRelation();
    // all: expected counts the confirmable hints only.
    const all = await run(again, "hint.confirm", {
      all: true,
      kind: [CODE, "relation.outdated"],
      expected: 2,
    });
    expect(all).toMatchObject({ confirmed: [expect.any(String), expect.any(String)], problems: [refusal] });
    expect([...all.files].sort()).toEqual([GUSTS.file, OTHER.file].sort());
    expect(await listed(again)).toHaveLength(1);

    const third = await withOutdatedRelation();
    const byTarget = await run(third, "hint.confirm", { target: WIND.id, kind: [CODE, "relation.outdated"] });
    expect(byTarget).toMatchObject({
      confirmed: [expect.any(String), expect.any(String)],
      problems: [refusal],
    });
    expect(await listed(third)).toHaveLength(1);
  });

  it("[SR-175/AK-fpz6] with all, refuses an expected that counts its hints, with the reason, and takes the total of the confirmable codes", async () => {
    const opened = await withOutdatedRelation();
    const both = await run(opened, "hint.list", { kind: [CODE, "relation.outdated"] });
    expect(both.total).toBe(3);
    const counted = invoke(
      "hint.confirm",
      { all: true, kind: [CODE, "relation.outdated"], expected: both.total },
      { workspace: opened.workspace },
    );
    await expect(counted).rejects.toMatchObject({
      code: "input.invalid",
      details: { reason: "count-changed", expected: 3, count: 2 },
      message: expect.stringContaining(
        `the ${CODE} hints are not counted, since they cannot be confirmed`,
      ) as unknown,
    });
    expect(await listed(opened, "relation.outdated")).toHaveLength(2);
    const confirmable = await run(opened, "hint.list", { kind: ["relation.outdated"] });
    const out = await run(opened, "hint.confirm", {
      all: true,
      kind: [CODE, "relation.outdated"],
      expected: confirmable.total,
    });
    expect(out).toMatchObject({ confirmed: [expect.any(String), expect.any(String)], problems: [refusal] });
    expect(await listed(opened)).toHaveLength(1);
  });

  it("[SR-175/AK-fpz6] refuses it at its element without kind and by an ID that starts with its code, and writes nothing for it", async () => {
    const opened = await withOutdatedRelation();
    const before = await read(opened, OTHER.file);
    const byRef = await run(opened, "hint.confirm", { ref: OTHER.id });
    expect(byRef).toMatchObject({
      confirmed: [expect.any(String)],
      files: [OTHER.file],
      problems: [{ ...refusal, elementId: OTHER.id }],
    });
    // Only the version of the relation was written; the status version stays.
    const after = await read(opened, OTHER.file);
    expect(/^status-version: .*$/m.exec(after)?.[0]).toBe(/^status-version: .*$/m.exec(before)?.[0]);
    expect(await listed(opened)).toHaveLength(1);

    const byId = await run(opened, "hint.confirm", { hintIds: [`${CODE}/x`] });
    expect(byId).toMatchObject({ confirmed: [], files: [], problems: [{ ...refusal, hintId: `${CODE}/x` }] });
  });
});

describe("no hint (SR-175 AK8, AK9, AK15)", () => {
  it("[SR-175/AK-dn9d] gives none when only the title, a relation or a property that does not count changes", async () => {
    const opened = await open();
    await setStatus(opened, OTHER.id, "approved");
    await update(opened, { ref: OTHER.id, title: "Other title" });
    await update(opened, { ref: OTHER.id, addRelations: { "derives-from": [WIND.id] } });
    await update(opened, { ref: OTHER.id, set: { rationale: "Another reason." } });
    expect(await checked(opened)).toEqual([]);
    expect(await listed(opened)).toEqual([]);
  });

  it("[SR-175/AK-q67m] gives none without a status version, or with a status that does not count, or of an unknown type", async () => {
    const stale = "status-version: n2:0123456789abcdef\n";
    const opened = await open({
      files: {
        // A status the tool did not set, without a status version.
        [OTHER.file]: element(OTHER.id, "approved", "", "Changed by hand."),
        "requirements/SR-a1.md": element("0b7c6e1a-1111-4222-8333-0000000000a1", "draft", stale),
        "requirements/SR-a2.md": element("0b7c6e1a-1111-4222-8333-0000000000a2", "obsolete", stale),
        "requirements/SR-a3.md": element("0b7c6e1a-1111-4222-8333-0000000000a3", "accepted", stale),
        "requirements/SR-a4.md": element("0b7c6e1a-1111-4222-8333-0000000000a4", "", stale).replace(
          "status: \n",
          "",
        ),
        "requirements/SR-a5.md": element("0b7c6e1a-1111-4222-8333-0000000000a5", "approved", stale).replace(
          "type: system-requirement",
          "type: wish",
        ),
      },
    });
    expect(await checked(opened)).toEqual([]);
    expect(await listed(opened)).toEqual([]);
    // The control: the same status version at a counting status gives the hint.
    await write(
      opened,
      "requirements/SR-a6.md",
      element("0b7c6e1a-1111-4222-8333-0000000000a6", "approved", stale),
    );
    expect(await checked(reopen(opened))).toHaveLength(1);
  });

  it("[SR-175/AK-fc51] gives none when the version cannot be computed or the metamodel cannot be read, and keeps their findings", async () => {
    const stale = "status-version: n2:0123456789abcdef\n";
    const faulty = element(OTHER.id, "approved", stale).replace(
      "requirement-type: functional",
      "requirement-type: .inf",
    );
    const opened = await open({ files: { [OTHER.file]: faulty } });
    const without = await open({ files: { [OTHER.file]: faulty.replace(stale, "") } });
    // The check's findings are the same with and without the status version: no hint, the file findings stay.
    expect((await run(opened, "workspace.check", {})).problems).toEqual(
      (await run(without, "workspace.check", {})).problems,
    );
    const hints = (await run(opened, "hint.list", {})).hints as Problem[];
    expect(hints.map((h) => h.code)).toContain("file.faulty");
    expect(hints.map((h) => h.code)).not.toContain(CODE);

    const broken = await open({ files: { [OTHER.file]: element(OTHER.id, "approved", stale) } });
    expect(await checked(broken)).toHaveLength(1);
    await write(broken, METAMODEL, `${await read(broken, METAMODEL)}\nnot: [valid\n`);
    const out = await run(reopen(broken), "workspace.check", {});
    expect(out.problems.some((p) => p.code.startsWith("metamodel.") || p.code.startsWith("file."))).toBe(
      true,
    );
    expect(out.problems.filter((p) => p.code === CODE)).toEqual([]);
    expect(await listed(reopen(broken))).toEqual([]);
  });
});

describe("a status version that is no version (SR-175 AK12)", () => {
  it("[SR-175/AK-mbtd] warns about it at any status, gives no hint of AK4, skips an unknown normal form, and setting the status replaces it", async () => {
    const values = ["", '""', "5", "[a, b]", "n2:xyz", "changed"];
    const files: Record<string, string> = {};
    values.forEach((value, i) => {
      const id = `0b7c6e1a-1111-4222-8333-00000000000${String(i)}`;
      files[`requirements/SR-b${String(i)}.md`] = element(
        id,
        i % 2 === 0 ? "approved" : "draft",
        `status-version: ${value}\n`,
      );
    });
    files["requirements/SR-b9.md"] = element(
      "0b7c6e1a-1111-4222-8333-000000000009",
      "approved",
      "status-version: n9:0123456789abcdef\n",
    );
    const opened = await open({ files });
    const warnings = await checked(opened, INVALID);
    expect(warnings).toHaveLength(values.length);
    expect(warnings[0]).toMatchObject({
      code: INVALID,
      severity: "warning",
      file: "requirements/SR-b0.md",
      line: 10,
      message:
        "The status version is no version (normal form and check value): empty; setting the status again replaces or removes it",
    });
    expect(warnings.map((w) => w.message.split(": ")[1]?.split(";")[0])).toEqual([
      "empty",
      "empty",
      "5",
      '["a","b"]',
      "n2:xyz",
      "changed",
    ]);
    expect(await checked(opened)).toEqual([]);
    expect(await listed(opened, INVALID)).toEqual(
      warnings.map((w): unknown => expect.objectContaining({ ...w })),
    );
    expect(await listedAt(opened, "0b7c6e1a-1111-4222-8333-000000000002", INVALID)).toHaveLength(1);
    // The status set again writes the current version over it (AK1).
    await setStatus(opened, "0b7c6e1a-1111-4222-8333-000000000000", "approved");
    expect(await checked(opened, INVALID)).toHaveLength(values.length - 1);
    expect(await checked(opened)).toEqual([]);
  });
});

describe("a change of the metamodel (SR-175 AK14)", () => {
  /** The rationale counts to the version from now on. */
  const countRationale = async (opened: Opened): Promise<void> => {
    const model = await read(opened, METAMODEL);
    const marked = model.replace(
      '    description: "Why the element exists or is as it is."\n    kind: text\n    markdown: true\n',
      '    description: "Why the element exists or is as it is."\n    kind: text\n    markdown: true\n    content: true\n',
    );
    expect(marked).not.toBe(model);
    await write(opened, METAMODEL, marked);
  };

  it("[SR-175/AK-j6fk] gives the hint with no date for the status version, but the date and commit of the metamodel change", async () => {
    const opened = await open({ git: true });
    await setStatus(opened, OTHER.id, "approved");
    await opened.fixture.commit(".", "approve");
    await countRationale(opened);
    await opened.fixture.commit(".", "rationale counts");
    const change = await head(opened);
    const reopened = reopen(opened);
    const [hint] = await checked(reopened);
    expect(hint).toMatchObject({
      code: CODE,
      storedDate: null,
      storedCommit: null,
      currentDate: expect.any(String) as unknown,
    });
    expect(hint?.message).toContain(
      `the metamodel changed on ${change.date} (${short(change.commit)}), and older commits are read with today's metamodel`,
    );
    // Also after an edit committed after the metamodel change, whose current version is newer.
    await update(reopened, { ref: OTHER.id, text: "Changed text." });
    await opened.fixture.commit(".", "change");
    const [later] = await checked(reopen(opened));
    expect(later).toMatchObject({ storedDate: null, currentDate: (await head(opened)).date });
    expect(later?.message).toContain(`the metamodel changed on ${change.date} (${short(change.commit)})`);
  });

  it("[SR-175/AK-j6fk] says that the last change of the metamodel is not committed", async () => {
    const opened = await open({ git: true });
    await setStatus(opened, OTHER.id, "approved");
    await opened.fixture.commit(".", "approve");
    await countRationale(opened);
    const [hint] = await checked(reopen(opened));
    expect(hint).toMatchObject({ code: CODE, storedDate: null });
    expect(hint?.message).toContain("the last change of the metamodel is not committed");
    expect(hint?.message).not.toContain("the metamodel changed on");

    // Also when no commit has the metamodel folder: a history of one commit without it.
    const solo = await open({ git: true });
    await setStatus(solo, OTHER.id, "approved");
    await solo.fixture.git(["checkout", "-q", "--orphan", "solo"]);
    await solo.fixture.git(["add", "-A"]);
    await solo.fixture.git(["rm", "-r", "-q", "--cached", "metamodel"]);
    await solo.fixture.git(["commit", "-q", "-m", "without the metamodel"]);
    await countRationale(solo);
    const [untracked] = await checked(reopen(solo));
    expect(untracked).toMatchObject({ code: CODE, storedDate: null });
    expect(untracked?.message).toContain("the last change of the metamodel is not committed");
  });
});

describe("element.update lists the hint right away (SR-246 AK3)", () => {
  /** The codes of the problems element.update gives for a change of OTHER's text to `text`. */
  const codesOf = async (opened: Opened, text: string, dryRun: boolean): Promise<string[]> => {
    const out = (await update(opened, { ref: OTHER.id, text, dryRun })) as CommandOutput<"element.update">;
    return (out.element.problems ?? []).map((p) => p.code);
  };

  it("gives it for the content it writes, with and without a dry run, and not when the content is changed back", async () => {
    const opened = await open();
    await setStatus(opened, OTHER.id, "approved");
    expect(await codesOf(opened, "Changed text.", true)).toContain(CODE);
    expect(await codesOf(opened, "Changed text.", false)).toContain(CODE);
    // The file now holds the changed text: a dry run of the text before gives no hint, and the change back neither.
    expect(await codesOf(opened, "Some text.", true)).not.toContain(CODE);
    expect(await codesOf(opened, "Some text.", false)).not.toContain(CODE);
    // element.get gives it undated, and dated with hintDates.
    await update(opened, { ref: OTHER.id, text: "Changed text." });
    const undated = (await run(opened, "element.get", { ref: OTHER.id })).element.problems?.find(
      (p) => p.code === CODE,
    );
    expect(undated?.storedDate).toBeUndefined();
    const dated = (
      await run(opened, "element.get", { ref: OTHER.id, hintDates: true })
    ).element.problems?.find((p) => p.code === CODE);
    expect(dated).toMatchObject({ storedDate: null, currentDate: null });
  });
});
