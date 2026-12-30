// Lists: every type and package, narrowed by facets, sorted and grouped, saved as a filter or a perspective,
// renamed and deleted; the search and the finder (⌘K). What each list holds is what ReqSeq lists.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Run } from "./start-ui.js";
import { expect, test } from "./fixtures.js";

/** Waits until the page drew the route it shows now (after a click changed the address). */
const settle = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => {
    const app = document.getElementById("app");
    return (
      app?.getAttribute("aria-busy") === "false" &&
      app.dataset["route"] === (location.hash.replace(/^#/, "") || "/q/overview")
    );
  });
};

const rows = (page: Page) => page.locator(".lscroll .it");
const options = (page: Page) => page.locator("#finder-list [role=option]");

/** The view the page lists in: the core where the workspace knows variants, as the page starts. */
async function viewOf(run: Run): Promise<{ view?: string }> {
  const mm = await run("metamodel.get", {});
  return mm.properties.some((p) => p.meaning === "validity") ? { view: "core" } : {};
}

/** The type with the most elements, and a status that only some of them have. */
async function typeAndStatus(run: Run): Promise<{ type: string; status: string; count: number }> {
  const view = await viewOf(run);
  const facets = await run("element.facets", { selection: view });
  const type = [...facets.types].sort((a, b) => b.count - a.count)[0];
  if (type === undefined) {
    throw new Error("The workspace has no elements");
  }
  const own = await run("element.facets", { selection: { ...view, where: { type: [type.key] } } });
  const status = own.statuses.find((s) => s.count < own.total) ?? own.statuses[0];
  if (status === undefined) {
    throw new Error("The type has no status");
  }
  return { type: type.key, status: status.key, count: own.total };
}

test("every list opens without errors", async ({ page, open, ui }) => {
  test.setTimeout(240_000);
  const facets = await ui.run("element.facets", {});
  const mm = await ui.run("metamodel.get", {});
  const packages = mm.properties.find((p) => p.meaning === "packages")?.key;
  const packageValues = facets.properties.find((p) => p.key === packages)?.values ?? [];
  const routes = [
    "/l/all",
    "/l/search",
    "/l/search?q=the",
    "/l/all?sort=hierarchy",
    "/l/all?group=status&sort=verification&order=desc",
    ...facets.types.map((t) => `/l/type/${encodeURIComponent(t.key)}`),
    ...packageValues.slice(0, 3).map((v) => `/l/package/${encodeURIComponent(String(v.value))}`),
  ];
  const problems: string[] = [];
  let seen: string[] = [];
  page.on("pageerror", (e) => seen.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) {
      seen.push(`${String(r.status())} ${new URL(r.url()).pathname}`);
    }
  });
  for (const route of routes) {
    seen = [];
    await open(route);
    if (seen.length > 0 || (await page.locator(".notice.bad:visible").count()) > 0) {
      problems.push(`${route}: ${seen.join(", ")}`);
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("a type lists its elements, and a facet narrows them by ReqSeq's counts", async ({ page, open, ui }) => {
  const { type, status, count } = await typeAndStatus(ui.run);
  await open(`/l/type/${encodeURIComponent(type)}`);
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(count));
  await expect(rows(page)).toHaveCount(count);
  const rail = page.getByRole("navigation", { name: "Workspace" });
  await expect(rail.locator('[aria-current="page"]')).toContainText(String(count));

  const narrowed = await ui.run("element.list", {
    limit: 5000,
    fields: ["title"],
    selection: { ...(await viewOf(ui.run)), where: { all: [{ type: [type] }, { status: [status] }] } },
  });
  const box = page.locator(`[data-facet="status"][data-value='${JSON.stringify(status)}']`);
  await box.check();
  await settle(page);
  await expect(rows(page)).toHaveCount(narrowed.total);
  await expect(page.locator(".chip")).toHaveCount(1);
  // The focus stays on the box the person used.
  await expect(page.locator(`[data-facet="status"][data-value='${JSON.stringify(status)}']`)).toBeFocused();
  // The other statuses of the type stay offered, so another one can be added.
  expect(await page.locator('[data-facet="status"]').count()).toBeGreaterThan(1);

  await page.locator(".chip").click();
  await settle(page);
  await expect(rows(page)).toHaveCount(count);
});

test("a pick of No value lists the elements of a type that has the property, and shows by name", async ({
  page,
  open,
  ui,
}) => {
  const view = await viewOf(ui.run);
  const all = await ui.run("element.facets", { selection: view });
  // The test workspaces have a property with values that some types lack (in spec/, for example the verification method).
  let key: string | undefined;
  let type: string | undefined;
  for (const t of all.types) {
    const own = await ui.run("element.facets", {
      selection: { ...view, where: { type: [t.key], subtypes: false } },
    });
    const p = all.properties.find(
      (x) => x.values !== undefined && x.count > 0 && !own.properties.some((o) => o.key === x.key),
    );
    if (p !== undefined) {
      key = p.key;
      type = t.key;
      break;
    }
  }
  if (key === undefined || type === undefined) {
    throw new Error("No property that some types lack");
  }
  const property = all.properties.find((x) => x.key === key);
  // Elements of a type without the property count in neither number.
  expect((property?.count ?? 0) + (property?.missing ?? 0)).toBeLessThan(all.total);
  await open(`/l/all?${new URLSearchParams({ [`p.${key}`]: "null" }).toString()}`);
  const chip = page.locator(".chips .chip");
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText("No value");
  await expect(chip).not.toContainText(`p.${key}`);
  await expect(page.locator(`[data-facet="p.${key}"][data-value="null"]`)).toBeChecked();
  // The pick lists exactly the elements the facet counted without a value (`unfilled`).
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(property?.missing));
  await chip.click();
  await settle(page);
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(all.total));

  // A type without the property picked as well: no element, and no count lists the property at all.
  await open(`/l/all?${new URLSearchParams({ type, [`p.${key}`]: "null" }).toString()}`);
  const propertyChip = page.locator(".chips .chip", { hasText: "No value" });
  await expect(propertyChip).toHaveCount(1);
  await expect(page.locator(".chips")).not.toContainText(`p.${key}`);
  await expect(page.locator(`[data-facet="p.${key}"][data-value="null"]`)).toBeChecked();
  await expect(page.locator(".count")).toHaveAttribute("data-count", "0");
});

test("a list sorts and groups as element.list does", async ({ page, open, ui }) => {
  const view = await viewOf(ui.run);
  const sorted = await ui.run("element.list", {
    selection: view,
    limit: 1,
    fields: ["title"],
    sort: [{ by: "title", order: "desc" }],
  });
  await open("/l/all");
  await page.locator('[data-ctl="sort"]').selectOption("title");
  await settle(page);
  await page.locator('[data-ctl="order"]').selectOption("desc");
  await settle(page);
  await expect(rows(page).first().locator(".t")).toHaveText(sorted.partial?.[0]?.title ?? "");

  const grouped = await ui.run("element.list", {
    selection: view,
    limit: 1,
    fields: ["title"],
    group: "status",
  });
  await page.locator('[data-ctl="group"]').selectOption("status");
  await settle(page);
  const heads = page.locator(".lscroll h2.group");
  await expect(heads).toHaveCount(grouped.groups?.length ?? 0);
  await expect(heads.first().locator("b")).toHaveText(String(grouped.groups?.[0]?.count ?? 0));
  expect(page.url()).toContain("group=status");
});

test("[SR-149/AK-yrzz] grouped by a property, the elements whose type does not have it stand in a last group of their own", async ({
  page,
  open,
  ui,
}) => {
  // The first choice property of the workspace's metamodel whose grouping has that group: each workspace has
  // a choice property that some of its types lack.
  const selection = await viewOf(ui.run);
  const grouped = async (group: string) =>
    ui.run("element.list", { selection, limit: 1, fields: ["title"], group });
  const choices = (await ui.run("metamodel.get", {})).properties.filter((p) => p.kind === "choice");
  let key: string | undefined;
  let listed: Awaited<ReturnType<typeof grouped>> | undefined;
  for (const property of choices) {
    const output = await grouped(property.key);
    if (output.groups?.at(-1)?.notOfType === true) {
      key = property.key;
      listed = output;
      break;
    }
  }
  expect(key).toBeDefined();
  const last = listed?.groups?.at(-1);
  await open(`/l/all?group=${encodeURIComponent(key ?? "")}`);
  const heads = page.locator(".lscroll h2.group");
  await expect(heads).toHaveCount(listed?.groups?.length ?? 0);
  await expect(heads.last()).toContainText("Not a property of the type");
  await expect(heads.last().locator("b")).toHaveText(String(last?.count ?? 0));
});

test("a list is saved as a filter, renamed and deleted", async ({ page, open, ui }) => {
  const { type, status } = await typeAndStatus(ui.run);
  await open(`/l/type/${encodeURIComponent(type)}?status=${encodeURIComponent(status)}`);
  const shown = await rows(page).count();
  await page.getByRole("button", { name: "Save as filter" }).click();
  const dialog = page.getByRole("dialog", { name: "Save as filter" });
  await dialog.getByLabel("Name").fill("Narrowed list");
  await dialog.getByRole("button", { name: "Save" }).click();
  await settle(page);
  await expect(page.getByRole("heading", { level: 1, name: "Narrowed list" })).toBeVisible();
  await expect(rows(page)).toHaveCount(shown);
  const rail = page.getByRole("navigation", { name: "Workspace" });
  const savedFilters = rail
    .getByRole("group", { name: "Lists", exact: true })
    .getByRole("group", { name: "Saved filters" });
  await expect(savedFilters.getByRole("link", { name: "Narrowed list" })).toBeVisible();
  const { filters } = await ui.run("filter.list", {});
  const saved = filters.find((f) => f.name === "Narrowed list");
  const listed = await ui.run("element.list", {
    limit: 5000,
    fields: ["title"],
    selection: { ...(await viewOf(ui.run)), filter: "Narrowed list" },
  });
  expect(saved).toBeDefined();
  expect(listed.total).toBe(shown);
  // The filter keeps the order the list stood in, though nobody chose it.
  expect(saved?.sort).toHaveLength(1);

  await page.getByRole("button", { name: "Rename" }).click();
  const rename = page.getByRole("dialog", { name: "Rename the saved filter" });
  await rename.getByLabel("New name").fill("Renamed list");
  await rename.getByRole("button", { name: "Rename" }).click();
  await settle(page);
  await expect(page.getByRole("heading", { level: 1, name: "Renamed list" })).toBeVisible();

  await page.getByRole("button", { name: "Delete" }).click();
  const remove = page.getByRole("dialog", { name: "Delete the saved filter?" });
  await expect(remove).toContainText("filters/");
  await remove.getByRole("button", { name: "Delete" }).click();
  await settle(page);
  await expect(page.getByRole("heading", { level: 1, name: "All elements" })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Renamed list" })).toHaveCount(0);
  expect((await ui.run("filter.list", {})).filters.map((f) => f.name)).not.toContain("Renamed list");
});

test("a perspective keeps the grouping, and its changes are saved into it", async ({ page, open, ui }) => {
  await open("/l/all?group=status");
  await page.getByRole("button", { name: "Save as perspective" }).click();
  const dialog = page.getByRole("dialog", { name: "Save as perspective" });
  await dialog.getByLabel("Name").fill("By status");
  await dialog.getByLabel("What it is for (optional)").fill("Every element by its status");
  await dialog.getByRole("button", { name: "Save" }).click();
  await settle(page);
  await expect(page.getByRole("heading", { level: 1, name: "By status" })).toBeVisible();
  await expect(page.getByText("Every element by its status")).toBeVisible();
  const stored = (await ui.run("perspective.list", {})).perspectives.find((p) => p.name === "By status");
  expect(stored?.group).toBe("status");
  const groups = (
    await ui.run("element.list", {
      selection: await viewOf(ui.run),
      limit: 1,
      fields: ["title"],
      perspective: "By status",
    })
  ).groups;
  await expect(page.locator(".lscroll h2.group")).toHaveCount(groups?.length ?? 0);

  await page.locator('[data-ctl="sort"]').selectOption("title");
  await settle(page);
  await page.getByRole("button", { name: "Save changes" }).click();
  // Saved, the page shows the perspective as stored, without the changes in its address.
  await expect(page).not.toHaveURL(/sort=/);
  await settle(page);
  const changed = (await ui.run("perspective.list", {})).perspectives.find((p) => p.name === "By status");
  expect(changed?.sort).toEqual([{ by: "title", order: "asc" }]);
  expect(changed?.description).toBe("Every element by its status");

  await page.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete the perspective?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await settle(page);
  expect((await ui.run("perspective.list", {})).perspectives.map((p) => p.name)).not.toContain("By status");
});

test("a perspective without a sort lists in the sort of its filter", async ({ page, open, ui }) => {
  await ui.run("filter.save", {
    name: "Titles down",
    where: { all: [] },
    sort: [{ by: "title", order: "desc" }],
  });
  await ui.run("perspective.save", { name: "Its filter's sort", filter: "Titles down", where: { all: [] } });
  const expected = await ui.run("element.list", {
    selection: { ...(await viewOf(ui.run)), filter: "Titles down" },
    limit: 1,
    fields: ["title"],
  });
  await open(`/l/perspective/${encodeURIComponent("Its filter's sort")}`);
  await expect(rows(page).first().locator(".t")).toHaveText(expected.partial?.[0]?.title ?? "");
  await expect(page.locator('[data-ctl="sort"] option:checked')).toHaveText("As saved (Title)");
  await ui.run("perspective.delete", { name: "Its filter's sort", confirm: true });
  await ui.run("filter.delete", { name: "Titles down", confirm: true });
});

test("a perspective lists in its own sort, over the sort of its filter", async ({ page, open, ui }) => {
  await ui.run("filter.save", {
    name: "Sorted filter",
    where: { all: [] },
    sort: [{ by: "title", order: "asc" }],
  });
  await ui.run("perspective.save", {
    name: "Own sort",
    filter: "Sorted filter",
    where: { all: [] },
    sort: [{ by: "title", order: "desc" }],
  });
  const expected = await ui.run("element.list", {
    selection: await viewOf(ui.run),
    perspective: "Own sort",
    limit: 1,
    fields: ["title"],
  });
  await open("/l/perspective/Own%20sort");
  await expect(rows(page).first().locator(".t")).toHaveText(expected.partial?.[0]?.title ?? "");
  await expect(
    page.getByRole("navigation", { name: "Workspace" }).locator('[aria-current="page"]'),
  ).toHaveText("Own sort");
  await ui.run("perspective.delete", { name: "Own sort", confirm: true });
  await ui.run("filter.delete", { name: "Sorted filter", confirm: true });
});

test("an unknown list goes to all elements", async ({ page, open }) => {
  await open("/q/overview");
  await page.evaluate(() => {
    location.hash = "#/l/nothing";
  });
  await expect(page.getByRole("heading", { level: 1, name: "All elements" })).toBeVisible();
});

test("the search finds elements by their words, and a row leads back to the search", async ({
  page,
  open,
  ui,
}) => {
  const { partial = [] } = await ui.run("element.list", {
    selection: await viewOf(ui.run),
    limit: 50,
    fields: ["title"],
  });
  const title = partial.map((e) => e.title ?? "").find((t) => t.split(" ").length >= 3) ?? "";
  const query = title.split(" ").slice(0, 3).join(" ");
  const hits = await ui.run("element.search", { query, limit: 1, selection: await viewOf(ui.run) });
  await open("/l/search");
  await page.getByRole("searchbox", { name: "Search for" }).fill(query);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await settle(page);
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(hits.total));
  const first = rows(page).first();
  await expect(first.locator(".t")).toHaveText(hits.hits[0]?.title ?? "");
  await expect(first.locator("mark").first()).toBeVisible();
  await first.click();
  await expect(page.getByRole("heading", { level: 1, name: hits.hits[0]?.title ?? "" })).toBeVisible();
  await page.getByRole("link", { name: `Back to Search for “${query}”` }).click();
  await settle(page);
  await expect(page.getByRole("searchbox", { name: "Search for" })).toHaveValue(query);
});

test("the finder opens a list or an element from any page", async ({ page, open, ui }) => {
  const { partial = [] } = await ui.run("element.list", {
    selection: await viewOf(ui.run),
    limit: 1,
    fields: ["title", "identifier"],
  });
  const target = partial[0];
  if (target === undefined) {
    throw new Error("The workspace has no elements");
  }
  await open("/q/overview");
  await page.keyboard.press("Control+k");
  const finder = page.getByRole("combobox", { name: "Find a list or an element" });
  await expect(finder).toBeFocused();
  await finder.fill("All elem");
  await expect(options(page).first()).toContainText("All elements");
  await page.keyboard.press("Enter");
  await settle(page);
  await expect(page.getByRole("heading", { level: 1, name: "All elements" })).toBeVisible();

  await page.keyboard.press("Control+k");
  await finder.fill(target.identifier ?? target.shortId);
  await expect(
    options(page)
      .filter({ hasText: new RegExp(escape(target.title ?? "")) })
      .first(),
  ).toBeVisible();
  await page.keyboard.press("ArrowDown");
  const active = page.locator('[role="option"][aria-selected="true"]');
  if (!((await active.textContent()) ?? "").includes(target.title ?? "")) {
    await options(page)
      .filter({ hasText: new RegExp(escape(target.title ?? "")) })
      .first()
      .click();
  } else {
    await page.keyboard.press("Enter");
  }
  await expect(page.getByRole("heading", { level: 1, name: target.title ?? "" })).toBeVisible();

  await page.keyboard.press("Control+k");
  await page.keyboard.press("Escape");
  await expect(finder).toHaveCount(0);
});

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

for (const scheme of ["light", "dark"] as const) {
  test(`the lists have no WCAG 2.1 AA violations (${scheme})`, async ({ page, open }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const problems: string[] = [];
    const check = async (where: string): Promise<void> => {
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      for (const v of result.violations) {
        problems.push(
          `${where}: ${v.id} ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" "))
            .join(" | ")}`,
        );
      }
    };
    await open("/l/all?group=status");
    await check("list");
    await open("/l/search?q=the");
    await check("search");
    await page.getByRole("button", { name: "Save as filter" }).click();
    await check("dialog");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Find a list or an element" }).fill("a");
    await check("finder");
    expect(problems, problems.join("\n")).toEqual([]);
  });
}

test("a phone shows the facets above the list without a side scroll", async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open("/l/all");
  await expect(page.getByRole("heading", { level: 1, name: "All elements" })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});

test("the options past the head of a facet open behind more and fold again with Show fewer", async ({
  page,
  open,
}) => {
  await open("/l/all");
  await settle(page);
  const more = page.locator(".ff details").first();
  test.skip((await more.count()) === 0, "No facet has more options than its head");
  const summary = more.locator("summary");
  // Opened by keyboard, the focus moves from the hidden summary to the first option it showed.
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(more.locator("input").first()).toBeFocused();
  const fewer = more.getByRole("button", { name: "Show fewer" });
  await expect(summary).toBeHidden();
  await fewer.click();
  await expect(more).not.toHaveAttribute("open");
  await expect(summary).toBeFocused();
});

test("the options shown of a facet stay shown while its list is narrowed", async ({ page, open }) => {
  await open("/l/all");
  const more = page.locator(".ff details").first();
  test.skip((await more.count()) === 0, "No facet has more options than its head");
  await more.locator("summary").click();
  await more.locator("input").nth(1).check();
  await settle(page);
  await expect(page).toHaveURL(/\/l\/all\?/);
  await expect(page.locator(".ff details[open]")).toHaveCount(1);
  // Another list starts folded.
  await open("/l/search?q=the");
  await expect(page.locator(".ff details[open]")).toHaveCount(0);
});

test("the finder closes when the browser goes back to another page", async ({ page, open }) => {
  await open("/l/all");
  await open("/q/overview");
  await page.keyboard.press("ControlOrMeta+k");
  const finder = page.getByRole("dialog", { name: "Find" });
  await expect(finder).toBeVisible();
  await page.goBack();
  await settle(page);
  await expect(finder).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "All elements" })).toBeFocused();
});

test("on a phone a list opens with its elements, and the facets fold behind a button", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/l/all");
  await expect(rows(page).first()).toBeInViewport();
  const box = page.locator("[data-facet]").first();
  await expect(box).toBeHidden();
  const fold = page.getByRole("button", { name: "Narrow the list" });
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await box.check();
  await settle(page);
  // The choice draws the page again; the facets stay open for the next one.
  await expect(page.locator("[data-facet]").first()).toBeChecked();
  await expect(page.locator(".chips .chip")).toHaveCount(1);
});

test("a list stands in the order of the identifiers, and its rows carry one line of marks", async ({
  page,
  open,
  ui,
}) => {
  const { type: key } = await typeAndStatus(ui.run);
  await open(`/l/type/${key}`);
  const mm = await ui.run("metamodel.get", {});
  const by = mm.properties.some((p) => p.meaning === "identifier") ? "identifier" : "title";
  const sorted = await ui.run("element.list", {
    selection: { ...(await viewOf(ui.run)), where: { type: [key], subtypes: false } },
    sort: [{ by, order: "asc" }],
    fields: ["title"],
    limit: 5,
  });
  const shown = await rows(page).evaluateAll((a) => a.slice(0, 5).map((x) => x.getAttribute("data-id")));
  expect(shown).toEqual((sorted.partial ?? []).map((e) => e.id));
  // Nothing is narrowed or sorted yet, so there is nothing to save.
  await expect(page.getByRole("button", { name: "Save as filter" })).toHaveCount(0);
  await page.locator(".lt").getByRole("link", { name: /^New / }).click();
  await expect(page).toHaveURL(new RegExp(`#/new\\?type=${key}`));
});

test("a count of the verification degree opens exactly the requirements it counts", async ({
  page,
  open,
}) => {
  await open("/q/overview");
  const entry = page.locator(".legend a").last();
  const count = await entry.locator("b").innerText();
  await entry.click();
  await settle(page);
  await expect(page.locator(".count")).toHaveAttribute("data-count", count);
  await expect(page.locator('[data-facet="verification"]:checked')).toHaveCount(1);
});
