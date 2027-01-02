// The overview and its queues: what needs a look or a decision, as ReqSeq counts it.
import type { InputOf } from "../src/api.js";
import { drawn, expect, open as openAt, test } from "./fixtures.js";
import { createWorkspace, startUi } from "./start-ui.js";

type DegreeInput = InputOf<"evidence.degree">;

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

test("a queue lists its elements, and a row of it or of the overview shows one beside it", async ({
  page,
  open,
  ui,
}) => {
  const { statuses, types } = await ui.run("metamodel.get", {});
  // A package holds elements and is nothing to decide.
  const packages = types.filter((t) => t.meaning === "package").map((t) => t.key);
  const initial = statuses.filter((s) => s.initial === true).map((s) => s.key);
  const { partial = [] } = await ui.run("element.list", {
    limit: 5000,
    fields: ["title", "type"],
    selection: { where: { status: initial } },
  });
  await open("/q/drafts");
  await expect(page.locator(".it")).toHaveCount(
    partial.filter(({ type = "" }) => !packages.includes(type)).length,
  );
  const row = page.locator(".it").first();
  const rowTitle = (await row.locator(".t").textContent()) ?? "";
  await row.click();
  await expect(page.getByRole("heading", { level: 1, name: rowTitle })).toBeVisible();
  await expect(row).toHaveAttribute("aria-current", "true");
  await open();
  await page.locator(".list .it", { hasText: rowTitle }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: rowTitle })).toBeVisible();
  await expect(page.locator(".lv .it[aria-current='true']")).toContainText(rowTitle);
});

test("the overview links each group to its whole queue", async ({ page, open }) => {
  await open();
  const group = page.locator(".lscroll h2.group a").first();
  const name = (await group.textContent()) ?? "";
  const href = (await group.getAttribute("href")) ?? "";
  await group.click();
  await expect(page.locator("#list-h", { hasText: name })).toBeVisible();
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
  await expect(since.locator(".note")).toHaveText(
    count === 0
      ? /^Nothing has changed since the baseline of .+\. Compare$/
      : new RegExp(`^${String(count)} ${count === 1 ? "change" : "changes"} since the baseline of [^.]+\\.$`),
  );
  if (count > 0) {
    await expect(
      page.getByRole("navigation", { name: "Workspace" }).locator('[data-num="q:changes"]'),
    ).toHaveText(String(count));
  }
  await since.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1, name: `Changes since ${baseline.name}` })).toBeVisible();
});

test("the overview does not say that nothing changed when the comparison leaves something open", async ({
  page,
  open,
  ui,
}) => {
  const { baseline } = await ui.run("baseline.changes", { limit: 1 });
  test.skip(baseline === undefined, "the workspace has no baseline");
  await page.route("**/baseline.changes", async (route) => {
    const response = await route.fetch();
    const out = (await response.json()) as { baseline?: { counts: object; selectionKnown?: boolean } };
    const { baseline: newest } = out;
    if (newest !== undefined) {
      newest.counts = { changed: 0, superseded: 0, missing: 2, inaccessible: 1 };
      newest.selectionKnown = false;
    }
    await route.fulfill({ response, json: out });
  });
  await open();
  const note = page.locator(".ov-since .note");
  await expect(note).toContainText("0 changes since the baseline");
  await expect(note).toContainText(
    "2 of its elements were not found. 1 could not be compared, because their repository is not on this machine. " +
      "It does not say whether elements were added or removed.",
  );
});

test("the overview says that the open ones are still in the initial status only where all are", async ({
  page,
  open,
  ui,
}) => {
  const { degree } = await ui.run("evidence.degree", {});
  const { statuses, types } = await ui.run("metamodel.get", {});
  const initial = statuses.filter((s) => s.initial === true).map((s) => s.key);
  const requirement = types.filter((t) => t.meaning === "requirement").map((t) => t.key);
  const { partial = [] } = await ui.run("element.list", {
    limit: 5000,
    fields: ["title"],
    selection: {
      where: {
        all: [{ type: requirement }, { status: initial }, { verification: ["failed", "outdated", "open"] }],
      },
    },
  });
  const count = degree.counts.failed + degree.counts.outdated + degree.counts.open;
  await open();
  const sentence = page
    .locator(".ov")
    .getByText(count === 1 ? /^The open one is still / : /^The \d+ open ones are still /);
  await expect(sentence).toHaveCount(count > 0 && partial.length === count ? 1 : 0);
});

test("the overview lists the packages with something open, most open first, each with the list of it", async ({
  page,
  open,
  ui,
}) => {
  const { types, statuses, properties } = await ui.run("metamodel.get", {});
  const typed = types.filter((t) => t.meaning === "package" && !t.abstract).map((t) => t.key);
  const invalid = new Set(statuses.filter((s) => s.invalid === true).map((s) => s.key));
  const property = properties.find((p) => p.meaning === "packages")?.key ?? "";
  const { partial = [] } = await ui.run("element.list", {
    limit: 5000,
    fields: ["title", "status"],
    selection: { where: { type: typed } },
  });
  const degreeOf = async (selection: NonNullable<DegreeInput["selection"]>) => {
    const { degree } = await ui.run("evidence.degree", { selection });
    const { failed, outdated, open: unverified } = degree.counts;
    return { total: degree.total, open: failed + outdated + unverified };
  };
  const packages = await Promise.all(
    partial.map(async (p) => ({
      title: p.title ?? "",
      retired: invalid.has(p.status ?? ""),
      ...(await degreeOf({ package: p.id })),
    })),
  );
  // The requirements in no package have a row too, so nothing open is left out.
  const without = await degreeOf({ where: { property, op: "unfilled" } });
  const left = [...packages, { title: "Without ", ...without }].filter((p) => p.open > 0);
  expect(left.reduce((sum, p) => sum + p.open, 0)).toBeGreaterThanOrEqual((await degreeOf({})).open);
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
  for (const { title } of packages.filter((p) => p.total > 0 && p.open === 0 && !p.retired)) {
    await expect(section.locator(".note")).toContainText(title);
  }
  // A package opens the list of exactly its open elements.
  for (const link of [section.getByRole("link").first(), section.getByRole("link", { name: /^Without / })]) {
    if ((await link.count()) > 0) {
      const count = parseInt((await link.locator(".pv").textContent()) ?? "", 10);
      await link.click();
      await expect(page.locator("#main .it")).toHaveCount(count);
      await page.goBack();
      await expect(section).toBeVisible();
    }
  }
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
  // The list takes the room of the panel.
  const list = await page.locator(".mainarea .list").boundingBox();
  expect((list?.x ?? 0) + (list?.width ?? 0)).toBe(1000);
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

  // With one section folded the toggle unfolds all, also the sections that start folded.
  await lists.click();
  await rail.getByRole("button", { name: "Expand all" }).click();
  await expect(rail.locator('button[data-fold][aria-expanded="false"]')).toHaveCount(0);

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

test("the sections of the rail stand in one order, and packages and variants are folded with their count until opened", async ({
  page,
  open,
  ui,
}) => {
  await open();
  const rail = page.getByRole("navigation", { name: "Workspace" });
  const heads = rail.locator("button[data-fold]");
  const packages = await rail.locator('a[href^="#/l/package/"]').count();
  const variants = await rail.locator('a[href^="#/variant/"]').count();
  const mm = await ui.run("metamodel.get", {});
  // The list of the packages themselves has their name, so the section with what belongs to each has another one.
  const packageName = mm.types.find((t) => t.meaning === "package" && !t.abstract)?.name ?? "";
  const startFolded = [
    ...(packages === 0 ? [] : [new RegExp(`^By ${packageName} ${String(packages)}$`, "i")]),
    ...(variants > 0 ? [new RegExp(`^Variants ${String(variants)}$`)] : []),
  ];
  expect(startFolded.length).toBeGreaterThan(0);
  await expect(rail.locator('button[data-fold][aria-expanded="false"]')).toHaveText(startFolded);
  await expect(heads).toHaveText(["Inbox", "Lists", ...startFolded, "Review"]);

  // Opened, a section stays open after a reload, and the heading no longer repeats its count.
  const first = rail.locator('button[data-fold][aria-expanded="false"]').first();
  const key = (await first.getAttribute("data-fold")) ?? "";
  await first.click();
  await page.reload();
  const opened = rail.locator(`button[data-fold="${key}"]`);
  await expect(opened).toHaveAttribute("aria-expanded", "true");
  await expect(opened.locator("b")).toBeHidden();
  await expect(rail.locator('button[data-fold][aria-expanded="false"]')).toHaveCount(startFolded.length - 1);

  // Folds stored before these sections started folded count as they are.
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("reqseq.rail.folded", "Inbox");
  });
  await page.reload();
  await expect(rail.locator('button[data-fold][aria-expanded="false"]')).toHaveText(["Inbox"]);
  // A fold changed since goes before them; the others stay.
  await rail.getByRole("button", { name: "Lists", exact: true }).click();
  await page.reload();
  await expect(rail.locator('button[data-fold][aria-expanded="false"]')).toHaveText(["Inbox", "Lists"]);
});

test("a fold in one workspace leaves the other sections of a workspace with other type names as they start", async ({
  page,
  open,
  kind,
}) => {
  await open();
  const rail = page.getByRole("navigation", { name: "Workspace" });
  const packages = rail.locator('button[data-fold="packages"]');
  await rail.getByRole("button", { name: "Inbox", exact: true }).click();
  const here = await packages.innerText();
  const stored = await page.evaluate(() => localStorage.getItem("reqseq.rail.folds") ?? "");

  // The same browser on another workspace, whose package type has another name.
  const workspace = await createWorkspace(kind === "orbit" ? "no-identifier" : "orbit");
  const server = await startUi(workspace.root);
  try {
    await page.addInitScript((folds) => {
      localStorage.setItem("reqseq.rail.folds", folds);
    }, stored);
    await openAt(page, server.url);
    await expect(rail.getByRole("button", { name: "Inbox", exact: true })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect((await packages.innerText()).replace(/\s*\d+$/, "")).not.toBe(here.replace(/\s*\d+$/, ""));
    await expect(packages).toHaveAttribute("aria-expanded", "false");
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("the search field, the new element and the foot of the rail stay in view, whatever is unfolded", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await open();
  const rail = page.getByRole("navigation", { name: "Workspace" });
  await rail.getByRole("button", { name: "Expand all" }).click();
  const foot = rail.locator(".rail-foot");
  await rail.locator(".rail-scroll").evaluate((x) => {
    x.scrollTop = x.scrollHeight;
  });
  await expect(foot.getByRole("button")).toBeInViewport({ ratio: 1 });
  await expect(rail.getByRole("link", { name: "New element" })).toBeInViewport({ ratio: 1 });
  const search = rail.getByRole("button", { name: /^Search (⌘K|Ctrl\+K)$/ });
  await expect(search).toBeInViewport({ ratio: 1 });

  // The field opens the finder; closed again, the field has the focus.
  await search.click();
  await expect(page.getByRole("combobox", { name: "Find a list, a page or an element" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();

  // On a phone, Escape closes only the finder; the menu behind it stays with the focus on the field.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Menu" }).click();
  await search.click();
  await expect(page.getByRole("combobox", { name: "Find a list, a page or an element" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Find" })).toHaveCount(0);
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rail).toBeHidden();

  // The page of a search marks the field.
  await open("/l/search");
  await expect(page.locator('.rail [aria-current="page"]')).toHaveText(/^Search/);

  // In a low window every link is still reached by scrolling the rail or the menu at its foot.
  await page.setViewportSize({ width: 390, height: 300 });
  await page.getByRole("button", { name: "Menu" }).click();
  await foot.getByRole("button").click();
  for (const name of [/^About ReqSeq/, "Open or create workspace…"]) {
    await foot.getByRole("link", { name }).scrollIntoViewIfNeeded();
    await expect(foot.getByRole("link", { name })).toBeInViewport({ ratio: 1 });
  }
  await page.keyboard.press("Escape");
  await rail.getByRole("link", { name: "Problems" }).scrollIntoViewIfNeeded();
  await rail.getByRole("link", { name: "Problems" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Problems" })).toBeVisible();
});

test("the menu at the foot of the rail leads to the pages of the workspace, by mouse, keys and the finder", async ({
  page,
  open,
  ui,
}) => {
  const info = await ui.run("tool.info", {});
  await open();
  const rail = page.getByRole("navigation", { name: "Workspace" });
  const foot = rail.locator(".rail-foot");
  const opener = foot.locator('[data-ctl="workspace-menu"]');
  const menu = foot.getByRole("group", { name: "Workspace and ReqSeq" });
  await expect(opener).toHaveText(info.workspace.name);
  await expect(menu).toBeHidden();

  await opener.click();
  await expect(menu).toContainText(info.workspace.path);
  await expect(menu.getByRole("link")).toHaveText([
    "Open or create workspace…",
    "Settings",
    "Export",
    "Import",
    "Documentation",
    `About ReqSeq${info.versions.cli}`,
  ]);
  await expect(menu.getByRole("link", { name: "Documentation" })).toHaveAttribute(
    "href",
    info.documentation.online,
  );
  await menu.getByRole("link", { name: "Export" }).click();
  await drawn(page, "/w/export");
  await expect(menu).toBeHidden();
  // The closed menu holds the page shown, so its button marks it; opened, its entry does.
  await expect(opener).toHaveAttribute("aria-current", "page");
  await opener.click();
  const current = menu.getByRole("link", { name: "Export" });
  await expect(current).toHaveAttribute("aria-current", "page");
  // The entry of the page shown closes the menu too, although the address stays.
  await current.click();
  await expect(menu).toBeHidden();
  await expect(opener).toBeFocused();

  // Up on the button leads into the menu from below, Down goes on, and Escape gives the focus back.
  await opener.focus();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("link", { name: /^About ReqSeq/ })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("link", { name: "Documentation" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(opener).toBeFocused();

  // The finder knows the same pages.
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Find a list, a page or an element" }).fill("settings");
  await page.keyboard.press("Enter");
  await drawn(page, "/w/settings");

  // On a phone, Escape closes the menu of the workspace before the menu of the rail.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await opener.click();
  await expect(menu.getByRole("link", { name: /^About ReqSeq/ })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(rail).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rail).toBeHidden();
});
