// The wider trace: the trace graph and the impact of a change of an element, the trace matrix, and a variant
// compared with the core, each as ReqSeq gives it.
import AxeBuilder from "@axe-core/playwright";
import type { Run } from "./start-ui.js";
import { expect, test } from "./fixtures.js";

const refOf = (e: { identifier?: string; shortId: string }): string => e.identifier ?? e.shortId;

/** The keys of the types with `meaning` that can have elements. */
const typesWith = async (run: Run, meaning: string): Promise<string[]> =>
  (await run("metamodel.get", {})).types
    .filter((t) => t.meaning === meaning && !t.abstract)
    .map((t) => t.key);

/** The core view, where the workspace knows variants; ReqSeq refuses a view in a workspace without them. */
const coreView = async (run: Run): Promise<{ view?: string }> =>
  (await run("metamodel.get", {})).properties.some((p) => p.meaning === "validity") ? { view: "core" } : {};

/**
 * The element of the types with `meaning` that most elements of the core point at, so its graph and impact are not
 * empty; with `derived` only what derives from it counts.
 */
async function busiest(run: Run, meaning: string, derived = false): Promise<string> {
  const types = await typesWith(run, meaning);
  const { relations } = await run("metamodel.get", {});
  const derivation = new Set(relations.filter((r) => r.meaning === "derivation").map((r) => r.key));
  const { partial = [] } = await run("element.list", {
    limit: 5000,
    fields: ["identifier", "type", "relations"],
    selection: await coreView(run),
  });
  // An element lists only its own relations, so each is counted at its target.
  const incoming = new Map<string, number>();
  for (const r of partial.flatMap((e) => e.relations ?? [])) {
    if (!derived || derivation.has(r.kind)) {
      incoming.set(r.id, (incoming.get(r.id) ?? 0) + 1);
    }
  }
  const top = partial
    .filter((e) => types.includes(e.type ?? ""))
    .sort((a, b) => (incoming.get(b.id) ?? 0) - (incoming.get(a.id) ?? 0))[0];
  if (top === undefined) {
    throw new Error(`The workspace has no element of the meaning ${meaning}`);
  }
  return refOf(top);
}

/** What the graph of `ref` asks ReqSeq for: the whole derivation chain, in the core. */
const chainInput = async (run: Run, ref: string) => ({
  ref,
  allLevels: true,
  meanings: ["derivation" as const],
  limit: 300,
  ...(await coreView(run)),
});

test("the trace graph shows the whole derivation chain ReqSeq gives, and another element becomes its centre", async ({
  page,
  open,
  ui,
}) => {
  const ref = await busiest(ui.run, "need", true);
  const chain = await ui.run("trace.graph", await chainInput(ui.run, ref));
  await open(`/graph/${ref}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Trace graph");
  // One full block per element, whatever its number of links.
  const full = page.locator(".gblock[data-id]");
  const ids = async (): Promise<string[]> =>
    full.evaluateAll((all) => all.map((x) => x.getAttribute("data-id") ?? "").sort());
  expect(await ids()).toEqual(chain.nodes.map((n) => n.id).sort());
  await expect(page.locator(".gblock.root")).toHaveAttribute("data-id", chain.root);
  // A click marks an element, and the button below makes it the centre.
  const other = chain.nodes.find((n) => n.level === 1);
  expect(other).toBeDefined();
  const block = page.locator(`.gblock[data-id="${other?.id ?? ""}"]`);
  await block.click();
  await expect(block).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Centre the graph here" }).click();
  await expect(page.locator(".gblock.root")).toHaveAttribute("data-id", other?.id ?? "");
  const next = await ui.run("trace.graph", await chainInput(ui.run, other?.id ?? ""));
  expect(await ids()).toEqual(next.nodes.map((n) => n.id).sort());
  // The element page opens from there, with the way back to the graph.
  await page.getByRole("link", { name: "Open element" }).click();
  await expect(page.locator("#card")).toBeVisible();
  await expect(page.locator(".topbar .back")).toHaveAttribute("href", /^#\/graph\//);
});

test("the copy button puts the whole chain on the clipboard, as the Mermaid text ReqSeq gives", async ({
  page,
  open,
  ui,
}) => {
  const ref = await busiest(ui.run, "need");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const copy = page.getByRole("button", { name: "Copy as Mermaid" });
  await open(`/graph/${ref}`);
  await copy.click();
  await expect(page.locator("#live")).toHaveText("Graph copied as Mermaid.");
  await expect(copy).toHaveText("Copied");
  const { mermaid } = await ui.run("trace.mermaid", await chainInput(ui.run, ref));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(mermaid);
});

test("the impact page lists what a change can affect: those in force nearest first, the others folded", async ({
  page,
  open,
  ui,
}) => {
  const ref = await busiest(ui.run, "need");
  const affected = await ui.run("trace.affected", { ref, limit: 5000 });
  await open(`/impact/${ref}`);
  await expect(page.locator(".lead")).toContainText(String(affected.total));
  await expect(page.locator(".dist .it")).toHaveCount(affected.affected.length);
  // Those with a status marked invalid stand folded at the end, with their number.
  const mm = await ui.run("metamodel.get", {});
  const invalid = mm.statuses.filter((s) => s.invalid === true).map((s) => s.key);
  const { partial = [] } = await ui.run("element.list", {
    selection: { where: { status: invalid } },
    fields: ["title"],
  });
  const gone = new Set(partial.map((e) => e.id));
  const inForce = affected.affected.filter((a) => !gone.has(a.id));
  await expect(page.locator("section.dist .it")).toHaveCount(inForce.length);
  const folded = page.locator("details.dist");
  await expect(folded).toHaveCount(inForce.length === affected.affected.length ? 0 : 1);
  if (inForce.length < affected.affected.length) {
    await expect(folded.locator("summary")).toContainText(String(affected.affected.length - inForce.length));
    // Going back to a row of the group finds the group open and the row focused.
    await folded.locator("summary").click();
    const row = folded.locator(".it").last();
    await row.click();
    await expect(page.locator("#card")).toBeVisible();
    await page.goBack();
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
  }
  const first = inForce[0];
  if (first !== undefined) {
    await expect(page.locator(".dist .it").first()).toHaveAttribute("data-id", first.id);
  }
});

test("the trace matrix has a row per element and a column per relation, as ReqSeq gives them", async ({
  page,
  open,
  ui,
}) => {
  const [type] = await typesWith(ui.run, "requirement");
  const matrix = await ui.run("trace.matrix", {
    selection: { ...(await coreView(ui.run)), where: { type: [type ?? ""] } },
    limit: 200,
  });
  await open("/matrix");
  await expect(page.getByRole("heading", { level: 1, name: "Trace matrix" })).toBeVisible();
  await expect(page.locator(".matrix tbody tr")).toHaveCount(matrix.rows.length);
  await expect(page.locator(".matrix thead th")).toHaveCount(
    1 + matrix.columns.length + (matrix.evidence === undefined ? 0 : 2),
  );
  const rail = page.getByRole("navigation", { name: "Workspace" });
  await expect(rail.locator('[aria-current="page"]')).toHaveText("Trace matrix");
  // The wide page is set off from the rail by its hairline as well.
  await expect(rail).toHaveCSS("border-right-width", "1px");
  // Another type as rows.
  const needs = await typesWith(ui.run, "need");
  if (needs[0] !== undefined) {
    const other = await ui.run("trace.matrix", {
      selection: { ...(await coreView(ui.run)), where: { type: [needs[0]] } },
      limit: 200,
    });
    await page.getByLabel("Rows").selectOption(needs[0]);
    await expect(page.locator(".matrix tbody tr")).toHaveCount(other.rows.length);
  }
});

test("a focused link of the matrix is clear of the sticky first column", async ({ page, open }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await open("/matrix");
  const link = page.locator(".matrix td:nth-child(2) a").first();
  test.skip((await link.count()) === 0, "The first column has no link.");
  await page.locator(".mscroll").evaluate((x) => {
    x.scrollLeft = x.scrollWidth;
  });
  await link.focus();
  const left = await link.evaluate((x) => x.getBoundingClientRect().left);
  const column = await page
    .locator(".matrix tbody .rowh")
    .first()
    .evaluate((x) => x.getBoundingClientRect().right);
  expect(left).toBeGreaterThanOrEqual(column);
});

test("a variant shows what it adds, replaces and excludes, and a core requirement can be excluded and included again", async ({
  page,
  open,
  ui,
}) => {
  const variantTypes = await typesWith(ui.run, "variant");
  test.skip(variantTypes.length === 0, "The workspace has no variant type.");
  const { partial: variants = [] } = await ui.run("element.list", {
    limit: 50,
    fields: ["identifier", "title"],
    selection: { where: { type: variantTypes } },
  });
  const variant = variants[0];
  test.skip(variant === undefined, "The workspace has no variants.");
  if (variant === undefined) {
    return;
  }
  const diff = await ui.run("variant.diff", { variant: variant.id });
  await open(`/variant/${refOf(variant)}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    `${variant.title ?? ""} compared with the core`,
  );
  const group = (name: RegExp) =>
    page.locator(".vgroup").filter({ has: page.getByRole("heading", { name }) });
  await expect(group(/^Added in/).locator(".vrow")).toHaveCount(diff.added.length);
  await expect(group(/^Excluded/).locator(".vrow")).toHaveCount(diff.excluded.length);
  // A core requirement that the variant keeps.
  const { partial: core = [] } = await ui.run("element.list", {
    limit: 5000,
    fields: ["identifier"],
    selection: { ...(await coreView(ui.run)), where: { type: await typesWith(ui.run, "requirement") } },
  });
  const keep = core.find((e) => !diff.excluded.includes(e.id) && !diff.replaced.some((p) => p.core === e.id));
  expect(keep).toBeDefined();
  await page
    .getByRole("combobox", { name: "Exclude a core requirement" })
    .fill(refOf(keep ?? { shortId: "" }));
  // ReqSeq's own write is followed by no change event: only the page can know the verification is outdated.
  const reread = page.waitForRequest(
    (r) => r.url().endsWith("/api/element.list") && (r.postData() ?? "").includes('"withVerification":true'),
  );
  await page.getByRole("button", { name: "Exclude", exact: true }).click();
  await expect(page.locator(".notice.ok")).toContainText("is excluded from");
  await reread;
  await expect(group(/^Excluded/).locator(".vrow")).toHaveCount(diff.excluded.length + 1);
  expect((await ui.run("variant.diff", { variant: variant.id })).excluded).toContain(keep?.id);
  await group(/^Excluded/)
    .locator(`.vrow[data-id="${keep?.id ?? ""}"]`)
    .getByRole("button", { name: "Include again" })
    .click();
  await expect(page.locator(".notice.ok")).toContainText("again");
  await expect(group(/^Excluded/).locator(".vrow")).toHaveCount(diff.excluded.length);
  expect((await ui.run("variant.diff", { variant: variant.id })).excluded).not.toContain(keep?.id);
});

/** One route of each page of this area. */
async function routes(run: Run): Promise<string[]> {
  const req = await busiest(run, "requirement");
  const need = await busiest(run, "need", true);
  const variantTypes = await typesWith(run, "variant");
  const { partial: variants = [] } =
    variantTypes.length === 0
      ? {}
      : await run("element.list", {
          limit: 1,
          fields: ["identifier"],
          selection: { where: { type: variantTypes } },
        });
  return [
    ...[req, need].flatMap((ref) => ["evidence", "graph", "impact"].map((page) => `/${page}/${ref}`)),
    "/matrix",
    ...variants.map((v) => `/variant/${refOf(v)}`),
  ];
}

test("the pages of the trace open without errors and have no WCAG 2.1 AA violations", async ({
  page,
  open,
  ui,
}) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  let seen: string[] = [];
  page.on("pageerror", (e) => seen.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) {
      seen.push(`${String(r.status())} ${new URL(r.url()).pathname}`);
    }
  });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    for (const route of await routes(ui.run)) {
      seen = [];
      await open(route);
      const boxes = await page.locator(".notice.bad:visible").count();
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      for (const v of result.violations) {
        seen.push(
          `${v.id} (${String(v.nodes.length)}) ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" "))
            .join(" | ")}`,
        );
      }
      if (seen.length > 0 || boxes > 0) {
        problems.push(`${scheme} ${route}: ${seen.join(", ")}${boxes > 0 ? " error box" : ""}`);
      }
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("on a phone the graph opens at the element it is about", async ({ page, open, ui }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ref = await busiest(ui.run, "requirement", true);
  await open(`/graph/${ref}`);
  const block = await page.locator(".gblock.root").boundingBox();
  const frame = await page.locator(".gscroll").boundingBox();
  if (block === null || frame === null) {
    throw new Error("No graph");
  }
  expect(block.x).toBeGreaterThanOrEqual(frame.x);
  expect(block.x + block.width).toBeLessThanOrEqual(frame.x + frame.width);
  expect(Math.round(block.width)).toBeGreaterThanOrEqual(158);
});
