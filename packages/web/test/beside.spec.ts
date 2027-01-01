// A list beside one of its elements: it opens with its first one, stays while the person goes from row to row and
// follows links, and can take the whole page as a table. A narrow window shows the list or the element.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Run } from "./start-ui.js";
import { drawn, expect, test } from "./fixtures.js";

const pane = (page: Page) => page.locator(".lv");
const rows = (page: Page) => pane(page).locator(".it");
const current = (page: Page) => pane(page).locator('.it[aria-current="true"]');
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const control = (page: Page, key: string) => page.locator(`.fbar [data-ctl="${key}"]`);
const titleOf = async (page: Page, at: number): Promise<string> =>
  (await rows(page).nth(at).locator(".t").textContent()) ?? "";

/** The list of the requirements, which have evidence and relations. */
async function requirements(run: Run): Promise<string> {
  const { types } = await run("metamodel.get", {});
  const { types: counted } = await run("element.facets", {});
  const type = types.find(
    (t) => t.meaning === "requirement" && !t.abstract && counted.some((c) => c.key === t.key && c.count > 3),
  );
  if (type === undefined) {
    throw new Error("The workspace has no type with a few requirements");
  }
  return `/l/type/${encodeURIComponent(type.key)}`;
}

test("a list opens beside its first element, and stays with the tab from row to row", async ({
  page,
  open,
  ui,
}) => {
  await open(await requirements(ui.run));
  await expect(title(page)).toHaveText(await titleOf(page, 0));
  await expect(current(page)).toHaveAttribute(
    "data-id",
    (await rows(page).first().getAttribute("data-id")) ?? "",
  );
  // The rail marks the list, and the list itself is not drawn again.
  await expect(page.locator('.rail [aria-current="page"]')).toHaveCount(1);
  await pane(page).evaluate((x) => {
    x.dataset["same"] = "";
  });
  await rows(page).nth(2).click();
  await expect(title(page)).toHaveText(await titleOf(page, 2));
  await expect(current(page)).toHaveAttribute(
    "data-id",
    (await rows(page).nth(2).getAttribute("data-id")) ?? "",
  );

  await page.locator(".etabs").getByRole("link", { name: "Evidence" }).click();
  await expect(title(page)).toHaveText(`Evidence: ${await titleOf(page, 2)}`);
  await rows(page).nth(1).click();
  await expect(title(page)).toHaveText(`Evidence: ${await titleOf(page, 1)}`);
  await expect(page).toHaveURL(/#\/evidence\//);
  await expect(page.locator(".lv[data-same]")).toBeVisible();
});

test("a list takes the whole page as a table, and leads back to the element", async ({ page, open, ui }) => {
  await open(await requirements(ui.run));
  await rows(page).nth(2).click();
  const shown = await titleOf(page, 2);
  await expect(title(page)).toHaveText(shown);
  await page.getByRole("link", { name: "Table", exact: true }).click();
  await expect(page.getByRole("group", { name: "Sort by column" })).toBeVisible();
  await expect(rows(page).nth(2)).toBeFocused();
  await page.getByRole("link", { name: "Side by side" }).click();
  await expect(title(page)).toHaveText(shown);
  await expect(current(page)).toHaveCount(1);
});

test("narrowing the list keeps the element it still has, and else leads on to its first one", async ({
  page,
  open,
  ui,
}) => {
  const route = await requirements(ui.run);
  await open(route);
  const all = Number(await page.locator(".count").getAttribute("data-count"));
  await control(page, "filter").click();
  // The status, the first facet, stands open; an element whose status is marked invalid stands folded in the list.
  const { statuses } = await ui.run("metamodel.get", {});
  const valid = statuses
    .filter((s) => s.invalid !== true)
    .map((s) => `[data-value='${JSON.stringify(s.key)}']`);
  const value = page
    .locator('.pop [data-facet="status"]')
    .and(page.locator(valid.join(", ")))
    .first();
  await value.click();
  await expect(page.locator(".count")).not.toHaveAttribute("data-count", String(all));
  await expect(title(page)).toHaveText(await titleOf(page, 0));
  await expect(current(page)).toHaveCount(1);
  // The values stay open for the next one.
  await expect(value).toBeFocused();
  const kept = await title(page).textContent();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(all));
  await expect(title(page)).toHaveText(kept ?? "");
});

test("saving the list and narrowing it leave what is typed beside it, and the tab", async ({
  page,
  open,
  ui,
}) => {
  await open(await requirements(ui.run));
  await rows(page).nth(2).click();
  await page.locator(".etabs").getByRole("link", { name: "Evidence" }).click();
  await expect(title(page)).toHaveText(`Evidence: ${await titleOf(page, 2)}`);
  const shown = (await title(page).textContent()) ?? "";
  const recordButton = page.locator(".rec-open");
  if (await recordButton.isVisible()) {
    await recordButton.click();
  }
  const note = page.locator(".epanel form").getByRole("textbox", { name: "Item under test" });
  await note.fill("Seen on the bench.");
  await control(page, "sort").click();
  await page.locator('.pop [data-choice="title"]').click();
  await expect(control(page, "sort")).toHaveText("Sorted by title");
  await expect(title(page)).toHaveText(shown);
  await expect(note).toHaveValue("Seen on the bench.");

  await control(page, "save").click();
  await page.getByRole("button", { name: "Save as filter" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Beside");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Beside" })).toBeVisible();
  await expect(title(page)).toHaveText(shown);
  await ui.run("filter.delete", { name: "Beside", confirm: true });
});

test("a choice in the list is taken back when the person stays with the text not saved", async ({
  page,
  open,
}) => {
  await open("/l/all");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Title", exact: true }).press("End");
  await page.keyboard.type(" more");
  await control(page, "filter").click();
  await page.locator('.pop details[data-open-key="type"] summary').click();
  const value = page.locator('.pop [data-facet="type"]').first();
  await value.click();
  await page.getByRole("dialog").getByRole("button", { name: "Keep editing" }).click();
  await control(page, "filter").click();
  const facet = page.locator('.pop details[data-open-key="type"]');
  if ((await facet.getAttribute("open")) === null) {
    await facet.locator("summary").click();
  }
  await expect(value).not.toBeChecked();
  await expect(page).toHaveURL(/from=%2Fl%2Fall$/);
});

test("an element opened from the table's address stands beside the list, with the way to the table", async ({
  page,
  open,
  ui,
}) => {
  // As a new element started from the table is, which leads back to it.
  const list = `${await requirements(ui.run)}?table=1`;
  const { partial = [] } = await ui.run("element.list", { fields: ["title"], limit: 1 });
  await open(`/e/${partial[0]?.shortId ?? ""}?from=${encodeURIComponent(list)}`);
  await expect(page.getByRole("link", { name: "Side by side" })).toHaveCount(0);
  await page.getByRole("link", { name: "Table", exact: true }).click();
  await expect(page.getByRole("group", { name: "Sort by column" })).toBeVisible();
});

test("a list without an element keeps its column, with the filter that emptied it", async ({
  page,
  open,
}) => {
  await open("/l/all?type=nothing-of-this-type");
  await expect(pane(page).locator(".empty")).toBeVisible();
  await expect(title(page)).toHaveText("All elements");
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(current(page)).toHaveCount(1);
});

test("the list stays beside elements reached by links, and the way back keeps it", async ({
  page,
  open,
  ui,
}) => {
  const { partial = [] } = await ui.run("element.list", {
    fields: ["title", "relations"],
    limit: 5000,
    selection: { where: { invalid: false } },
  });
  const related = (id: string | undefined, not: string): string | undefined =>
    partial
      .find((e) => e.id === id)
      ?.relations?.find(
        (r) =>
          r.meaning === "derivation" && r.id !== id && r.id !== not && partial.some((e) => e.id === r.id),
      )?.id;
  // Two links in a row: from an element to a related one, and from that to a third.
  const [first, second, third] =
    partial
      .map((e) => [e.id, related(e.id, ""), related(related(e.id, ""), e.id)] as const)
      .find(([, b, c]) => b !== undefined && c !== undefined) ?? [];
  const nameOf = (id: string | undefined): string => partial.find((e) => e.id === id)?.title ?? "";
  await open("/l/all");
  await pane(page)
    .locator(`.it[data-id="${first ?? ""}"]`)
    .click();
  for (const id of [second, third]) {
    await expect(page.locator(`#card[data-id]`)).toBeVisible();
    await page
      .locator(`.epanel a[data-id="${id ?? ""}"]`)
      .first()
      .click();
    await expect(title(page)).toHaveText(nameOf(id));
    await expect(pane(page)).toBeVisible();
  }
  await page.locator(".topbar .back").click();
  await expect(title(page)).toHaveText(nameOf(second));
  await expect(pane(page)).toBeVisible();
  // The address keeps the page before and the list. Beside the list there is no way back to it.
  await expect(page.locator(".topbar .back")).toBeHidden();
});

test("without a list the way back ends at the element it began at", async ({ page, open, ui }) => {
  const { partial = [] } = await ui.run("element.list", { fields: ["title"], limit: 3 });
  const [a, b, c] = partial.map((e) => e.shortId);
  const from = encodeURIComponent(`/e/${b ?? ""}`);
  await open(`/e/${c ?? ""}?from=${from}&list=${encodeURIComponent(`/e/${a ?? ""}`)}`);
  await expect(pane(page)).toHaveCount(0);
  for (const at of [1, 0]) {
    await page.locator(".topbar .back").click();
    await expect(title(page)).toHaveText(partial[at]?.title ?? "");
  }
});

test("on a phone the menu lies over the element", async ({ page, open, ui }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { partial = [] } = await ui.run("element.list", { fields: ["title"], limit: 1 });
  await open(`/e/${partial[0]?.shortId ?? ""}`);
  const before = await title(page).boundingBox();
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.locator(".rail")).toHaveCSS("position", "fixed");
  expect(await title(page).boundingBox()).toEqual(before);
});

test("a narrow window shows the list or the element", async ({ page, open }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await open("/l/all");
  await drawn(page, "/l/all");
  const name = await titleOf(page, 1);
  await rows(page).nth(1).click();
  await expect(title(page)).toHaveText(name);
  await expect(pane(page)).toBeHidden();
  await page.getByRole("link", { name: "Back to All elements" }).click();
  await expect(rows(page).nth(1)).toBeFocused();
  // Once it is wide, the list gets an element beside it.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(current(page)).toHaveCount(1);
});

test("a list beside an element has no WCAG 2.1 AA violations", async ({ page, open }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open("/l/all?group=status");
  await control(page, "filter").click();
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`)).toEqual([]);
});

test("what leads to an element stands in rows below its text, a long group folded", async ({
  page,
  open,
  ui,
}) => {
  const { elements } = await ui.run("data.export", {});
  const incoming = elements.flatMap((e) =>
    e.relations.filter((r) => r.direction === "out" && r.property !== true).map((r) => `${r.kind}\n${r.id}`),
  );
  const many = incoming.find((key) => incoming.filter((x) => x === key).length > 9);
  const need = elements.find((e) => e.id === many?.split("\n")[1]);
  test.skip(need === undefined, "No element has more than nine incoming relations.");
  await open(`/e/${need?.id ?? ""}?from=${encodeURIComponent("/l/all")}`);
  const top = async (at: string): Promise<number> => (await page.locator(at).first().boundingBox())?.y ?? 0;
  const more = page.locator(".col-right .more").first();
  await expect(more).toBeVisible();
  expect(await top(".col-right")).toBeGreaterThan(await top("#card .prose"));
  expect(await top("#card .meta")).toBeGreaterThan(await top(".col-right"));
  const nodes = page.locator(".col-right .nodes.folded").first().locator(".node");
  const count = await nodes.count();
  await expect(nodes.filter({ visible: true })).toHaveCount(8);
  await expect(more).toHaveText(`Show all ${String(count)}`);
  const folded = await page.locator(".col-right .more").count();
  await more.click();
  await expect(page.locator(".col-right .more")).toHaveCount(folded - 1);
  await expect(page.locator(".col-right .node:focus")).toHaveCount(1);
  // The page drawn again leaves the group open.
  await page.locator(".etabs").getByRole("link", { name: "Impact" }).click();
  await page.locator(".etabs").getByRole("link", { name: "Element" }).click();
  await expect(page.locator("#card")).toBeVisible();
  await expect(page.locator(".col-right .more")).toHaveCount(folded - 1);
  // While the element is written, the bar with Save stays in reach, also where the relations fill the window.
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  expect(await top("#card .meta")).toBeGreaterThan(420);
  await expect(page.locator(".wr-bar")).toBeInViewport({ ratio: 1 });
});

test("the menu of the workspace lies over the list beside the element", async ({ page, open }) => {
  await open("/l/all");
  await expect(title(page)).toBeVisible();
  await page.locator('[data-ctl="workspace-menu"]').click();
  const menu = page.locator(".rail-foot .pop");
  await expect(menu).toBeVisible();
  const isOnTop = await menu.evaluate((pop) => {
    const { right, top, height } = pop.getBoundingClientRect();
    return pop.contains(document.elementFromPoint(right - 4, top + height / 2));
  });
  expect(isOnTop).toBe(true);
});
