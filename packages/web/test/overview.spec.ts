// The overview and its queues: what needs a look or a decision, as ReqSeq counts it.
import { expect, test } from "./fixtures.js";

const elementsWith = (hints: readonly { code: string; elementId?: string }[], code: string): number =>
  new Set(hints.filter((h) => h.code === code).map((h) => h.elementId)).size;

test("the overview shows the open work as ReqSeq counts it", async ({ page, open, ui }) => {
  const { degree } = await ui.run("evidence.degree", {});
  const { hints } = await ui.run("hint.list", { limit: 5000 });
  await open();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  // The verification sentence is ReqSeq's own count.
  await expect(page.locator(".headline")).toHaveText(
    new RegExp(
      `^${String(degree.counts.verified + degree.counts.indirect)} of ${String(degree.total)} .+ are verified\\.$`,
    ),
  );
  const rail = page.getByRole("navigation", { name: "Workspace" });
  const outdated = elementsWith(hints, "evidence.outdated");
  const missing = elementsWith(hints, "relation.too-few");
  if (outdated > 0) {
    await expect(rail.getByRole("link", { name: /Evidence outdated/ })).toContainText(String(outdated));
    await expect(page.getByRole("heading", { level: 2, name: /Evidence outdated/ })).toBeVisible();
  }
  if (missing > 0) {
    await expect(rail.getByRole("link", { name: /Missing a required relation/ })).toContainText(
      String(missing),
    );
  }
  // Every queue with something in it has its group, with its count.
  const groups = page.locator(".lscroll h2.group");
  expect(await groups.count()).toBeGreaterThan(0);
  for (const group of await groups.all()) {
    const key = ((await group.locator("a").getAttribute("href")) ?? "").split("/").pop() ?? "";
    await expect(rail.locator(`[data-num="q:${key}"]`)).toHaveText(
      (await group.locator("b").textContent()) ?? "",
    );
  }
});

test("a queue lists its elements, and a row opens the element with the way back", async ({
  page,
  open,
  ui,
}) => {
  const { statuses } = await ui.run("metamodel.get", {});
  const initial = statuses.filter((s) => s.initial === true).map((s) => s.key);
  const { partial = [] } = await ui.run("element.list", {
    limit: 5000,
    fields: ["title"],
    selection: { where: { status: initial } },
  });
  await open("/q/drafts");
  const title = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  await expect(page.locator(".it")).toHaveCount(partial.length);
  const row = page.locator(".it").first();
  const rowTitle = (await row.locator(".t").textContent()) ?? "";
  await row.click();
  await expect(page.getByRole("heading", { level: 1, name: rowTitle })).toBeVisible();
  await page.getByRole("link", { name: `Back to ${title}` }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
});

test("the overview links each group to its whole queue", async ({ page, open }) => {
  await open();
  const group = page.locator(".lscroll h2.group a").first();
  const name = (await group.textContent()) ?? "";
  const href = (await group.getAttribute("href")) ?? "";
  await group.click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  // The rail may show a shorter name for the queue ("Not fully verified"), so it is matched by its link.
  await expect(
    page.getByRole("navigation", { name: "Workspace" }).locator('[aria-current="page"]'),
  ).toHaveAttribute("href", href);
});

test("the overview counts the changes since the newest baseline and opens their list", async ({
  page,
  open,
  ui,
}) => {
  const { baseline } = await ui.run("baseline.changes", { limit: 1 });
  await open();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  const since = page.locator(".ov-since");
  if (baseline === undefined) {
    await expect(since).toHaveCount(0);
    return;
  }
  await expect(since.getByRole("heading", { name: `Since baseline ${baseline.name}` })).toBeVisible();
  // The same count as the rail, from the same command.
  const { counts } = baseline;
  const count = counts.changed + counts.superseded + (counts.added ?? 0) + (counts.removed ?? 0);
  await expect(since).toContainText(
    count === 0 ? "Nothing has changed" : `${String(count)} ${count === 1 ? "change" : "changes"} since`,
  );
  if (count > 0) {
    await expect(
      page.getByRole("navigation", { name: "Workspace" }).locator('[data-num="q:changes"]'),
    ).toHaveText(String(count));
  }
  await since.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1, name: `Changes since ${baseline.name}` })).toBeVisible();
});

test("the overview lists the packages with something open, most open first, each with the list of it", async ({
  page,
  open,
  ui,
}) => {
  const { types, statuses } = await ui.run("metamodel.get", {});
  const typed = types.filter((t) => t.meaning === "package" && !t.abstract).map((t) => t.key);
  const invalid = new Set(statuses.filter((s) => s.invalid === true).map((s) => s.key));
  const { partial = [] } = await ui.run("element.list", {
    limit: 5000,
    fields: ["title", "status"],
    selection: { where: { type: typed } },
  });
  const packages = await Promise.all(
    partial
      .filter((p) => !invalid.has(p.status ?? ""))
      .map(async (p) => {
        const { degree } = await ui.run("evidence.degree", { selection: { package: p.id } });
        const { failed, outdated, open: unverified } = degree.counts;
        return { title: p.title ?? "", total: degree.total, open: failed + outdated + unverified };
      }),
  );
  const left = packages.filter((p) => p.open > 0);
  expect(left.length).toBeGreaterThan(0);
  await open();
  const section = page.getByRole("region", { name: "Where something is open" });
  const rows = section.getByRole("listitem");
  await expect(rows).toHaveCount(left.length);
  expect((await rows.locator(".pv").allTextContents()).map((text) => parseInt(text, 10))).toEqual(
    left.map((p) => p.open).sort((a, b) => b - a),
  );
  for (const { title, open: count, total } of left) {
    await expect(section.getByRole("link", { name: title })).toContainText(
      `${String(count)} of ${String(total)} open`,
    );
  }
  for (const { title } of packages.filter((p) => p.total > 0 && p.open === 0)) {
    await expect(section.locator(".note")).toContainText(title);
  }
  // A package opens the list of exactly its open elements.
  const first = section.getByRole("link").first();
  const count = parseInt((await first.locator(".pv").textContent()) ?? "", 10);
  await first.click();
  await expect(page.locator("#main .it")).toHaveCount(count);
});

test("where the panel is hidden, the list header still counts the verified requirements and the changes", async ({
  page,
  open,
  ui,
}) => {
  const { degree } = await ui.run("evidence.degree", {});
  const { baseline } = await ui.run("baseline.changes", { limit: 1 });
  await page.setViewportSize({ width: 1000, height: 800 });
  await open();
  await expect(page.locator(".ov")).toBeHidden();
  const mini = page.locator(".ov-mini");
  await expect(mini).toContainText(
    `${String(degree.counts.verified + degree.counts.indirect)} of ${String(degree.total)}`,
  );
  if (baseline === undefined) {
    await expect(mini.getByRole("link")).toHaveCount(0);
    return;
  }
  await mini.getByRole("link", { name: `since ${baseline.name}.` }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Changes since ${baseline.name}` })).toBeVisible();
});

test("the rail folds a section on its heading and all sections with one toggle, and keeps the page shown", async ({
  page,
  open,
}) => {
  await open();
  const rail = page.getByRole("navigation", { name: "Workspace" });
  const lists = rail.getByRole("button", { name: "Lists", exact: true });
  const inbox = rail.getByRole("button", { name: "Inbox", exact: true });
  await expect(lists).toHaveAttribute("aria-expanded", "true");
  await lists.click();
  await expect(lists).toHaveAttribute("aria-expanded", "false");
  await expect(rail.getByRole("link", { name: /^All elements/ })).toBeHidden();
  await lists.click();
  await expect(rail.getByRole("link", { name: /^All elements/ })).toBeVisible();

  // One toggle folds all; the folded Inbox keeps the link of the page shown.
  await rail.getByRole("button", { name: "Collapse all" }).click();
  await expect(inbox).toHaveAttribute("aria-expanded", "false");
  await expect(lists).toHaveAttribute("aria-expanded", "false");
  await expect(rail.locator('[aria-current="page"]')).toBeVisible();
  await expect(rail.getByRole("link", { name: /^All elements/ })).toBeHidden();

  // The folds last across a reload; the toggle then unfolds all.
  await page.reload();
  await expect(rail.getByRole("button", { name: "Inbox", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await rail.getByRole("button", { name: "Expand all" }).click();
  await expect(rail.getByRole("link", { name: /^All elements/ })).toBeVisible();
  await expect(rail.getByRole("button", { name: "Collapse all" })).toBeVisible();
});
