// What the bar of the written page says before saving, and "Show changes": the effect comes from the dry run of
// `element.update`, the difference word by word from core. These tests write, so they run on a workspace of their own.
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import type { Ui } from "./fixtures.js";
import { expect, test as base } from "./fixtures.js";
import { createWorkspace, runOn, startUi } from "./start-ui.js";

interface Made {
  readonly id: string;
  readonly route: string;
  readonly criteria: string;
  /** The name of the status it has, and an element whose text points to it. */
  readonly status: string;
  readonly other: string;
}

const TEXT = "It shows the speed.\n";
const CRITERIA = ["The one is so.", "The two is so.", "The three is so."];

const test = base.extend<object, { ui: Ui; pool: Made[] }>({
  pool: [[], { scope: "worker" }],
  ui: [
    async ({ kind, pool }, use) => {
      const workspace = await createWorkspace(kind);
      const run = runOn(workspace.root);
      const mm = await run("metamodel.get", {});
      const criteria = mm.properties.find((p) => p.meaning === "acceptance-criteria")?.key ?? "";
      const type = mm.types.find(
        (t) => t.meaning === "requirement" && !t.abstract && t.properties.includes(criteria),
      );
      const status = mm.statuses.find(
        (s) => type?.statuses.includes(s.key) === true && s.initial !== true && s.invalid !== true,
      );
      for (let i = 0; i < 8; i++) {
        const { element } = await run("element.create", {
          type: type?.key ?? "",
          title: `Judged before saving ${String(i)}`,
          text: TEXT,
          properties: { [criteria]: CRITERIA },
        });
        const { element: other } = await run("element.create", {
          type: type?.key ?? "",
          title: `Points to it ${String(i)}`,
          text: `See [it](reqseq:${element.id}).`,
        });
        await run("element.setStatus", { refs: [element.id], status: status?.key ?? "" });
        await run("evidence.record", {
          ref: element.id,
          kind: "verification",
          method: "test",
          result: "passed",
          item: "build 1",
          evidence: "reports/run",
        });
        pool.push({
          id: element.id,
          route: `/e/${element.identifier ?? element.shortId}`,
          criteria,
          status: status?.name ?? "",
          other: other.identifier ?? `“${other.title}”`,
        });
      }
      const server = await startUi(workspace.root);
      await use({ server, root: workspace.root, run });
      await server.close();
      await workspace.cleanup();
    },
    { scope: "worker" },
  ],
});

const take = (pool: Made[]): Made => {
  const made = pool.pop();
  if (made === undefined) {
    throw new Error("The pool is empty");
  }
  return made;
};
const field = (page: Page, name: string): Locator => page.getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });
const bar = (page: Page): Locator => page.locator(".wr-bar [role=status]");
const effectOf = ({ other, status }: Made): string =>
  `New version: evidence becomes outdated, ${other} affected. ${status} stays, marked as changed.`;

/** Opens the page of `made` and types at the end of its second criterion. */
async function write(page: Page, open: (route: string) => Promise<void>, { route }: Made): Promise<void> {
  await open(route);
  await button(page, "Edit").click();
  await expect(field(page, "Text")).toBeFocused();
  await field(page, "Criterion 2").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Always.");
}

type Update = Partial<CommandTypes["element.update"]["input"]>;
/** The dry runs the page asks for from now on. */
function dryRuns(page: Page): Update[] {
  const asked: Update[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/element.update")) {
      const input = request.postDataJSON() as Update;
      if (input.dryRun === true) {
        asked.push(input);
      }
    }
  });
  return asked;
}

test("the bar says what saving does before it is saved, and nothing is written", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  const before = await ui.run("element.get", { ref: made.id });
  const asked = dryRuns(page);
  await write(page, open, made);
  await expect(bar(page)).toHaveText(effectOf(made));
  // A word typed in one go is one question.
  expect(asked.length).toBeLessThanOrEqual(2);
  expect(asked.at(-1)).toMatchObject({ setItems: { [made.criteria]: { 2: "The two is so. Always." } } });
  // A title does not count to the version.
  await button(page, "Discard").click();
  await expect(bar(page)).toHaveText("Discarded. Undo brings it back.");
  await field(page, "Title").click();
  await page.keyboard.type("X");
  await expect(bar(page)).toHaveText("Evidence, status and other elements stay as they are.");
  expect((await ui.run("element.get", { ref: made.id })).fileSha256).toBe(before.fileSha256);
});

test("typing does not wait, an answer to an older text is dropped, and an error is said in words", async ({
  page,
  open,
  pool,
}) => {
  const made = take(pool);
  let release = (): void => undefined;
  const isHeld = new Promise<void>((resolve) => {
    release = resolve;
  });
  let count = 0;
  await page.route(/element\.update$/, async (route) => {
    count += 1;
    if (count === 1) {
      await isHeld;
      await route.continue();
    } else if (count === 2) {
      await route.fulfill({ status: 400, json: { code: "input.invalid", message: "Two is not allowed" } });
    } else {
      await route.continue();
    }
  });
  await write(page, open, made);
  await expect.poll(() => count).toBe(1);
  await page.keyboard.type(" And on.");
  await expect(field(page, "Criterion 2")).toHaveText("The two is so. Always. And on.");
  await page.waitForTimeout(800);
  // One question at a time, and no word on the effect until one is answered.
  expect(count).toBe(1);
  await expect(bar(page)).toHaveText("");
  release();
  await expect(bar(page)).toHaveText("ReqSeq cannot say what saving does. Two is not allowed.");
  expect(count).toBe(2);
  await page.keyboard.type(" X");
  await expect(bar(page)).toHaveText(effectOf(made));
});

test("Show changes marks the difference word by word in place, and Escape goes back to the text", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await write(page, open, made);
  await page.keyboard.press("Enter");
  await page.keyboard.type("A new one.");
  await button(page, "More for criterion 4").click();
  await button(page, "Remove").click();
  await field(page, "Criterion 1").click();
  await page.keyboard.press("Alt+ArrowDown");
  await field(page, "Text").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Now.");
  await expect(bar(page)).toContainText("goes away when you save.");
  await expect(bar(page)).toContainText("evidence becomes outdated");
  await button(page, "Show 5 changes").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Back to editing")).toBeFocused();
  await expect(page.locator("#live")).toHaveText(
    "The changes are marked on the page. Escape goes back to editing.",
  );
  await expect(page.locator(".card").getByRole("textbox")).toHaveCount(0);
  const rows = page.locator(".crit");
  await expect(rows.locator(".ct")).toHaveText([
    "The two is so. Always.",
    "The one is so.",
    "A new one.",
    "The three is so.",
  ]);
  await expect(rows.nth(0).locator("ins")).toHaveText("Always.");
  await expect(rows.nth(0)).toContainText("Moved, was 2");
  await expect(rows.nth(2).locator("ins")).toHaveText("A new one.");
  await expect(rows.nth(2)).toContainText("New");
  await expect(rows.nth(3).locator("del")).toHaveText("The three is so.");
  await expect(page.locator(".prose ins")).toHaveText("Now.");
  // What is marked on the page is not said again in the bar; the effect stands there in full.
  await expect(bar(page)).toHaveText(effectOf(made));
  const { element } = await ui.run("element.get", { ref: made.id });
  const after = page.locator(".wr-effect");
  await expect(after).toContainText(made.other);
  await expect(after).toContainText(`${made.status} stays.`);
  await expect(after).toContainText("n2:");
  await expect(after).not.toContainText(element.version ?? "none");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(field(page, "Text")).toBeFocused();
  await expect(after).toHaveCount(0);
  await page.keyboard.type("!");
  await expect(field(page, "Text")).toHaveText("It shows the speed. Now.!");
  await button(page, "Show 5 changes").click();
  await button(page, "Save").click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(page.locator(".crit .ct")).toHaveText([
    "The two is so. Always.",
    "The one is so.",
    "A new one.",
  ]);
});

test("undo while the changes are shown changes what is shown, and ends with the last change", async ({
  page,
  open,
  pool,
}) => {
  await write(page, open, take(pool));
  await field(page, "Text").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Now.");
  await button(page, "Show 2 changes").click();
  await expect(page.locator(".wr-diff")).toHaveCount(2);
  await button(page, "Undo").click();
  await expect(page.locator(".wr-diff")).toHaveCount(1);
  await button(page, "Undo").click();
  await expect(field(page, "Criterion 2")).toHaveText("The two is so.");
  await expect(bar(page)).toHaveText("Nothing changed yet.");
});

test("a file that changed outside is compared with what the person wrote", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await write(page, open, made);
  await button(page, "Show 1 change").click();
  const { fileSha256 } = await ui.run("element.get", { ref: made.id });
  await ui.run("element.update", {
    ref: made.id,
    expectedFileSha256: fileSha256,
    setItems: { [made.criteria]: { 2: "The two is here.", 3: "The three is here." } },
  });
  await expect(bar(page)).toContainText(
    "The file changed outside. What you wrote is compared with its new state.",
    { timeout: 20_000 },
  );
  const second = page.locator(".crit").nth(1);
  await expect(second.locator("del")).toHaveText("here.");
  await expect(second.locator("ins")).toHaveText("so. Always.");
  await expect(page.locator(".wr-diff")).toHaveCount(1);
  await expect(page.locator(".crit").nth(2)).toHaveText(/The three is here\./);
  // The evidence is outdated already: only what saving adds is said.
  await expect(bar(page)).toContainText(`New version: ${made.other} affected.`);
  await expect(bar(page)).not.toContainText("evidence");
  await button(page, "Back to editing").click();
  await expect(field(page, "Criterion 2")).toBeFocused();
  await expect(field(page, "Criterion 2")).toHaveText("The two is so. Always.");
});

test("a narrow window has the bar and the changes in reach", async ({ page, open, pool }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await write(page, open, take(pool));
  await button(page, "Show 1 change").click();
  await expect(page.locator(".wr-diff ins")).toBeInViewport();
  await expect(button(page, "Back to editing")).toBeInViewport();
  await expect(button(page, "Save")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
