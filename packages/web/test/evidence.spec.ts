// The evidence of an element: what was checked per criterion and test case, as ReqSeq lays it out, and a check
// recorded on the page.
import fs from "node:fs/promises";
import path from "node:path";
import type { Run } from "./start-ui.js";
import { expect, test } from "./fixtures.js";

/** The first requirement with evidence records, and the types of requirements and needs. */
async function withRecords(run: Run): Promise<{ readonly ref: string; readonly need: string | undefined }> {
  const mm = await run("metamodel.get", {});
  const req = mm.types.filter((t) => t.meaning === "requirement" && !t.abstract).map((t) => t.key);
  const need = mm.types.filter((t) => t.meaning === "need" && !t.abstract).map((t) => t.key);
  const { partial = [] } = await run("element.list", {
    limit: 5000,
    fields: ["type"],
    selection: { where: { type: [...req, ...need] } },
  });
  let ref = "";
  for (const e of partial.filter((x) => req.includes(x.type ?? ""))) {
    const { records } = await run("evidence.list", { ref: e.id });
    if (records.length > 0) {
      ref = e.shortId;
      break;
    }
  }
  return { ref, need: partial.find((x) => need.includes(x.type ?? ""))?.shortId };
}

test("the evidence page shows each criterion with its test cases as ReqSeq lays them out", async ({
  page,
  open,
  ui,
}) => {
  const { ref } = await withRecords(ui.run);
  test.skip(ref === "", "The workspace has no evidence records.");
  const { display } = await ui.run("evidence.list", { ref });
  await open(`/evidence/${ref}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Evidence");
  await expect(page.getByRole("navigation", { name: "Pages of this element" })).toBeVisible();
  const rows = page.locator(".erow");
  await expect(rows).toHaveCount(display.rows.length);
  for (const [at, row] of display.rows.entries()) {
    await expect(rows.nth(at).locator(".case")).toHaveCount(row.cases.length);
  }
  // A test case opens to its records.
  const at = display.rows.findIndex((row) => row.cases.length > 0);
  const first = rows.nth(at).locator(".case").first();
  await first.locator("summary").click();
  await expect(first.locator(".recs tbody tr")).toHaveCount(display.rows[at]?.cases[0]?.records.length ?? 0);
  // A commit in the table shows by its short form, the full one on hover; the data keeps the full one.
  await expect(first.locator(".recs tbody")).not.toContainText(/\b[0-9a-f]{40}\b/);
  const { records } = await ui.run("evidence.list", { ref });
  const item = records[display.rows[at]?.cases[0]?.records[0] ?? -1]?.item ?? "";
  const full = /\b[0-9a-f]{40}\b/.exec(item)?.[0];
  if (full !== undefined) {
    const cell = first.locator(".recs tbody td.long").first();
    await expect(cell).toContainText(full.slice(0, 7));
    await expect(cell).toHaveAttribute("title", item);
  }
});

test("a check recorded on the page is written by ReqSeq and shown", async ({ page, open, ui }) => {
  const { ref, need } = await withRecords(ui.run);
  const target = need ?? ref;
  test.skip(target === "", "The workspace has no need and no requirement with records.");
  const before = (await ui.run("evidence.list", { ref: target })).records.length;
  await open(`/evidence/${target}`);
  const form = page.getByRole("form", { name: "Record a check" });
  if (need === undefined) {
    await form.getByLabel("Item under test").fill("build 9.9.9");
  }
  await form.getByLabel("Test case").fill("review with the team");
  await form.getByRole("button", { name: "Record the check" }).click();
  await expect(page.locator(".notice.ok")).toContainText("Recorded");
  // The confirmation stands above the form: it takes the focus, so it is in view and read out.
  await expect(page.locator(".notice.ok")).toBeFocused();
  await expect(page.locator(".notice.ok")).toBeInViewport();
  const after = await ui.run("evidence.list", { ref: target });
  expect(after.records.length).toBe(before + 1);
  expect(after.records.some((r) => r.testCase === "review with the team")).toBe(true);
  await expect(page.getByText("review with the team").first()).toBeVisible();
});

test("ReqSeq's refusal of a record is shown on the form", async ({ page, open, ui }) => {
  const { ref } = await withRecords(ui.run);
  test.skip(ref === "", "The workspace has no evidence records.");
  await open(`/evidence/${ref}`);
  const form = page.getByRole("form", { name: "Record a check" });
  // A verification without the item under test is refused by ReqSeq, not by the page.
  await form.getByRole("button", { name: "Record the check" }).click();
  await expect(form.getByRole("alert")).toContainText("Fill in Item under test.");
  // The field it misses is marked, described by the message and focused, until something is typed.
  const item = form.getByLabel("Item under test");
  await expect(item).toBeFocused();
  await expect(item).toHaveAttribute("aria-invalid", "true");
  await expect(item).toHaveAccessibleDescription(/Fill in Item under test/);
  await item.fill("b");
  await expect(item).not.toHaveAttribute("aria-invalid");
});

interface Item {
  readonly key?: string;
  readonly text: string;
}

/** A requirement with three criteria, "Red in heat.", "Sound in smoke." and "Light on power.", and their keys. */
async function threeCriteria(run: Run): Promise<{
  readonly ref: string;
  readonly keys: readonly string[];
  readonly criteria: () => Promise<Item[]>;
  readonly change: (items: readonly Item[]) => Promise<unknown>;
}> {
  const mm = await run("metamodel.get", {});
  const property = mm.properties.find((p) => p.meaning === "acceptance-criteria")?.key ?? "";
  const types = mm.types.filter(
    (t) => t.meaning === "requirement" && !t.abstract && t.properties.includes(property),
  );
  const { partial = [] } = await run("element.list", {
    limit: 1,
    fields: ["type"],
    // In the core, where the form records unless another view is chosen.
    selection: { view: "core", where: { type: types.map((t) => t.key) } },
  });
  const ref = partial[0]?.id ?? "";
  test.skip(ref === "", "The workspace has no requirement with acceptance criteria.");
  const criteria = async (): Promise<Item[]> =>
    ((await run("element.get", { ref })).criterionReferences?.criteria ?? []).map(({ key, text }) => ({
      ...(key === undefined ? {} : { key }),
      text,
    }));
  const change = (items: readonly Item[]): Promise<unknown> =>
    run("element.update", { ref, set: { [property]: items } });
  await change([{ text: "Red in heat." }, { text: "Sound in smoke." }, { text: "Light on power." }]);
  return { ref, keys: (await criteria()).map((c) => c.key ?? ""), criteria, change };
}

test("[SR-030/AK-x088] a ticked criterion stays ticked by its key when the criteria change before the record is saved", async ({
  page,
  open,
  ui,
}) => {
  const { ref, keys, criteria, change } = await threeCriteria(ui.run);
  await open(`/evidence/${ref}`);
  const form = page.getByRole("form", { name: "Record a check" });
  await form.getByLabel("Item under test").fill("device 7");
  await form.getByLabel("Sound in smoke.").check();

  // A criterion comes in above: the tick stays with its criterion, whose number is now 3.
  await change([{ text: "New." }, ...(await criteria())]);
  await expect(form.getByLabel("New.")).toBeVisible();
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(form.getByLabel("Sound in smoke.")).toBeChecked();

  // The ticked criterion goes: the form says so, and no record for every criterion is written.
  const before = (await ui.run("evidence.list", { ref })).records.length;
  await change((await criteria()).filter((c) => c.text !== "Sound in smoke."));
  await expect(form.getByRole("alert")).toContainText("no longer belong to one of them");
  await expect(form.getByLabel("Sound in smoke.")).toBeChecked();
  await form.getByRole("button", { name: "Record the check" }).click();
  await expect(form.locator("#rec-status")).toContainText("Not recorded.");
  expect((await ui.run("evidence.list", { ref })).records).toHaveLength(before);

  // Another choice settles it: the record names the key of the criterion ticked now.
  await form.getByLabel("Sound in smoke.").uncheck();
  await form.getByLabel("Light on power.").check();
  await form.getByRole("button", { name: "Record the check" }).click();
  await expect(page.locator(".notice.ok")).toContainText("Recorded");
  const { records } = await ui.run("evidence.list", { ref });
  expect(records.find((r) => r.item === "device 7")?.criteria).toEqual([keys[2]]);
});

test("[SR-030/AK-x088] a criterion whose key is malformed or carried twice is ticked by its number, and loses the tick with a notice once the key is repaired", async ({
  page,
  open,
  ui,
}) => {
  const { ref, keys } = await threeCriteria(ui.run);
  const [red = "", sound = "", light = ""] = keys;
  const { file } = (await ui.run("element.get", { ref })).element;
  const paths = await fs.readdir(ui.root, { recursive: true });
  const target = path.join(ui.root, paths.find((p) => p.endsWith(path.normalize(file))) ?? "");
  const edit = async (from: string, to: string): Promise<void> => {
    const content = await fs.readFile(target, "utf8");
    expect(content).toContain(from);
    await fs.writeFile(target, content.replace(from, to));
  };
  // The file edited by hand: the first key is a number.
  await edit(`key: ${red}`, 'key: "3"');
  const before = (await ui.run("evidence.list", { ref })).records.length;
  await open(`/evidence/${ref}`);
  const form = page.getByRole("form", { name: "Record a check" });
  const rows = form.locator(".crits .check");
  await form.getByLabel("Item under test").fill("device 8");

  // The key "3" is no key: the tick means the first criterion, not the third.
  await form.getByLabel("Red in heat.").check();
  await form.getByRole("button", { name: "Record the check" }).click();
  await expect(form.locator("#rec-status")).toContainText("ReqSeq did not do this.");
  expect((await ui.run("evidence.list", { ref })).records).toHaveLength(before);
  await form.getByLabel("Red in heat.").uncheck();

  // One of two criteria with the same key stays the one that is ticked.
  await edit(`key: ${sound}`, `key: ${light}`);
  await expect(rows.nth(1).getByRole("checkbox")).toHaveValue("2");
  await form.getByLabel("Light on power.").check();
  await edit("Red in heat.", "Red in great heat.");
  await expect(form.getByLabel("Red in great heat.")).toBeVisible();
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(form.getByLabel("Light on power.")).toBeChecked();

  // With its key repaired the number names nothing: the form says so, and no criterion of the list is ticked.
  await edit(`key: ${light}`, `key: ${sound}`);
  await expect(form.getByRole("alert")).toContainText("no longer belong to one of them");
  await expect(rows).toHaveCount(4);
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(rows.nth(3).getByRole("checkbox")).toBeChecked();
});
