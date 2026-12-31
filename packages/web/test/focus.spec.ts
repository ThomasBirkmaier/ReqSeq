// Where the keyboard focus and the typed text are after a page was drawn again: for a change of the workspace on
// disk, for a control that changes the address, and for a dialog whose opener left the page.
import type { Page } from "@playwright/test";
import type { Ui } from "./fixtures.js";
import { drawn, expect, test } from "./fixtures.js";
import type { Run } from "./start-ui.js";

/** Changes an element on disk and waits until `page` was drawn again for it. */
async function changeOutside(page: Page, ui: Ui): Promise<void> {
  const { partial = [] } = await ui.run("element.list", { limit: 1, fields: ["title"] });
  const { element, fileSha256 } = await ui.run("element.get", { ref: partial[0]?.id ?? "" });
  await page.locator("#app > *").evaluate((x: HTMLElement) => {
    x.dataset["before"] = "";
  });
  await ui.run("element.update", {
    ref: element.id,
    title: `${element.title} changed`,
    expectedFileSha256: fileSha256,
  });
  await expect(page.locator("#app > [data-before]")).toHaveCount(0);
  await expect(page.locator("#live")).toHaveText("The workspace changed. The page is up to date.");
}

const caretOf = (page: Page): Promise<number | null> =>
  page.evaluate(() => (document.activeElement as HTMLInputElement).selectionStart);

test("a change of the workspace keeps the focus, the typed text and the caret", async ({
  page,
  open,
  ui,
}) => {
  await open("/r");
  const name = page.getByLabel("Name");
  await name.fill("Review 1");
  await name.press("ArrowLeft");
  await changeOutside(page, ui);
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Review 1");
  expect(await caretOf(page)).toBe(7);
  // Text typed into a field the focus left stays too, and a button without an id is found again.
  const button = page.getByRole("button", { name: "Create baseline" });
  await button.focus();
  await changeOutside(page, ui);
  await expect(button).toBeFocused();
  await expect(name).toHaveValue("Review 1");

  await open("/l/search?q=trace");
  const search = page.getByRole("searchbox", { name: "Search for" });
  await search.fill("trace matr");
  await changeOutside(page, ui);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("trace matr");
});

test("a closed dialog gives the focus to the button drawn in place of the one that opened it", async ({
  page,
  open,
  ui,
}) => {
  await open("/l/all?group=status");
  const save = page.getByRole("button", { name: "Save…" });
  await save.click();
  await page.getByRole("button", { name: "Save as filter" }).click();
  const dialog = page.getByRole("dialog");
  await changeOutside(page, ui);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(save).toBeFocused();
});

/** An element with a child whose status is marked invalid. */
async function withSupersededChild(run: Run): Promise<string> {
  const { statuses } = await run("metamodel.get", {});
  const { partial = [] } = await run("element.list", {
    limit: 5000,
    fields: ["relations"],
    selection: { where: { status: statuses.filter((s) => s.invalid === true).map((s) => s.key) } },
  });
  const parent = partial
    .flatMap((e) => e.relations ?? [])
    .find((r) => r.direction === "out" && r.meaning === "derivation" && r.targetState === "available");
  if (parent === undefined) {
    throw new Error("The workspace has no superseded element with a parent");
  }
  return parent.id;
}

test("a control that changes what the page shows keeps the focus", async ({ page, open, ui }) => {
  await open(`/graph/${await withSupersededChild(ui.run)}`);
  await page.getByLabel(/^Show superseded/).press("Space");
  await expect(page.locator("#app")).toHaveAttribute("data-route", /superseded=hide/);
  await expect(page.getByLabel(/^Show superseded/)).toBeFocused();

  await open("/matrix");
  await page.getByLabel("Rows").selectOption({ index: 1 });
  await expect(page.locator("#app")).toHaveAttribute("data-route", /type=/);
  await expect(page.getByLabel("Rows")).toBeFocused();

  await open("/c");
  const baseline = page.getByLabel("Compare with baseline");
  await baseline.selectOption({ index: 1 });
  await expect(page.locator("#app")).toHaveAttribute("data-route", /b=/);
  await expect(baseline).toBeFocused();
});

test("a list that was narrowed or searched announces its count", async ({ page, open }) => {
  await open("/l/all");
  await page.locator('[data-ctl="filter"]').click();
  await page.locator('.pop details[data-open-key="type"] summary').click();
  await page.locator('[data-facet="type"]').first().press("Space");
  await expect(page.locator("#app")).toHaveAttribute("data-route", /type%3D/);
  await expect(page.locator('[data-facet="type"]').first()).toBeFocused();
  // Beside its name the list shows the number alone; what is read out says of what.
  const number = /^\d+/.exec(await page.locator(".count").innerText())?.[0] ?? "none";
  await expect(page.locator("#live")).toHaveText(new RegExp(`^${number} elements?\\b`));
  await open("/l/search");
  await page.getByRole("searchbox", { name: "Search for" }).fill("trace");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.locator("#live")).toHaveText(/^\d+ hits?/);
});

test("an element opened while its list is drawn again is found on the way back", async ({ page, open }) => {
  await open("/l/all?table=1");
  const row = page.locator(".lscroll a.it").nth(2);
  // The redraw waits for its list, and the person goes on.
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/element.facets", async (route) => {
    await held;
    await route.continue();
  });
  await page.evaluate(() => window.dispatchEvent(new Event("reqseq:redraw")));
  await expect(page.locator("#app")).toHaveAttribute("aria-busy", "true");
  await row.click();
  release();
  await expect(page.locator("#card")).toBeVisible();
  await page.goBack();
  await expect(row).toBeFocused();
});

test("an element whose title is on its way does not draw over the page opened meanwhile", async ({
  page,
  open,
}) => {
  await open("/l/all?table=1");
  // The person goes on while the browser takes the picture the title travels from, which can take a while.
  await page.evaluate(() => {
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (update) => {
      location.hash = "/new";
      return start(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        await (update as () => unknown)();
        document.body.dataset["late"] = "true";
      });
    };
  });
  await page.locator(".lscroll a.it").first().click();
  await drawn(page, "/new");
  await expect(page.locator("body[data-late]")).toBeAttached();
  await expect(page.locator(".wr-bar")).toBeVisible();
  await expect(page).toHaveTitle("New element · ReqSeq");
});

test("a page drawn again before it had arrived leaves the cursor where the person put it", async ({
  page,
  open,
  ui,
}) => {
  const { partial = [] } = await ui.run("element.list", { fields: ["title"], limit: 1 });
  const ref = partial[0]?.shortId ?? "";
  await open("/r");
  // The first reading of the page ends after a second one began, which ends while the person writes.
  const held: (() => void)[] = [];
  await page.route("**/element.get", async (route) => {
    const response = await route.fetch();
    await new Promise<void>((resolve) => held.push(resolve));
    await route.fulfill({ response });
  });
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `#/e/${ref}`);
  await expect.poll(() => held.length).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event("reqseq:redraw")));
  await expect.poll(() => held.length).toBe(2);
  held[0]?.();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await expect(text).toBeFocused();
  await expect(page.locator("#app")).toHaveAttribute("aria-busy", "true");
  held[1]?.();
  await expect(page.locator("#app")).toHaveAttribute("aria-busy", "false");
  await expect(text).toBeFocused();
});

test("writing that begins while the browser puts the page drawn again in place keeps the cursor", async ({
  page,
  open,
  ui,
}) => {
  const { partial = [] } = await ui.run("element.list", { fields: ["title"], limit: 1 });
  await open(`/e/${partial[0]?.shortId ?? ""}`);
  // The browser calls back a frame after it was asked, here when the test lets it.
  await page.evaluate(() => {
    document.startViewTransition = (update) => {
      const done = new Promise<void>((resolve) => {
        window.addEventListener("test:frame", () => {
          resolve();
        });
      }).then(async () => {
        await (typeof update === "function" ? update() : undefined);
      });
      document.body.dataset["frame"] = "waits";
      return { ready: done, finished: done, updateCallbackDone: done } as ViewTransition;
    };
    window.dispatchEvent(new Event("reqseq:redraw"));
  });
  await expect(page.locator("body")).toHaveAttribute("data-frame", "waits");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await expect(text).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event("test:frame")));
  await expect(page.locator("#app")).toHaveAttribute("aria-busy", "false");
  await expect(text).toBeFocused();
});
