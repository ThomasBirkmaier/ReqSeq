// Writing on the reading page of an element: the fields that turn into editors in their place, the criteria with
// their keys, one undo over all, the bar, saving, and a file that changes meanwhile. These tests write, so they run on
// a workspace of their own, each on a requirement of its own.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page, Request } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import { write } from "./editor.js";
import type { Ui } from "./fixtures.js";
import { drawn, expect, open as openAt, test as base } from "./fixtures.js";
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
      const { element } = await run("element.create", {
        type,
        title: "Written on the page",
        text: TEXT,
        properties: { [criteria]: CRITERIA },
      });
      const file = path.join(workspace.root, element.file);
      const text = fs.readFileSync(file, "utf8");
      // Copies of its file, before the server starts: a command for each would take most of a minute in `spec`.
      for (let i = 0; i < 40; i++) {
        const id = randomUUID();
        const [last, was] = [id.slice(-12), element.id.slice(-12)];
        fs.writeFileSync(file.replace(was, last), text.replace(element.id, id));
        pool.push({ id, route: `/e/${element.shortId.slice(0, -6)}${id.slice(-6)}`, criteria });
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

/** Changes the element while its page is written. */
async function outside(ui: Ui, made: Made, change: Partial<Parameters<Run>[1]> & object): Promise<void> {
  const { fileSha256 } = await get(ui, made);
  await ui.run("element.update", { ref: made.id, expectedFileSha256: fileSha256, ...change });
}

/** Pastes files, as a file manager or a screenshot gives them. */
const paste = (page: Page, files: readonly (readonly [name: string, type: string])[]): Promise<void> =>
  page.evaluate(
    ([png, given]) => {
      const clipboardData = new DataTransfer();
      for (const [name, type] of given) {
        const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        clipboardData.items.add(new File([bytes], name, { type }));
      }
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: clipboardData });
      document.activeElement?.dispatchEvent(event);
    },
    [PNG, files] as const,
  );

/** Whether a call only asks what it would do. */
const isDryRun = (request: Request): boolean =>
  (request.postDataJSON() as { readonly dryRun?: unknown }).dryRun === true;

/** The names of the write commands the page sent since. */
function writes(page: Page): { readonly name: string; readonly input: Record<string, unknown> }[] {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  page.on("request", (request) => {
    const name = /element\.(?:update|addAttachment)/.exec(request.url())?.[0];
    if (name !== undefined && request.method() === "POST" && !isDryRun(request)) {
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
      [...document.querySelectorAll(".ehead h1, .card p:not(.col-left *), .card .sect, .crit")].map((x) => {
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
  await expect(button(page, "Save")).toBeDisabled();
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
  await expect(button(page, "Show 2 changes")).toBeVisible();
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
  await expect(button(page, "Show 1 change")).toBeVisible();
  await field(page, "Criterion 4").click();
  // For 200 ms after it got the focus ProseMirror takes a way to the start for a fault of the browser.
  await page.waitForTimeout(250);
  await press(page, "Home");
  await press(page, "Backspace");
  await expect(field(page, "Criterion 3")).toHaveText("The two is so. The three is so.");
  // The cursor stands at the seam.
  await page.keyboard.type("And ");
  await expect(field(page, "Criterion 3")).toHaveText("The two is so. And The three is so.");
  await expect(button(page, "Show 3 changes")).toBeVisible();
  await expect(bar(page)).toContainText(`Criterion 3 of the file (${three ?? ""}) goes away when you save.`);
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
  await expect(button(page, "Show 1 change")).toBeVisible();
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
  await expect(bar(page)).toContainText(`Criterion 2 of the file (${two ?? ""}) goes away when you save.`);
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
  await expect(button(page, "Show 2 changes")).toBeVisible();
  await button(page, "Discard").click();
  await expect(bar(page)).toHaveText("Discarded. Undo brings it back.");
  await expect(field(page, "Criterion 1")).toHaveText("The one is so.");
  await expect(button(page, "Done")).toBeVisible();
  await button(page, "Undo").click();
  await expect(button(page, "Show 2 changes")).toBeVisible();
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
    if (isRefused || isDryRun(route.request())) {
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
  await paste(page, [["dot.png", "image/png"]]);
  await expect(bar(page)).toContainText("The image is copied into the workspace: ");
  await expect(field(page, "Text").locator(".me-image img")).toBeVisible();
  const file = /workspace: (\S+)\.(?: |$)/.exec((await bar(page).textContent()) ?? "")?.[1] ?? "";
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

/** A place on the page with nothing to write or to press: the number of the first thing to do. */
const freeOn = (page: Page): Locator => page.locator(".card .todo .n").first();
const CORNER = { x: 6, y: 6 };

test("a click on a free place ends writing, and with a change it points at the bar", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await open(made.route);
  const text = page.getByText("The first paragraph.");
  await text.dblclick();
  await expect(field(page, "Text")).toBeFocused();
  const free = freeOn(page);
  await free.click({ position: CORNER });
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(button(page, "Edit")).toBeFocused();

  await text.dblclick();
  await expect(field(page, "Text")).toBeFocused();
  await page.keyboard.type("Kept ");
  await expect(bar(page)).not.toContainText("Nothing changed yet.");
  await free.click({ position: CORNER });
  await expect
    .poll(() => page.locator(".wr-bar").evaluate((x) => x.getAnimations().length))
    .toBeGreaterThan(0);
  await expect(field(page, "Text")).toContainText("Kept");
  expect((await get(ui, made)).element.text).toBe(TEXT);
});

test("marking text, the bar and closing a menu do not end writing", async ({ page, open, pool }) => {
  await begin(page, open, take(pool));
  const free = freeOn(page);
  const [inText, outside] = [await field(page, "Text").boundingBox(), await free.boundingBox()];
  if (inText === null || outside === null) {
    throw new Error("The page has no text or no card");
  }
  for (const [from, to] of [
    [inText, outside],
    [outside, inText],
  ] as const) {
    await page.mouse.move(from.x + CORNER.x, from.y + CORNER.y);
    await page.mouse.down();
    await page.mouse.move(to.x + CORNER.x, to.y + CORNER.y, { steps: 4 });
    await page.mouse.up();
  }
  await bar(page).click();
  await button(page, "More for criterion 1").click();
  const pop = page.locator(".pop:not([hidden])");
  await expect(pop).toBeVisible();
  await free.click({ position: CORNER });
  await expect(pop).toBeHidden();
  await expect(page.locator(".wr-bar")).toBeVisible();
  await free.click({ position: CORNER });
  await expect(page.locator(".wr-bar")).toHaveCount(0);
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

test("the bar that grows with the answer to what saving does leaves the cursor in sight", async ({
  page,
  open,
  pool,
}) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await begin(page, open, take(pool));
  let answer = (): void => undefined;
  await page.route("**/api/element.update", async (route) => {
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    await route.continue();
  });
  const edges = (): Promise<{ line: number; bar: number; height: number }> =>
    page.evaluate(() => {
      const { anchorNode: at } = getSelection() ?? { anchorNode: null };
      const line = at instanceof Element ? at : at?.parentElement;
      const box = document.querySelector(".wr-bar")?.getBoundingClientRect();
      return {
        line: line?.getBoundingClientRect().bottom ?? Infinity,
        bar: box?.top ?? 0,
        height: box?.height ?? 0,
      };
    });
  const asked = page.waitForRequest("**/api/element.update");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type("X");
  }
  await asked;
  // The cursor stands right above the bar, as it does at the end of a long text.
  const before = await edges();
  await page.evaluate(
    (by) => {
      window.scrollBy(0, by);
    },
    before.line - before.bar + 2,
  );
  answer();
  await expect.poll(async () => (await edges()).height).toBeGreaterThan(before.height);
  await expect.poll(async () => ((x) => x.line <= x.bar)(await edges())).toBe(true);
});

test("text is never saved onto another element that took the address", async ({ page, open, ui, pool }) => {
  const mm = await ui.run("metamodel.get", {});
  const key = mm.properties.find((p) => p.meaning === "identifier")?.key ?? "";
  test.skip(key === "", "The workspace has no identifiers");
  const [made, other] = [take(pool), take(pool)];
  await outside(ui, made, { set: { [key]: "TAKEN-1" } });
  await expect(async () => {
    await open("/q/overview");
    await open("/e/TAKEN-1");
    await expect(button(page, "Edit")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await button(page, "Edit").click();
  await expect(field(page, "Text")).toBeFocused();
  await page.keyboard.type("Mine. ");
  await outside(ui, made, { set: { [key]: "TAKEN-2" } });
  await outside(ui, other, { set: { [key]: "TAKEN-1" }, title: "Took the address" });
  await expect(bar(page)).toContainText(
    "This address leads to another element now: TAKEN-1 Took the address.",
    {
      timeout: 20_000,
    },
  );
  await expect(field(page, "Text")).toContainText("Mine. ");
  await expect(button(page, "Save")).toBeDisabled();
  const sent = writes(page);
  await press(page, "Mod+s");
  expect(sent).toEqual([]);
  // Nor does the page ask or say what saving would do.
  const asked: string[] = [];
  page.on("request", (request) => {
    asked.push(...(/element\.update/.exec(request.url()) ?? []));
  });
  await field(page, "Text").click();
  await page.keyboard.type("More. ");
  await page.waitForTimeout(1000);
  expect(asked).toEqual([]);
  await expect(bar(page)).toHaveText(/Copy it before you leave\.\s*$/);
  // Back to reading, the page shows the element that has the address now.
  await button(page, "Discard").click();
  await button(page, "Done").click();
  await expect(page.locator(".ehead h1")).toHaveText("Took the address");
  expect((await get(ui, other)).element.text).toBe(TEXT);
});

test("while a save runs, nothing on the page changes", async ({ page, open, ui, pool }) => {
  const made = take(pool);
  await begin(page, open, made);
  await write(field(page, "Title"), "One");
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/element\.update/, async (route) => {
    await held;
    await route.continue();
  });
  await press(page, "Mod+s");
  await expect(button(page, "Save")).toBeDisabled();
  await page.keyboard.type(" two");
  await expect(page.locator(".ehead h1")).toHaveText("One");
  await press(page, "Mod+z");
  await press(page, "Escape");
  await expect(page.locator(".ehead h1")).toHaveText("One");
  release();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(page.locator(".ehead h1")).toHaveText("One");
  expect((await get(ui, made)).element.title).toBe("One");
});

test("Save still asks when undo brings a change back that the file overtook", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await begin(page, open, made);
  await write(field(page, "Title"), "Mine");
  await outside(ui, made, { title: "Outside" });
  await expect(bar(page)).toContainText("The file changed outside.", { timeout: 20_000 });
  await button(page, "Discard").click();
  await expect(field(page, "Title")).toHaveText("Outside");
  await button(page, "Undo").click();
  await expect(bar(page)).toContainText("The file changed outside.");
  await button(page, "Save").click();
  await expect(page.getByRole("dialog")).toContainText("Changed in both: Title.");
  await page.getByRole("button", { name: "Keep editing" }).click();
  expect((await get(ui, made)).element.title).toBe("Outside");
});

test("Discard promises no undo any more when the file changed after it", async ({ page, open, ui, pool }) => {
  const made = take(pool);
  await begin(page, open, made);
  await page.keyboard.type("Mine. ");
  await button(page, "Discard").click();
  await expect(bar(page)).toContainText("Undo brings it back.");
  await outside(ui, made, { title: "Outside" });
  await expect(field(page, "Title")).toHaveText("Outside", { timeout: 20_000 });
  await expect(bar(page)).toHaveText("Nothing changed yet.");
  await expect(button(page, "Undo")).toHaveCount(0);
});

test("the question names the entries changed on both sides, and no others", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  await begin(page, open, made);
  await write(field(page, "Criterion 1"), "Mine one.");
  await write(field(page, "Criterion 2"), "Mine two.");
  await outside(ui, made, { setItems: { [made.criteria]: { 2: "Outside two.", 3: "Outside three." } } });
  await expect(field(page, "Criterion 3")).toHaveText("Outside three.", { timeout: 20_000 });
  await button(page, "Save").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Changed in both: Criterion 2. There");
  await dialog.getByRole("button", { name: "Save my changes" }).click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  expect(textsOf(await get(ui, made), made)).toEqual(["Mine one.", "Mine two.", "Outside three."]);
});

test("a list the file holds as one value keeps it when an entry is added", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  const file = path.join(ui.root, (await get(ui, made)).element.file);
  const text = fs.readFileSync(file, "utf8");
  const start = text.indexOf(`\n${made.criteria}:`) + 1;
  const end = start + (/\n(?! )/.exec(text.slice(start))?.index ?? 0);
  fs.writeFileSync(file, `${text.slice(0, start)}${made.criteria}: The speed is shown.${text.slice(end)}`);
  await expect(async () => {
    await open("/q/overview");
    await open(made.route);
    await expect(page.locator(".crit .ct")).toHaveText(["The speed is shown."], { timeout: 1000 });
  }).toPass();
  await button(page, "Edit").click();
  await write(field(page, "Criterion 1"), "The speed is seen.");
  await save(page);
  expect(textsOf(await get(ui, made), made)).toEqual(["The speed is seen."]);
  await button(page, "Edit").click();
  await button(page, "Add a criterion").click();
  await page.keyboard.type("New one.");
  await save(page);
  expect(textsOf(await get(ui, made), made)).toEqual(["The speed is seen.", "New one."]);
});

test("an empty criterion shows its hint, makes no further one, and goes with Backspace", async ({
  page,
  open,
  pool,
}) => {
  await begin(page, open, take(pool));
  await button(page, "Add a criterion").click();
  const own = page.locator(".crit .me-box");
  await expect(own).toHaveCount(4);
  await expect(own.last()).toHaveClass(/is-empty/);
  expect(await own.last().evaluate((x) => getComputedStyle(x, "::before").content)).toContain("Given …");
  await press(page, "Enter");
  await press(page, "Enter");
  await expect(own).toHaveCount(4);
  await write(field(page, "Criterion 1"), "");
  await press(page, "Backspace");
  await expect(page.locator(".crit.gone")).toHaveCount(1);
  await expect(field(page, "Criterion 1")).toHaveText("The two is so.");
});

test("a read that failed is forgotten with the next one, and the page says that the file changed", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const [made, other] = [take(pool), take(pool)];
  await begin(page, open, made);
  await page.keyboard.type("Mine. ");
  await page.route(/element\.get/, (route) => route.abort());
  await outside(ui, other, { title: "Another one" });
  await expect(bar(page)).toContainText("does not answer", { timeout: 20_000 });
  await page.unroute(/element\.get/);
  await outside(ui, other, { title: "Another one again" });
  await expect(page.locator(".wr-bar strong")).toBeEmpty({ timeout: 20_000 });
  await outside(ui, made, { title: "Outside" });
  await expect(bar(page)).toHaveText(/^The file changed outside\./, { timeout: 20_000 });
});

test("back to reading, the page shows what changed around the element", async ({ page, open, ui, pool }) => {
  const [made, other] = [take(pool), take(pool)];
  await begin(page, open, made);
  const read = page.waitForResponse(/element\.get/);
  await outside(ui, other, { text: `See [this](reqseq:${made.id}).\n` });
  await read;
  await expect(page.locator(".col-right")).toHaveCount(0);
  await button(page, "Done").click();
  await expect(page.locator(".col-right")).toContainText((await get(ui, other)).element.title);
  await expect(button(page, "Edit")).toBeFocused();
});

test("the criteria keep their verification status after a change outside", async ({
  page,
  open,
  ui,
  kind,
}) => {
  test.skip(kind !== "spec", "Only the specification has evidence");
  const { element } = await ui.run("element.get", { ref: "SR-166" });
  const made: Made = { id: element.id, route: "/e/SR-166", criteria: "" };
  await open(made.route);
  const marks = page.locator(".crit .crit-end .st");
  await expect(marks.first()).toBeVisible();
  const before = await marks.count();
  await button(page, "Edit").click();
  await expect(field(page, "Text")).toBeFocused();
  await outside(ui, made, { title: "Outside" });
  await expect(field(page, "Title")).toHaveText("Outside", { timeout: 20_000 });
  await button(page, "Done").click();
  await expect(marks).toHaveCount(before);
});

test("an image that cannot be added is named beside one that was", async ({ page, open, pool }) => {
  await begin(page, open, take(pool));
  await paste(page, [
    ["a.heic", "image/heic"],
    ["b.png", "image/png"],
  ]);
  await expect(bar(page)).toContainText("a.heic is not added: ");
  await expect(bar(page)).toContainText("The image is copied into the workspace: ");
});

test("a page with an image on its way is not left without a question", async ({ page, open, pool }) => {
  await begin(page, open, take(pool));
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/element\.addAttachment/, async (route) => {
    await held;
    await route.continue();
  });
  await paste(page, [["late.png", "image/png"]]);
  await expect(button(page, "Done")).toBeDisabled();
  await press(page, "Escape");
  await expect(field(page, "Text")).toBeFocused();
  await button(page, "Back to element").click();
  const dialog = page.getByRole("dialog", { name: "Leave without saving?" });
  await expect(dialog).toContainText("An image is still being copied; it stays in the workspace too.");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  release();
  await expect(field(page, "Text").locator(".me-image img")).toBeVisible();
});

test("a save that fails gives the focus back to its button", async ({ page, open, pool }) => {
  await begin(page, open, take(pool));
  await page.keyboard.type("Mine. ");
  await page.route(/element\.update/, (route) => route.abort());
  await expect(button(page, "Save")).toBeEnabled();
  await button(page, "Save").focus();
  await press(page, "Enter");
  await expect(button(page, "Show 1 change")).toBeVisible();
  await expect(page.locator(".wr-bar strong")).not.toBeEmpty();
  await expect(button(page, "Save")).toBeFocused();
});

test("Enter with the first words marked takes them out, and the key stays with the rest", async ({
  page,
  open,
  ui,
  pool,
}) => {
  const made = take(pool);
  const keys = keysOf(await get(ui, made), made);
  await begin(page, open, made);
  await field(page, "Criterion 2").focus();
  // ProseMirror puts the cursor back that jumps right after the field got the focus.
  await page.waitForTimeout(250);
  await press(page, "Home");
  for (let left = "The two".length; left > 0; left--) {
    await press(page, "Shift+ArrowRight");
  }
  await press(page, "Enter");
  await expect(field(page, "Criterion 3")).toHaveText("is so.");
  await expect(field(page, "Criterion 3")).toBeFocused();
  await press(page, "Mod+z");
  await expect(field(page, "Criterion 2")).toHaveText("The two is so.");
  await press(page, "Mod+Shift+z");
  await save(page);
  const after = await get(ui, made);
  expect(textsOf(after, made)).toEqual(["The one is so.", "is so.", "The three is so."]);
  expect(keysOf(after, made)).toEqual(keys);
});

test("a criterion added while the Markdown shows is one step of undo", async ({ page, open, pool }) => {
  await begin(page, open, take(pool));
  await button(page, "Show Markdown").click();
  await button(page, "Add a criterion").click();
  await expect(page.locator(".crit")).toHaveCount(4);
  await button(page, "Undo").click();
  await expect(page.locator(".crit")).toHaveCount(3);
});

test("a repository that cannot be written gives no Edit and says why", async ({ page, open, pool }) => {
  // The answer of ReqSeq for a folder without write access; its own tests make such a folder.
  await page.route(/element\.get/, async (route) => {
    const response = await route.fetch();
    const got = (await response.json()) as Got;
    await route.fulfill({ response, json: { ...got, element: { ...got.element, readOnly: true } } });
  });
  await open(take(pool).route);
  await expect(page.locator(".notice")).toHaveText(
    "Read only. ReqSeq cannot write in the folder of its repository.",
  );
  await expect(button(page, "Edit")).toHaveCount(0);
});

test("with a broken metamodel there is no Edit, and what was being written stays", async ({ page, kind }) => {
  const workspace = await createWorkspace(kind);
  const run = runOn(workspace.root);
  const { type } = await requirementType(run);
  const { element } = await run("element.create", { type, title: "Written", text: TEXT });
  const server = await startUi(workspace.root);
  try {
    await openAt(page, server.url, `/e/${element.id}`);
    await button(page, "Edit").click();
    await expect(field(page, "Text")).toBeFocused();
    await page.keyboard.type("Mine. ");
    const folder = path.join(workspace.root, "metamodel");
    const file = path.join(folder, fs.readdirSync(folder)[0] ?? "");
    fs.writeFileSync(file, "types: [\n");
    await expect(async () => {
      expect((await run("workspace.status", {})).readOnly).toBe(true);
    }).toPass();
    await expect(field(page, "Text")).toContainText("Mine. ");
    const other = await page.context().newPage();
    await openAt(other, server.url, `/e/${element.id}`);
    await expect(other.locator(".notice")).toHaveText(
      "Read only. The metamodel of the workspace is missing or faulty.",
    );
    await expect(button(other, "Edit")).toHaveCount(0);
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});
