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

/** `route` with the list as a table on a page of its own, where a wide window would show it beside an element. */
const table = (route: string): string => `${route}${route.includes("?") ? "&" : "?"}table=1`;

const rows = (page: Page) => page.locator(".lscroll .it");
/** The button of the filter row that opens the values of a facet, the sorts, the groups or the ways to save. */
const control = (page: Page, key: string) => page.locator(`.fbar [data-ctl="${key}"]`);
/** Opens the values of the facet `key`, which can stand behind More, and in one button beside an element. */
async function openFacet(page: Page, key: string): Promise<void> {
  if ((await control(page, "filter").count()) > 0) {
    await control(page, "filter").click();
    const facet = page.locator(`.pop details[data-open-key="${key}"]`);
    if ((await facet.getAttribute("open")) === null) {
      await facet.locator("summary").click();
    }
  } else if ((await control(page, `f-${key}`).count()) === 0) {
    await control(page, "more").click();
    await page.locator(`.pop details[data-open-key="${key}"] summary`).click();
  } else if ((await control(page, `f-${key}`).getAttribute("aria-expanded")) === "false") {
    await control(page, `f-${key}`).click();
  }
}
/** Picks a sort or a group. */
async function choose(page: Page, key: "sort" | "group", value: string): Promise<void> {
  await control(page, key).click();
  await page.locator(`.pop [data-choice="${value}"]`).click();
  await settle(page);
}
/** Picks one of the ways to save the list. */
async function save(page: Page, name: string): Promise<void> {
  await control(page, "save").click();
  await page.getByRole("button", { name }).click();
}
/** Opens the elements whose status is marked invalid, where the list folds some; whether it does. */
async function unfold(page: Page): Promise<boolean> {
  const fold = page.locator('[data-ctl="fold"]');
  if ((await fold.count()) === 0) {
    return false;
  }
  if ((await fold.getAttribute("aria-expanded")) === "false") {
    await fold.click();
  }
  await expect(page.locator("#fold-rows .it").first()).toBeAttached();
  return true;
}
/** The rows that stand open: without the elements whose status is marked invalid. */
const VALID = { invalid: false } as const;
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
    table("/l/all?sort=hierarchy"),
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
  await open(table(`/l/type/${encodeURIComponent(type)}`));
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(count));
  await unfold(page);
  await expect(rows(page)).toHaveCount(count);
  const rail = page.getByRole("navigation", { name: "Workspace" });
  await expect(rail.locator('[aria-current="page"]')).toContainText(String(count));

  const narrowed = await ui.run("element.list", {
    limit: 5000,
    fields: ["title"],
    selection: { ...(await viewOf(ui.run)), where: { all: [{ type: [type] }, { status: [status] }] } },
  });
  const box = page.locator(`[data-facet="status"][data-value='${JSON.stringify(status)}']`);
  await openFacet(page, "status");
  await box.check();
  await settle(page);
  // The values stay open, with the focus on the box the person used.
  await expect(box).toBeFocused();
  await unfold(page);
  await expect(rows(page)).toHaveCount(narrowed.total);
  const { statuses } = await ui.run("metamodel.get", {});
  const statusName = statuses.find((s) => s.key === status)?.name ?? status;
  await expect(control(page, "f-status")).toHaveText(`Status: ${statusName}`);
  await openFacet(page, "status");
  await expect(page.locator(`[data-facet="status"][data-value='${JSON.stringify(status)}']`)).toBeChecked();
  // The other statuses of the type stay offered, so another one can be added.
  expect(await page.locator('[data-facet="status"]').count()).toBeGreaterThan(1);

  await page.getByRole("button", { name: "Clear" }).click();
  await settle(page);
  await expect(control(page, "f-status")).toHaveText("Status");
  await unfold(page);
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
  await open(table(`/l/all?${new URLSearchParams({ [`p.${key}`]: "null" }).toString()}`));
  const button = control(page, `f-p.${key}`);
  await expect(button).toContainText("No value");
  await expect(button).not.toContainText(`p.${key}`);
  await openFacet(page, `p.${key}`);
  await expect(page.locator(`[data-facet="p.${key}"][data-value="null"]`)).toBeChecked();
  // The pick lists exactly the elements the facet counted without a value (`unfilled`).
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(property?.missing));
  // No `uncheck()`: it reads the box again after the click, and the box is gone where every element has a value.
  const none = page.locator(`[data-facet="p.${key}"][data-value="null"]`);
  await none.click();
  await settle(page);
  // The values stay open, with the focus on the box, or on the button of the facet when the box is gone.
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(none).toHaveCount(property?.missing === 0 ? 0 : 1);
  await expect(property?.missing === 0 ? button : none).toBeFocused();
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(all.total));

  // A type without the property picked as well: no element, and no count lists the property at all.
  await open(table(`/l/all?${new URLSearchParams({ type, [`p.${key}`]: "null" }).toString()}`));
  await expect(button).toContainText("No value");
  await expect(page.locator(".fbar")).not.toContainText(`p.${key}`);
  await openFacet(page, `p.${key}`);
  await expect(page.locator(`[data-facet="p.${key}"][data-value="null"]`)).toBeChecked();
  await expect(page.locator(".count")).toHaveAttribute("data-count", "0");
});

test("a list sorts by its columns and groups as element.list does", async ({ page, open, ui }) => {
  const selection = { ...(await viewOf(ui.run)), where: VALID };
  const first = async (order: "asc" | "desc"): Promise<string> => {
    const sort = [{ by: "title" as const, order }];
    const { partial } = await ui.run("element.list", { selection, limit: 1, fields: ["title"], sort });
    return partial?.[0]?.title ?? "";
  };
  await open(table("/l/all"));
  const head = page.getByRole("group", { name: "Sort by column" }).locator('[data-ctl="sort-title"]');
  // Without identifiers a list stands in the order of the titles already.
  if (!((await head.getAttribute("class")) ?? "").includes("on")) {
    await head.click();
    await settle(page);
  }
  await expect(rows(page).first().locator(".t")).toHaveText(await first("asc"));
  await expect(page.getByRole("button", { name: "Title sorted ascending" })).toBeVisible();
  // A second click turns the order, and the head keeps the focus.
  await head.click();
  await settle(page);
  await expect(rows(page).first().locator(".t")).toHaveText(await first("desc"));
  await expect(page.getByRole("button", { name: "Title sorted descending" })).toBeFocused();
  expect(page.url()).toContain("sort=title&order=desc");

  const { groups } = await ui.run("element.list", {
    selection,
    limit: 1,
    fields: ["title"],
    group: "status",
  });
  await choose(page, "group", "status");
  await expect(control(page, "group")).toHaveText("Grouped by status");
  await expect(control(page, "group")).toBeFocused();
  const heads = page.locator(".lscroll h2.group");
  await expect(heads).toHaveCount(groups?.length ?? 0);
  await expect(heads.first().locator("b")).toHaveText(String(groups?.[0]?.count ?? 0));
  expect(page.url()).toContain("group=status");
});

test("a sort no column stands for is chosen in the row, which names it", async ({ page, open, ui }) => {
  const tree = await ui.run("element.list", {
    selection: { ...(await viewOf(ui.run)), where: VALID },
    limit: 5,
    fields: ["title"],
    sort: [{ by: "hierarchy", order: "asc" }],
  });
  await open(table("/l/all"));
  await choose(page, "sort", "hierarchy");
  await expect(control(page, "sort")).toHaveText("Sorted by derivation tree");
  await expect(page.locator(".cols .on")).toHaveCount(0);
  const shown = await rows(page).evaluateAll((a) => a.slice(0, 5).map((x) => x.getAttribute("data-id")));
  expect(shown).toEqual((tree.partial ?? []).map((e) => e.id));
});

test("elements with a status marked invalid stand folded at the end, also in groups", async ({
  page,
  open,
  ui,
}) => {
  const view = await viewOf(ui.run);
  const { statuses, types } = await ui.run("metamodel.get", {});
  const invalid = statuses.filter((s) => s.invalid === true).map((s) => s.key);
  // A workspace in which every element holds: one of the last type in the list no longer does, until the end.
  const { partial: every = [] } = await ui.run("element.list", {
    selection: view,
    fields: ["type", "status"],
    limit: 5000,
  });
  const statusFor = (type: string | undefined): string | undefined =>
    types.find((t) => t.key === type)?.statuses.find((key) => invalid.includes(key));
  const made = every.some((e) => invalid.includes(e.status ?? ""))
    ? undefined
    : every.findLast((e) => e.status !== undefined && statusFor(e.type) !== undefined);
  if (made !== undefined) {
    await ui.run("element.setStatus", { refs: [made.id], status: statusFor(made.type) ?? null });
  }
  const facets = await ui.run("element.facets", { selection: view });
  const some = facets.statuses.find((s) => invalid.includes(s.key) && s.count > 0);
  const total = facets.statuses.filter((s) => invalid.includes(s.key)).reduce((n, s) => n + s.count, 0);
  if (some === undefined) {
    throw new Error("No element has a status marked invalid");
  }
  const ids = async (where: { invalid: boolean }): Promise<string[]> => {
    const { partial = [] } = await ui.run("element.list", {
      selection: { ...view, where },
      fields: ["title"],
      limit: 5000,
    });
    return partial.map((e) => e.id).sort();
  };
  const shown = async (css: string): Promise<string[]> =>
    // Grouped by package, an element of several packages stands in each of them.
    [
      ...new Set(await page.locator(css).evaluateAll((a) => a.map((x) => x.getAttribute("data-id") ?? ""))),
    ].sort();
  const fold = page.locator('[data-ctl="fold"]');
  for (const route of ["/l/all", "/l/all?group=type"]) {
    await open(route);
    await expect(fold).toContainText(new RegExp(`^${String(total)} `));
    expect(await shown(".lscroll .it")).toEqual(await ids({ invalid: false }));
    await unfold(page);
    expect(await shown("#fold-rows .it")).toEqual(await ids({ invalid: true }));
    await fold.click();
    await expect(page.locator("#fold-rows")).toBeHidden();
  }
  // An open fold stays open on the way back.
  await unfold(page);
  await page.locator("#fold-rows .it").first().click();
  await expect(page.locator("#card")).toBeVisible();
  await page.goBack();
  await settle(page);
  await expect(page.locator("#fold-rows .it").first()).toBeFocused();
  await fold.click();
  // A list that asks for such a status shows its elements as any others, with the status in words.
  await open(table(`/l/all?status=${encodeURIComponent(some.key)}`));
  await expect(fold).toHaveCount(0);
  await expect(rows(page)).toHaveCount(some.count);
  await expect(rows(page).first().locator(".pill")).toHaveText(
    statuses.find((s) => s.key === some.key)?.name ?? "",
  );
  if (made !== undefined) {
    await ui.run("element.setStatus", { refs: [made.id], status: made.status ?? null });
  }
});

test("a row has words only for what differs, and the names of the rest for assistive technology", async ({
  page,
  open,
  ui,
}) => {
  await open(table("/l/all"));
  const { statuses, types } = await ui.run("metamodel.get", {});
  const settled = statuses.filter((s) => s.initial !== true && s.invalid !== true);
  const { partial = [] } = await ui.run("element.list", {
    selection: { ...(await viewOf(ui.run)), where: VALID },
    fields: ["type", "status"],
    limit: 5000,
  });
  const only = (type: string | undefined): string | undefined => {
    const own = types.find((t) => t.key === type)?.statuses ?? [];
    const names = settled.filter((s) => own.length === 0 || own.includes(s.key));
    return names.length === 1 ? names[0]?.key : undefined;
  };
  const withStatus = partial.filter((e) => e.status !== undefined);
  const plain = withStatus.find((e) => e.status === only(e.type));
  const other = withStatus.find((e) => e.status !== only(e.type));
  const cell = (id: string) => page.locator(`.it[data-id="${id}"] .sta`);
  const nameOf = (key: string | undefined): string => statuses.find((s) => s.key === key)?.name ?? "";
  if (plain !== undefined) {
    await expect(cell(plain.id).locator(".pill")).toHaveCount(0);
    await expect(cell(plain.id).locator(".sr")).toHaveText(nameOf(plain.status));
  }
  expect(other).toBeDefined();
  await expect(cell(other?.id ?? "").locator(".pill")).toHaveText(nameOf(other?.status));
  const verified = page.locator(".it .st.verified");
  if ((await verified.count()) > 0) {
    await expect(verified.first()).toHaveAttribute("title", "Verified");
    await expect(verified.first().locator(".sr")).toHaveText("Verified");
  }
  await expect(page.locator(".it .st:not(.verified):not(:has(.sr))").first()).toHaveText(/\S/);
});

test("the values of a filter close on Escape and on a click outside, and give the focus back", async ({
  page,
  open,
}) => {
  await open(table("/l/all"));
  const type = control(page, "f-type");
  const values = page.getByRole("group", { name: "Type", exact: true });
  await type.click();
  await expect(values).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(values.locator("input").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(values).toBeHidden();
  await expect(type).toBeFocused();
  await expect(type).toHaveAttribute("aria-expanded", "false");
  await type.click();
  await page.locator(".count").click();
  await expect(values).toBeHidden();
  await expect(type).toBeFocused();
  // Another button of the row closes it and keeps the focus.
  await type.click();
  await control(page, "group").click();
  await expect(values).toBeHidden();
  await expect(page.getByRole("group", { name: "Group", exact: true })).toBeVisible();
});

test("every popover of the row stays inside a narrow window", async ({ page, open }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await open("/l/all?group=status");
  const buttons = page.locator(".fbar .fb > button");
  for (let at = 0; at < (await buttons.count()); at += 1) {
    const name = await buttons.nth(at).innerText();
    await buttons.nth(at).click();
    const box = await page.locator(".pop:visible").boundingBox();
    expect(box?.x ?? -1, name).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 901), name).toBeLessThanOrEqual(900);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(900);
    await page.keyboard.press("Escape");
  }
});

test("a fold whose read failed reads again when it opens again, and once while it reads", async ({
  page,
  open,
  ui,
}) => {
  await open(table("/l/all"));
  const fold = page.locator('[data-ctl="fold"]');
  test.skip((await fold.count()) === 0, "Every element of this workspace holds");
  let reads = 0;
  let answer = (): void => undefined;
  const waiting = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/element.list", async (route) => {
    reads += 1;
    if (reads === 1) {
      await route.abort();
    } else {
      await waiting;
      await route.continue();
    }
  });
  await fold.click();
  await expect(page.locator("#fold-rows .notice.bad")).toBeVisible();
  await fold.click();
  await fold.click();
  await expect.poll(() => reads).toBe(2);
  // Closed and opened while it reads.
  await fold.click();
  await fold.click();
  answer();
  const { total } = await ui.run("element.list", {
    selection: { ...(await viewOf(ui.run)), where: { invalid: true } },
    fields: ["title"],
    limit: 1,
  });
  await expect(page.locator("#fold-rows .it")).toHaveCount(total);
  expect(reads).toBe(2);
  await fold.click();
});

test("a sort saved with several keys stays whole until another one is chosen", async ({ page, open, ui }) => {
  const sort = [
    { by: "status", order: "asc" as const },
    { by: "title", order: "asc" as const },
  ];
  await ui.run("filter.save", { name: "Two keys", where: { all: [] }, sort });
  await open(table("/l/filter/Two%20keys"));
  await control(page, "sort").click();
  const order = page.getByRole("group", { name: "Order", exact: true });
  await expect(page.locator('.pop [data-choice=""]')).toHaveAttribute("aria-pressed", "true");
  await expect(order).toHaveCount(0);
  await page.locator('.pop [data-choice=""]').click();
  await expect(page.locator(".pop:visible")).toHaveCount(0);
  expect(page.url()).not.toContain("sort=");
  // One key has an order; the one that holds changes nothing.
  await choose(page, "sort", "title");
  await control(page, "sort").click();
  const before = page.url();
  await order.getByRole("button", { name: "Ascending" }).click();
  await expect(page.locator(".pop:visible")).toHaveCount(0);
  expect(page.url()).toBe(before);
  await ui.run("filter.delete", { name: "Two keys", confirm: true });
});

test("the verification filter counts its values as ReqSeq lists them", async ({ page, open, ui }) => {
  await open(table("/l/all"));
  await openFacet(page, "verification");
  for (const status of ["open", "verified"] as const) {
    const { total } = await ui.run("element.list", {
      selection: { ...(await viewOf(ui.run)), where: { verification: [status] } },
      fields: ["title"],
      limit: 1,
    });
    await expect(
      page.locator("label.fo", { has: page.locator(`[data-value='"${status}"']`) }).locator("b"),
    ).toHaveText(String(total));
  }
});

test("[SR-149/AK-yrzz] grouped by a property, the elements whose type does not have it stand in a last group of their own", async ({
  page,
  open,
  ui,
}) => {
  // The first choice property of the workspace's metamodel whose grouping has that group: each workspace has
  // a choice property that some of its types lack.
  // The rows that stand open; the folded ones have groups of their own.
  const selection = { ...(await viewOf(ui.run)), where: VALID };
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
  await open(table(`/l/all?group=${encodeURIComponent(key ?? "")}`));
  const heads = page.locator(".lscroll h2.group");
  await expect(heads).toHaveCount(listed?.groups?.length ?? 0);
  await expect(heads.last()).toContainText("Not a property of the type");
  await expect(heads.last().locator("b")).toHaveText(String(last?.count ?? 0));
});

test("a list is saved as a filter, renamed and deleted", async ({ page, open, ui }) => {
  const { type, status } = await typeAndStatus(ui.run);
  await open(table(`/l/type/${encodeURIComponent(type)}?status=${encodeURIComponent(status)}`));
  await unfold(page);
  const shown = await rows(page).count();
  await save(page, "Save as filter");
  const dialog = page.getByRole("dialog", { name: "Save as filter" });
  await dialog.getByLabel("Name").fill("Narrowed list");
  await dialog.getByRole("button", { name: "Save" }).click();
  await settle(page);
  await expect(page.getByRole("heading", { level: 1, name: "Narrowed list" })).toBeVisible();
  await unfold(page);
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
  await expect(page.getByRole("heading", { name: "All elements", exact: true })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Renamed list" })).toHaveCount(0);
  expect((await ui.run("filter.list", {})).filters.map((f) => f.name)).not.toContain("Renamed list");
});

test("a perspective keeps the grouping, and its changes are saved into it", async ({ page, open, ui }) => {
  await open(table("/l/all?group=status"));
  await save(page, "Save as perspective");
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
      selection: { ...(await viewOf(ui.run)), where: VALID },
      limit: 1,
      fields: ["title"],
      perspective: "By status",
    })
  ).groups;
  await expect(page.locator(".lscroll h2.group")).toHaveCount(groups?.length ?? 0);

  await choose(page, "sort", "title");
  await save(page, "Save changes");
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
  await expect(page.getByRole("heading", { name: "All elements", exact: true })).toBeVisible();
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
    selection: { ...(await viewOf(ui.run)), filter: "Titles down", where: VALID },
    limit: 1,
    fields: ["title"],
  });
  await open(table(`/l/perspective/${encodeURIComponent("Its filter's sort")}`));
  await expect(rows(page).first().locator(".t")).toHaveText(expected.partial?.[0]?.title ?? "");
  await expect(page.getByRole("button", { name: "Title sorted descending" })).toBeVisible();
  await control(page, "sort").click();
  await expect(page.locator('.pop [data-choice=""][aria-pressed="true"]')).toHaveText("As saved (Title)");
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
    selection: { ...(await viewOf(ui.run)), where: VALID },
    perspective: "Own sort",
    limit: 1,
    fields: ["title"],
  });
  await open(table("/l/perspective/Own%20sort"));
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
  await expect(page.getByRole("heading", { name: "All elements", exact: true })).toBeVisible();
});

test("the search finds elements by their words, and a row leads back to the search", async ({
  page,
  open,
  ui,
}) => {
  const { partial = [] } = await ui.run("element.list", {
    selection: { ...(await viewOf(ui.run)), where: VALID },
    limit: 50,
    fields: ["title"],
  });
  const title = partial.map((e) => e.title ?? "").find((t) => t.split(" ").length >= 3) ?? "";
  const query = title.split(" ").slice(0, 3).join(" ");
  const view = await viewOf(ui.run);
  const all = await ui.run("element.search", { query, limit: 1, selection: view });
  const hits = await ui.run("element.search", { query, limit: 1, selection: { ...view, where: VALID } });
  await open(table("/l/search"));
  await page.getByRole("searchbox", { name: "Search for" }).fill(query);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await settle(page);
  await expect(page.locator(".count")).toHaveAttribute("data-count", String(all.total));
  const first = rows(page).first();
  await expect(first.locator(".t")).toHaveText(hits.hits[0]?.title ?? "");
  await expect(first.locator("mark").first()).toBeVisible();
  await first.click();
  await expect(page.getByRole("heading", { level: 1, name: hits.hits[0]?.title ?? "" })).toBeVisible();
  // The search stays beside the element.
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
  const finder = page.getByRole("combobox", { name: "Find a list, a page or an element" });
  await expect(finder).toBeFocused();
  await finder.fill("All elem");
  await expect(options(page).first()).toContainText("All elements");
  await page.keyboard.press("Enter");
  await settle(page);
  await expect(page.getByRole("heading", { name: "All elements", exact: true })).toBeVisible();

  // A field that takes the key keeps it, as the Markdown editor does for a link.
  await page.evaluate(() => {
    const takes = (event: Event): void => {
      event.preventDefault();
    };
    document.body.addEventListener("keydown", takes);
    document.body.addEventListener(
      "keyup",
      () => {
        document.body.removeEventListener("keydown", takes);
      },
      { once: true },
    );
  });
  await page.keyboard.press("Control+k");
  await expect(finder).toBeHidden();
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
    await open(table("/l/all?group=status"));
    await check("list");
    await unfold(page);
    await check("fold");
    await control(page, "f-type").click();
    await check("filter");
    await open(table("/l/search?q=the"));
    await check("search");
    await save(page, "Save as filter");
    await check("dialog");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Find a list, a page or an element" }).fill("a");
    await check("finder");
    expect(problems, problems.join("\n")).toEqual([]);
  });
}

test("a phone shows the filters above the list without a side scroll", async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open("/l/all");
  await expect(page.getByRole("heading", { name: "All elements", exact: true })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});

test("every facet can be picked, also those behind More, and its values stay open", async ({
  page,
  open,
  ui,
}) => {
  await open(table("/l/all"));
  const facets = await ui.run("element.facets", { selection: await viewOf(ui.run) });
  const more = control(page, "more");
  test.skip((await more.count()) === 0, "The row has room for every facet");
  await more.click();
  const folded = page.locator(".pop details");
  const keys = await folded.evaluateAll((a) => a.map((x) => (x as HTMLElement).dataset["openKey"] ?? ""));
  const inRow = await page
    .locator('.fbar [data-ctl^="f-"]')
    .evaluateAll((a) => a.map((x) => (x.getAttribute("data-ctl") ?? "").slice(2)));
  const mm = await ui.run("metamodel.get", {});
  const own = mm.properties
    .filter((p) => p.meaning === "title" || p.meaning === "identifier")
    .map((p) => p.key);
  const offered = facets.properties.filter(
    (p) => !own.includes(p.key) && (p.values ?? []).length + (p.missing > 0 && p.count > 0 ? 1 : 0) > 1,
  );
  expect([...keys, ...inRow]).toEqual(expect.arrayContaining(offered.map((p) => `p.${p.key}`)));
  await folded.first().locator("summary").click();
  const box = folded.first().locator("input").first();
  const value = (await box.getAttribute("data-value")) ?? "";
  // No `check()`: it reads the box again after the click, and then the box stands in the row, not here.
  await box.click();
  await settle(page);
  // Picked, the facet stands in the row, with its values open and the focus where it was.
  await expect(control(page, `f-${keys[0] ?? ""}`)).toHaveAttribute("aria-expanded", "true");
  const again = page.locator(`[data-facet="${keys[0] ?? ""}"][data-value='${value}']`);
  await expect(again).toBeChecked();
  await expect(again).toBeFocused();
  // Another list starts with every popover closed.
  await open(table("/l/search?q=the"));
  await expect(page.locator(".pop:visible")).toHaveCount(0);
});

test("the finder closes when the browser goes back to another page", async ({ page, open }) => {
  await open(table("/l/all"));
  await open("/q/overview");
  await page.keyboard.press("ControlOrMeta+k");
  const finder = page.getByRole("dialog", { name: "Find" });
  await expect(finder).toBeVisible();
  await page.goBack();
  await settle(page);
  await expect(finder).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "All elements" })).toBeFocused();
});

test("on a phone a list opens with its elements, and a filter opens over them in the window", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/l/all");
  await expect(rows(page).first()).toBeInViewport();
  // The row wraps above the list, it does not cover it.
  const bar = await page.locator(".fbar").boundingBox();
  const first = await rows(page).first().boundingBox();
  expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeLessThanOrEqual(first?.y ?? 0);
  await openFacet(page, "type");
  const pop = await page.locator(".pop:visible").boundingBox();
  expect(pop?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((pop?.x ?? 0) + (pop?.width ?? 391)).toBeLessThanOrEqual(390);
  await page.locator('[data-facet="type"]').first().check();
  await settle(page);
  // The choice draws the page again; the values stay open for the next one.
  await expect(page.locator('[data-facet="type"]').first()).toBeChecked();
});

test("a list stands in the order of the identifiers, and its rows carry one line of marks", async ({
  page,
  open,
  ui,
}) => {
  const { type: key } = await typeAndStatus(ui.run);
  await open(table(`/l/type/${key}`));
  const mm = await ui.run("metamodel.get", {});
  const by = mm.properties.some((p) => p.meaning === "identifier") ? "identifier" : "title";
  const sorted = await ui.run("element.list", {
    selection: { ...(await viewOf(ui.run)), where: { all: [{ type: [key], subtypes: false }, VALID] } },
    sort: [{ by, order: "asc" }],
    fields: ["title"],
    limit: 5,
  });
  const shown = await rows(page).evaluateAll((a) => a.slice(0, 5).map((x) => x.getAttribute("data-id")));
  expect(shown).toEqual((sorted.partial ?? []).map((e) => e.id));
  // Nothing is narrowed or sorted yet, so there is nothing to save.
  await expect(control(page, "save")).toHaveCount(0);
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
  await openFacet(page, "verification");
  await expect(page.locator('[data-facet="verification"]:checked')).toHaveCount(1);
});
