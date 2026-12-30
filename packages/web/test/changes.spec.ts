// Review since a baseline, read only: the changes since a baseline as `baseline.get` gives them, the difference of
// one element word by word as `baseline.compare` gives it, and the check before a baseline of `baseline.prepare`. Runs on
// each workspace: with several baselines, with a metamodel of two settled statuses, and without a baseline.
import AxeBuilder from "@axe-core/playwright";
import type { Run } from "./start-ui.js";
import { expect, test } from "./fixtures.js";

const STATES = ["changed", "added", "superseded", "removed"];

/** The newest baseline as ReqSeq picks it, and its entries the list shows. */
async function newest(
  run: Run,
): Promise<{ name: string; listed: { id: string; state: string }[] } | undefined> {
  const changes = await run("baseline.changes", { limit: 1 });
  if (changes.baseline === undefined) {
    return undefined;
  }
  const got = await run("baseline.get", { baseline: changes.baseline.name, limit: 5000 });
  return {
    name: changes.baseline.name,
    listed: got.elements.filter((e) => STATES.includes(e.state)).map((e) => ({ id: e.id, state: e.state })),
  };
}

test("the list names every element that changed since the newest baseline", async ({ page, open, ui }) => {
  const since = await newest(ui.run);
  await open("/c");
  if (since === undefined) {
    await expect(page.getByRole("heading", { level: 1, name: "No baseline yet" })).toBeVisible();
    await expect(page.locator("#main").getByRole("link", { name: "Check before a baseline" })).toBeVisible();
    return;
  }
  await expect(page.getByRole("heading", { level: 1, name: `Changes since ${since.name}` })).toBeVisible();
  const rows = page.locator(".crow a[data-id]");
  await expect(rows).toHaveCount(since.listed.length);
  for (const entry of since.listed.slice(0, 20)) {
    await expect(page.locator(`.crow a[data-id="${entry.id}"]`)).toHaveCount(1);
  }
  // The rail counts the same elements.
  const rail = page.getByRole("navigation", { name: "Workspace" });
  await expect(rail.locator('[data-num="q:changes"]')).toHaveText(String(since.listed.length));
});

test("another baseline can be chosen", async ({ page, open, ui }) => {
  const { baselines } = await ui.run("baseline.list", {});
  test.skip(baselines.length < 2, "The workspace has fewer than two baselines");
  const since = await newest(ui.run);
  const other = baselines.find((b) => b.name !== since?.name);
  if (other === undefined) {
    throw new Error("No other baseline");
  }
  await open("/c");
  await page.getByLabel("Compare with baseline").selectOption(other.name);
  await expect(page.getByRole("heading", { level: 1, name: `Changes since ${other.name}` })).toBeVisible();
  const got = await ui.run("baseline.get", { baseline: other.name, limit: 5000 });
  await expect(page.locator(".crow a[data-id]")).toHaveCount(
    got.elements.filter((e) => STATES.includes(e.state)).length,
  );
});

test("the difference of a changed element shows the old and the new wording word by word", async ({
  page,
  open,
  ui,
}) => {
  const since = await newest(ui.run);
  test.skip(since === undefined, "The workspace has no baseline");
  let found: { id: string; before: string; after: string } | undefined;
  for (const entry of since?.listed.filter((e) => e.state === "changed") ?? []) {
    const out = await ui.run("baseline.compare", { baseline: since?.name ?? "", ref: entry.id });
    const text =
      out.difference.text ??
      out.difference.criteria.find((c) => c.before !== undefined && c.after !== undefined);
    if (text?.before !== undefined && text.after !== undefined) {
      found = { id: entry.id, before: text.before, after: text.after };
      break;
    }
  }
  test.skip(found === undefined, "No element changed its wording since the baseline");
  if (found === undefined) {
    return;
  }
  await open("/c");
  await page.locator(`.crow a[data-id="${found.id}"]`).click();
  const panel = page.locator(`.cdetail[data-id="${found.id}"]`);
  await expect(panel).toBeVisible();
  // Words only in the old wording are struck out, words only in the new one are marked as inserted.
  const marks = panel.locator(".wd del, .wd ins");
  await expect(marks.first()).toBeVisible();
  const removed = (await panel.locator(".wd del").allTextContents()).join("");
  const added = (await panel.locator(".wd ins").allTextContents()).join("");
  for (const word of removed.split(/\s+/).filter((w) => w !== "")) {
    expect(found.before).toContain(word);
  }
  for (const word of added.split(/\s+/).filter((w) => w !== "")) {
    expect(found.after).toContain(word);
  }
});

test("Approve is offered only where a type has one status to approve", async ({ page, open, ui }) => {
  const since = await newest(ui.run);
  test.skip(since === undefined, "The workspace has no baseline");
  const mm = await ui.run("metamodel.get", {});
  const settled = (type: string | undefined): string[] =>
    (mm.types.find((t) => t.key === type)?.statuses ?? []).filter((s) => {
      const d = mm.statuses.find((x) => x.key === s);
      return d?.initial !== true && d?.invalid !== true;
    });
  for (const entry of (since?.listed ?? []).filter((e) => e.state !== "superseded").slice(0, 3)) {
    const { element } = await ui.run("element.get", { ref: entry.id });
    const invalid = mm.statuses.find((s) => s.key === element.status)?.invalid === true;
    const one = settled(element.type);
    await open("/c");
    await page.locator(`.crow a[data-id="${entry.id}"]`).click();
    await expect(page.locator(`.cdetail[data-id="${entry.id}"]`)).toBeVisible();
    const approve = page.locator(".cdetail .cacts").getByRole("button", { name: "Approve" });
    await expect(approve).toHaveCount(!invalid && one.length === 1 && element.status !== one[0] ? 1 : 0);
  }
});

test("the check before a baseline says in four lines what ReqSeq checks before a baseline", async ({
  page,
  open,
  ui,
}) => {
  const prep = await ui.run("baseline.prepare", {});
  await open("/r");
  await expect(page.getByRole("heading", { level: 1, name: "Ready for a baseline?" })).toBeVisible();
  const lines = page.locator(".rlines > ul > li");
  await expect(lines).toHaveCount(4);
  for (const [at, severity] of [
    [0, "error"],
    [1, "warning"],
  ] as const) {
    const own = prep.problems.filter((p) => p.severity === severity);
    const elements = new Set(own.flatMap((p) => p.elementId ?? [])).size;
    await expect(lines.nth(at)).toContainText(
      own.length === 0
        ? `No ${severity}s`
        : elements === 0
          ? `${String(own.length)} ${severity}`
          : `${String(elements)} ${elements === 1 ? "element has" : "elements have"} ${severity}s`,
    );
    if (own.length > 0) {
      await lines
        .nth(at)
        .getByRole("button", { name: `Show ${severity}s` })
        .click();
      await expect(
        page.locator(".pgroup:focus").locator(`.msgs[data-severity="${severity}"]`).first(),
      ).toBeVisible();
    }
  }
  const { total, counts } = prep.degree;
  const left = total - counts.verified - counts.indirect;
  await expect(lines.nth(2)).toContainText(
    total === 0
      ? /^•No .* to verify/
      : left === 0
        ? `All ${String(total)} `
        : `${String(left)} of ${String(total)} `,
  );
  await expect(lines.nth(2)).toContainText(
    prep.withoutPassedTest === 0
      ? ""
      : new RegExp(`; ${String(prep.withoutPassedTest)} (has|have) no passed test`),
  );
  await expect(lines.nth(3)).toContainText(prep.baseline?.name ?? "The workspace has no baseline yet");
  await expect(page.getByRole("heading", { level: 2, name: "Create a baseline" })).toBeVisible();
  // The list it leads to holds the elements the line counts.
  if (left > 0) {
    await lines.nth(2).getByRole("link", { name: "Show them" }).click();
    await expect(page).toHaveURL(/#\/l\//);
    await expect(page.locator("#main a.it")).toHaveCount(left);
  }
});

test("the check before a baseline shows each element once, with its messages and the way to it", async ({
  page,
  open,
  ui,
}) => {
  const prep = await ui.run("baseline.prepare", {});
  const loud = prep.problems.filter((p) => p.severity !== "info");
  const ids = new Set(loud.flatMap((p) => p.elementId ?? []));
  await open("/r");
  const list = page.locator(".rmsgs").first();
  for (const id of [...ids].slice(0, 10)) {
    const own = loud.filter((p) => p.elementId === id);
    const group = list.locator(`:scope > .pgroups > .pgroup[data-id="${id}"]`);
    await expect(group).toHaveCount(1);
    await expect(group.locator(".msgs > li")).toHaveCount(own.length);
    const { element } = await ui.run("element.get", { ref: id });
    if (element.identifier !== undefined) {
      await expect(group).toContainText(element.identifier);
      await expect(group).not.toContainText(element.shortId);
    }
    await expect(group.getByRole("link", { name: /^Open/ })).toHaveAttribute("href", /\?from=%2Fr$/);
  }
  // An info is there, folded.
  const infos = prep.problems.filter((p) => p.severity === "info" && !p.code.startsWith("workspace.pinned-"));
  if (infos.length > 0) {
    const notes = list.locator(".pnotes");
    await expect(notes.locator(".msgs > li")).toHaveCount(infos.length);
    await expect(notes.locator(".msgs > li").first()).toBeHidden();
    await notes.locator("summary").click();
    await expect(notes.locator(".msgs > li").first()).toBeVisible();
  }
});

test("the form to create a baseline stands beside the four lines, on a narrow window below them", async ({
  page,
  open,
}) => {
  await open("/r");
  const lines = page.locator(".rlines");
  const form = page.getByRole("region", { name: "Create a baseline" });
  const boxes = async () => {
    const [a, b] = [await lines.boundingBox(), await form.boundingBox()];
    if (a === null || b === null) {
      throw new Error("Not drawn");
    }
    return { a, b };
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  const wide = await boxes();
  expect(wide.b.x).toBeGreaterThanOrEqual(wide.a.x + wide.a.width);
  expect(wide.b.y + wide.b.height).toBeLessThanOrEqual(900);
  await page.setViewportSize({ width: 390, height: 844 });
  const narrow = await boxes();
  expect(narrow.b.y).toBeGreaterThanOrEqual(narrow.a.y + narrow.a.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the check before a baseline has one main part, no skipped heading, and ties a missing name to its field", async ({
  page,
  open,
}) => {
  await open("/r");
  await expect(page.locator("main")).toHaveCount(1);
  const levels = await page
    .locator("main :is(h1, h2, h3, h4)")
    .evaluateAll((xs) => xs.map((x) => Number(x.tagName.slice(1))));
  levels.forEach((level, at) => {
    expect(level).toBeLessThanOrEqual((levels[at - 1] ?? 0) + 1);
  });
  const name = page.getByLabel("Name");
  await page.getByRole("button", { name: "Create baseline", exact: true }).click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleDescription("Give the baseline a name.");
  await name.fill("R");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await expect(name).toHaveAccessibleDescription("");
});

for (const scheme of ["light", "dark"] as const) {
  test(`the review pages have no WCAG 2.1 AA violations (${scheme})`, async ({ page, open, ui }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const since = await newest(ui.run);
    const first = since?.listed.find((e) => e.state === "changed") ?? since?.listed[0];
    const routes = ["/c", "/r", ...(first === undefined ? [] : [`/c/${first.id}`])];
    const problems: string[] = [];
    for (const route of routes) {
      await open(route);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      for (const v of result.violations) {
        problems.push(
          `${route}: ${v.id} ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" "))
            .join(" | ")}`,
        );
      }
    }
    // A dialog too: the confirmation of a status.
    if (first !== undefined) {
      await open(`/c/${first.id}`);
      const set = page.locator(".cdetail .cacts").getByRole("button", { name: "Set status" });
      if ((await set.count()) > 0) {
        await set.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        const result = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        problems.push(...result.violations.map((v) => `dialog: ${v.id}`));
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
}
