// Packages as a person finds them: each one in the rail with what belongs to it, also one that nothing belongs to,
// and on the page of a package its elements.
import { expect, open as openAt, test } from "./fixtures.js";
import type { Page } from "@playwright/test";
import { createWorkspace, runOn, startUi } from "./start-ui.js";

/** A workspace of `kind` with its fullest package and one that nothing belongs to. */
async function withPackages(kind: Parameters<typeof createWorkspace>[0]) {
  const workspace = await createWorkspace(kind);
  const run = runOn(workspace.root);
  const { types, properties, statuses } = await run("metamodel.get", {});
  const type = types.find((t) => t.meaning === "package" && !t.abstract)?.key;
  const key = properties.find((p) => p.meaning === "packages")?.key;
  const retired = statuses.find((s) => s.invalid === true)?.key;
  const { properties: facets } = await run("element.facets", {});
  const full = facets.find((p) => p.key === key)?.values?.[0];
  if (type === undefined || full === undefined || retired === undefined) {
    throw new Error("The workspace has no package with elements, or no status that ends an element");
  }
  const { element: empty } = await run("element.create", { type, title: "Nothing in here" });
  const server = await startUi(workspace.root);
  return {
    run,
    server,
    retired,
    empty: empty.identifier ?? empty.shortId,
    full: { ref: String(full.value), count: full.count },
    done: async () => {
      await server.close();
      await workspace.cleanup();
    },
  };
}

const railOf = (page: Page) => page.getByRole("navigation", { name: "Workspace" });

async function sortBy(page: Page, name: string): Promise<void> {
  await page.locator(".lv").getByRole("button", { name: /^Sort/ }).click();
  await page.locator(".pop:not([hidden])").getByText(name, { exact: true }).click();
  await expect(page.locator('#app[aria-busy="false"]')).toBeAttached();
}

test("a package without elements stands in the rail and beside its empty list, however that is sorted", async ({
  page,
  kind,
}) => {
  const { server, empty, done } = await withPackages(kind);
  try {
    await openAt(page, server.url);
    await railOf(page).locator('button[data-fold="packages"]').click();
    await railOf(page).getByRole("link", { name: "Nothing in here 0", exact: true }).click();
    const onEmpty = new RegExp(`#/e/${empty}`);
    await expect(page.locator(".lv")).toContainText("No element belongs to this");
    await expect(page.getByRole("heading", { level: 1, name: "Nothing in here" })).toBeVisible();
    await expect(page.locator(".members h2")).toHaveText("Elements in it 0");
    await expect(page).toHaveURL(onEmpty);

    await sortBy(page, "Status");
    await expect(page).toHaveURL(/sort%3Dstatus/);
    await expect(page).toHaveURL(onEmpty);
    await expect(page.locator(".lv")).toContainText("No element belongs to this");
  } finally {
    await done();
  }
});

test("the list of a package leads to its page as it stands, and the page names the first elements of the list", async ({
  page,
  kind,
}) => {
  const { run, server, full, retired, done } = await withPackages(kind);
  const inRail = `a[href="#/l/package/${full.ref}"]`;
  const named = page.locator(".members .node");
  try {
    await openAt(page, server.url);
    await railOf(page).locator('button[data-fold="packages"]').click();
    await railOf(page).locator(inRail).click();
    await expect(page.locator(".lv .count")).toHaveAttribute("data-count", String(full.count));
    await sortBy(page, "Status");
    await page
      .locator(".lv")
      .getByRole("link", { name: /^About / })
      .click();
    await expect(page.locator(".members h2 b")).toHaveText(String(full.count));
    await expect(page).toHaveURL(/sort%3Dstatus/);
    // Sorted again, the page of the package stays, although the package is no row of the list.
    await sortBy(page, "Title");
    await expect(page).not.toHaveURL(/sort%3Dstatus/);
    await expect(named).toHaveCount(Math.min(full.count, 20));
    await expect(named.last()).toBeVisible();
    await expect(page.locator(".members .rows-head")).toContainText("Status");

    const [first = ""] = await named.evaluateAll((all) => all.map((n) => n.getAttribute("data-id") ?? ""));
    await openAt(page, server.url, `/l/package/${full.ref}`);
    await expect(page.locator(".lv .it").first()).toHaveAttribute("data-id", first);

    // An element that no longer holds is only counted, as in the list, which the rail marks again.
    await run("element.setStatus", { refs: [first], status: retired });
    await openAt(page, server.url, `/e/${full.ref}`);
    await expect(page.locator(".members h2 b")).toHaveText(String(full.count - 1));
    await expect(page.locator(`.members .node[data-id="${first}"]`)).toHaveCount(0);
    await page.locator(".members .all").last().click();
    await expect(railOf(page).locator(inRail)).toHaveAttribute("aria-current", /page|true/);
  } finally {
    await done();
  }
});
