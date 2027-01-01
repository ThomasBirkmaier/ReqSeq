// A queue beside the page of one of its elements, and deciding one after the other. A status is set
// only after the confirmation in place (D-030). These tests write the workspace, so they run on one of their own.
import type { Page } from "@playwright/test";
import { recordCommandCalls } from "./contract.js";
import type { Ui } from "./fixtures.js";
import { expect, test as shared } from "./fixtures.js";
import { createWorkspace, runOn, startUi } from "./start-ui.js";

const test = shared.extend<object, { ui: Ui }>({
  ui: [
    async ({ kind }, use) => {
      const workspace = await createWorkspace(kind);
      const server = await startUi(workspace.root);
      await use({ server, root: workspace.root, run: runOn(workspace.root) });
      await server.close();
      await workspace.cleanup();
    },
    { scope: "worker" },
  ],
});

const DRAFTS = "/q/drafts";
const panel = (page: Page) => page.locator(".epanel");
const position = (page: Page) => panel(page).locator(".walk .pos");
const current = (page: Page) => page.locator('.list .it[aria-current="true"]');
const idOf = async (page: Page, at: number): Promise<string> =>
  (await page.locator(".list .it").nth(at).getAttribute("data-id")) ?? "";
/** Waits until the element `id` is the one beside the list. */
const shows = async (page: Page, id: string): Promise<void> => {
  await expect(panel(page).locator(".card")).toHaveAttribute("data-id", id);
  await expect(page.locator("#app")).toHaveAttribute("aria-busy", "false");
};

/** Changes the text of the element `id` outside of the page. */
const changeOutside = async (ui: Ui, id: string): Promise<void> => {
  const { element, fileSha256 } = await ui.run("element.get", { ref: id });
  await ui.run("element.update", {
    ref: id,
    text: `${element.text ?? ""}\n\nChanged outside of the page.`,
    expectedFileSha256: fileSha256,
  });
};
/** Waits until the page was drawn again for a change outside of it, which `act` makes. */
const drawnAgain = async (page: Page, act: () => Promise<void>): Promise<void> => {
  await panel(page)
    .locator(".page-bg")
    .evaluate((x: HTMLElement) => {
      x.dataset["before"] = "";
    });
  await act();
  await expect(page.locator("[data-before]")).toHaveCount(0);
  await expect(page.locator("#app")).toHaveAttribute("aria-busy", "false");
};
/** Elements other elements point to. */
const targets = async (ui: Ui, count: number): Promise<string[]> => {
  const { partial = [] } = await ui.run("element.list", { limit: 500, fields: ["type"] });
  const found: string[] = [];
  for (const { id } of partial) {
    const { element } = await ui.run("element.get", { ref: id });
    if (element.relations.some((r) => r.direction === "in")) {
      found.push(id);
      if (found.length === count) {
        break;
      }
    }
  }
  return found;
};

test("a queue shows its first element beside the list, and previous and next walk through it", async ({
  page,
  open,
  ui,
}) => {
  await open(DRAFTS);
  const total = await page.locator(".list .it").count();
  const [first, second] = [await idOf(page, 0), await idOf(page, 1)];
  await shows(page, first);
  const { element } = await ui.run("element.get", { ref: first });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(element.title);
  await expect(position(page)).toHaveText(`1 of ${String(total)}`);
  const previous = page.getByRole("link", { name: /^Previous: / });
  await expect(previous).toHaveCount(0);
  const next = page.getByRole("link", { name: /^Next: / });
  await next.press("Enter");
  await shows(page, second);
  // The link keeps the focus, the row is marked, and the live region names the element.
  await expect(next).toBeFocused();
  await expect(current(page)).toHaveAttribute("data-id", second);
  await expect(position(page)).toHaveText(`2 of ${String(total)}`);
  await expect(page.locator("#live")).toContainText("Next: ");

  // The address names the element: a reload shows it again, and going back the one before.
  const row = (await current(page).getAttribute("href")) ?? "";
  expect(page.url().endsWith(row)).toBe(true);
  await page.reload();
  await shows(page, second);
  await page.goBack();
  await shows(page, first);

  // At the end there is no next one.
  await page
    .locator(".list .it")
    .nth(total - 1)
    .click();
  await shows(page, await idOf(page, total - 1));
  await expect(next).toHaveCount(0);

  // On a narrow window the list is hidden, so going back gives the heading the focus and not a row.
  await page.setViewportSize({ width: 390, height: 844 });
  await previous.click();
  await shows(page, await idOf(page, total - 2));
  await page.goBack();
  await shows(page, await idOf(page, total - 1));
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("an element stands alone where its queue cannot be read, and its queue says what it knows where it cannot", async ({
  page,
  open,
}) => {
  await open("/q/missing-relation");
  const id = await idOf(page, 0);
  await shows(page, id);
  const title = (await panel(page).getByRole("heading", { level: 1 }).textContent()) ?? "";
  // Its page says what is missing itself; an element that cannot be read says so with the queue.
  const missing = 'li[data-code="relation.too-few"]';
  await expect(panel(page).locator(`.todo ${missing}`)).toBeVisible();
  await expect(panel(page).locator(".qwhy")).toHaveCount(0);

  await page.route("**/api/element.get", (route) => route.abort());
  await page.reload();
  await expect(panel(page).getByRole("alert")).toBeVisible();
  await expect(panel(page).getByRole("heading", { level: 1 })).toContainText(title);
  await expect(panel(page).locator(`.qwhy ${missing}`)).toBeVisible();
  await expect(current(page)).toHaveAttribute("data-id", id);
  await page.unroute("**/api/element.get");

  await page.route("**/api/hint.list", (route) => route.abort());
  await page.reload();
  await expect(panel(page).locator(".card")).toHaveAttribute("data-id", id);
  await expect(page.locator(".list")).toHaveCount(0);
});

test("the question before a status gives way to writing, and the list stays where it was scrolled", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await open(DRAFTS);
  const scroller = page.locator(".list .lscroll");
  test.skip(
    (await page.locator(".list .it").count()) < 8,
    "The workspace has too few drafts for a list that scrolls",
  );
  const [id, following] = [await idOf(page, 5), await idOf(page, 6)];
  await page.locator(".list .it").nth(5).click();
  await shows(page, id);
  await page
    .locator(".list .it")
    .nth(5)
    .evaluate((x) => {
      x.scrollIntoView({ block: "start" });
    });
  const top = await scroller.evaluate((x) => x.scrollTop);
  expect(top).toBeGreaterThan(150);
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  const question = panel(page).getByRole("group", { name: /^Set / });
  await panel(page).getByRole("heading", { level: 1 }).dblclick();
  await expect(panel(page).getByRole("textbox", { name: "Title", exact: true })).toBeFocused();
  await expect(question).toBeHidden();
  await page.keyboard.press("Escape");
  await question.getByRole("button", { name: "Approve and go on" }).click();
  await shows(page, following);
  // At most the next row is brought into full sight.
  expect(Math.abs((await scroller.evaluate((x) => x.scrollTop)) - top)).toBeLessThan(50);
});

test("the drafts to decide are the elements still in the first status, without the packages", async ({
  page,
  open,
  ui,
}) => {
  const mm = await ui.run("metamodel.get", {});
  const initial = mm.statuses.find((s) => s.initial === true)?.key ?? "";
  const packages = mm.types.filter((t) => t.meaning === "package").map((t) => t.key);
  const made = await ui.run("element.create", { type: packages[0] ?? "", title: "A package to sort into" });
  const { partial = [] } = await ui.run("element.list", {
    limit: 5000,
    fields: ["type"],
    selection: { where: { status: [initial] } },
  });
  expect(partial.map(({ id }) => id)).toContain(made.element.id);
  const drafts = partial.filter(({ type = "" }) => !packages.includes(type)).map(({ id }) => id);
  await open(DRAFTS);
  const rows = page.locator(".list .it");
  await expect(rows).toHaveCount(drafts.length);
  const shown = await rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-id") ?? ""));
  expect(shown.toSorted()).toEqual(drafts.toSorted());
  await expect(page.locator(".list")).toContainText(`${String(drafts.length)} still `);
});

// Before the tests that decide drafts: it needs two of them.
test("the tabs of an element keep its queue, and the next row keeps the tab", async ({ page, open }) => {
  await open("/q/missing-relation");
  const id = await idOf(page, 0);
  await shows(page, id);
  const tab = page.locator(".etabs").getByRole("link", { name: "Impact" });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-current", "page");
  await expect(current(page)).toHaveAttribute("data-id", id);
  await expect(panel(page).locator(".qwhy")).toBeVisible();
  await open(DRAFTS);
  const second = await idOf(page, 1);
  await tab.click();
  await page.locator(".list .it").nth(1).click();
  await expect(current(page)).toHaveAttribute("data-id", second);
  await expect(tab).toHaveAttribute("aria-current", "page");
});

test("Approve asks in place, sets the status once and shows the next element of the queue", async ({
  page,
  open,
  ui,
}) => {
  const calls = recordCommandCalls(page);
  const set = () => calls.filter((c) => c.name === "element.setStatus");
  const mm = await ui.run("metamodel.get", {});
  const statusName = (key: string | undefined): string => mm.statuses.find((s) => s.key === key)?.name ?? "";
  await open(DRAFTS);
  // The second one, so the queue's order and not its start decides which follows.
  await page.locator(".list .it").nth(1).click();
  const [id, following] = [await idOf(page, 1), await idOf(page, 2)];
  await shows(page, id);
  const { element } = await ui.run("element.get", { ref: id });
  const total = await page.locator(".list .it").count();
  const approve = panel(page).getByRole("button", { name: "Approve", exact: true });
  await approve.click();
  const question = panel(page).locator(".qask");
  await expect(question).toContainText(element.identifier ?? element.title);
  await expect(question).toContainText(`from ${statusName(element.status)} to `);
  // Escape and Cancel set nothing and give the focus back.
  await page.keyboard.press("Escape");
  await expect(approve).toBeFocused();
  await approve.click();
  await question.getByRole("button", { name: "Cancel" }).click();
  expect(set()).toEqual([]);

  await approve.click();
  await question.getByRole("button", { name: "Approve and go on" }).click();
  await shows(page, following);
  const after = (await ui.run("element.get", { ref: id })).element.status;
  expect(after).not.toBe(element.status);
  expect(set()).toEqual([{ name: "element.setStatus", input: { refs: [id], status: after } }]);
  await expect(panel(page).locator("[data-flash]")).toContainText(
    `${element.identifier ?? `“${element.title}”`} is now ${statusName(after)}. Next: `,
  );
  await expect(page.locator("#live")).toContainText(`is now ${statusName(after)}. Next: `);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.locator(".list .it")).toHaveCount(total - 1);
  await expect(page.locator(`.list .it[data-id="${id}"]`)).toHaveCount(0);

  // The address of the element that was decided says that it is no longer in the queue.
  await open(`/e/${id}?from=${encodeURIComponent(DRAFTS)}`);
  await expect(panel(page).locator(".qwhy")).toContainText("is not listed under");
});

test("what ReqSeq reports on a status names the element, since the next one is shown", async ({
  page,
  open,
  ui,
}) => {
  const mm = await ui.run("metamodel.get", {});
  const type = mm.types.find((t) => t.meaning === "requirement" && !t.abstract && t.required.length > 0);
  const { element } = await ui.run("element.create", { type: type?.key ?? "", title: "Say what is missing" });
  await open(`/e/${element.id}?from=${encodeURIComponent(DRAFTS)}`);
  await shows(page, element.id);
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  await panel(page).getByRole("button", { name: "Approve and go on" }).click();
  await expect(page.locator("[data-flash] li").first()).toContainText(
    /Say what is missing · Not filled in yet: /u,
  );
});

test("a refused status is explained in the panel and leaves the question open", async ({
  page,
  open,
  ui,
}) => {
  await open(DRAFTS);
  const id = await idOf(page, 0);
  await shows(page, id);
  const before = (await ui.run("element.get", { ref: id })).element.status;
  await page.route("**/element.setStatus", (route) => route.abort());
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  const confirm = panel(page).getByRole("button", { name: "Approve and go on" });
  await confirm.click();
  await expect(panel(page).getByRole("alert")).toBeVisible();
  await expect(confirm).toBeVisible();
  expect((await ui.run("element.get", { ref: id })).element.status).toBe(before);
});

test("Set status offers the choice of the element page and goes on in the queue", async ({
  page,
  open,
  ui,
}) => {
  await open(DRAFTS);
  const [id, following] = [await idOf(page, 0), await idOf(page, 1)];
  await shows(page, id);
  await panel(page).getByRole("button", { name: "Set status" }).click();
  const dialog = page.getByRole("dialog", { name: "Set status" });
  const { element } = await ui.run("element.get", { ref: id });
  const choice = await dialog
    .locator("#dlg-status option")
    .evaluateAll(
      (options, skip) =>
        options.map((o) => (o as HTMLOptionElement).value).find((v) => v !== "" && v !== skip),
      element.status,
    );
  await dialog.locator("#dlg-status").selectOption(choice ?? "");
  await dialog.getByRole("button", { name: /^Set 1 element to / }).click();
  await shows(page, following);
  expect((await ui.run("element.get", { ref: id })).element.status).toBe(choice);
  await expect(panel(page).locator("[data-flash]")).toContainText("is now ");
});

test("a queue read while the workspace changes again shows the elements ReqSeq lists now", async ({
  page,
  open,
  ui,
}) => {
  const [one = "", two = ""] = await targets(ui, 2);
  await open("/q/links");
  let asked = 0;
  await page.route("**/hint.list", async (route) => {
    asked += 1;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });
  await changeOutside(ui, one);
  await expect.poll(() => asked).toBeGreaterThan(0);
  await changeOutside(ui, two);
  const { hints } = await ui.run("hint.list", { limit: 5000, kind: ["relation.outdated"] });
  const listed = new Set(hints.map((x) => x.elementId)).size;
  expect(listed).toBeGreaterThan(1);
  await expect(page.locator(".list .it")).toHaveCount(listed, { timeout: 20_000 });
  await expect(page.locator('[data-num="q:links"]')).toHaveText(String(listed));
  await page.unrouteAll({ behavior: "wait" });
});

test("a change from outside keeps the open question and the error of a write that runs", async ({
  page,
  open,
  ui,
}) => {
  await open(DRAFTS);
  const [id, other] = [await idOf(page, 0), await idOf(page, 1)];
  await shows(page, id);
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  const question = panel(page).locator(".qask");
  await drawnAgain(page, () => changeOutside(ui, other));
  await expect(question).toBeVisible();
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();

  // The write runs while the page is drawn again, then fails.
  let refuse = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  await page.route("**/element.setStatus", async (route) => {
    await held;
    await route.abort();
  });
  const confirm = question.getByRole("button", { name: "Approve and go on" });
  await confirm.click();
  await drawnAgain(page, () => changeOutside(ui, other));
  await expect(confirm).toHaveAttribute("aria-busy", "true");
  refuse();
  await expect(question.getByRole("alert")).toBeVisible();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(panel(page).getByRole("button", { name: "Approve", exact: true })).toBeFocused();

  // A question about a text that changed meanwhile falls away.
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  await drawnAgain(page, () => changeOutside(ui, id));
  await expect(question).toHaveCount(0);
});

test("a decision written after the person moved on leaves the page they are on alone", async ({
  page,
  open,
}) => {
  await open(DRAFTS);
  let go = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    go = resolve;
  });
  await page.route("**/element.setStatus", async (route) => {
    await held;
    await route.continue();
  });
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  await panel(page).getByRole("button", { name: "Approve and go on" }).click();
  await open("/l/search");
  const search = page.getByRole("searchbox", { name: "Search for" });
  await search.fill("half a wo");
  go();
  await expect(page.locator("#live")).toHaveText(/ is now [^.]+\.$/);
  await expect(page.locator("#app")).toHaveAttribute("aria-busy", "false");
  await expect(search).toHaveValue("half a wo");
  await expect(search).toBeFocused();
});

test("an element that got another ID on its page is still beside its queue", async ({ page, open, ui }) => {
  await open(DRAFTS);
  const id = await idOf(page, 0);
  await shows(page, id);
  const mm = await ui.run("metamodel.get", {});
  const key = mm.properties.find((p) => p.meaning === "identifier")?.key ?? "";
  await panel(page).getByRole("button", { name: "Edit" }).click();
  await page.locator(`[data-ctl="val-${key}"]`).click();
  await page.keyboard.type("SR-9999");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/#\/e\/SR-9999\?/);
  await shows(page, id);
  await expect(current(page)).toHaveAttribute("data-id", id);
  await expect(current(page)).toHaveAttribute("href", /#\/e\/SR-9999\?/);
});

test("an element that left the queue offers the one that followed it", async ({ page, open, ui }) => {
  await open(DRAFTS);
  const [id, following] = [await idOf(page, 1), await idOf(page, 2)];
  await page.locator(".list .it").nth(1).click();
  await shows(page, id);
  const mm = await ui.run("metamodel.get", {});
  const { element } = await ui.run("element.get", { ref: id });
  const other = mm.types.find((t) => t.key === element.type)?.statuses.find((s) => s !== element.status);
  await drawnAgain(page, async () => {
    await ui.run("element.setStatus", { refs: [id], status: other ?? null });
  });
  await expect(panel(page).locator(".qwhy")).toContainText("is not listed under");
  await panel(page).getByRole("link", { name: "Next in this queue" }).click();
  await shows(page, following);
});

test("the last element decided leaves a queue that says nothing is left", async ({ page, open, ui }) => {
  await open(DRAFTS);
  const last = await idOf(page, 0);
  const mm = await ui.run("metamodel.get", {});
  const { partial = [] } = await ui.run("element.list", { limit: 5000, fields: ["type", "status"] });
  const initial = mm.statuses.find((s) => s.initial === true)?.key;
  for (const e of partial.filter((x) => x.status === initial && x.id !== last)) {
    const other = mm.types.find((t) => t.key === e.type)?.statuses.find((s) => s !== initial);
    await ui.run("element.setStatus", { refs: [e.id], status: other ?? null });
  }
  await page.reload();
  await expect(page.locator(".list .it")).toHaveCount(1);
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  await panel(page).locator(".qask").getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.locator(".lscroll .empty")).toHaveText("Nothing left to decide.");
  await expect(page.locator("[data-flash]")).toContainText("is now ");
  await expect(panel(page)).toHaveCount(0);
});

test("a queue that no status settles says once what to do, with the action that fits", async ({
  page,
  open,
  ui,
}) => {
  const { hints } = await ui.run("hint.list", { limit: 5000 });
  const cases = [
    { queue: "missing-relation", code: "relation.too-few", action: "Edit" },
    { queue: "evidence-outdated", code: "evidence.outdated", action: "Record a check" },
  ];
  const found = cases.filter((c) => hints.some((x) => x.code === c.code));
  expect(found.length).toBeGreaterThan(0);
  for (const c of found) {
    await open(`/q/${c.queue}`);
    await shows(page, await idOf(page, 0));
    // Below the text of the element and not above it too, and one action stands out: that of the first line.
    const line = panel(page).locator(`.todo .do[data-code="${c.code}"]`);
    await expect(line).toHaveCount(1);
    await expect(line.locator(".acts")).toContainText(c.action);
    if (c.code === "evidence.outdated") {
      // Which criteria and which view it is about is in the message of ReqSeq.
      await line.locator("summary").click();
      await expect(line.locator("details li").first()).toContainText("is outdated");
    }
    await expect(panel(page).locator(".qwhy")).toHaveCount(0);
    await expect(panel(page).locator(".btn.primary")).toHaveCount(1);
    await expect(panel(page).locator(".todo .do").first().locator(".btn.primary")).toBeVisible();
  }
});

test("marking the links of an element as reviewed goes on in the queue", async ({ page, open, ui }) => {
  // A target that changes after it was linked gives its source a link to review.
  for (const id of await targets(ui, 1)) {
    await changeOutside(ui, id);
  }
  await open("/q/links");
  await page.reload();
  const id = await idOf(page, 0);
  await shows(page, id);
  const total = await page.locator(".list .it").count();
  const links = (await ui.run("hint.list", { ref: id, limit: 100, kind: ["relation.outdated"] })).hints;
  const lines = panel(page).locator('.todo .do[data-code="relation.outdated"]');
  // One line for each element that changed, which its name opens; the other pages of the element have them too.
  const names = [...new Set(links.map(({ targetTitle = "" }) => targetTitle))];
  await expect(lines).toHaveCount(names.length);
  for (const [at, name] of names.entries()) {
    await expect(lines.nth(at).getByRole("heading")).toContainText(/ has changed$/u);
    await expect(lines.nth(at).getByRole("heading").getByRole("link")).toContainText(name);
    await expect(lines.nth(at)).not.toContainText(/derives-from|Git cannot tell/u);
  }
  await page.locator(".etabs").getByRole("link", { name: "Impact" }).click();
  await expect(lines).toHaveCount(names.length);
  await page
    .locator(".etabs")
    .getByRole("link", { name: /^Element/ })
    .click();
  await expect(panel(page).locator(".card")).toBeVisible();
  for (let left = names.length; left > 0; left -= 1) {
    await expect(lines).toHaveCount(left);
    await lines.first().getByRole("button", { name: "Still fits" }).click();
  }
  await expect(page.locator("[data-flash]")).toContainText("as reviewed.");
  await expect(page.locator(".list .it")).toHaveCount(total - 1);
  const { hints } = await ui.run("hint.list", { ref: id, limit: 100, kind: ["relation.outdated"] });
  expect(hints).toEqual([]);
});

test("on a narrow window the list comes first and the element has a way back to its row", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/q/missing-relation");
  const title = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  await expect(panel(page)).toHaveCount(0);
  const row = page.locator(".list .it").first();
  await row.click();
  await expect(panel(page).locator(".card")).toBeVisible();
  await expect(page.locator(".list")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await panel(page)
    .getByRole("link", { name: `Back to ${title}` })
    .click();
  await expect(page.locator(".list")).toBeVisible();
  await expect(row).toBeFocused();
  // A window that becomes wide gets the element beside the list.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panel(page).locator(".card")).toBeVisible();
});

test("an approved requirement whose check failed leads the ones not fully verified", async ({
  page,
  open,
  ui,
}) => {
  // One that is verified, so that only the failed check brings it into the queue.
  const { partial = [] } = await ui.run("element.list", {
    fields: ["title"],
    selection: { where: { all: [{ status: ["approved"] }, { verification: ["verified"] }] } },
    limit: 1,
  });
  const ref = partial[0]?.id ?? "none";
  await ui.run("evidence.record", {
    ref,
    kind: "verification",
    method: "test",
    result: "failed",
    item: "build 1",
    testCase: "fails",
  });
  await open("/q/approved-no-evidence");
  await shows(page, ref);
  expect(await idOf(page, 0)).toBe(ref);
  await expect(page.locator(".list .it").first()).toContainText("Failed, ");
});
