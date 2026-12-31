// Writing on the reading page of an element: the fields that turn into editors in their place, the criteria with
// their keys, one undo over all, the bar, saving, and a file that changes meanwhile. These tests write, so they run on
// a workspace of their own, each on a requirement of its own.
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import type { Ui } from "./fixtures.js";
import { drawn, expect, test as base } from "./fixtures.js";
import type { Run } from "./start-ui.js";
import { createWorkspace, runOn, startUi } from "./start-ui.js";

type Got = CommandTypes["element.get"]["output"];

/** A requirement a test writes on, and the property of its acceptance criteria. */
interface Made {
  readonly id: string;
  readonly route: string;
  readonly criteria: string;
}

const TEXT = "The first paragraph.\n\nThe *second* one.\n";
const CRITERIA = ["The one is so.", "The two is so.", "The three is so."];

/** A one-pixel PNG. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const test = base.extend<object, { ui: Ui; pool: Made[] }>({
  pool: [[], { scope: "worker" }],
  ui: [
    async ({ kind, pool }, use) => {
      const workspace = await createWorkspace(kind);
      const run = runOn(workspace.root);
      const { type, criteria } = await requirementType(run);
      // Before the server starts, so that it knows them all.
      for (let i = 0; i < 24; i++) {
        const { element } = await run("element.create", {
          type,
          title: `Written on the page ${String(i)}`,
          text: TEXT,
          properties: { [criteria]: CRITERIA },
        });
        pool.push({ id: element.id, route: `/e/${element.identifier ?? element.shortId}`, criteria });
      }
      const server = await startUi(workspace.root);
      await use({ server, root: workspace.root, run });
      await server.close();
      await workspace.cleanup();
    },
    { scope: "worker" },
  ],
});

/** A type with the meaning requirement, and the property of its acceptance criteria. */
async function requirementType(run: Run): Promise<{ type: string; criteria: string }> {
  const mm = await run("metamodel.get", {});
  const criteria = mm.properties.find((p) => p.meaning === "acceptance-criteria")?.key;
  const type = mm.types.find(
    (t) => t.meaning === "requirement" && !t.abstract && t.properties.includes(criteria ?? ""),
  )?.key;
  if (type === undefined || criteria === undefined) {
    throw new Error("The workspace has no requirement type with acceptance criteria");
  }
  return { type, criteria };
}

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
/** Presses a key once the editor has heard of what the browser did before, which takes it two frames. */
const press = async (page: Page, key: string): Promise<void> => {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
  await page.keyboard.press(key.replace("Mod", process.platform === "darwin" ? "Meta" : "Control"));
};
const get = ({ run }: Ui, { id }: Made): Promise<Got> => run("element.get", { ref: id });
const criteriaOf = ({ element }: Got, { criteria }: Made): { key?: string; text: string }[] =>
  element.properties[criteria] as { key?: string; text: string }[];
const keysOf = (got: Got, made: Made): (string | undefined)[] => criteriaOf(got, made).map(({ key }) => key);
const textsOf = (got: Got, made: Made): string[] => criteriaOf(got, made).map(({ text }) => text.trim());

/** Opens the page of `made` and begins to write. */
async function begin(page: Page, open: (route: string) => Promise<void>, made: Made): Promise<void> {
  await open(made.route);
  await button(page, "Edit").click();
  await expect(field(page, "Text")).toBeFocused();
}

async function save(page: Page): Promise<void> {
  await button(page, "Save").click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(button(page, "Edit")).toBeFocused();
}

/** The names of the write commands the page sent since. */
function writes(page: Page): { readonly name: string; readonly input: Record<string, unknown> }[] {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  page.on("request", (request) => {
    const name = /element\.(?:update|addAttachment)/.exec(request.url())?.[0];
    if (name !== undefined && request.method() === "POST") {
      sent.push({ name, input: request.postDataJSON() as Record<string, unknown> });
    }
  });
  return sent;
}

test("the texts turn into fields where they stood, and nothing moves", async ({ page, open, ui, pool }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const made = take(pool);
  await open(made.route);
  const places = (): Promise<string[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll(".ehead h1, .card p, .card .sect, .crit")].map((x) => {
        const { left, top } = x.getBoundingClientRect();
        return `${x.textContent.slice(0, 12)} ${left.toFixed(1)} ${top.toFixed(1)}`;
      }),
    );
  // A font that comes late moves the lines a little.
  await page.evaluate(() => document.fonts.ready);
  const before = await places();
  const sent = writes(page);
  await button(page, "Edit").click();
  await expect(field(page, "Text")).toBeFocused();
  expect(await places()).toEqual(before);
  await expect(field(page, "Title")).toHaveText((await get(ui, made)).element.title);
  await expect(bar(page)).toHaveText("Nothing changed yet.");
  await expect(button(page, "Save")).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  // Without a change nothing is written, and leaving does not ask.
  await press(page, "Mod+s");
  await press(page, "Escape");
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(button(page, "Edit")).toBeFocused();
  expect(await places()).toEqual(before);
  expect(sent).toEqual([]);
});

test("only what was changed is sent, and the page shows it saved", async ({ page, open, ui, pool }) => {
  const made = take(pool);
  const before = await get(ui, made);
  const sent = writes(page);
  await begin(page, open, made);
  await field(page, "Title").click();
  await press(page, "End");
  await page.keyboard.type(", renamed");
  await field(page, "Criterion 2").click();
  await press(page, "End");
  await page.keyboard.type(" Always.");
  await expect(bar(page)).toHaveText("Changed: Title and Criterion 2.");
  await press(page, "Mod+s");
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(page.locator(".ehead h1")).toHaveText(`${before.element.title}, renamed`);
  expect(sent.map(({ input }) => input)).toEqual([
    expect.objectContaining({
      title: `${before.element.title}, renamed`,
      setItems: { [made.criteria]: { 2: "The two is so. Always." } },
    }),
  ]);
  expect(Object.keys(sent[0]?.input ?? {})).not.toContain("text");
  const after = await get(ui, made);
  expect(after.element.text).toBe(before.element.text);
  expect(keysOf(after, made)).toEqual(keysOf(before, made));
});

test("a criterion is split and joined, its key stays with the first part, and undo takes both back", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  const [one, two, three] = keysOf(await get(ui, made), made);
  await begin(page, open, made);
  await field(page, "Criterion 1").click();
  await press(page, "End");
  await page.keyboard.type(" And more.");
  for (let left = "And more.".length; left > 0; left--) {
    await press(page, "ArrowLeft");
  }
  await press(page, "Enter");
  await expect(field(page, "Criterion 1")).toHaveText("The one is so.");
  await expect(field(page, "Criterion 2")).toHaveText("And more.");
  await expect(field(page, "Criterion 2")).toBeFocused();
  await expect(bar(page)).toHaveText("Changed: Criterion 2 (new).");
  await field(page, "Criterion 4").click();
  // For 200 ms after it got the focus ProseMirror takes a way to the start for a fault of the browser.
  await page.waitForTimeout(250);
  await press(page, "Home");
  await press(page, "Backspace");
  await expect(field(page, "Criterion 3")).toHaveText("The two is so. The three is so.");
  // The cursor stands at the seam.
  await page.keyboard.type("And ");
  await expect(field(page, "Criterion 3")).toHaveText("The two is so. And The three is so.");
  await expect(bar(page)).toHaveText(
    `Changed: Criterion 2 (new) and Criterion 3. Criterion 3 of the file (${three ?? ""}) goes away when you save.`,
  );
  await press(page, "Mod+z");
  await press(page, "Mod+z");
  await expect(field(page, "Criterion 4")).toHaveText("The three is so.");
  await press(page, "Shift+Mod+z");
  await expect(field(page, "Criterion 4")).toHaveCount(0);
  await save(page);
  const after = await get(ui, made);
  expect(textsOf(after, made)).toEqual(["The one is so.", "And more.", "The two is so. The three is so."]);
  const keys = keysOf(after, made);
  expect(keys[0]).toBe(one);
  expect(keys[2]).toBe(two);
  expect([one, two, three]).not.toContain(keys[1]);
});

test("a criterion moves with its key by the keyboard, by its menu and by the mouse", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  const [one, two, three] = keysOf(await get(ui, made), made);
  await begin(page, open, made);
  await field(page, "Criterion 1").click();
  await press(page, "Alt+ArrowDown");
  await expect(field(page, "Criterion 2")).toHaveText("The one is so.");
  await expect(field(page, "Criterion 2")).toBeFocused();
  await expect(page.locator("#live")).toHaveText("Criterion 1 is criterion 2 now.");
  await expect(bar(page)).toHaveText(/^Changed: Order of .+\.$/);
  await button(page, "More for criterion 3").focus();
  await press(page, "Enter");
  await press(page, "ArrowDown");
  await expect(button(page, "Move up")).toBeFocused();
  await press(page, "Enter");
  await expect(field(page, "Criterion 2")).toHaveText("The three is so.");
  await expect(button(page, "More for criterion 2")).toBeFocused();
  await page.locator(".crit").nth(2).hover();
  await page
    .locator(".wr-grip")
    .nth(2)
    .dragTo(page.locator(".crit").nth(1), { targetPosition: { x: 80, y: 4 } });
  await expect(field(page, "Criterion 2")).toHaveText("The one is so.");
  await save(page);
  expect(keysOf(await get(ui, made), made)).toEqual([two, one, three]);
});

test("a removed criterion says so before it is saved and comes back with its key", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  const [one, two, three] = keysOf(await get(ui, made), made);
  await begin(page, open, made);
  await button(page, "More for criterion 2").click();
  await button(page, "Remove").click();
  await expect(bar(page)).toHaveText(`Criterion 2 of the file (${two ?? ""}) goes away when you save.`);
  await expect(page.locator(".wr-lost")).toContainText(`/AK-${two ?? ""}]`);
  await expect(field(page, "Criterion 2")).toHaveText("The three is so.");
  await button(page, "Bring back").click();
  await expect(field(page, "Criterion 2")).toHaveText("The two is so.");
  await expect(bar(page)).toHaveText("Nothing changed yet.");
  await button(page, "Undo").click();
  await expect(page.locator(".wr-lost")).toHaveCount(1);
  await button(page, "Undo").click();
  await expect(page.locator(".wr-lost")).toHaveCount(0);
  await button(page, "Add a criterion").click();
  await expect(field(page, "Criterion 4")).toBeFocused();
  // An empty one is not saved.
  await expect(button(page, "Done")).toBeVisible();
  await page.keyboard.type("The four is so.");
  await save(page);
  const after = await get(ui, made);
  expect(keysOf(after, made).slice(0, 3)).toEqual([one, two, three]);
  expect(textsOf(after, made)[3]).toBe("The four is so.");
});

test("a criterion keeps where it applies when it is changed, moved and split", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  const mm = await ui.run("metamodel.get", {});
  const types = mm.types.filter((t) => t.meaning === "variant").map((t) => t.key);
  const { partial = [] } =
    types.length === 0
      ? {}
      : await ui.run("element.list", { limit: 1, fields: ["title"], selection: { where: { type: types } } });
  const [variant] = partial;
  test.skip(variant === undefined, "The workspace has no variants");
  const before = await get(ui, made);
  const items = criteriaOf(before, made).map(({ key, text }, i) => ({
    ...(key === undefined ? {} : { key }),
    text,
    ...(i === 0 ? { "only-in": [variant?.id ?? ""] } : {}),
  }));
  await ui.run("element.update", {
    ref: made.id,
    expectedFileSha256: before.fileSha256,
    set: { [made.criteria]: items },
  });
  await expect(async () => {
    await open("/q/overview");
    await open(made.route);
    await expect(page.locator(".crit-val")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await button(page, "Edit").click();
  await field(page, "Criterion 1").click();
  await press(page, "End");
  await page.keyboard.type(" Indeed.");
  await press(page, "Enter");
  await page.keyboard.type("Then that.");
  await expect(page.locator(".crit .cv")).toHaveCount(2);
  await press(page, "Alt+ArrowDown");
  await save(page);
  const after = criteriaOf(await get(ui, made), made) as { text: string; "only-in"?: { id: string }[] }[];
  expect(after.map((c) => [c.text.trim(), c["only-in"]?.map(({ id }) => id)])).toEqual([
    ["The one is so. Indeed.", [variant?.id]],
    ["The two is so.", undefined],
    ["Then that.", [variant?.id]],
    ["The three is so.", undefined],
  ]);
});

test("one undo goes over all fields, and Discard is a step of it", async ({ page, open, pool }) => {
  const made = take(pool);
  await begin(page, open, made);
  await press(page, "Mod+ArrowDown");
  await field(page, "Text").pressSequentially("One ");
  await field(page, "Criterion 1").click();
  await press(page, "End");
  await page.keyboard.type(" Two");
  await expect(bar(page)).toHaveText("Changed: Text and Criterion 1.");
  await button(page, "Discard").click();
  await expect(bar(page)).toHaveText("Discarded. Undo brings it back.");
  await expect(field(page, "Criterion 1")).toHaveText("The one is so.");
  await expect(button(page, "Done")).toBeVisible();
  await button(page, "Undo").click();
  await expect(bar(page)).toHaveText("Changed: Text and Criterion 1.");
  await expect(field(page, "Criterion 1")).toHaveText("The one is so. Two");
  await button(page, "Undo").click();
  await expect(field(page, "Criterion 1")).toHaveText("The one is so.");
  await expect(field(page, "Text")).toContainText("One ");
  await button(page, "Undo").click();
  await expect(field(page, "Text")).not.toContainText("One ");
  await expect(button(page, "Undo")).toBeHidden();
});

test("the whole page shows its Markdown and saves what is written there", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await begin(page, open, made);
  await button(page, "Show Markdown").click();
  await expect(field(page, "Text")).toContainText("The *second* one.");
  await field(page, "Text").click();
  await press(page, "Mod+End");
  await page.keyboard.type("**Third.**");
  await button(page, "Show formatted").click();
  await expect(field(page, "Text").locator("strong")).toHaveText("Third.");
  await save(page);
  expect((await get(ui, made)).element.text).toContain("**Third.**");
});

test("leaving with changes asks once and says what stays, and leaving without does not ask", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await begin(page, open, made);
  await page.keyboard.type("Lost. ");
  // Not `goBack`, which waits for the page the question holds back.
  await page.evaluate(() => {
    history.back();
  });
  const dialog = page.getByRole("dialog", { name: "Leave without saving?" });
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(field(page, "Text")).toContainText("Lost. ");
  await button(page, "Back to element").click();
  await dialog.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(page.locator(".prose")).not.toContainText("Lost. ");
  await button(page, "Edit").click();
  await page.getByRole("link", { name: "All fields" }).click();
  await expect(page.locator("#f-text")).toHaveValue(TEXT);
  expect((await get(ui, made)).element.text).toBe(TEXT);
});

test("a file that changes outside keeps the own text and gives the rest", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  const before = await get(ui, made);
  await begin(page, open, made);
  await page.keyboard.type("Mine. ");
  await ui.run("element.update", {
    ref: made.id,
    expectedFileSha256: before.fileSha256,
    title: "Changed outside",
    setItems: { [made.criteria]: { 3: "The three is not so." } },
  });
  await expect(bar(page)).toContainText("The file changed outside.", { timeout: 20_000 });
  await expect(field(page, "Title")).toHaveText("Changed outside");
  await expect(field(page, "Criterion 3")).toHaveText("The three is not so.");
  await expect(field(page, "Text")).toContainText("Mine. The first paragraph.");
  await expect(field(page, "Text")).toBeFocused();
  await button(page, "Save").click();
  const dialog = page.getByRole("dialog", { name: "Save on the changed file?" });
  await expect(dialog).toContainText("Changed: Text.");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  expect((await get(ui, made)).element.text).toBe(TEXT);
  await button(page, "Save").click();
  await dialog.getByRole("button", { name: "Save my changes" }).click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  const after = await get(ui, made);
  expect(after.element.title).toBe("Changed outside");
  expect(after.element.text).toContain("Mine. The first paragraph.");
  expect(textsOf(after, made)[2]).toBe("The three is not so.");
});

test("a save on a file the page did not hear of is refused, and the text stays", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await begin(page, open, made);
  await page.keyboard.type("Mine. ");
  let isRefused = false;
  // As the server answers when the file changed a moment ago.
  await page.route(/element\.update/, async (route) => {
    if (isRefused) {
      await route.continue();
      return;
    }
    isRefused = true;
    const { fileSha256 } = await get(ui, made);
    await ui.run("element.update", { ref: made.id, expectedFileSha256: fileSha256, title: "A moment ago" });
    await route.continue();
  });
  await button(page, "Save").click();
  await expect(bar(page)).toContainText("The file changed outside.");
  await expect(field(page, "Title")).toHaveText("A moment ago");
  await expect(field(page, "Text")).toContainText("Mine. ");
});

test("a pasted image is in the workspace at once, and Discard says that it stays", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await begin(page, open, made);
  await page.evaluate((png) => {
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], "dot.png", { type: "image/png" }));
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    document.activeElement?.dispatchEvent(event);
  }, PNG);
  await expect(bar(page)).toContainText("The image is copied into the workspace: ");
  await expect(field(page, "Text").locator(".me-image img")).toBeVisible();
  const file = /workspace: (\S+)\.$/.exec((await bar(page).textContent()) ?? "")?.[1] ?? "";
  expect(fs.existsSync(path.join(ui.root, file))).toBe(true);
  await button(page, "Discard").click();
  await expect(bar(page)).toHaveText(
    `Discarded. Undo brings it back. The image stays in the workspace: ${file}.`,
  );
  await button(page, "Undo").click();
  await save(page);
  await expect(page.locator(".prose img")).toBeVisible();
});

test("a double click on a text begins there", async ({ page, open, pool }) => {
  await open(take(pool).route);
  await page
    .locator(".crit .ct")
    .nth(1)
    .getByText("The two is so.")
    .dblclick({ position: { x: 4, y: 8 } });
  await expect(field(page, "Criterion 2")).toBeFocused();
  await page.keyboard.type("X");
  await expect(field(page, "Criterion 2")).toHaveText(/X.*wo is so\./);
});

test("Edit on another page of the element leads to its page to write there", async ({ page, open, pool }) => {
  const made = take(pool);
  await open(made.route.replace("/e/", "/graph/"));
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await drawn(page, made.route);
  await expect(field(page, "Text")).toBeFocused();
});

test("an element that can only be read has no Edit and says why", async ({ page, open, ui, pool }) => {
  const made = take(pool);
  const { element } = await get(ui, made);
  const file = path.join(ui.root, element.file);
  const text = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, text.replace(/^type: .*$/m, "type: no-such-type"));
  await expect(async () => {
    await open("/q/overview");
    // Its short ID goes with its type.
    await open(`/e/${made.id}`);
    await expect(page.locator(".notice")).toHaveText(
      "Read only. The metamodel does not have the type “no-such-type”.",
      { timeout: 1000 },
    );
  }).toPass();
  await expect(button(page, "Edit")).toHaveCount(0);
  await page.locator(".prose p").first().dblclick();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  fs.writeFileSync(file, text);
});

test("a narrow window has the menu of a criterion and the bar in reach", async ({ page, open, pool }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await begin(page, open, take(pool));
  await expect(button(page, "Done")).toBeInViewport();
  await button(page, "More for criterion 1").click();
  await expect(button(page, "Move down")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the bar covers neither the field with the focus nor the cursor", async ({ page, open, pool }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await begin(page, open, take(pool));
  const isClear = (): Promise<boolean> =>
    page.evaluate(() => {
      const { anchorNode: at } = getSelection() ?? { anchorNode: null };
      const line = at instanceof Element ? at : at?.parentElement;
      const top = document.querySelector(".wr-bar")?.getBoundingClientRect().top ?? 0;
      return (line?.getBoundingClientRect().bottom ?? Infinity) <= top;
    });
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type("X");
  }
  await expect.poll(isClear).toBe(true);
  for (const name of ["Criterion 1", "Criterion 2", "Criterion 3"]) {
    await field(page, name).focus();
    await expect.poll(isClear).toBe(true);
  }
});
