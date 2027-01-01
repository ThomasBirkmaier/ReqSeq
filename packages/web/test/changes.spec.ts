// Review since a baseline, read only: the changes since a baseline as `baseline.get` gives them, the difference of
// one element word by word as `baseline.compare` gives it, and the check before a baseline of `baseline.prepare`. Runs on
// each workspace: with several baselines, with a metamodel of two settled statuses, and without a baseline.
import fs from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { DataExportRowVerification } from "@reqseq/core";
import type { Run } from "./start-ui.js";
import { createWorkspace, runOn, startUi } from "./start-ui.js";
import { expect, open as openAt, test } from "./fixtures.js";
import { withIdentifiers } from "./read-messages.js";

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
    // The page has no list, so the panel takes the room beside the rail, also in a narrower window.
    await page.setViewportSize({ width: 1100, height: 800 });
    const width = await page.locator(".cpanel").evaluate((panel) => panel.getBoundingClientRect().width);
    expect(width).toBeGreaterThan(800);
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
  // A repository at another commit than the baseline is a note and no warning.
  const { problems = [] } = await ui.run("baseline.changes", {});
  const isElsewhere = problems.some(({ code }) => code === "baseline.repository-commit-differs");
  await expect(page.getByText("The repository is at another commit than the baseline.")).toHaveCount(
    isElsewhere ? 1 : 0,
  );
  await expect(page.getByText(/^Repository .+ is at /)).toHaveCount(0);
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

test("the check before a baseline says line by line what ReqSeq checks before a baseline", async ({
  page,
  open,
  ui,
}) => {
  const prep = await ui.run("baseline.prepare", {});
  await open("/r");
  await expect(page.getByRole("heading", { level: 1, name: "Ready for a baseline?" })).toBeVisible();
  const lines = page.locator(".rlines > ul > li");
  await expect(lines.nth(3)).toBeVisible();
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
  // What is still to decide or to cover stands there with the number of the rail.
  for (const [name, number] of await page
    .locator('nav a[href="#/q/drafts"], nav a[href="#/q/needs-without"]')
    .evaluateAll((links) => links.map((a) => /^(.*?)\s*(\d+)$/.exec(a.textContent)?.slice(1) ?? []))) {
    await expect(lines.filter({ hasText: `${name ?? ""}: ${number ?? ""}` })).toHaveCount(1);
  }
  await expect(lines.last()).toContainText(prep.baseline?.name ?? "The workspace has no baseline yet");
  await expect(page.getByRole("heading", { level: 2, name: "Create a baseline" })).toBeVisible();
});

/** What the page says of a requirement that is not verified, from its verification in the chosen view. */
const lacking = (row: DataExportRowVerification | undefined, titles: ReadonlyMap<string, string>): string => {
  const entry = row?.verification?.[0];
  if (entry?.criteria === undefined && entry?.missingChildren !== undefined) {
    return `Derived from it and not verified: ${entry.missingChildren.map((id) => titles.get(id)).join(", ")}.`;
  }
  const criteria = (entry?.criteria ?? row?.criteria)?.notVerified;
  return criteria === undefined
    ? "No passed evidence for the current version."
    : criteria
        .map((c) => `Criterion ${String(c.criterion)} ${c.text ?? ""}`)
        .join("")
        .replaceAll(/\[([^\]]*)\]\(reqseq:[^)]*\)/g, "$1")
        .replaceAll(/\s+/g, " ")
        .trim();
};

test("the check before a baseline names what each requirement lacks, in every view", async ({
  page,
  open,
  ui,
}) => {
  const mm = await ui.run("metamodel.get", {});
  const typed = (meaning: string): string[] =>
    mm.types.filter((t) => t.meaning === meaning && !t.abstract).map((t) => t.key);
  const all = await ui.run("element.list", { fields: ["title"], limit: 5000 });
  const titles = new Map((all.partial ?? []).map((e) => [e.id, e.title ?? ""]));
  const [variant] =
    typed("variant").length === 0
      ? []
      : ((
          await ui.run("element.list", {
            fields: ["title"],
            selection: { where: { type: typed("variant") } },
          })
        ).partial ?? []);
  for (const view of ["core", ...(variant === undefined ? [] : [variant.id])]) {
    const selection = variant === undefined ? {} : { view };
    const { total, counts } = (await ui.run("baseline.prepare", { selection })).degree;
    const left = total - counts.verified - counts.indirect;
    if (left === 0) {
      continue;
    }
    await open("/r");
    if (view !== "core") {
      await page.evaluate((v) => {
        localStorage.setItem("reqseq.view", v);
      }, view);
      await page.reload();
    }
    await page.locator(".rlines").getByRole("button", { name: "Show them" }).click();
    const missing = page.getByRole("region", { name: /not verified$/ });
    await expect(missing.getByRole("heading", { level: 2 })).toBeFocused();
    const rows = missing.locator("li[data-id]");
    await expect(rows).toHaveCount(Math.min(left, 20));
    const ids = await rows.evaluateAll((x) => x.map((row) => row.getAttribute("data-id") ?? ""));
    const { rowVerification = [] } = await ui.run("element.list", {
      withVerification: true,
      selection: { ids, ...selection },
    });
    for (const [at, id] of ids.entries()) {
      const words = lacking(
        rowVerification.find((r) => r.id === id),
        titles,
      );
      await expect(rows.nth(at).locator(".nv-why")).toHaveText(words);
    }
    // The list it leads to holds the elements the line counts.
    await missing.getByRole("link", { name: /^(Open as a list|Show all)/ }).click();
    await expect(page).toHaveURL(/#\/e\/.*\?from=%2Fl%2F/);
    await expect(page.locator(".lv a.it")).toHaveCount(left);
  }
});

test("a requirement that waits for its children names them on the check before a baseline", async ({
  page,
}) => {
  const workspace = await createWorkspace("no-identifier");
  const run = runOn(workspace.root);
  const mm = await run("metamodel.get", {});
  const type = mm.types.find((t) => t.meaning === "requirement" && !t.abstract)?.key ?? "";
  const kind = mm.relations.find((k) => k.meaning === "derivation")?.key ?? "";
  const { element: parent } = await run("element.create", { type, title: "Carry the load" });
  await run("element.create", { type, title: "Carry the rider", relations: { [kind]: [parent.id] } });
  const server = await startUi(workspace.root);
  try {
    await openAt(page, server.url, "/r");
    await expect(page.locator(`.nv-rows [data-id="${parent.id}"] .nv-why`)).toHaveText(
      "Derived from it and not verified: Carry the rider.",
    );
    // The line above counts those without a passed test, and the rows say which they are.
    const untested = (await run("evidence.withoutPassedTest", {})).elements.map(({ id }) => id);
    expect(untested).toContain(parent.id);
    for (const row of await page.locator(".nv-rows > li").all()) {
      const isUntested = untested.includes((await row.getAttribute("data-id")) ?? "");
      await expect(row.getByText("No passed test")).toHaveCount(isUntested ? 1 : 0);
    }
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

/** The hints whose dates and versions open on click. */
const FOLDED: readonly string[] = ["element.changed-since-status", "evidence.outdated", "relation.outdated"];
/** What a page says in plain words, without ReqSeq's message. */
const PLAIN: Readonly<Record<string, string>> = {
  "element.missing-required": "Not filled in yet: ",
  "trace.no-parent": "It derives from nothing yet.",
  "element.criterion-key-missing": "no key yet",
};
/** What a person writes in on the page of the element. */
const WRITTEN_IN: readonly string[] = [...Object.keys(PLAIN), "relation.too-few"];

test("the check before a baseline shows each element once, with its messages and the way to it", async ({
  page,
  open,
  ui,
}) => {
  const prep = await ui.run("baseline.prepare", {});
  const loud = prep.problems.filter((p) => p.severity !== "info");
  const ids = new Set(loud.flatMap((p) => p.elementId ?? []));
  const read = await withIdentifiers(ui.run);
  await open("/r");
  const list = page.locator(".rmsgs").first();
  for (const id of [...ids].slice(0, 10)) {
    const own = loud.filter((p) => p.elementId === id);
    const group = list.locator(`:scope > .pgroups > .pgroup[data-id="${id}"]`);
    await expect(group).toHaveCount(1);
    // Each message has a line; the values missing stand in one, and each kind of hint that opens on click.
    const isFolded = ({ code }: { readonly code: string }) => FOLDED.includes(code);
    const folded = new Set(own.filter(isFolded).map(({ code }) => code));
    const missing = own.filter((p) => p.code === "element.missing-required").length;
    await expect(group.locator(".msgs > li")).toHaveCount(
      own.filter((p) => !isFolded(p)).length - Math.max(0, missing - 1) + folded.size,
    );
    const details = group.locator(".msgs > li > details");
    await expect(details).toHaveCount(folded.size);
    if (folded.size > 0) {
      await expect(details.first().locator("p").first()).toBeHidden();
      await details.first().locator("summary").click();
      await expect(details.first().locator("p").first()).toBeVisible();
    }
    for (const p of own) {
      const word = p.severity === "error" ? "Error" : "Warning";
      await expect(
        group
          .locator(".msgs > li")
          .filter({ hasText: word })
          .filter({
            hasText:
              p.code === "relation.outdated" ? (p.targetTitle ?? "") : (PLAIN[p.code] ?? read(p.message)),
          }),
        p.message,
      ).not.toHaveCount(0);
    }
    const { element } = await ui.run("element.get", { ref: id });
    if (element.identifier !== undefined) {
      await expect(group).toContainText(element.identifier);
      await expect(group).not.toContainText(element.shortId);
    }
    const isMissing = own.some((p) => WRITTEN_IN.includes(p.code));
    const isLinks = own.every((p) => p.code === "relation.outdated");
    await expect(
      group.getByRole("link", { name: isMissing ? /^Edit/ : isLinks ? /^Review links/ : /^Open/ }),
    ).toHaveAttribute("href", isLinks ? /\?from=%2Fq%2Flinks$/ : /\?from=%2Fr$/);
  }
  // A message about no element is there too, with its text.
  for (const p of loud.filter((x) => x.elementId === undefined).slice(0, 10)) {
    await expect(list.locator(".msgs > li").filter({ hasText: read(p.message) })).not.toHaveCount(0);
  }
  // An info that asks for nothing is there, folded.
  const infos = prep.problems.filter(
    (p) =>
      p.severity === "info" && ["metamodel.optional-status", "evidence.open-requirements"].includes(p.code),
  );
  if (infos.length > 0) {
    const notes = list.locator(".pnotes");
    await expect(notes.locator(".msgs > li")).toHaveCount(infos.length);
    await expect(notes.locator(".msgs > li").first()).toBeHidden();
    await notes.locator("summary").click();
    await expect(notes.locator(".msgs > li").first()).toBeVisible();
  }
});

test("a baseline file that cannot be read shows in the lines, apart from the errors of the check", async ({
  page,
  open,
  ui,
}) => {
  const file = path.join(ui.root, "baselines", "broken.yaml");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "name: [\n");
  try {
    const prep = await ui.run("baseline.prepare", {});
    const errors = (prep.baselineFiles?.problems ?? []).filter((p) => p.severity === "error");
    expect(errors).toHaveLength(1);
    await open("/r");
    const lines = page.locator(".rlines > ul > li");
    if (!prep.problems.some((p) => p.severity === "error")) {
      await expect(lines.nth(0)).toContainText("No errors");
    }
    await expect(lines.last()).toHaveAttribute("data-mark", "bad");
    const note = lines.last().locator("small.error");
    await expect(note).toContainText("1 error about the baselines.");
    await note.getByRole("button", { name: "Show the error" }).click();
    await expect(page.locator('[data-part="baselines"] .pgroup:focus')).toContainText("broken.yaml");
  } finally {
    await fs.rm(file);
  }
});

test("the form to create a baseline stands beside the lines, on a narrow window below them", async ({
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

test("a narrower window keeps the changes beside the rail, and then the list or the difference", async ({
  page,
  open,
  ui,
}) => {
  const first = (await newest(ui.run))?.listed[0];
  test.skip(first === undefined, "The workspace has no change since a baseline");
  await page.setViewportSize({ width: 1100, height: 800 });
  await open("/c");
  const left = async (selector: string): Promise<number> =>
    (await page.locator(selector).boundingBox())?.x ?? 0;
  expect(await left(".cpanel")).toBeGreaterThan(await left(".mainarea .list"));
  await page.locator(".crow a[data-id]").first().click();
  await expect(page.locator(".cdetail")).toBeVisible();
  expect(await left(".cdetail")).toBeGreaterThan(await left(".mainarea .list"));
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.locator(".mainarea .list")).toBeHidden();
  await expect(page.locator(".cback")).toBeVisible();
  const rail = await page.locator(".rail").boundingBox();
  expect(await left(".cdetail")).toBeGreaterThanOrEqual((rail?.x ?? 0) + (rail?.width ?? 0));
});
