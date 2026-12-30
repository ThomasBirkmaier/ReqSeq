// Every page of this package opens on the workspace of the project, whatever its metamodel: no script error, no
// failed request, no error box. Axe checks WCAG 2.1 AA on each kind of page, in the light and the dark theme.
import AxeBuilder from "@axe-core/playwright";
import type { Run } from "./start-ui.js";
import { expect, test } from "./fixtures.js";

const QUEUES = [
  "changed-since-status",
  "evidence-outdated",
  "approved-no-evidence",
  "missing-relation",
  "links",
  "needs-without",
  "drafts",
];

/** The overview, every queue, and one element of each type that has elements (up to `perType`). */
async function routes(run: Run, perType: number): Promise<string[]> {
  const mm = await run("metamodel.get", {});
  const out = ["/q/overview", ...QUEUES.map((q) => `/q/${q}`)];
  for (const type of mm.types.filter((t) => !t.abstract)) {
    const { partial = [] } = await run("element.list", {
      limit: perType,
      fields: ["identifier"],
      selection: { where: { type: [type.key] } },
    });
    out.push(...partial.map((e) => `/e/${encodeURIComponent(e.identifier ?? e.shortId)}`));
  }
  return out;
}

test("every page opens without errors", async ({ page, open, ui }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  let seen: string[] = [];
  page.on("pageerror", (e) => seen.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) {
      seen.push(`${String(r.status())} ${new URL(r.url()).pathname}`);
    }
  });
  for (const route of await routes(ui.run, 2)) {
    seen = [];
    await open(route);
    const boxes = await page.locator(".notice.bad:visible").count();
    // A title squeezed into a column of its own breaks after every letter.
    const squeezed = await page
      .locator(".it .t")
      .evaluateAll((titles) => titles.filter((t) => t.getBoundingClientRect().width < 80).length);
    if (seen.length > 0 || boxes > 0 || squeezed > 0) {
      problems.push(
        `${route}: ${seen.join(", ")}${boxes > 0 ? " error box" : ""}${squeezed > 0 ? " squeezed titles" : ""}`,
      );
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the pages have no WCAG 2.1 AA violations (${scheme})`, async ({ page, open, ui }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const problems: string[] = [];
    for (const route of [
      "/q/overview",
      "/q/drafts",
      ...(await routes(ui.run, 1)).filter((r) => r.startsWith("/e/")),
    ]) {
      await open(route);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      for (const v of result.violations) {
        problems.push(
          `${route}: ${v.id} (${String(v.nodes.length)}) ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" "))
            .join(" | ")}`,
        );
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
}

test("a phone shows the menu instead of the rail", async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open();
  const rail = page.getByRole("navigation", { name: "Workspace" });
  await expect(rail).toBeHidden();
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(rail).toBeVisible();
  await page.getByRole("button", { name: "Close menu" }).click();
  await expect(rail).toBeHidden();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});

test("the frame pages fit the window, so the window itself does not scroll", async ({ page, open }) => {
  // Element pages and the create form scroll as a whole by design, so they are not listed.
  // Low enough that the overview's verification by package runs past the bottom of its pane.
  await page.setViewportSize({ width: 1280, height: 640 });
  const problems: string[] = [];
  for (const route of [
    "/q/overview",
    ...QUEUES.map((q) => `/q/${q}`),
    "/l/all",
    "/matrix",
    "/w/settings/agents",
    "/w/settings/metamodel",
  ]) {
    await open(route);
    const { height, window } = await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      window: innerHeight,
    }));
    if (height > window) {
      problems.push(`${route}: ${String(height)} px in a window of ${String(window)} px`);
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)).toBe(
    "none",
  );
});

test("the form, the evidence and the graph need no side scroll at 320 pixels", async ({ page, open, ui }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const mm = await ui.run("metamodel.get", {});
  const type = mm.types.find((t) => !t.abstract && t.meaning === "requirement")?.key ?? "";
  const { partial = [] } = await ui.run("element.list", {
    limit: 1,
    fields: ["title"],
    selection: { where: { type: [type] } },
  });
  const ref = partial[0]?.shortId ?? "";
  for (const route of [`/new?type=${type}`, `/evidence/${ref}`, `/graph/${ref}`]) {
    await open(route);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, route).toBeLessThanOrEqual(320);
  }
  // The chosen depth stays readable.
  const depth = page.getByLabel("Depth");
  expect(await depth.evaluate((x) => x.scrollWidth - x.clientWidth)).toBeLessThanOrEqual(0);
});

test("a forced palette still shows the current page and the active entry of the finder", async ({
  page,
  open,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await open("/l/all");
  const outlined = (css: string): Promise<string> =>
    page
      .locator(css)
      .first()
      .evaluate((x) => getComputedStyle(x).outlineStyle);
  expect(await outlined('.q[aria-current="page"]')).toBe("solid");
  await page.keyboard.press("Control+k");
  await expect(page.locator(".finder li.on")).toBeVisible();
  expect(await outlined(".finder li.on")).toBe("solid");
});

for (const { name, width } of [
  { name: "a phone", width: 390 },
  { name: "a wide window", width: 1280 },
]) {
  test(`on ${name} an element opens at its top, and going back finds the list where it was`, async ({
    page,
    open,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await open("/l/all");
    test.skip((await page.locator(".lscroll a.it").count()) <= 40, "The list is too short to scroll");
    const id = (await page.locator(".lscroll a.it").nth(40).getAttribute("data-id")) ?? "";
    const row = page.locator(`.lscroll a.it[data-id="${id}"]`);
    const top = async (): Promise<number> => Math.round((await row.boundingBox())?.y ?? -1);
    for (const back of ["link", "history"]) {
      // The row at a place that neither the top of the list nor the focus alone would give. The rows above it have an
      // estimated height until they are drawn, two frames later, so the first scroll can miss that place.
      await expect
        .poll(async () => {
          await row.evaluate(async (x) => {
            x.scrollIntoView({ block: "center" });
            await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
          });
          return Math.abs((await top()) - 350);
        })
        .toBeLessThan(100);
      await row.evaluate((x) => {
        x.addEventListener("click", () => {
          (window as { clicked?: number }).clicked = Math.round(x.getBoundingClientRect().y);
        });
      });
      await row.click();
      await expect(page.locator(`#card[data-id="${id}"]`)).toBeVisible();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      const before = await page.evaluate(() => (window as { clicked?: number }).clicked ?? -1);
      expect(before).toBeGreaterThan(100);
      await (back === "link"
        ? page.getByRole("link", { name: "Back to All elements" }).click()
        : page.goBack());
      await expect(row).toBeFocused();
      await expect.poll(async () => Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
    }
    // A list opened anew starts at its top.
    await open("/l/search?q=the");
    expect(await page.evaluate(() => scrollY + (document.querySelector(".lscroll")?.scrollTop ?? 0))).toBe(0);
  });
}
