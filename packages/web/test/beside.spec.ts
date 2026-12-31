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
  await page.locator('.pop details[data-open-key="status"] summary').click();
  // An element whose status is marked invalid stands folded in the whole list.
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
