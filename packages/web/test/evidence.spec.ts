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

const WORDS: Readonly<Record<string, string>> = {
  open: "Not yet verified",
  outdated: "Evidence outdated",
  failed: "Failed",
  validated: "Validated",
  inconclusive: "Inconclusive",
};

/** The block of `row` on the page. */
const blockOf = (page: Page, row: Pick<Row, "kind" | "criterion">): Locator =>
  row.criterion !== undefined
    ? page.locator(`.ecrit[data-criterion="${String(row.criterion)}"]`)
    : row.kind === "validation"
      ? page.locator(".ecrits", { has: page.locator(".sect", { hasText: "Validation" }) }).locator(".ecrit")
      : page.locator('.ecrit[data-criterion=""]').first();

/** The block of `row`: how it stands, unless the heading says it, and one line for each of its test cases. */
async function checkRow(block: Locator, row: Row): Promise<void> {
  const state = block.locator(".etop .st");
  if (row.status === undefined || row.status === "verified") {
    await expect(state).toHaveCount(0);
  } else {
    await expect(state).toHaveText(
      row.status === "open" && row.cases.length === 0 ? "No evidence yet" : (WORDS[row.status] ?? ""),
    );
  }
  for (const more of await block.getByRole("button", { name: /^Show \d+ more (?:tests|checks)$/ }).all()) {
    await more.click();
  }
  await expect(block.locator(".ev:visible")).toHaveCount(row.cases.length);
  await expect(block.locator(".ev .word")).toHaveCount(row.cases.filter((c) => c.result !== "passed").length);
}

const aside = (page: Page): Locator => page.getByRole("complementary", { name: "Evidence" });

test("the evidence page shows each criterion with its evidence as ReqSeq lays them out, and opens one beside it", async ({
  page,
  open,
  ui,
}) => {
  const { ref } = await withRecords(ui.run);
  test.skip(ref === "", "The workspace has no evidence records.");
  const { display, records } = await ui.run("evidence.list", { ref });
  await open(`/evidence/${ref}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Evidence");
  await expect(page.getByRole("navigation", { name: "Pages of this element" })).toBeVisible();
  await expect(page.locator(".ecrit:not(.older)")).toHaveCount(display.rows.length);
  for (const row of display.rows) {
    await checkRow(blockOf(page, row), row);
  }
  const row = display.rows.find((r) => r.cases.length > 0);
  const [first] = row?.cases ?? [];
  if (row === undefined || first === undefined) {
    throw new Error("No row has a test case");
  }
  const line = blockOf(page, row).locator(".ev").first();
  await line.click();
  await expect(line).toHaveAttribute("aria-expanded", "true");
  const shown = first.records.map((at) => records[at]);
  // A commit shows by its short form, the full one on hover; the data keeps the full one.
  await expect(aside(page)).not.toContainText(/\b[0-9a-f]{40}\b/);
  const item = shown[0]?.item ?? "";
  await expect(aside(page).locator("dl")).toContainText(
    item.replace(/\b[0-9a-f]{40}\b/, (x) => x.slice(0, 7)),
  );
  if (/\b[0-9a-f]{40}\b/.test(item)) {
    await expect(aside(page).locator("dl").getByTitle(item)).toBeVisible();
  }
  // Every record of the test case stands in one of the tabs.
  const executions = new Set(shown.map((r) => [r?.item, r?.date, r?.result, r?.version].join("\n")));
  await expect(aside(page).locator(".etabs button")).toHaveCount(executions.size);
  await expect(aside(page).locator("dl")).toContainText(shown[0]?.version ?? "no version");
  await expect(aside(page).locator("dl")).toContainText(shown[0]?.file ?? "no file");
  // A second click closes it.
  await line.click();
  await expect(aside(page)).toHaveCount(0);
  await expect(line).toHaveAttribute("aria-expanded", "false");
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

test("a criterion without evidence offers the form in its place with only its box ticked, and Cancel closes it", async ({
  page,
  open,
  ui,
}) => {
  const { ref } = await threeCriteria(ui.run);
  await open(`/evidence/${ref}`);
  const block = page.locator('.ecrit[data-criterion="2"]');
  const opener = block.getByRole("button", { name: /^Record a (?:new )?check for criterion 2$/ });
  await opener.click();
  const form = block.getByRole("form", { name: "Record a check" });
  await expect(form).toBeVisible();
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(
    form.getByRole("group", { name: "Criteria it covers" }).getByRole("checkbox").nth(1),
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
  // A change of the workspace draws the page again, and the form stays in its place.
  await ui.run("evidence.record", {
    ref,
    kind: "verification",
    method: "test",
    item: "build 1",
    result: "passed",
    criteria: [1],
    testCase: "red in heat",
  });
  await expect(page.locator(".ev", { hasText: "red in heat" })).toBeVisible();
  await expect(form).toBeVisible();
  await cancel.click();
  await expect(form).toHaveCount(0);
  await expect(opener).toBeFocused();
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
    const rows = page.locator(".ecrit");
    await expect(rows).toHaveCount(criteria.length);
    await expect(page.locator(".evi > div > .prose")).toHaveText(
      "Not verified yet: there is no evidence for any criterion.",
    );
    for (const [at, { text, key }] of criteria.entries()) {
      const row = rows.nth(at);
      await expect(row).toContainText(text);
      await expect(row.locator(".st")).toHaveText("No evidence yet");
      await expect(row.locator(".prove code")).toHaveText(`[${ref}/AK-${key ?? ""}]`);
      await expect(
        row.getByRole("button", { name: `Copy reference of criterion ${String(at + 1)}` }),
      ).toBeVisible();
    }
    // What the reference is for stands there once.
    await expect(page.getByText("Put this reference into the name of an automated test")).toHaveCount(1);
    await expect(page.getByRole("form", { name: "Record a check" })).toHaveCount(0);
    // The steps for an automated test are folded and name the evidence folder.
    const [evidence] = (await run("workspace.status")).evidence;
    await page.getByText("How an automated test becomes evidence").click();
    await expect(page.locator(".guide li").nth(1)).toContainText(evidence?.folder ?? "under evidence");

    // Criterion 2 holds only in Coast, so its check is recorded for Coast.
    const coast = rows.nth(1);
    await expect(coast).toContainText("Applies only in Coast.");
    await coast.getByRole("button", { name: "Record a check for criterion 2" }).click();
    await expect(page.getByLabel("Holds for").locator("option:checked")).toHaveText("Coast");

    // The only criterion of this one does not hold in Coast: there a check of the whole requirement counts.
    await openPage(page, server.url, "/evidence/SR-0000d3");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("The whole requirement");
    await expect(rows.nth(1)).toContainText("Applies only in Coast.");
  } finally {
    await done();
  }
});

test("a requirement that its children verify is not called unverified", async ({ page }) => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-034/indirect" });
  const server = await startUi(workspace.root);
  try {
    await openPage(page, server.url, "/evidence/SR-00b100");
    await expect(page.locator(".ehead")).toContainText("Verified through children");
    await expect(page.locator(".evi > div > .prose")).toHaveText(
      "Verified through its children, without evidence of its own.",
    );
    await expect(page.locator("#main")).not.toContainText("Not verified");
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("a requirement that its children verify in one view says what the other views show", async ({
  page,
}) => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-261/views" });
  const run = runOn(workspace.root);
  const server = await startUi(workspace.root);
  try {
    const create = async (title: string, parent?: string): Promise<string> => {
      const { element } = await run("element.create", {
        type: "system-requirement",
        title,
        text: `${title}.`,
        ...(parent === undefined ? {} : { relations: { "derives-from": parent } }),
      });
      return element.id;
    };
    const parent = await create("Show the weather");
    const child = await create("Show the rain", parent);
    const check = (ref: string, day: string, result: "passed" | "failed", variant?: string) =>
      run("evidence.record", {
        ref,
        kind: "verification",
        method: "inspection",
        result,
        item: "sample 1",
        date: `2026-12-${day}T10:00:00Z`,
        ...(variant === undefined ? {} : { variant }),
      });
    await check(child, "01", "passed");
    const [coast, mountain] = ["a1", "b2"].map((end) => `26126126-0000-4000-8000-0000000000${end}`);
    await check(parent, "01", "passed", coast);
    await check(parent, "02", "failed", mountain);
    await openPage(page, server.url, `/evidence/${parent}`);
    const sentence = page.locator(".evi > div > .prose");
    await expect(sentence).toHaveText(
      "Verified through its children in Core, but not in every view: the requirement fails.",
    );
    await expect(page.locator(".ecrits .gname").first()).toHaveText("Not verified in every view");
    await check(parent, "03", "passed", mountain);
    await expect(sentence).toHaveText("Verified in every view, in Core through its children.");
    await expect(page.locator(".ecrits .gname").first()).toHaveText(
      "Without evidence of its own in some views",
    );
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("where the records name several items, the line above the criteria names the one checked last", async ({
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
    await expect(page.locator(".shared")).toHaveText(/^Last checked 11 Dec 2026, .* with build 2\.$/);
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
  await expect(page.locator(".ecrit:not(.older)")).toHaveCount(3);
  await expect(page.locator(".unread")).toBeHidden();
  const { criterionReferences } = await ui.run("element.get", { ref });
  const reference = `[${element.shortId}/AK-${criterionReferences?.criteria[1]?.key ?? ""}]`;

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
  const { records } = await ui.run("evidence.list", { ref });
  expect(records.find((r) => r.item === "build 42")?.testCase).toBe(`${reference} sounds`);
  // The row says what the test covers, so its name shows without the reference.
  await expect(page.locator('.ecrit[data-criterion="2"] .ev .en').filter({ hasText: "sounds" })).toHaveText(
    "Test: sounds",
  );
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
  for (const more of await page.getByRole("button", { name: /^Show \d+ more (?:tests|checks)$/ }).all()) {
    await more.click();
  }
  await expect(page.locator(".ev", { hasText: "review with the team" }).first()).toBeVisible();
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

test("with variants, each criterion names the views it stands differently in, and each execution of a test is a tab", async ({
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
    await expect(page.locator(".ecrit:not(.older)")).toHaveCount(4);
    // The test case failed for Mountain, where only criterion 1 holds of the two it covers.
    await expect(page.locator(".evi > div > .prose")).toContainText("one criterion fails");
    const row = (n: number): Locator => page.locator(`.ecrit[data-criterion="${String(n)}"]`);
    await expect(row(1)).toContainText("Failed in Mountain.");
    await expect(row(1).locator(".ev .word")).toHaveText("Failed");
    await expect(row(2)).toContainText("Applies only in Coast.");

    const form = page.getByRole("form", { name: "Record a check" });
    await page.locator(".rec-open").click();
    await form.getByRole("radio", { name: /^Validation/ }).check();
    await expect(form.getByRole("group", { name: "Criteria it covers" })).toBeHidden();
    // After Cancel the next check starts from an empty form.
    await form.getByRole("button", { name: "Cancel" }).click();
    await page.locator(".rec-open").click();
    await expect(form.getByRole("radio", { name: /^Verification/ })).toBeChecked();
    await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await expect(form.getByLabel("Holds for").locator("option:checked")).toHaveText("Core");
    await form.getByRole("button", { name: "Cancel" }).click();

    // Each execution is a tab: the one that failed first.
    await row(1).locator(".ev").click();
    const tabs = aside(page).locator(".etabs button");
    await expect(tabs).toHaveText(["build 2", "build 1"]);
    await expect(aside(page).locator(".kick .st")).toHaveText("Failed");
    await expect(aside(page).locator("dl")).toContainText("Mountain");
    await tabs.nth(1).click();
    await expect(aside(page).locator(".kick .st")).toHaveText("Passed");
    await expect(aside(page).locator("dl")).toContainText("reports/long-");

    // On a phone it takes the place of the page, without scrolling to the side.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(aside(page)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true);
    await aside(page).getByRole("button", { name: "Close" }).click();
    await expect(row(1).locator(".ev")).toBeFocused();
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("the evidence beside the page walks through all of it, keeps to the page and closes on Escape", async ({
  page,
}) => {
  const { run, server, done } = await withoutEvidence();
  try {
    const ref = "SR-0000d1";
    const record = (
      testCase: string,
      criterion: string,
      item: string,
      date: string,
      result: "passed" | "failed",
    ) =>
      run("evidence.record", {
        ref,
        kind: "verification",
        method: "test",
        result,
        item,
        criteria: [criterion],
        testCase,
        date: `2026-12-${date}T10:00:00Z`,
      });
    for (const n of [1, 2, 3, 4, 5]) {
      await record(`case ${String(n)}`, "kone", "build 2 (linux)", "11", "passed");
    }
    await record("case 1", "kone", "build 1", "07", "failed");
    await record("gone", "kone", "build 1", "07", "passed");
    await openPage(
      page,
      server.url,
      `/evidence/${ref}?from=${encodeURIComponent("/l/type/system-requirement")}`,
    );
    const lines = page.locator('.ecrit[data-criterion="1"] .ev');
    await expect(page.locator(".lv")).toBeVisible();
    await expect(lines.filter({ visible: true })).toHaveCount(3);

    // It takes the place of the list, and its head is one line with the head of the page, also when that has scrolled.
    await lines.first().click();
    await expect(page.locator(".lv")).toBeHidden();
    const bottoms = () =>
      page
        .locator(".ehead")
        .evaluateAll((all) => all.map((x) => Math.round(x.getBoundingClientRect().bottom)));
    const flush = async (): Promise<void> => {
      await expect.poll(async () => new Set(await bottoms()).size).toBe(1);
      expect(await bottoms()).toHaveLength(2);
    };
    await flush();
    await page.evaluate(() => {
      window.scrollTo(0, 400);
    });
    await flush();

    // What the same test said before stands with it, and opens there with all that is known of it.
    const earlier = aside(page).getByRole("button", { name: "Failed on 7 Dec 2026 with build 1" });
    const { records } = await run("evidence.list", { ref });
    const failed = records.find((r) => r.testCase === "case 1" && r.result === "failed");
    const passed = records.find((r) => r.testCase === "case 1" && r.result === "passed");
    await expect(aside(page).locator("dl")).toContainText(passed?.file ?? "no file");
    await earlier.click();
    await expect(earlier).toBeFocused();
    await expect(aside(page).locator(".kick")).toContainText("Failed");
    await expect(aside(page).locator("dl")).toContainText(failed?.file ?? "no file");
    await expect(aside(page).locator("dl")).toContainText(failed?.version ?? "no version");
    await aside(page).getByRole("button", { name: "Show the latest one" }).click();
    await expect(aside(page).locator("dl")).toContainText(passed?.file ?? "no file");
    // A test that is gone is an earlier check of its own.
    await expect(page.locator(".older .ev")).toHaveText(/Test: gone/);

    // Next goes on to the lines that are folded, which then show.
    const next = aside(page).getByRole("button", { name: "Next evidence" });
    const position = aside(page).locator(".pos");
    await expect(position).toHaveText("1 of 5");
    await expect(aside(page).getByRole("button", { name: "Previous evidence" })).toBeDisabled();
    for (const at of [2, 3, 4]) {
      await next.click();
      await expect(position).toHaveText(`${String(at)} of 5`);
      await expect(next).toBeFocused();
    }
    await expect(lines.nth(3)).toBeVisible();
    await expect(lines.nth(3)).toHaveAttribute("aria-expanded", "true");
    await next.click();
    await expect(aside(page).getByRole("button", { name: "Previous evidence" })).toBeFocused();

    // A change of the workspace leaves it open, and the page where the person had scrolled it, also where the evidence
    // covers the page.
    const scrolled = () => page.evaluate(() => Math.round(window.scrollY));
    await page.setViewportSize({ width: 1440, height: 400 });
    await page.evaluate(() => {
      window.scrollTo(0, 10);
    });
    await record("case 6", "kone", "build 2 (linux)", "11", "passed");
    await expect(position).toHaveText("5 of 6");
    await expect(aside(page).locator(".prose")).toHaveText("case 5");
    expect(await scrolled()).toBe(10);
    // At its end too, where the page is longer beside the evidence than alone.
    await page.setViewportSize({ width: 1100, height: 400 });
    await page.addStyleTag({ content: ".epanel:has(+ .side) .evi { padding-bottom: 600px }" });
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const end = await scrolled();
    await record("case 7", "kone", "build 2 (linux)", "11", "passed");
    await expect(position).toHaveText("5 of 7");
    expect(await scrolled()).toBe(end);
    await page.setViewportSize({ width: 390, height: 400 });
    await page.evaluate(() => {
      window.scrollTo(0, 30);
    });
    await record("case 8", "kone", "build 2 (linux)", "11", "passed");
    await expect(position).toHaveText("5 of 8");
    expect(await scrolled()).toBe(30);
    await page.setViewportSize({ width: 1440, height: 900 });

    // It goes with the page it stands beside, and with Escape.
    await page.keyboard.press("Escape");
    await expect(aside(page)).toHaveCount(0);
    await expect(lines.nth(4)).toBeFocused();
    await expect(page.locator(".lv")).toBeVisible();
    await lines.nth(4).press("Enter");
    await expect(aside(page).getByRole("heading", { name: "Test" })).toBeFocused();
    await page
      .getByRole("navigation", { name: "Pages of this element" })
      .getByRole("link", { name: "Impact" })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Impact");
    await expect(aside(page)).toHaveCount(0);
    // Coming back shows the page, not what stood open before.
    await page
      .getByRole("navigation", { name: "Pages of this element" })
      .getByRole("link", { name: /^Evidence/ })
      .click();
    await expect(lines.first()).toBeVisible();
    await expect(aside(page)).toHaveCount(0);
  } finally {
    await done();
  }
});

test("a check without a name keeps its place while others arrive, and says its own date, method and document", async ({
  page,
}) => {
  const { run, server, done } = await withoutEvidence();
  try {
    const ref = "SR-0000d1";
    const mountain = "26126126-0000-4000-8000-0000000000b2";
    const check = (day: string, more: object) =>
      run("evidence.record", {
        ref,
        kind: "verification",
        method: "inspection",
        result: "passed",
        item: "sample 1",
        criteria: ["kone"],
        date: `2026-12-${day}T10:00:00Z`,
        ...more,
      });
    await check("01", { evidence: "https://example.org/report" });
    await check("02", { testCase: "wind", result: "failed" });
    await check("11", { testCase: "wind", method: "demonstration", variant: mountain });
    await run("evidence.record", {
      ref,
      kind: "validation",
      result: "passed",
      testCase: "wind",
      date: "2026-12-12T10:00:00Z",
    });
    await openPage(page, server.url, `/evidence/${ref}`);
    const row = page.locator('.ecrit[data-criterion="1"]');

    // Each execution says its own method and date, and a validation of the same name is another thing.
    const wind = row.locator(".ev", { hasText: "wind" });
    await expect(wind).toContainText("Inspection: wind");
    await expect(wind).toContainText("2 Dec 2026");
    await wind.click();
    await expect(aside(page).getByRole("heading", { name: "Inspection" })).toBeVisible();
    await expect(aside(page).locator(".kick")).toContainText("2 Dec 2026");
    await aside(page).locator(".etabs button").nth(1).click();
    await expect(aside(page).getByRole("heading", { name: "Demonstration" })).toBeVisible();
    await expect(aside(page).locator(".kick")).toContainText("11 Dec 2026");
    await expect(aside(page).locator("dl")).not.toContainText("Earlier results");

    // The record without a name stays open when a newer one arrives.
    await page.locator(".older .ev", { hasText: "Inspection" }).click();
    const facts = aside(page).locator("dl");
    await expect(facts).toContainText("https://example.org/report");
    await expect(aside(page).getByRole("button", { name: /^Copy address/ })).toBeVisible();
    await check("20", {});
    await expect(row.locator(".ev", { hasText: "20 Dec 2026" })).toBeVisible();
    await expect(facts).toContainText("https://example.org/report");

    // Escape in a field is for the field.
    await page.locator(".rec-open").click();
    const item = page.getByRole("form", { name: "Record a check" }).getByLabel("Item under test");
    await item.press("Escape");
    await expect(item).toBeFocused();
    await expect(aside(page)).toBeVisible();
  } finally {
    await done();
  }
});

test("evidence in an older notation of the current version counts, and a changed need asks for a new validation", async ({
  page,
}) => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-030/record" });
  const run = runOn(workspace.root);
  const server = await startUi(workspace.root);
  try {
    const ref = "SR-00c001";
    await openPage(page, server.url, `/evidence/${ref}`);
    const line = page.locator(".ecrits .ev").first();
    await expect(line).toContainText("Passed");
    await expect(line).not.toContainText("outdated");
    await line.click();
    await expect(aside(page).locator("dl")).toContainText("This version");
    await expect(aside(page).locator("dl")).toContainText("n1:c3ac9c276d7c3cce");

    await run("evidence.record", { ref, kind: "validation", result: "passed" });
    const { fileSha256 } = await run("element.get", { ref });
    await run("element.update", { ref, expectedFileSha256: fileSha256, text: "The system shows the gusts." });
    const validation = page
      .locator(".ecrits", { has: page.locator(".sect", { hasText: "Validation" }) })
      .locator(".ecrit");
    await expect(validation).toContainText("Evidence outdated");
    await expect(validation.locator(".ev")).toContainText("outdated");
    await validation.getByRole("button", { name: "Record a new check" }).click();
    const form = validation.getByRole("form", { name: "Record a check" });
    await expect(form.getByRole("radio", { name: /^Validation/ })).toBeChecked();
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});
