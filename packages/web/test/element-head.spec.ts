// What the pages of one element share: the head and the actions in one place, and the way to the previous and the next
// element of the list it was opened from.
import { expect, test } from "./fixtures.js";

const refOf = (e: { identifier?: string; shortId?: string; id: string }): string =>
  e.identifier ?? e.shortId ?? e.id;

/** The route of the address `hash` without its way back. */
const parted = (hash: string): string => hash.slice(1).replace(/\?.*$/, "");

test("the pages of an element share one head, in the same place", async ({ page, open, ui }) => {
  const mm = await ui.run("metamodel.get", {});
  const type = mm.types.filter((t) => t.meaning === "requirement" && !t.abstract).map((t) => t.key);
  const { partial = [] } = await ui.run("element.list", {
    limit: 1,
    fields: ["identifier", "title"],
    selection: { where: { type } },
  });
  const [e] = partial;
  if (e === undefined) {
    throw new Error("The workspace has no requirement");
  }
  await open(`/e/${refOf(e)}`);
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText(e.title ?? "");
  const place = await title.boundingBox();
  const kick = await page.locator(".ehead .kick").textContent();
  for (const [tab, name] of [
    ["Evidence", "Evidence"],
    ["Trace graph", "Trace graph"],
    ["Impact", "Impact of a change"],
  ] as const) {
    await page.locator(".etabs").getByRole("link", { name: tab }).click();
    // The page's own name is there for a screen reader.
    await expect(title).toHaveText(`${name}: ${e.title ?? ""}`);
    expect(await title.boundingBox()).toEqual(place);
    await expect(page.locator(".ehead .kick")).toHaveText(kick ?? "");
    await expect(page.locator(".el-acts").getByRole("link", { name: "Edit" })).toBeVisible();
  }
  // Its package leads to the list as the rail does, which marks it.
  const [pack] = await page.locator(".ehead .pks a").all();
  if (pack !== undefined) {
    const name = (await pack.textContent()) ?? "";
    await pack.click();
    await expect(
      page.getByRole("navigation", { name: "Workspace" }).locator('[aria-current="page"]'),
    ).toContainText(name);
  }
});

test("the tabs stand below the title, the one of the evidence with how many criteria are verified", async ({
  page,
  open,
  ui,
}) => {
  const { elements } = await ui.run("data.export", {});
  const criteriaOf = (e: (typeof elements)[number]) =>
    e.verification?.find((v) => v.view === "core")?.criteria;
  const e = elements.find((x) => criteriaOf(x) !== undefined);
  test.skip(e === undefined, "No element has criteria with a verification status.");
  await open(`/e/${e?.id ?? ""}`);
  const title = await page.getByRole("heading", { level: 1 }).boundingBox();
  const tabs = page.locator(".etabs");
  expect((await tabs.boundingBox())?.y).toBeGreaterThan((title?.y ?? 0) + (title?.height ?? 0));
  const { verified, total } = (e === undefined ? undefined : criteriaOf(e)) ?? {};
  await expect(tabs.getByRole("link", { name: "Evidence" })).toHaveAccessibleName(
    `Evidence ${String(verified)} of ${String(total)} criteria verified`,
  );
});

test("an element opened from a list leads to the previous and the next one of that list", async ({
  page,
  open,
}) => {
  await open("/l/all");
  // Beside the list, which has its elements whose status is marked invalid folded at the end.
  const rows = page.locator(".lv a.it");
  await expect(rows.nth(2)).toBeVisible();
  const total = await rows.count();
  const ids = await rows.evaluateAll((links) => links.map((x) => x.getAttribute("href")));
  await rows.nth(1).click();
  const walk = page.locator(".topbar .walk");
  await expect(walk.locator(".pos")).toHaveText(`2 of ${String(total)}`);
  // The focus stays on the button, so that the keyboard walks on.
  const next = walk.getByRole("link", { name: /^Next: / });
  await next.press("Enter");
  await expect(walk.locator(".pos")).toHaveText(`3 of ${String(total)}`);
  await expect(page).toHaveURL(new RegExp(`${(ids[2] ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  await expect(next).toBeFocused();
  // Every page of the element keeps the way: the evidence of the next element follows its evidence.
  await page.locator(".etabs").getByRole("link", { name: "Impact" }).click();
  await walk.getByRole("link", { name: /^Previous: / }).click();
  await expect(walk.locator(".pos")).toHaveText(`2 of ${String(total)}`);
  await expect(page).toHaveURL(/#\/impact\//);
  // The first element has no previous one.
  await walk.getByRole("link", { name: /^Previous: / }).click();
  await expect(walk.getByRole("link", { name: /^Previous: / })).toHaveCount(0);
  // The list is in the address, so it is there again after a reload.
  await page.reload();
  await expect(walk.locator(".pos")).toHaveText(`1 of ${String(total)}`);
  // Without a list there is nothing to walk along.
  const alone = parted(new URL(page.url()).hash);
  await open(alone);
  await expect(page.locator(".ehead h1")).toBeVisible();
  await expect(walk).toHaveCount(0);
});

test("an element keeps its place in the list when its ID changes", async ({ page, open, ui }) => {
  const mm = await ui.run("metamodel.get", {});
  const key = mm.properties.find((p) => p.meaning === "identifier")?.key;
  test.skip(key === undefined, "The elements have no identifiers.");
  await open("/l/all");
  const row = page.locator(".lv a.it").nth(1);
  const id = (await row.getAttribute("data-id")) ?? "";
  const { element } = await ui.run("element.get", { ref: id });
  const before = element.identifier ?? "";
  test.skip(before === "", "The element has no identifier.");
  await row.click();
  const place = page.locator(".topbar .walk .pos");
  await expect(place).toHaveText(/^2 of /);
  await page
    .locator(".topbar .walk")
    .getByRole("link", { name: /^Next: / })
    .click();
  await expect(place).toHaveText(/^3 of /);
  await ui.run("element.update", { ref: id, set: { [key ?? ""]: `${before}9` } });
  try {
    const previous = page.locator(".topbar .walk").getByRole("link", { name: /^Previous: / });
    await expect(previous).toHaveAccessibleName(new RegExp(`${before}9`));
    await previous.click();
    await expect(place).toHaveText(/^2 of /);
  } finally {
    await ui.run("element.update", { ref: id, set: { [key ?? ""]: before } });
  }
});

test("from the overview, previous and next stay in the queue of the element", async ({ page, open }) => {
  await open();
  const list = page.locator("#main [data-walk]").first();
  const total = await list.locator("a.it").count();
  await list.locator("a.it").first().click();
  await expect(page.locator(".ehead h1")).toBeVisible();
  await expect(page.locator(".topbar .walk .pos")).toHaveText(total < 2 ? [] : [`1 of ${String(total)}`]);
});
