// The evidence of an element: what was checked per criterion and test case, as ReqSeq lays it out, and a check
// recorded on the page.
import type { Locator, Page } from "@playwright/test";
import type { EvidenceListOutput } from "@reqseq/core";
import type { Run } from "./start-ui.js";
import { expect, test } from "./fixtures.js";

type Row = EvidenceListOutput["display"]["rows"][number];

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

/** The line of `row`, and opened every test case of it, each file once. */
async function checkRow(block: Locator, row: Row): Promise<void> {
  await expect(block.locator("> summary")).toContainText(
    `${String(row.cases.length)} test ${row.cases.length === 1 ? "case" : "cases"}`,
  );
  // What is not verified stands open; a verified criterion opens to its test cases.
  if (row.status !== undefined && row.status !== "verified") {
    await expect(block).toHaveAttribute("open");
  }
  if ((await block.getAttribute("open")) === null) {
    await block.locator("> summary").click();
  }
  for (const more of await block.getByRole("button", { name: /^Show \d+ more$/ }).all()) {
    await more.click();
  }
  await expect(block.locator(".case")).toHaveCount(row.cases.length);
  await expect(block.locator(".cases h3")).toHaveCount(new Set(row.cases.map((c) => c.className)).size);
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
    await checkRow(rows.nth(at), row);
  }
  // A test case opens to its records.
  const at = display.rows.findIndex((row) => row.cases.length > 0);
  const first = rows.nth(at).locator(".case").first();
  const [shown] = [...(display.rows[at]?.cases ?? [])].sort(
    (a, b) => Number(a.result === "passed") - Number(b.result === "passed"),
  );
  await first.locator("summary").click();
  await expect(first.locator(".recs tbody tr")).toHaveCount(shown?.records.length ?? 0);
  // A commit in the table shows by its short form, the full one on hover; the data keeps the full one.
  await expect(first.locator(".recs tbody")).not.toContainText(/\b[0-9a-f]{40}\b/);
  const { records } = await ui.run("evidence.list", { ref });
  const item = records[shown?.records[0] ?? -1]?.item ?? "";
  const full = /\b[0-9a-f]{40}\b/.exec(item)?.[0];
  if (full !== undefined) {
    const cell = first.locator(".recs tbody td.long").first();
    await expect(cell).toContainText(full.slice(0, 7));
    await expect(cell).toHaveAttribute("title", item);
  }
});

/** Opens the form where the page shows the button for it (an element with evidence). */
async function openForm(page: Page): Promise<Locator> {
  const form = page.getByRole("form", { name: "Record a check" });
  const button = page.locator(".rec-open");
  if (await button.isVisible()) {
    await expect(form).toBeHidden();
    await button.click();
  }
  await expect(form).toBeVisible();
  return form;
}

test("a criterion offers the form with only its box ticked, and Cancel closes it", async ({
  page,
  open,
  ui,
}) => {
  const { ref } = await withRecords(ui.run);
  test.skip(ref === "", "The workspace has no evidence records.");
  const { display } = await ui.run("evidence.list", { ref });
  const row = display.rows.findIndex((r) => r.criterion !== undefined);
  test.skip(row < 0, "The requirement has no criteria.");
  await open(`/evidence/${ref}`);
  const block = page.locator(".erow").nth(row);
  if ((await block.getAttribute("open")) === null) {
    await block.locator("> summary").click();
  }
  await block.getByRole("button", { name: "Record a check for this criterion" }).click();
  const form = page.getByRole("form", { name: "Record a check" });
  await expect(form).toBeVisible();
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(
    form
      .getByRole("group", { name: "Criteria it covers" })
      .getByRole("checkbox")
      .nth((display.rows[row]?.criterion ?? 1) - 1),
  ).toBeChecked();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toBeHidden();
  await expect(page.locator(".rec-open")).toBeFocused();
});

test("a check recorded on the page is written by ReqSeq and shown", async ({ page, open, ui }) => {
  const { ref, need } = await withRecords(ui.run);
  const target = need ?? ref;
  test.skip(target === "", "The workspace has no need and no requirement with records.");
  const before = (await ui.run("evidence.list", { ref: target })).records.length;
  await open(`/evidence/${target}`);
  const form = await openForm(page);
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
  // Where the element had no evidence, its only line stands open.
  await expect(page.locator(".erow, .older").getByText("review with the team").first()).toBeAttached();
});

test("ReqSeq's refusal of a record is shown on the form", async ({ page, open, ui }) => {
  const { ref } = await withRecords(ui.run);
  test.skip(ref === "", "The workspace has no evidence records.");
  await open(`/evidence/${ref}`);
  const form = await openForm(page);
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
