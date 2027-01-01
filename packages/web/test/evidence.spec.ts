// The evidence of an element: what was checked per criterion and test case, as ReqSeq lays it out, and a check
// recorded on the page.
import fs from "node:fs/promises";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import type { EvidenceListOutput } from "@reqseq/core";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { Run } from "./start-ui.js";
import { expect, open as openPage, test } from "./fixtures.js";
import { runOn, startUi } from "./start-ui.js";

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
  const named = row.cases.filter((c) => c.testCase !== undefined).length;
  const others = row.cases.length - named;
  if (named > 0 || others === 0) {
    await expect(block.locator("> summary")).toContainText(
      `${String(named)} test ${named === 1 ? "case" : "cases"}`,
    );
  }
  if (others > 0) {
    await expect(block.locator("> summary")).toContainText(
      `${String(others)} ${others === 1 ? "record" : "records"}`,
    );
  }
  // What is not verified stands open; a verified criterion opens to its test cases.
  if (row.status !== undefined && row.status !== "verified" && row.status !== "validated") {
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
  // The buttons stand apart, and the group of the criteria starts where the fields do.
  const left = async (x: Locator): Promise<number> => (await x.boundingBox())?.x ?? NaN;
  const submit = await form.getByRole("button", { name: "Record the check" }).boundingBox();
  const cancel = form.getByRole("button", { name: "Cancel" });
  expect((await left(cancel)) - (submit?.x ?? NaN) - (submit?.width ?? NaN)).toBeGreaterThanOrEqual(8);
  expect(await left(form.getByText("Criteria it covers"))).toBeCloseTo(
    await left(form.getByText("Result", { exact: true })),
    0,
  );
  await cancel.click();
  await expect(form).toBeHidden();
  await expect(page.locator(".rec-open")).toBeFocused();
});

/** A workspace with variants whose evidence folder is empty. */
async function withoutEvidence() {
  const workspace = await createFixtureWorkspace({ fixture: "SR-261/views" });
  const run = runOn(workspace.root);
  const [evidence] = (await run("workspace.status")).evidence;
  const folder = path.join(workspace.root, evidence?.folder ?? "evidence");
  await fs.rm(folder, { recursive: true, force: true });
  await fs.mkdir(folder, { recursive: true });
  const server = await startUi(workspace.root);
  return {
    run,
    server,
    folder,
    done: async (): Promise<void> => {
      await server.close();
      await workspace.cleanup();
    },
  };
}

test("a requirement without evidence lists its criteria, each with its reference, and keeps the form closed", async ({
  page,
}) => {
  const { run, server, done } = await withoutEvidence();
  try {
    const ref = "SR-0000d1";
    expect((await run("evidence.list", { ref })).records).toEqual([]);
    const criteria = (await run("element.get", { ref })).criterionReferences?.criteria ?? [];
    await openPage(page, server.url, `/evidence/${ref}`);
    const rows = page.locator(".erow");
    await expect(rows).toHaveCount(criteria.length);
    for (const [at, { text, key }] of criteria.entries()) {
      const row = rows.nth(at);
      await expect(row.locator("> summary")).toContainText(text);
      await expect(row.locator("> summary")).toContainText("Not yet verified");
      await expect(row.locator(".refs code")).toHaveText(`[${ref}/AK-${key ?? ""}]`);
      await expect(
        row.getByRole("button", { name: `Copy the reference of criterion ${String(at + 1)}` }),
      ).toBeVisible();
    }
    await expect(page.getByRole("form", { name: "Record a check" })).toBeHidden();
    // The steps for an automated test stand open and name the evidence folder.
    const [evidence] = (await run("workspace.status")).evidence;
    await expect(page.locator(".guide")).toHaveAttribute("open");
    await expect(page.locator(".guide li").nth(1)).toContainText(evidence?.folder ?? "under evidence");

    // Criterion 2 holds only in Coast, so its check is recorded for Coast.
    const coast = rows.nth(1);
    if ((await coast.getAttribute("open")) === null) {
      await coast.locator("> summary").click();
    }
    await expect(coast.locator(".eviews")).toContainText("in Coast.");
    await coast.getByRole("button", { name: "Record a check for this criterion" }).click();
    await expect(page.getByLabel("Holds for").locator("option:checked")).toHaveText("Coast");

    // The only criterion of this one does not hold in Coast: there a check of the whole requirement counts.
    await openPage(page, server.url, "/evidence/SR-0000d3");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1).locator("> summary")).toContainText("Verification");
    await expect(rows.nth(1).locator(".eviews")).toContainText("in Coast.");
  } finally {
    await done();
  }
});

test("where the records name several items, the line above the criteria names the one of the last run", async ({
  page,
}) => {
  const { run, server, done } = await withoutEvidence();
  try {
    const ref = "SR-0000d1";
    const keys =
      (await run("element.get", { ref })).criterionReferences?.criteria.map(({ key }) => key ?? "") ?? [];
    for (const [at, day] of ["07", "11"].entries()) {
      await run("evidence.record", {
        ref,
        kind: "verification",
        method: "test",
        result: "passed",
        item: `build ${String(at + 1)}`,
        // Criterion 2 holds only in Coast.
        criteria: [keys[at * 2] ?? ""],
        testCase: `case ${String(at + 1)}`,
        date: `2026-12-${day}T10:00:00Z`,
      });
    }
    await openPage(page, server.url, `/evidence/${ref}`);
    await expect(page.locator(".shared")).toContainText(
      /^2 test cases, all passed\. Last run 11 Dec 2026, .* · item under test build 2\./,
    );
  } finally {
    await done();
  }
});

const resultFile = (name: string, timestamp?: string, isFailed = false): string =>
  `<testsuites><testsuite name="s"${timestamp === undefined ? "" : ` timestamp="${timestamp}"`}><testcase classname="s" name="${name}">${isFailed ? "<failure/>" : ""}</testcase></testsuite></testsuites>`;

test("result files that are not one run keep their dates, and those of one run get one", async ({ page }) => {
  const { run, server, folder, done } = await withoutEvidence();
  try {
    const ref = "SR-0000d1";
    const name = `[${ref}/AK-kone] blows`;
    await fs.writeFile(path.join(folder, "monday.xml"), resultFile(name, "2026-12-07T10:00:00Z", true));
    await fs.writeFile(path.join(folder, "friday.xml"), resultFile(name, "2026-12-11T10:00:00Z"));
    await openPage(page, server.url, `/evidence/${ref}`);
    const unread = page.getByRole("form", { name: "New test results in 2 files" });
    await unread.getByLabel("These files are from one test run").uncheck();
    await unread.getByLabel("Item under test").fill("build 1");
    await unread.getByRole("button", { name: "Read in" }).click();
    await expect(page.locator("#read-in")).toContainText("Read in 2 test cases.");
    const datesOf = async (item: string) =>
      (await run("evidence.list", { ref })).records
        .filter((r) => r.item === item)
        .map((r) => Date.parse(r.date))
        .sort((a, b) => a - b);
    expect(await datesOf("build 1")).toEqual([
      Date.parse("2026-12-07T10:00:00Z"),
      Date.parse("2026-12-11T10:00:00Z"),
    ]);

    await fs.writeFile(path.join(folder, "one.xml"), resultFile(name, undefined, true));
    await fs.writeFile(path.join(folder, "two.xml"), resultFile(name));
    await unread.getByLabel("These files are from one test run").check();
    await unread.getByLabel("Item under test").fill("build 2");
    await unread.getByRole("button", { name: "Read in" }).click();
    await expect.poll(async () => (await datesOf("build 2")).length).toBe(2);
    expect(new Set(await datesOf("build 2")).size).toBe(1);
  } finally {
    await done();
  }
});

test("a refused file leaves what was read in before it, and the next attempt belongs to the same run", async ({
  page,
}) => {
  const { run, server, folder, done } = await withoutEvidence();
  try {
    const ref = "SR-0000d1";
    await fs.writeFile(path.join(folder, "a.xml"), resultFile(`[${ref}/AK-kone] a`));
    await fs.writeFile(path.join(folder, "b.xml"), resultFile(`[${ref}/AK-kone] b`));
    await openPage(page, server.url, `/evidence/${ref}`);
    let answer: (() => void) | undefined;
    await page.route("**/evidence.enrichJunit", async (route) => {
      if (route.request().postData()?.includes("b.xml") !== true) {
        await route.continue();
        return;
      }
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "x", message: "refused for a test" } }),
      });
    });
    const unread = page.getByRole("form", { name: /^New test results/ });
    await unread.getByLabel("Item under test").fill("build 1");
    await unread.getByRole("button", { name: "Read in" }).click();
    // Another file arrives while the second one is being read, and the page is drawn again.
    await expect.poll(() => answer === undefined).toBe(false);
    await fs.writeFile(path.join(folder, "c.xml"), resultFile(`[${ref}/AK-kone] c`));
    await expect(unread).toContainText("c.xml");
    await expect(unread.getByRole("button", { name: "Read in" })).toHaveAttribute("aria-disabled", "true");
    answer?.();
    const notice = page.locator("#read-in");
    await expect(notice).toContainText("Read in 1 test case.");
    await expect(notice.getByRole("alert")).toBeVisible();
    await expect(unread).toContainText("b.xml");
    await expect(unread).not.toContainText("a.xml");

    // The person sees that they count as that run, and can say that they do not.
    await expect(unread.getByLabel("from the same test run as what was read in before")).toBeChecked();

    await page.unroute("**/evidence.enrichJunit");
    await unread.getByRole("button", { name: "Read in" }).click();
    await expect(unread).toBeHidden();
    const { records } = await run("evidence.list", { ref });
    expect(records).toHaveLength(3);
    expect(new Set(records.map((r) => r.date)).size).toBe(1);
  } finally {
    await done();
  }
});

test("a file that arrives while a person types leaves the cursor in the field", async ({ page }) => {
  const { server, folder, done } = await withoutEvidence();
  try {
    await fs.writeFile(path.join(folder, "a.xml"), resultFile("[SR-0000d1/AK-kone] a"));
    await openPage(page, server.url, "/evidence/SR-0000d1");
    const field = page.getByLabel("Item under test").first();
    await field.click();
    await page.keyboard.type("build");
    await fs.writeFile(path.join(folder, "b.xml"), resultFile("[SR-0000d1/AK-kone] b"));
    await expect(page.getByRole("form", { name: "New test results in 2 files" })).toBeVisible();
    await expect(field).toBeFocused();
    await page.keyboard.type("-42");
    await expect(field).toHaveValue("build-42");
  } finally {
    await done();
  }
});

test("the results of a test run are read in on the page and count for the criterion the test names", async ({
  page,
  open,
  ui,
}) => {
  const { ref } = await threeCriteria(ui.run);
  const { element } = await ui.run("element.get", { ref });
  const evidence = (await ui.run("workspace.status")).evidence.find((e) => e.available);
  test.skip(evidence?.folder === undefined, "The workspace has no evidence folder.");
  const results = path.join(ui.root, evidence?.folder ?? "", "unit-tests.xml");
  await open(`/evidence/${element.shortId}`);
  await expect(page.locator(".erow")).toHaveCount(3);
  await expect(page.locator(".unread")).toBeHidden();
  const reference = await page.locator(".erow").nth(1).locator(".refs code").innerText();

  // The test tool writes its file while the page is open.
  await fs.writeFile(
    results,
    `<testsuites><testsuite name="s"><testcase classname="s" name="${reference} sounds"/></testsuite></testsuites>`,
  );
  const unread = page.getByRole("form", { name: /^New test results/ });
  await expect(unread).toContainText("unit-tests.xml");
  await unread.getByRole("button", { name: "Read in" }).click();
  await expect(unread).toContainText("Fill in what the tests ran on.");
  await expect(unread.getByLabel("Item under test")).toBeFocused();
  await unread.getByLabel("Item under test").fill("build 42");
  await unread.getByRole("button", { name: "Read in" }).click();

  await expect(page.locator("#read-in")).toContainText("Read in 1 test case.");
  await expect(unread).toBeHidden();
  const row = page.locator(".erow").nth(1);
  await expect(row.locator("> summary")).toContainText(/[1-9]\d* test cases?/);
  const { records } = await ui.run("evidence.list", { ref });
  expect(records.find((r) => r.item === "build 42")?.testCase).toBe(`${reference} sounds`);
  // The row says what the test covers, so its name shows without the reference.
  if ((await row.getAttribute("open")) === null) {
    await row.locator("> summary").click();
  }
  await expect(row.locator(".case .cn").filter({ hasText: "sounds" })).toHaveText("sounds");
  // The page of the results has nothing to read in any more, and the inbox does not name it.
  await open("/w/results");
  await expect(page.getByRole("heading", { level: 1, name: "New test results" })).toBeVisible();
  await expect(page.locator(".unread")).toBeHidden();
  await expect(page.locator(".rail").getByRole("link", { name: "New test results" })).toHaveCount(0);
});

test("results that arrive show in the inbox and on the requirement, which leads to reading them in", async ({
  page,
}) => {
  const { run, server, folder, done } = await withoutEvidence();
  try {
    await openPage(page, server.url, "/e/SR-0000d1");
    const hint = page.locator(".unread-hint");
    await expect(page.locator(".crits")).toBeVisible();
    await expect(hint).toHaveCount(0);
    await fs.writeFile(path.join(folder, "a.xml"), resultFile("[SR-0000d1/AK-kone] a"));
    await expect(hint).toBeVisible();
    await expect(
      page.locator(".rail").getByRole("link", { name: "New test results 1", exact: true }),
    ).toHaveAttribute("href", "#/w/results");
    await hint.getByRole("link", { name: "Read them in" }).click();
    const unread = page.getByRole("form", { name: "New test results" });
    await unread.getByLabel("Item under test").fill("build 1");
    await unread.getByRole("button", { name: "Read in" }).click();
    await expect(page.locator("#read-in")).toContainText("Read in 1 test case.");
    await expect(page.locator(".rail").getByRole("link", { name: /^New test results/ })).toHaveCount(0);
    await page.goBack();
    await expect(page.locator(".crits")).toBeVisible();
    await expect(hint).toHaveCount(0);

    // Only what is not verified has the hint: criterion 2 does not hold in the core, so it does not count there.
    await run("evidence.record", {
      ref: "SR-0000d1",
      kind: "verification",
      method: "test",
      item: "build 1",
      result: "passed",
      criteria: ["kthr"],
    });
    const { element } = await run("element.create", {
      type: "system-requirement",
      title: "Without criteria",
    });
    await fs.writeFile(path.join(folder, "b.xml"), resultFile("[SR-0000d3] b"));
    await openPage(page, server.url, `/e/${element.shortId}`);
    await expect(hint).toBeVisible();
    await openPage(page, server.url, "/e/SR-0000d1");
    await expect(page.locator(".rail").getByRole("link", { name: /^New test results/ })).toBeVisible();
    await expect(page.locator(".crits .st.verified")).toHaveCount(2);
    await expect(hint).toHaveCount(0);
  } finally {
    await done();
  }
});

test("the page says what a copied reference is for, and not of a criterion without one", async ({ page }) => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-261/views" });
  const file = path.join(workspace.root, "requirements", "SR-0000000000d1.md");
  await fs.writeFile(
    file,
    (await fs.readFile(file, "utf8")).replace(
      /- key: kone\r?\n +text: .*/,
      "- text: Given [wind], then it shows.",
    ),
  );
  const server = await startUi(workspace.root);
  try {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await openPage(page, server.url, "/e/SR-0000d1");
    const hint = page.locator(".copied-hint");
    const copied = async (name: string): Promise<string> => {
      await page.getByRole("button", { name }).press("Enter");
      await expect(page.locator("#live")).toContainText("copied.");
      return page.evaluate(() => navigator.clipboard.readText());
    };
    expect(await copied("Copy criterion 1")).toBe("Given [wind], then it shows.");
    await expect(hint).toBeHidden();
    expect(await copied("Copy criterion 3")).toContain("[SR-0000d1/AK-kthr] ");
    await expect(hint).toBeVisible();
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("the results of the whole workspace are read in on one page, which the page Problems leads to, and says which test names an element the workspace lacks", async ({
  page,
}) => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-261/views" });
  const run = runOn(workspace.root);
  const server = await startUi(workspace.root);
  try {
    const [evidence] = (await run("workspace.status")).evidence;
    const folder = path.join(workspace.root, evidence?.folder ?? "evidence");
    await fs.mkdir(folder, { recursive: true });
    const file = (name: string): string =>
      `<testsuites><testsuite name="s"><testcase classname="s" name="${name}"/></testsuite></testsuites>`;
    await fs.writeFile(path.join(folder, "a.xml"), file("[SR-0000d1] blows"));
    await fs.writeFile(path.join(folder, "b.xml"), file("[SR-0000ff] is a typo"));
    await openPage(page, server.url, "/w/problems");
    await page.getByRole("link", { name: "Read the results in" }).first().click();
    const unread = page.getByRole("form", { name: "New test results in 2 files" });
    await unread.getByLabel("Item under test").fill("build 42");
    await unread.getByRole("button", { name: "Read in" }).click();
    const done = page.locator("#read-in");
    await expect(done).toContainText("Read in 1 test case.");
    await expect(done).toContainText("SR-0000ff");
    await expect(done).toBeFocused();
    expect((await run("evidence.list", { ref: "SR-0000d1" })).records[0]?.item).toBe("build 42");
  } finally {
    await server.close();
    await workspace.cleanup();
  }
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
  await form.getByText("Date, document and more").click();
  await form.getByLabel("Test case").fill("review with the team");
  await form.getByRole("button", { name: "Record the check" }).click();
  await expect(page.locator(".notice.ok")).toContainText("Recorded");
  // The confirmation stands above the form: it takes the focus, so it is in view and read out.
  await expect(page.locator(".notice.ok")).toBeFocused();
  await expect(page.locator(".notice.ok")).toBeInViewport();
  const after = await ui.run("evidence.list", { ref: target });
  expect(after.records.length).toBe(before + 1);
  expect(after.records.some((r) => r.testCase === "review with the team")).toBe(true);
  // Its line stands open where it is the only one; another one opens on a click.
  const row = page
    .locator(".erow, .older")
    .filter({ has: page.getByText("review with the team", { exact: true }) })
    .first();
  if (before > 0 && (await row.getAttribute("open")) === null) {
    await row.locator("> summary").click();
  }
  await expect(row.getByText("review with the team", { exact: true }).first()).toBeVisible();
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
  const form = await openForm(page);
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

test("a refusal of ReqSeq stays when the page is drawn again before or after it arrives", async ({
  page,
  open,
  ui,
}) => {
  const { ref, criteria, change } = await threeCriteria(ui.run);
  await open(`/evidence/${ref}`);
  const form = await openForm(page);
  const status = form.locator("#rec-status");
  let answer = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/evidence.record", async (route) => {
    await held;
    await route.continue();
  });

  // The item is missing, and the page is drawn again while ReqSeq has not answered yet.
  await form.getByRole("button", { name: "Record the check" }).click();
  await change([{ text: "New." }, ...(await criteria())]);
  await expect(form.getByLabel("New.")).toBeVisible();
  answer();
  await expect(status).toContainText("Fill in Item under test.");

  await change([{ text: "Newer." }, ...(await criteria())]);
  await expect(form.getByLabel("Newer.")).toBeVisible();
  await expect(status).toContainText("Fill in Item under test.");
  await expect(form.getByLabel("Item under test")).toHaveAttribute("aria-invalid", "true");

  // What the person changes answers it: the next drawing does not bring it back.
  await form.getByLabel("Item under test").fill("device 9");
  await change([{ text: "Newest." }, ...(await criteria())]);
  await expect(form.getByLabel("Newest.")).toBeVisible();
  await expect(status).toBeEmpty();
  await expect(form.getByLabel("Item under test")).toHaveValue("device 9");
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
  const form = await openForm(page);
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

test("with variants, each criterion names its views, the summary counts what failed, and the form fits the criterion it is opened for", async ({
  page,
}) => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-261/views" });
  const run = runOn(workspace.root);
  const server = await startUi(workspace.root);
  try {
    // Criterion 1 holds everywhere, 2 only in Coast, 3 not in Mountain.
    const ref = "SR-0000d1";
    const mountain = "26126126-0000-4000-8000-0000000000b2";
    const wind = { ref, kind: "verification", method: "test", item: "build 1", testCase: "wind" } as const;
    await run("evidence.record", { ...wind, result: "passed", evidence: `reports/${"long-".repeat(20)}` });
    await run("evidence.record", { ...wind, result: "failed", variant: mountain, item: "build 2" });
    await run("evidence.record", { ref, kind: "validation", result: "passed", testCase: "review" });
    await openPage(page, server.url, `/evidence/${ref}`);
    const rows = page.locator(".erow");
    await expect(rows).toHaveCount(4);
    // The test case failed for Mountain, where only criterion 1 holds of the two it covers.
    await expect(page.locator(".shared")).toContainText("1 not passed");
    const coast = rows.nth(1);
    if ((await coast.getAttribute("open")) === null) {
      await coast.locator("> summary").click();
    }
    await expect(coast.locator(".eviews")).toContainText("in Coast.");

    const form = page.getByRole("form", { name: "Record a check" });
    await coast.getByRole("button", { name: "Record a check for this criterion" }).click();
    await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(1);
    await expect(form.getByLabel("Holds for").locator("option:checked")).toHaveText("Coast");
    // After Cancel the next check starts from an empty form.
    await form.getByRole("button", { name: "Cancel" }).click();
    await page.locator(".rec-open").click();
    await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await expect(form.getByLabel("Holds for").locator("option:checked")).toHaveText("Core");
    await form.getByRole("button", { name: "Cancel" }).click();
    // The line of the validation records a validation.
    const validation = rows.nth(3);
    await validation.locator("> summary").click();
    await validation.getByRole("button", { name: "Record a check" }).click();
    await expect(form.getByRole("radio", { name: /^Validation/ })).toBeChecked();
    await expect(form.getByRole("group", { name: "Criteria it covers" })).toBeHidden();

    // On a phone the table of the records scrolls on its own, and the page does not.
    await page.setViewportSize({ width: 390, height: 844 });
    const test1 = rows.nth(0).locator(".case").first();
    await test1.locator("summary").click();
    const box = test1.getByRole("region", { name: "Records" });
    await expect(box).toBeVisible();
    await expect.poll(() => box.evaluate((x) => x.scrollWidth > x.clientWidth)).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true);
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});
