// The page of a queue: its list with one element whole beside it, and deciding one after the other. A status is set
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
const panel = (page: Page) => page.locator(".qpanel");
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
  await panel(page).evaluate((x: HTMLElement) => {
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
  await expect(panel(page).locator(".qpos")).toHaveText(`1 of ${String(total)}`);
  await expect(page.getByRole("button", { name: "Previous" })).toBeDisabled();
  const next = page.getByRole("button", { name: "Next" });
  await next.press("Enter");
  await shows(page, second);
  // The button keeps the focus, the row is marked, and the live region names the element and its place.
  await expect(next).toBeFocused();
  await expect(current(page)).toHaveAttribute("data-id", second);
  await expect(panel(page).locator(".qpos")).toHaveText(`2 of ${String(total)}`);
  await expect(page.locator("#live")).toContainText(`, 2 of ${String(total)}`);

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
  await expect(next).toBeDisabled();

  // On a narrow window the list is hidden, so going back gives the heading the focus and not a row.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Previous" }).click();
  await shows(page, await idOf(page, total - 2));
  await page.goBack();
  await shows(page, await idOf(page, total - 1));
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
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
  await expect(page.locator(".list [data-flash]")).toContainText(
    `${element.identifier ?? `“${element.title}”`} is now ${statusName(after)}. Next: `,
  );
  await expect(page.locator("#live")).toContainText(`is now ${statusName(after)}. Next: `);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.locator(".list .it")).toHaveCount(total - 1);
  await expect(page.locator(`.list .it[data-id="${id}"]`)).toHaveCount(0);

  // The address of the element that was decided says that it is no longer in the queue.
  await open(`${DRAFTS}/${element.identifier ?? element.shortId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Not in this queue" })).toBeVisible();
  await expect(panel(page).getByRole("link", { name: "Open page" })).toBeVisible();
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
  await expect(page.locator(".list [data-flash]")).toContainText("is now ");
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

test("an element that got another ID on its page is shown in the queue on the way back", async ({
  page,
  open,
  ui,
}) => {
  await open(DRAFTS);
  const id = await idOf(page, 0);
  await shows(page, id);
  const mm = await ui.run("metamodel.get", {});
  const key = mm.properties.find((p) => p.meaning === "identifier")?.key ?? "";
  await panel(page).getByRole("link", { name: "Edit" }).click();
  await page.locator(`[data-ctl="val-${key}"]`).click();
  await page.keyboard.type("SR-9999");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/#\/e\/SR-9999\?/);
  await page.locator(".topbar .back").click();
  await shows(page, id);
  await expect(page).toHaveURL(/#\/q\/drafts\/SR-9999$/);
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

test("a queue that no status settles shows ReqSeq's message above the element and the action that fits", async ({
  page,
  open,
  ui,
}) => {
  const { hints } = await ui.run("hint.list", { limit: 5000 });
  const cases = [
    { queue: "missing-relation", code: "relation.too-few", action: "Edit", to: /^#\/e\// },
    { queue: "evidence-outdated", code: "evidence.outdated", action: "Evidence", to: /^#\/evidence\// },
  ];
  const found = cases.filter((c) => hints.some((x) => x.code === c.code));
  expect(found.length).toBeGreaterThan(0);
  for (const c of found) {
    await open(`/q/${c.queue}`);
    const id = await idOf(page, 0);
    await shows(page, id);
    const messages = hints.filter((x) => x.code === c.code && x.elementId === id).map((x) => x.message);
    await expect(panel(page).locator(".qbody > .problems li")).toHaveText(messages);
    // The message is told once, and only the action that fits stands out.
    await expect(panel(page).locator(`.probs li[data-code="${c.code}"]`)).toHaveCount(0);
    await expect(panel(page).locator(".btn.primary")).toHaveText(c.action);
    await expect(panel(page).locator(".btn.primary")).toHaveAttribute("href", c.to);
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
  const review = panel(page).locator(".qbody > .dsec");
  await expect(review.getByRole("heading", { name: "Links to review" })).toBeVisible();
  // Each link is told here, and not again among the problems of the element.
  await expect(panel(page).locator('.probs li[data-code="relation.outdated"]')).toHaveCount(0);
  await review.getByRole("button", { name: /^Mark \d+ links? as reviewed$/ }).click();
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
  await panel(page).getByRole("link", { name: title, exact: true }).click();
  await expect(page.locator(".list")).toBeVisible();
  await expect(row).toBeFocused();
  // A window that becomes wide gets the element beside the list.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panel(page).locator(".card")).toBeVisible();
});
