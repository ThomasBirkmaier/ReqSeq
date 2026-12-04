// SR-175 (AK1, AK2, AK3, AK10, AK11, AK13): setting a status records the status version of an
// element in its file (`status-version`, ADR-0004), superseding and every other status remove it, a
// status set again records it only when it differs, other writes keep it, and element.get gives it.
// Fixture SR-001/two-elements (standard model: draft initial, approved, obsolete invalid), and
// enabler-306/statuses-per-type for types without the initial status.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { currentFormsOf, currentVersions, elementStoreState } from "../../model/index.js";
import { invoke } from "../../runtime/invoke.js";
import { readFirst } from "../../runtime/read-first.test-helper.js";
import { Workspace } from "../../runtime/workspace.js";

type SetOutput = CommandOutput<"element.setStatus"> & { readonly answer: string };

const WIND = { id: "e8df96ea-a168-4d90-8d65-6328cee88fb3", file: "requirements/SR-6328cee88fb3.md" };
const GUSTS = { id: "3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c", file: "requirements/SR-1d2e3f4a5b6c.md" };
const OTHER = { id: "0b7c6e1a-1111-4222-8333-444455556666", file: "requirements/SR-444455556666.md" };

/** The required properties of a system requirement, so that setting a status names no missing one (SR-243). */
const REQUIRED = "requirement-type: functional\n";
const CRITERIA = "acceptance-criteria:\n  - Given a gust, then the station shows it.\n";

/** An element file of the standard model with its required properties and `extra` frontmatter lines after them. */
const element = (id: string, status: string, extra = "", text = "Some text."): string =>
  `---\nid: ${id}\ntype: system-requirement\nstatus: ${status}\ntitle: Other\n${REQUIRED}${extra.includes("acceptance-criteria") ? "" : CRITERIA}${extra}---\n\n${text}\n`;

interface Opened {
  readonly fixture: FixtureWorkspace;
  readonly workspace: Workspace;
}

const open = async (
  files: Readonly<Record<string, string>> = {},
  fixtureName = "SR-001/two-elements",
): Promise<Opened> => {
  const fixture = await createFixtureWorkspace({ fixture: fixtureName, files });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { fixture, workspace };
};

/** `opened` with a new workspace, for files written while the store was loaded. */
const reopen = (opened: Opened): Opened => {
  const workspace = new Workspace(opened.fixture.root);
  onTestFinished(() => workspace.close());
  return { fixture: opened.fixture, workspace };
};

const setStatus = async (
  opened: Opened,
  refs: readonly string[],
  status: string | null,
): Promise<SetOutput> =>
  (await invoke("element.setStatus", { refs, status }, { workspace: opened.workspace })) as SetOutput;

const read = (opened: Opened, file: string): Promise<string> =>
  fs.readFile(opened.fixture.path(file), "utf8");

/** The value of the `status-version` line of `file`, undefined without one. */
const statusVersionOf = async (opened: Opened, file: string): Promise<string | undefined> =>
  /^status-version:(.*)$/m.exec(await read(opened, file))?.[1]?.trim();

/** The current version of `ref` as element.get gives it (n2, ADR-0005). */
const versionOf = async (opened: Opened, ref: string): Promise<string | undefined> =>
  ((await invoke("element.get", { ref }, { workspace: opened.workspace })) as CommandOutput<"element.get">)
    .element.version;

describe("element.setStatus records the status version (SR-175 AK1)", () => {
  it("[SR-175/AK-n93m] writes the current version of each element when a counting status is set, and it does not count to the version", async () => {
    const opened = await open();
    const before = [await versionOf(opened, WIND.id), await versionOf(opened, GUSTS.id)];
    expect(before[0]).toMatch(/^n2:[0-9a-f]{16}$/);
    expect(before[0]).not.toBe(before[1]);

    const out = await setStatus(opened, [WIND.id, GUSTS.id], "approved");
    expect(out).toMatchObject({
      // WIND has no required property (SR-243).
      answer: "Set the status of 2 elements to approved; 2 problems.",
      files: [WIND.file, GUSTS.file],
      statusChanged: [WIND.file, GUSTS.file],
      statusVersions: { recorded: [WIND.file, GUSTS.file], removed: [] },
    });
    // Each element its own version; a new key is appended at the end of the frontmatter (ADR-0004).
    expect(await statusVersionOf(opened, WIND.file)).toBe(before[0]);
    expect(await statusVersionOf(opened, GUSTS.file)).toBe(before[1]);
    expect(await read(opened, WIND.file)).toBe(
      `---\nid: ${WIND.id}\ntype: system-requirement\nstatus: approved\ntitle: Show wind speed\nstatus-version: ${String(before[0])}\n---\n\nThe station shows the current wind speed.\n`,
    );
    // The status version is no part of the version (D-057).
    expect([await versionOf(opened, WIND.id), await versionOf(opened, GUSTS.id)]).toEqual(before);
  });

  it("[SR-175/AK-n93m] replaces a recorded status version, also a malformed one", async () => {
    for (const stored of ["n2:0000000000000000", "[a, b]", "''"]) {
      const opened = await open({ [OTHER.file]: element(OTHER.id, "draft", `status-version: ${stored}\n`) });
      const current = await versionOf(opened, OTHER.id);
      const out = await setStatus(opened, [OTHER.id], "approved");
      expect([stored, out.statusVersions.recorded]).toEqual([stored, [OTHER.file]]);
      expect([stored, await statusVersionOf(opened, OTHER.file)]).toEqual([stored, current]);
    }
  });

  it("[SR-175/AK-n93m] counts every status that is not invalid in a type without the initial status", async () => {
    const opened = await open({}, "enabler-306/statuses-per-type");
    // A decision has accepted and superseded, a safety requirement only approved; draft is initial.
    const decision = "elements/D-000000ddd001.md";
    const safety = "elements/SSR-000000ccc001.md";
    const requirement = "elements/SR-000000bbb001.md";
    const out = await setStatus(opened, ["D-ddd001", "SSR-ccc001"], "accepted").catch(() => undefined);
    // accepted is not a status of a safety requirement: nothing is written.
    expect(out).toBeUndefined();
    expect(await setStatus(opened, ["D-ddd001"], "accepted")).toMatchObject({
      answer: "Recorded the status version of 1 element whose status did not change.",
      files: [decision],
      statusChanged: [],
      statusVersions: { recorded: [decision], removed: [] },
    });
    expect(await statusVersionOf(opened, decision)).toBe(await versionOf(opened, "D-ddd001"));
    await setStatus(opened, ["SSR-ccc001"], "approved");
    expect(await statusVersionOf(opened, safety)).toBe(await versionOf(opened, "SSR-ccc001"));
    // draft of a requirement (draft, obsolete) is the initial status: none.
    expect((await setStatus(opened, ["SR-bbb001"], "draft")).files).toEqual([]);
    expect(await statusVersionOf(opened, requirement)).toBeUndefined();
  });
});

describe("other statuses and superseding remove the status version (SR-175 AK2)", () => {
  it("[SR-175/AK-sdzc] removes it with the initial status, an invalid status and the same initial status again, and names the file", async () => {
    const opened = await open({
      [OTHER.file]: element(OTHER.id, "approved", "status-version: n2:0000000000000000\n"),
      [WIND.file]: element(WIND.id, "draft", "status-version: 42\n"),
      [GUSTS.file]: element(GUSTS.id, "approved", "status-version: n2:1111111111111111\n"),
    });
    expect(await setStatus(opened, [OTHER.id], "draft")).toMatchObject({
      answer: "Set the status of 1 element to draft.",
      files: [OTHER.file],
      statusChanged: [OTHER.file],
      statusVersions: { recorded: [], removed: [OTHER.file] },
    });
    // Draft again, with a malformed status version (AK12): only that line goes.
    expect(await setStatus(opened, [WIND.id], "draft")).toMatchObject({
      answer: "Removed the status version of 1 element whose status did not change.",
      files: [WIND.file],
      statusChanged: [],
      statusVersions: { recorded: [], removed: [WIND.file] },
    });
    expect(await setStatus(opened, [GUSTS.id], "obsolete")).toMatchObject({
      files: [GUSTS.file],
      statusVersions: { recorded: [], removed: [GUSTS.file] },
    });
    for (const file of [OTHER.file, WIND.file, GUSTS.file]) {
      expect([file, await statusVersionOf(opened, file)]).toEqual([file, undefined]);
    }
    expect(await read(opened, WIND.file)).toBe(element(WIND.id, "draft"));
    // Without a status version and with the status already set, nothing is written.
    expect(await setStatus(opened, [WIND.id], "draft")).toMatchObject({
      answer: "No element changed its status or status version.",
      files: [],
      statusChanged: [],
      statusVersions: { recorded: [], removed: [] },
    });
  });

  it("[SR-175/AK-sdzc] removes it with the status (status null), without a finding", async () => {
    const term = "elements/T-000000eee002.md";
    const opened = await open({}, "enabler-306/statuses-per-type");
    const text = await read(opened, term);
    await opened.fixture.write(
      term,
      text.replace(/^(status:.*)$/m, "$1\nstatus-version: n2:0000000000000000"),
    );
    expect(await setStatus(opened, ["T-eee002"], null)).toEqual({
      answer: "Removed the status of 1 element.",
      files: [term],
      statusChanged: [term],
      statusVersions: { recorded: [], removed: [term] },
      problems: [],
    });
    expect(await read(opened, term)).toBe(text.replace(/^status:.*\n/m, ""));
  });

  it("[SR-175/AK-sdzc] element.supersede removes it and names the file, also when the status was set already", async () => {
    const opened = await open({
      [OTHER.file]: element(OTHER.id, "approved", "status-version: n2:0000000000000000\n"),
      [GUSTS.file]: element(GUSTS.id, "obsolete", "status-version: [x]\n"),
    });
    for (const { id, file } of [OTHER, GUSTS]) {
      const out = (await invoke(
        "element.supersede",
        { ref: id, status: "obsolete" },
        { workspace: opened.workspace },
      )) as CommandOutput<"element.supersede">;
      expect([id, out.files]).toEqual([id, [file]]);
      expect([id, await statusVersionOf(opened, file)]).toEqual([id, undefined]);
    }
  });

  it("[SR-175/AK-sdzc] element.create writes no status version", async () => {
    const opened = await open();
    const out = (await invoke(
      "element.create",
      { type: "system-requirement", title: "New", text: "New text.\n" },
      { workspace: opened.workspace },
    )) as CommandOutput<"element.create">;
    expect(await statusVersionOf(opened, out.files[0] ?? "")).toBeUndefined();
    expect(out.element).not.toHaveProperty("statusVersion");
  });
});

describe("the same status set again (SR-175 AK3)", () => {
  it("[SR-175/AK-cffk] records the status version when none is there or it differs, else writes nothing", async () => {
    const opened = await open({ [OTHER.file]: element(OTHER.id, "approved") });
    const first = await setStatus(opened, [OTHER.id], "approved");
    expect(first).toMatchObject({
      answer: "Recorded the status version of 1 element whose status did not change.",
      files: [OTHER.file],
      statusChanged: [],
      statusVersions: { recorded: [OTHER.file], removed: [] },
    });
    const recorded = await statusVersionOf(opened, OTHER.file);
    expect(recorded).toBe(await versionOf(opened, OTHER.id));

    const bytes = await read(opened, OTHER.file);
    expect(await setStatus(opened, [OTHER.id], "approved")).toMatchObject({
      answer: "No element changed its status or status version.",
      files: [],
    });
    expect(await read(opened, OTHER.file)).toBe(bytes);

    await invoke(
      "element.update",
      await readFirst({ ref: OTHER.id, text: "Changed text.\n" }, { workspace: opened.workspace }),
      { workspace: opened.workspace },
    );
    // element.update keeps the status version (AK10); setting the status again records the new one.
    expect(await statusVersionOf(opened, OTHER.file)).toBe(recorded);
    expect((await setStatus(opened, [OTHER.id], "approved")).files).toEqual([OTHER.file]);
    const changed = await statusVersionOf(opened, OTHER.file);
    expect(changed).not.toBe(recorded);
    expect(changed).toBe(await versionOf(opened, OTHER.id));
  });

  it("[SR-175/AK-cffk] compares in the normal form of the recorded status version", async () => {
    const first = await open({ [OTHER.file]: element(OTHER.id, "approved") });
    const versions = await currentVersions(first.workspace);
    const record = (await first.workspace.get(elementStoreState)).elements.find((e) => e.id === OTHER.id);
    const n1 = record === undefined ? undefined : currentFormsOf(versions, record)?.n1;
    expect(n1).toMatch(/^n1:/);
    await first.fixture.write(OTHER.file, element(OTHER.id, "approved", `status-version: ${String(n1)}\n`));
    const opened = reopen(first);
    // The n1 of the current content: equal in its own form, so nothing is written.
    expect((await setStatus(opened, [OTHER.id], "approved")).files).toEqual([]);
    expect(await statusVersionOf(opened, OTHER.file)).toBe(n1);
    // A normal form the tool does not compute is no match: the current version is written.
    await opened.fixture.write(
      OTHER.file,
      element(OTHER.id, "approved", "status-version: n9:0000000000000000\n"),
    );
    const again = reopen(opened);
    expect((await setStatus(again, [OTHER.id], "approved")).statusVersions.recorded).toEqual([OTHER.file]);
    expect(await statusVersionOf(again, OTHER.file)).toBe(await versionOf(again, OTHER.id));
  });
});

describe("other writes keep the status version (SR-175 AK10)", () => {
  it("[SR-175/AK-bjpy] element.update, element.bulkUpdate and element.create refuse to set or remove it and write nothing", async () => {
    const opened = await open({
      [OTHER.file]: element(OTHER.id, "approved", "status-version: n2:0000000000000000\n"),
    });
    const { workspace } = opened;
    const bytes = await read(opened, OTHER.file);
    const calls: [string, Record<string, unknown>][] = [
      ["element.update", { ref: OTHER.id, set: { "status-version": "n2:1111111111111111" } }],
      ["element.update", { ref: OTHER.id, unset: ["status-version"] }],
      [
        "element.bulkUpdate",
        {
          property: "status-version",
          operation: "remove",
          where: { type: ["system-requirement"] },
          confirm: true,
        },
      ],
      [
        "element.create",
        { type: "system-requirement", title: "New", properties: { "status-version": "n2:1111111111111111" } },
      ],
    ];
    for (const [name, input] of calls) {
      await expect(invoke(name, input, { workspace })).rejects.toMatchObject({ code: "input.invalid" });
    }
    expect(await read(opened, OTHER.file)).toBe(bytes);
    expect((await workspace.get(elementStoreState)).elements).toHaveLength(3);
  });

  it("[SR-175/AK-bjpy] the successor of element.supersede keeps its status version, and gets none", async () => {
    const opened = await open({
      [OTHER.file]: element(OTHER.id, "approved", "status-version: n2:0000000000000000\n"),
      [WIND.file]: element(WIND.id, "approved"),
    });
    for (const [old, successor] of [
      [GUSTS, OTHER],
      [WIND, GUSTS],
    ] as const) {
      const before = await statusVersionOf(opened, successor.file);
      const out = (await invoke(
        "element.supersede",
        { ref: old.id, status: "obsolete", successor: successor.id, relation: "supersedes" },
        { workspace: opened.workspace },
      )) as CommandOutput<"element.supersede">;
      expect(out.files).toEqual([old.file, successor.file]);
      expect([successor.file, await statusVersionOf(opened, successor.file)]).toEqual([
        successor.file,
        before,
      ]);
    }
  });
});

describe("element.get gives the status version (SR-175 AK11)", () => {
  it("[SR-175/AK-tr74] names it as written, a value that is no string as JSON, and leaves it out without one", async () => {
    const opened = await open({
      [OTHER.file]: element(OTHER.id, "approved", "status-version: n2:0000000000000000\n"),
      [GUSTS.file]: element(GUSTS.id, "approved", "status-version: [1, 2]\n"),
      [WIND.file]: element(WIND.id, "approved", "status-version:\n"),
    });
    const get = async (ref: string): Promise<CommandOutput<"element.get">["element"]> =>
      (
        (await invoke(
          "element.get",
          { ref },
          { workspace: opened.workspace },
        )) as CommandOutput<"element.get">
      ).element;
    const other = await get(OTHER.id);
    expect(other.statusVersion).toBe("n2:0000000000000000");
    // The field follows the status; the key is no property.
    const keys = Object.keys(other);
    expect(keys.indexOf("statusVersion")).toBe(keys.indexOf("status") + 1);
    expect(other.properties).not.toHaveProperty("status-version");
    expect((await get(GUSTS.id)).statusVersion).toBe("[1,2]");
    expect(await get(WIND.id)).not.toHaveProperty("statusVersion");
  });
});

describe("an element whose version cannot be computed (SR-175 AK13)", () => {
  it("[SR-175/AK-jt4f] sets the status, removes the status version and names the finding, for a value without normal form", async () => {
    const opened = await open({
      [OTHER.file]: element(
        OTHER.id,
        "approved",
        "acceptance-criteria: .inf\nstatus-version: n2:0000000000000000\n",
      ),
      [WIND.file]: element(WIND.id, "approved", "acceptance-criteria: .nan\n"),
    });
    const out = await setStatus(opened, [OTHER.id, WIND.id], "draft");
    expect(out).toMatchObject({
      files: [OTHER.file, WIND.file],
      statusChanged: [OTHER.file, WIND.file],
      statusVersions: { recorded: [], removed: [OTHER.file] },
    });
    const notRecorded = out.problems?.filter((p) => p.code === "file.faulty");
    expect(notRecorded?.map((p) => [p.elementId, p.severity])).toEqual([
      [OTHER.id, "warning"],
      [WIND.id, "warning"],
    ]);
    expect(notRecorded?.[0]?.message).toMatch(
      /^No status version recorded: its version cannot be computed \(/,
    );
    expect(await read(opened, OTHER.file)).toMatch(/^status: draft$/m);
    expect(await statusVersionOf(opened, OTHER.file)).toBeUndefined();
    // A counting status: set, and no status version recorded.
    const approved = await setStatus(opened, [OTHER.id], "approved");
    expect(approved.statusChanged).toEqual([OTHER.file]);
    expect(approved.problems?.map((p) => p.code)).toContain("file.faulty");
    expect(await statusVersionOf(opened, OTHER.file)).toBeUndefined();
  });

  it("[SR-175/AK-jt4f] does the same for an embedded image that cannot be read", async () => {
    const opened = await open({
      [OTHER.file]: element(
        OTHER.id,
        "draft",
        "status-version: n2:0000000000000000\n",
        "![plan](img/plan.png)",
      ),
      "requirements/img/plan.png": "a picture",
    });
    await opened.workspace.get(elementStoreState);
    const promises = await import("node:fs/promises");
    const readdir = promises.default.readdir.bind(promises.default);
    vi.spyOn(promises.default, "readdir").mockImplementation(((folder: string, options: never) =>
      folder.endsWith("img")
        ? Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" }))
        : readdir(folder, options)) as typeof promises.default.readdir);
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    const out = await setStatus(opened, [OTHER.id], "approved");
    expect(out).toMatchObject({
      files: [OTHER.file],
      statusChanged: [OTHER.file],
      statusVersions: { recorded: [], removed: [OTHER.file] },
    });
    expect(out.problems?.map((p) => [p.code, p.elementId])).toEqual([["file.faulty", OTHER.id]]);
    expect(out.problems?.[0]?.message).toBe(
      "No status version recorded: its version cannot be computed (Cannot read folder requirements/img: EACCES)",
    );
    expect(await read(opened, OTHER.file)).toMatch(/^status: approved$/m);
    expect(await statusVersionOf(opened, OTHER.file)).toBeUndefined();
  });
});
