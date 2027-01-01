// What the bar of the written page says before saving, and "Show changes": the effect comes from the dry run of
// `element.update`, the difference word by word from core. These tests write, so they run on a workspace of their own.
import fs from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import { Workspace, invoke } from "@reqseq/core";
import type { Ui } from "./fixtures.js";
import { expect, test as base } from "./fixtures.js";
import type { Run } from "./start-ui.js";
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
/** A one-pixel PNG. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const CRITERIA = ["The one is so.", "The two is so.", "The three is so."];

const test = base.extend<object, { ui: Ui; pool: Made[] }>({
  pool: [[], { scope: "worker" }],
  ui: [
    async ({ kind, pool }, use) => {
      const workspace = await createWorkspace(kind);
      // One workspace for all of them: each opened anew would read the whole specification again.
      const opened = new Workspace(workspace.root);
      const run: Run = async (command, input = {}) =>
        (await invoke(command, input, { workspace: opened })) as never;
      const mm = await run("metamodel.get", {});
      const criteria = mm.properties.find((p) => p.meaning === "acceptance-criteria")?.key ?? "";
      const type = mm.types.find(
        (t) => t.meaning === "requirement" && !t.abstract && t.properties.includes(criteria),
      );
      const status = mm.statuses.find(
        (s) => type?.statuses.includes(s.key) === true && s.initial !== true && s.invalid !== true,
      );
      for (let i = 0; i < 16; i++) {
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
      await opened.close();
      const server = await startUi(workspace.root);
      await use({ server, root: workspace.root, run: runOn(workspace.root) });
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
  await page.keyboard.insertText(" Always.");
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
  // A stall while typing splits the word into two questions, and the bar says the same after the first.
  await expect
    .poll(() => asked.at(-1))
    .toMatchObject({ setItems: { [made.criteria]: { 2: "The two is so. Always." } } });
  // A word typed in one go is one question.
  expect(asked.length).toBeLessThanOrEqual(2);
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

for (const pointer of ["mouse", "finger"]) {
  test(`the bar stays as it is while a ${pointer} presses one of its buttons, so the click is not lost`, async ({
    page,
    open,
    pool,
  }) => {
    const made = take(pool);
    let release = (): void => undefined;
    const isHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/element\.update$/, async (route) => {
      await isHeld;
      await route.continue();
    });
    // So narrow that the words need lines of their own and move the button.
    await page.setViewportSize({ width: 520, height: 700 });
    await write(page, open, made);
    const show = button(page, "Show 1 change");
    await show.hover();
    const box = await show.boundingBox();
    // Near its lower edge, which the smallest move takes away from under the pointer.
    const at = { x: (box?.x ?? 0) + 20, y: (box?.y ?? 0) + (box?.height ?? 0) - 2 };
    const client = await page.context().newCDPSession(page);
    await client.send("Emulation.setTouchEmulationEnabled", { enabled: pointer === "finger" });
    const press = async (): Promise<void> => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
    };
    await (pointer === "mouse"
      ? press()
      : client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }));
    const answer = page.waitForResponse(/element\.update$/);
    release();
    await (await answer).finished();
    await page.waitForTimeout(200);
    await expect(bar(page)).toHaveText("");
    await (pointer === "mouse"
      ? page.mouse.up()
      : client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }));
    await expect(page.getByRole("heading", { name: "After saving" })).toBeVisible();
    await expect(bar(page)).toHaveText(effectOf(made));
  });
}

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
  await page.keyboard.insertText(" Now.");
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

/** Changes the element of `made` outside the page. */
async function outside({ run }: Ui, { id }: Made, change: Update): Promise<void> {
  const { fileSha256 } = await run("element.get", { ref: id });
  await run("element.update", { ref: id, expectedFileSha256: fileSha256, ...change });
}

test("the fields stay when the same change is saved outside while the changes are shown", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await write(page, open, made);
  await button(page, "Show 1 change").click();
  await outside(ui, made, { setItems: { [made.criteria]: { 2: "The two is so. Always." } } });
  await expect(bar(page)).toHaveText("Nothing changed yet.", { timeout: 20_000 });
  await expect(field(page, "Title")).toBeVisible();
  await expect(field(page, "Text")).toHaveText("It shows the speed.");
  await expect(field(page, "Criterion 2")).toHaveText("The two is so. Always.");
  await button(page, "Done").click();
  await expect(page.locator(".crit .ct")).toHaveCount(3);
});

test("a change from outside leaves the focus on the button of the bar", async ({ page, open, ui, pool }) => {
  const made = take(pool);
  await write(page, open, made);
  await button(page, "Show 1 change").click();
  await outside(ui, made, { title: "Changed outside" });
  await expect(bar(page)).toContainText("The file changed outside.", { timeout: 20_000 });
  await expect(button(page, "Back to editing")).toBeFocused();
});

test("what saving does follows the rest of the workspace, and an error goes away by itself", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await write(page, open, made);
  await expect(bar(page)).toHaveText(effectOf(made));
  const { element } = await ui.run("element.get", { ref: made.id });
  await ui.run("element.create", {
    type: element.type,
    title: "Points to it later",
    text: `See [it](reqseq:${made.id}).`,
  });
  await expect(bar(page)).toContainText(" and ", { timeout: 20_000 });
  let isDown = true;
  await page.route(/element\.update$/, (route) => (isDown ? route.abort() : route.continue()));
  await page.keyboard.type(" X");
  await expect(bar(page)).toContainText("ReqSeq cannot say what saving does.");
  isDown = false;
  await expect(bar(page)).toContainText("New version:", { timeout: 20_000 });
});

test("evidence that is outdated already is told from evidence that becomes so", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await outside(ui, made, { text: "It shows the wind speed.\n" });
  await ui.run("evidence.record", { ref: made.id, kind: "validation", result: "passed", testCase: "review" });
  await write(page, open, made);
  await expect(bar(page)).toContainText("evidence becomes outdated");
});

test("an unchanged criterion keeps its image beside a changed one", async ({ page, open, ui, pool }) => {
  const made = take(pool);
  const { element } = await ui.run("element.get", { ref: made.id });
  const folder = path.join(ui.root, element.file.replace(/\.md$/, ""));
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, "dot.png"), Buffer.from(PNG, "base64"));
  const image = `![dot](${path.basename(folder)}/dot.png)`;
  await outside(ui, made, { setItems: { [made.criteria]: { 1: `The one ${image} is so.` } } });
  await write(page, open, made);
  const width = (): Promise<number | undefined> =>
    page.evaluate(() => document.querySelector<HTMLImageElement>(".crit .ct img")?.naturalWidth);
  await button(page, "Show 1 change").click();
  await expect.poll(width).toBe(1);
  await page.waitForTimeout(1000);
  await button(page, "Back to editing").click();
  await button(page, "Show 1 change").click();
  await expect.poll(width).toBe(1);
  await page.keyboard.press("Escape");
  await button(page, "Discard").click();
  await button(page, "Done").click();
  await expect.poll(width).toBe(1);
});

/** Presses `key` once for each character of `words`. */
async function pressEach(page: Page, key: string, words: string): Promise<void> {
  for (let left = words.length; left > 0; left--) {
    await page.keyboard.press(key);
  }
}

test("a change of white space alone is said at the field, and marked words stand apart", async ({
  page,
  open,
  pool,
}) => {
  await write(page, open, take(pool));
  await field(page, "Text").click();
  await page.keyboard.press("End");
  await pressEach(page, "ArrowLeft", "speed.");
  await page.keyboard.press("Enter");
  await field(page, "Criterion 1").click();
  await page.keyboard.press("End");
  await pressEach(page, "Backspace", " so.");
  await button(page, "Show 3 changes").click();
  await expect(page.locator(".prose .wr-white")).toHaveText("Only line breaks or indentation changed.");
  await expect(page.locator(".crit .ct").first()).toHaveText("The one is so.");
  await expect(page.locator(".wr-white")).toHaveCount(1);
});

test("a copied image and what saving does are both said", async ({ page, open, pool }) => {
  await write(page, open, take(pool));
  await page.evaluate((png) => {
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], "dot.png", { type: "image/png" }));
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    document.activeElement?.dispatchEvent(event);
  }, PNG);
  await expect(bar(page)).toHaveText(/^The image is copied into the workspace: \S+ New version: evidence/);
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
