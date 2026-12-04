// The own validity of acceptance criteria in the app: the element page shows each criterion's validity as
// `element.get` gives it and greys the criteria that do not hold in the chosen view, and the form sets "only in" or
// "not in" for one criterion with `element.update`. These tests write, so they run on a workspace of their own.
import type { Page } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import type { Ui } from "./fixtures.js";
import { drawn, expect, test as base } from "./fixtures.js";
import type { Run } from "./start-ui.js";
import { createWorkspace, runOn, startUi } from "./start-ui.js";

const test = base.extend<object, { ui: Ui }>({
  ui: [
    async ({ kind }, use) => {
      const workspace = await createWorkspace(kind);
      const server = await startUi(workspace.root);
      await use({ server, root: workspace.root, run: runOn(workspace.root) });
      await server.close();
      await workspace.cleanup();
    },
    { scope: "worker" },
  ],
});

type Metamodel = CommandTypes["metamodel.get"]["output"];

interface Setup {
  readonly type: string;
  readonly criteria: string;
  readonly validity: string;
  /** Two variants whose status the metamodel does not mark invalid. */
  readonly variants: readonly { readonly id: string; readonly title: string }[];
}

/** A requirement type with criteria and a validity, and two variants; undefined where the workspace has none. */
async function setup(run: Run): Promise<Setup | undefined> {
  const mm: Metamodel = await run("metamodel.get", {});
  const criteria = mm.properties.find((p) => p.meaning === "acceptance-criteria")?.key;
  const validity = mm.properties.find((p) => p.meaning === "validity")?.key;
  const type = mm.types.find(
    (t) =>
      t.meaning === "requirement" &&
      !t.abstract &&
      criteria !== undefined &&
      validity !== undefined &&
      t.properties.includes(criteria) &&
      t.properties.includes(validity),
  );
  const invalid = new Set(mm.statuses.filter((s) => s.invalid === true).map((s) => s.key));
  const variantTypes = mm.types.filter((t) => t.meaning === "variant").map((t) => t.key);
  const { partial = [] } =
    variantTypes.length === 0
      ? {}
      : await run("element.list", {
          limit: 50,
          fields: ["title", "status"],
          selection: { where: { type: variantTypes } },
        });
  const variants = partial
    .filter((v) => !invalid.has(v.status ?? ""))
    .slice(0, 2)
    .map((v) => ({ id: v.id, title: v.title ?? "" }));
  return type === undefined || criteria === undefined || validity === undefined || variants.length < 2
    ? undefined
    : { type: type.key, criteria, validity, variants };
}

/** Opens `route` in view `view` (`core` or a variant's UUID), as the view chosen before is kept. */
async function openIn(page: Page, url: string, view: string, route: string): Promise<void> {
  await page.goto(url);
  await drawn(page, "/q/overview");
  await page.evaluate((v) => {
    localStorage.setItem("reqseq.view", v);
  }, view);
  await page.reload();
  await drawn(page, "/q/overview");
  await page.evaluate((hash) => {
    location.hash = hash;
  }, route);
  await drawn(page, route);
}

test("each criterion shows its validity, and one that does not hold in the view is greyed without a status", async ({
  page,
  ui,
}) => {
  const s = await setup(ui.run);
  test.skip(
    s === undefined,
    "The workspace has no requirement type with a validity, or fewer than two variants",
  );
  if (s === undefined) {
    return;
  }
  const [a, b] = s.variants as [Setup["variants"][number], Setup["variants"][number]];
  const made = await ui.run("element.create", {
    type: s.type,
    title: "Criteria per variant",
    properties: {
      [s.criteria]: [
        { text: "Everywhere." },
        { text: "Only in A.", "only-in": [a.id] },
        { text: "Not in A.", "not-in": [a.id] },
      ],
    },
  });
  const ref = made.element.shortId;
  const route = `/e/${ref}`;
  const { criterionReferences } = await ui.run("element.get", { ref: made.element.id });
  const views = (n: number): readonly string[] => criterionReferences?.criteria[n - 1]?.views ?? [];
  const row = (n: number) => page.locator(`.card .crit[data-n="${String(n)}"]`);

  // The core: the criterion that holds only in A does not hold there.
  expect(views(2)).not.toContain("core");
  await openIn(page, ui.server.url, "core", route);
  await expect(row(1).locator(".cv")).toHaveCount(0);
  await expect(row(1)).not.toHaveClass(/\bna\b/);
  await expect(row(2).locator(".cv.only")).toHaveText(`Only in ${a.title}`);
  await expect(row(2)).toHaveClass(/\bna\b/);
  await expect(row(2).locator(".cv-why")).toHaveText(`Not in the core: applies only in ${a.title}.`);
  await expect(row(2).locator(".crit-end .st")).toHaveCount(0);
  await expect(row(3).locator(".cv")).toHaveText(`Not in ${a.title}`);
  await expect(row(3)).not.toHaveClass(/\bna\b/);
  await expect(row(3).locator(".crit-end .st")).toHaveCount(1);

  // Variant A: the criterion not in A does not hold there, the one only in A does.
  expect(views(3)).not.toContain(a.id);
  await openIn(page, ui.server.url, a.id, route);
  await expect(row(2)).not.toHaveClass(/\bna\b/);
  await expect(row(3)).toHaveClass(/\bna\b/);
  await expect(row(3).locator(".cv-why")).toHaveText(`Does not apply in ${a.title}.`);

  // A requirement that holds only in B: in the core none of its criteria applies, and none is greyed one by one.
  const sha = (await ui.run("element.get", { ref: made.element.id })).fileSha256;
  await ui.run("element.update", {
    ref: made.element.id,
    set: { [s.validity]: [b.id] },
    expectedFileSha256: sha,
  });
  await expect
    .poll(async () =>
      (await ui.run("element.get", { ref: made.element.id })).element.verification?.map((v) => v.view),
    )
    .not.toContain("core");
  await openIn(page, ui.server.url, "core", route);
  await expect(page.locator(".card .crit-view")).toHaveText("None of the criteria applies in the core.");
  await expect(page.locator(".card .crit.na")).toHaveCount(0);
});

test("the form sets only in or not in for one criterion, and every view of the requirement removes it", async ({
  page,
  ui,
}) => {
  const s = await setup(ui.run);
  test.skip(
    s === undefined,
    "The workspace has no requirement type with a validity, or fewer than two variants",
  );
  if (s === undefined) {
    return;
  }
  const [a, b] = s.variants as [Setup["variants"][number], Setup["variants"][number]];
  const made = await ui.run("element.create", {
    type: s.type,
    title: "Criteria set in the form",
    properties: { [s.criteria]: [{ text: "First." }, { text: "Second.", "only-in": [a.id] }] },
  });
  await openIn(page, ui.server.url, "core", `/edit/${made.element.shortId}`);
  const first = page.locator(".ed-entry").nth(0).locator(".ed-applies");
  const second = page.locator(".ed-entry").nth(1).locator(".ed-applies");
  await expect(first.getByLabel("Every view of the requirement")).toBeChecked();
  await expect(second.getByLabel("Only in …")).toBeChecked();
  await expect(second.getByRole("button", { name: a.title, exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Not in B for the first; a kind without a variant says what is missing.
  await first.getByLabel("Not in …").check();
  await expect(first.locator(".ed-applies-none")).toBeVisible();
  await first.getByRole("button", { name: b.title, exact: true }).click();
  await expect(first.locator(".ed-applies-none")).toHaveCount(0);
  // The second applies wherever the requirement does again.
  await second.getByLabel("Every view of the requirement").check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#card h1")).toHaveText("Criteria set in the form");
  const after = await ui.run("element.get", { ref: made.element.id });
  const [one, two] = after.element.properties[s.criteria] as Record<string, unknown>[];
  expect(one?.["text"]).toBe("First.");
  expect((one?.["not-in"] as { id: string }[]).map((v) => v.id)).toEqual([b.id]);
  expect(one?.["only-in"]).toBeUndefined();
  expect(two?.["text"]).toBe("Second.");
  expect(two?.["only-in"]).toBeUndefined();
  expect(two?.["not-in"]).toBeUndefined();
});
