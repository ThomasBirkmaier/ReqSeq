// Creating and editing elements: a form for every property kind of a type, relations, links typed into a text,
// images, and typed text that a change of the workspace or leaving the form does not lose. These tests write, so
// they run on a workspace of their own (`ui` below), never the one the other pages' tests read.
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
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
type Property = Metamodel["properties"][number];

/** A one-pixel PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const refOf = (e: { identifier?: string | undefined; shortId: string }): string => e.identifier ?? e.shortId;

/** The first type with the meaning requirement, and the metamodel. */
async function requirementType(run: Run): Promise<{ mm: Metamodel; type: Metamodel["types"][number] }> {
  const mm = await run("metamodel.get", {});
  const type = mm.types.find((t) => t.meaning === "requirement" && !t.abstract);
  if (type === undefined) {
    throw new Error("The workspace has no requirement type");
  }
  return { mm, type };
}

/** The types `keys` allows, with their subtypes. */
const allowed = (mm: Metamodel, keys: readonly string[] | undefined): string[] =>
  mm.types
    .filter(
      (t) =>
        !t.abstract &&
        (keys === undefined || keys.includes(t.key) || t.ancestors.some((a) => keys.includes(a))),
    )
    .map((t) => t.key);

/** An element of one of `types`, other than `not`. */
async function elementOf(run: Run, types: readonly string[], not?: string) {
  const { partial = [] } = await run("element.list", {
    limit: 5000,
    fields: ["identifier", "title", "type", "status"],
    selection: { where: { type: [...types] } },
  });
  // The app names an element by its short ID where another one has the same ID, in any case (an earlier test makes such
  // a pair), so the tests take one whose ID is its own.
  const named = (e: (typeof partial)[number]): string | undefined => e.identifier?.toLowerCase();
  return partial.find(
    (e) =>
      e.id !== not && (named(e) === undefined || partial.filter((x) => named(x) === named(e)).length === 1),
  );
}

/**
 * Picks the element `ref` in the search field `field`. The UI server learns of an element written just before
 * through its watcher, so the search is typed again until the element is found.
 */
async function pick(page: Page, field: ReturnType<Page["locator"]>, ref: string, id: string): Promise<void> {
  const option = page.locator(`[role=option][data-id="${id}"]`).first();
  await expect(async () => {
    await field.fill("");
    await field.fill(ref);
    await expect(option).toBeVisible({ timeout: 2000 });
  }).toPass();
  await option.click();
}

/** The value the test types into a property, and what ReqSeq stores for it. */
interface Typed {
  readonly key: string;
  readonly stored: unknown;
}

/** Fills the field of property `p` in the form, and says what ReqSeq should store. */
async function fill(
  page: Page,
  run: Run,
  mm: Metamodel,
  p: Property,
  self?: string,
): Promise<Typed | undefined> {
  const field = page.locator(`.ed-field[data-key="${p.key}"]`);
  if (p.kind === "relation") {
    const target = await elementOf(run, allowed(mm, p["target-types"]), self);
    if (target === undefined) {
      return undefined;
    }
    await pick(page, field.locator(".pick-input"), refOf(target), target.id);
    await expect(field.locator(`.ed-chip[data-id="${target.id}"]`)).toBeVisible();
    return { key: p.key, stored: target.id };
  }
  if (p.kind === "choice") {
    const choice = p.choices?.[0]?.key ?? "";
    if (p.many === true) {
      await field.locator(`input[value="${choice}"]`).check();
      return { key: p.key, stored: [choice] };
    }
    await field.locator("select").selectOption(choice);
    return { key: p.key, stored: choice };
  }
  const text = p.kind === "number" ? "7" : p.kind === "date" ? "2026-12-01" : `Typed ${p.name}`;
  const stored = p.kind === "number" ? 7 : text;
  if (p.many === true) {
    await field.getByRole("button", { name: /^Add to / }).click();
    await field.locator(".ed-entry .ed-text, .ed-entry .ed-input").first().fill(text);
    return { key: p.key, stored: [stored] };
  }
  await field.locator(".ed-text, .ed-input").first().fill(text);
  return { key: p.key, stored };
}

/** Whether ReqSeq stored `typed` in `properties`. */
function expectStored(mm: Metamodel, properties: Readonly<Record<string, unknown>>, typed: Typed): void {
  const value = properties[typed.key];
  const p = mm.properties.find((x) => x.key === typed.key);
  if (p?.kind === "relation") {
    const ids = (Array.isArray(value) ? value : [value]).map((v) => (v as { id: string }).id);
    expect(ids, typed.key).toContain(typed.stored);
  } else if (p?.meaning === "acceptance-criteria") {
    expect(
      (value as { text: string }[]).map((c) => c.text),
      typed.key,
    ).toEqual(typed.stored);
  } else {
    expect(value, typed.key).toEqual(typed.stored);
  }
}

/** The meanings only an import writes: the form shows them but has no field for them. */
const ORIGIN = ["source", "source-identifier", "import-date", "delivery", "import-version"];

/** Fills a field for each property of `type` the form has one for, and says what ReqSeq should store. */
async function fillAll(
  page: Page,
  run: Run,
  mm: Metamodel,
  type: Metamodel["types"][number],
): Promise<Typed[]> {
  const typed: Typed[] = [];
  const fields = mm.properties.filter(
    (p) =>
      type.properties.includes(p.key) &&
      p.meaning !== "title" &&
      p.meaning !== "identifier" &&
      !ORIGIN.includes(p.meaning ?? ""),
  );
  for (const p of fields) {
    await expect(page.locator(`.ed-field[data-key="${p.key}"]`), p.key).toBeVisible();
    const got = await fill(page, run, mm, p);
    if (got !== undefined) {
      typed.push(got);
    }
  }
  return typed;
}

/** Adds a target to the first relation kind the form offers. */
async function addRelation(
  page: Page,
  run: Run,
  mm: Metamodel,
): Promise<{ kind: string; id: string } | undefined> {
  const field = page.locator(".ed-group .ed-field").first();
  const kind = (await field.count()) === 0 ? null : await field.getAttribute("data-kind");
  const def = mm.relations.find((r) => r.key === kind);
  const target = def === undefined ? undefined : await elementOf(run, allowed(mm, def["target-types"]));
  if (def === undefined || target === undefined) {
    return undefined;
  }
  await pick(page, field.locator(".pick-input"), refOf(target), target.id);
  return { kind: def.key, id: target.id };
}

test("a new requirement gets a value in every property its type has, its relations and the next identifier", async ({
  page,
  open,
  ui,
}) => {
  const { mm, type } = await requirementType(ui.run);
  const identifier = mm.properties.some((p) => p.meaning === "identifier" && type.properties.includes(p.key));
  const expected = identifier
    ? (await ui.run("element.create", { type: type.key, title: "x", nextIdentifier: true, dryRun: true }))
        .element.identifier
    : undefined;
  await open(`/new?type=${type.key}`);
  await expect(page.getByRole("heading", { level: 1, name: "New element" })).toBeVisible();
  await expect(page.locator(".ed-idnext")).toHaveText(expected === undefined ? [] : [`Gets ${expected}`]);
  await page.locator("#f-title").fill("A requirement typed in the form");
  await page.locator("#f-text").fill("What it must do.");
  const typed = await fillAll(page, ui.run, mm, type);
  const relation = await addRelation(page, ui.run, mm);
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.locator(".ed-note")).toContainText("Dry run");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator(".ehead h1")).toHaveText("A requirement typed in the form");
  const { partial = [] } = await ui.run("element.list", {
    fields: ["title", "identifier", "properties", "relations", "status"],
    limit: 5000,
  });
  const made = partial.find((e) => e.title === "A requirement typed in the form");
  expect(made?.identifier).toBe(expected);
  // The status is the one ReqSeq gives a new element; the form sets none.
  expect(made?.status).toBe(mm.statuses.find((s) => s.initial === true)?.key);
  for (const t of typed) {
    expectStored(mm, made?.properties ?? {}, t);
  }
  const out = (made?.relations ?? []).filter((r) => r.direction === "out");
  expect(relation === undefined || out.some((r) => r.kind === relation.kind && r.id === relation.id)).toBe(
    true,
  );
});

test("an element created in the form is known to the other pages at once", async ({ page, open, ui }) => {
  const { type } = await requirementType(ui.run);
  const changes = await ui.run("baseline.changes", { limit: 1 });
  test.skip(
    changes.baseline === undefined,
    "The workspace has no baseline, so the changes page lists nothing",
  );
  await open(`/new?type=${type.key}`);
  await page.locator("#f-title").fill("Made in the form, then reviewed");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator(".ehead h1")).toHaveText("Made in the form, then reviewed");
  const id = await page.locator("#card").getAttribute("data-id");
  // The changes page lists it with its title, without a reload of the page.
  await page.evaluate(() => {
    location.hash = "#/c";
  });
  await expect(page.locator(`.crow a[data-id="${id ?? ""}"]`)).toContainText(
    "Made in the form, then reviewed",
  );
});

/** A requirement to edit, which the test gives back as it was. */
async function withRequirement(run: Run, body: (ref: string, id: string) => Promise<void>): Promise<void> {
  const { type } = await requirementType(run);
  const made = await run("element.create", { type: type.key, title: "To be edited", text: "Old text.\n" });
  await body(refOf(made.element), made.element.id);
}

test("editing saves only what changed, on the file it was opened on, and never the status", async ({
  page,
  open,
  ui,
}) => {
  await withRequirement(ui.run, async (ref, id) => {
    const before = await ui.run("element.get", { ref: id });
    await open(`/e/${ref}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("link", { name: "All fields", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Edit To be edited" })).toBeVisible();
    await expect(page.locator("[data-save]")).toBeDisabled();
    await page.locator("#f-title").fill("Edited in the form");
    await expect(page.locator(".ed-dirty")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".ehead h1")).toHaveText("Edited in the form");
    const after = await ui.run("element.get", { ref: id });
    expect(after.element.title).toBe("Edited in the form");
    expect(after.element.text).toBe(before.element.text);
    expect(after.element.status).toBe(before.element.status);
  });
});

/** The requirement type and its identifier property; undefined where the type has none. */
async function identified(run: Run): Promise<{ type: string; key: string } | undefined> {
  const { mm, type } = await requirementType(run);
  const key = mm.properties.find((p) => p.meaning === "identifier" && type.properties.includes(p.key))?.key;
  return key === undefined ? undefined : { type: type.key, key };
}

/** Waits until the page and its server know the element `ref`, written beside them. */
async function known(page: Page, open: (route?: string) => Promise<void>, ref: string): Promise<void> {
  await open(`/e/${ref}`);
  await expect(page.locator(".ehead h1")).toBeVisible();
  await page.reload();
  await expect(page.locator(".ehead h1")).toBeVisible();
}

test("an ID in use is asked about before it is used again, and both elements stay within reach", async ({
  page,
  open,
  ui,
}) => {
  const own = await identified(ui.run);
  test.skip(own === undefined, "The type has no identifiers");
  const { type = "", key = "" } = own ?? {};
  const first = await ui.run("element.create", {
    type,
    title: "Has the ID first",
    properties: { [key]: "TWICE-1" },
  });
  await known(page, open, "TWICE-1");
  await open(`/new?type=${type}`);
  await page.locator("#f-title").fill("Gets the ID as well");
  await page.getByRole("radio", { name: "Own" }).check();
  await page.locator(`#f-${key}`).fill("twice-1");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Use the same ID twice?" });
  await expect(dialog).toContainText("“Has the ID first” already has the ID TWICE-1.");
  await dialog.getByRole("button", { name: "Change the ID" }).click();
  await expect(page.locator(`#f-${key}`)).toBeFocused();
  // ReqSeq stores it and warns, so the person can go on.
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await dialog.getByRole("button", { name: "Create anyway" }).click();
  await expect(page.locator(".ehead h1")).toHaveText("Gets the ID as well");
  await open(`/w/problems`);
  const link = page.locator(`#main a[href^="#/e/${first.element.shortId}?"]`).first();
  await link.click();
  await expect(page.locator(".ehead h1")).toHaveText("Has the ID first");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("link", { name: "All fields", exact: true }).click();
  await expect(page.locator("#f-title")).toHaveValue("Has the ID first");
});

test("an element saved with another ID is shown under it, with its way back", async ({ page, open, ui }) => {
  const own = await identified(ui.run);
  test.skip(own === undefined, "The type has no identifiers");
  const { type = "", key = "" } = own ?? {};
  await ui.run("element.create", { type, title: "Changes its ID", properties: { [key]: "BEFORE-1" } });
  await known(page, open, "BEFORE-1");
  await open(`/e/BEFORE-1?from=${encodeURIComponent("/l/all")}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("link", { name: "All fields", exact: true }).click();
  await page.locator(`#f-${key}`).fill("AFTER-1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/#\/e\/AFTER-1\?from=%2Fl%2Fall$/);
  await expect(page.locator(".ehead h1")).toHaveText("Changes its ID");
  await expect(page.getByRole("link", { name: "Back to All elements" })).toBeVisible();
});

test("Cancel in the form of a new element leads back to the page it was opened from", async ({
  page,
  open,
}) => {
  await open("/l/all?sort=title");
  // From the rail, and from the button of the list.
  for (const place of [page.getByRole("navigation", { name: "Workspace" }), page.locator("#main")]) {
    await place.getByRole("link", { name: "New element" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "New element" })).toBeVisible();
    await page.getByRole("link", { name: "Cancel" }).click();
    await drawn(page, "/l/all?sort=title");
  }
});

/** A requirement with a choice, a plain text with a line break (where the type has one) and one relation. */
async function byParts(run: Run) {
  const { mm, type } = await requirementType(run);
  const ofType = mm.properties.filter((p) => type.properties.includes(p.key));
  const choice = ofType.find((p) => p.kind === "choice" && p.many !== true && (p.choices?.length ?? 0) >= 2);
  const plain = ofType.find(
    (p) =>
      p.kind === "text" &&
      p.many !== true &&
      p.markdown !== true &&
      !["title", "identifier", ...ORIGIN].includes(p.meaning ?? ""),
  );
  const options = mm.relations.filter(
    (r) => r.meaning !== "succession" && allowed(mm, r["source-types"]).includes(type.key),
  );
  const kind = options.find((r) => allowed(mm, r["target-types"]).includes(type.key));
  const first = (await run("element.create", { type: type.key, title: "First target" })).element;
  if (choice === undefined || kind === undefined) {
    throw new Error("The requirement type has no choice or relation kind to test");
  }
  const made = await run("element.create", {
    type: type.key,
    title: "Edited by parts",
    properties: {
      [choice.key]: choice.choices?.[0]?.key ?? "",
      ...(plain === undefined ? {} : { [plain.key]: "Line 1\nLine 2" }),
    },
    relations: { [kind.key]: [first.id] },
  });
  const second = (await run("element.create", { type: type.key, title: "Second target" })).element;
  return { made, choice, plain, kind, first, second };
}

test("editing sends only a changed choice and a swapped relation, and keeps line breaks of a plain text", async ({
  page,
  open,
  ui,
}) => {
  const { made, choice, plain, kind, second } = await byParts(ui.run);
  await open(`/edit/${refOf(made.element)}`);
  await page
    .locator(`.ed-field[data-key="${choice.key}"] select`)
    .selectOption(choice.choices?.[1]?.key ?? "");
  const field = page.locator(`.ed-field[data-kind="${kind.key}"]`);
  await field.getByRole("button", { name: new RegExp(`^Remove `) }).click();
  // Enter in a search field before its hits came neither saves nor leaves.
  const search = field.locator(".pick-input");
  await search.fill(refOf(second));
  await search.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/edit/`));
  await pick(page, search, refOf(second), second.id);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".ehead h1")).toHaveText("Edited by parts");
  const after = await ui.run("element.get", { ref: made.element.id });
  expect(after.element.properties[choice.key]).toBe(choice.choices?.[1]?.key);
  const related = after.element.relations
    .filter((r) => r.kind === kind.key && r.direction === "out")
    .map((r) => r.id);
  expect(related).toEqual([second.id]);
  if (plain !== undefined) {
    expect(after.element.properties[plain.key]).toBe("Line 1\nLine 2");
  }
});

test("an open search keeps its hits when the workspace changes while it is open", async ({
  page,
  open,
  ui,
}) => {
  const { made, kind, second } = await byParts(ui.run);
  const { type } = await requirementType(ui.run);
  await open(`/edit/${refOf(made.element)}`);
  const option = page.locator(`[role=option][data-id="${second.id}"]`).first();
  /** The workspace changes elsewhere, and the form is drawn again around `field`. */
  const redrawn = async (css: string, title: string): Promise<void> => {
    const field = page.locator(css);
    await mark(page, css);
    await ui.run("element.create", { type: type.key, title });
    await expect.poll(() => field.evaluate((x: HTMLElement) => x.dataset["before"] ?? "")).toBe("");
    await expect(field).toBeFocused();
    await expect(option).toHaveAttribute("aria-selected", "true");
  };
  // A search field of its own: the query and its hits stay, and Enter picks the active hit.
  const searchCss = `.ed-field[data-kind="${kind.key}"] .pick-input`;
  const search = page.locator(searchCss);
  await expect(async () => {
    await search.fill("");
    await search.fill(refOf(second));
    await expect(option).toBeVisible({ timeout: 2000 });
  }).toPass();
  await redrawn(searchCss, "Made while searching");
  await expect(search).toHaveValue(refOf(second));
  await search.press("Enter");
  await expect(
    page.locator(`.ed-field[data-kind="${kind.key}"] .ed-chip[data-id="${second.id}"]`),
  ).toBeVisible();
  // A link typed into a text: Enter links the element instead of breaking the line.
  const text = page.locator("#f-text");
  await text.fill("See ");
  await text.press("End");
  await text.pressSequentially(`[[${refOf(second)}`);
  await expect(option).toBeVisible();
  await redrawn("#f-text", "Made while linking");
  await text.press("Enter");
  await expect(text).toHaveValue(new RegExp(`^See \\[.+\\]\\(reqseq:${refOf(second)}\\)$`));
  // The form is drawn again while the search is still under way: the new list searches again and links.
  await page.route("**/api/element.search", async (route) => {
    await new Promise((done) => setTimeout(done, 2500));
    await route.continue();
  });
  await text.fill("Also ");
  await text.press("End");
  await text.pressSequentially(`[[${refOf(second)}`);
  await redrawn("#f-text", "Made while the search runs");
  await page.unroute("**/api/element.search");
  await text.press("Enter");
  await expect(text).toHaveValue(new RegExp(`^Also \\[.+\\]\\(reqseq:${refOf(second)}\\)$`));
});

// The two helpers below find their element in the same step of the page that changes it. A locator finds its element
// in a step before the one that runs a function on it, so a redraw of the form in between would leave the change to
// the element the form just replaced (#2780).

/** Marks the one element `css` finds, so that a redraw of the form shows as the mark being gone. */
async function mark(page: Page, css: string): Promise<void> {
  const found = await page.evaluate((selector) => {
    const xs = document.querySelectorAll<HTMLElement>(selector);
    xs.forEach((x) => {
      x.dataset["before"] = "yes";
    });
    return xs.length;
  }, css);
  expect(found).toBe(1);
}

/** Empties the one search field `css` finds as typing would, and says whether its list is open right after. */
async function emptied(page: Page, css: string): Promise<string | null> {
  const expanded = await page.evaluate((selector) => {
    const xs = document.querySelectorAll<HTMLInputElement>(selector);
    return [...xs].map((x) => {
      x.value = "";
      x.dispatchEvent(new Event("input", { bubbles: true }));
      return x.getAttribute("aria-expanded");
    });
  }, css);
  expect(expanded).toHaveLength(1);
  return expanded[0] ?? null;
}

/** The ids of the options the list of `field` shows. */
const optionIds = (field: Locator): Promise<(string | null)[]> =>
  field.locator("[role=option]").evaluateAll((xs) => xs.map((x) => x.getAttribute("data-id")));

/** The possible targets of a relation kind as the picker lists them before anything is typed, and how many more. */
async function possibleTargets(
  run: Run,
  mm: Metamodel,
  kind: string,
  taken: readonly string[],
): Promise<{ ids: string[]; more: number; types: string[] }> {
  const types = allowed(mm, mm.relations.find((r) => r.key === kind)?.["target-types"]);
  // Those with an invalid status stand last.
  const lists = await Promise.all(
    [false, true].map((invalid) =>
      run("element.list", {
        limit: 100,
        sort: [{ by: "identifier", order: "asc" }],
        fields: ["type"],
        selection: { where: { all: [{ type: types }, { invalid }] } },
      }),
    ),
  );
  const total = lists.reduce((sum, each) => sum + each.total, 0);
  const ids = lists
    .flatMap(({ partial = [] }) => partial)
    .filter((e) => !taken.includes(e.id))
    .slice(0, 8)
    .map((e) => e.id);
  let inSelection = 0;
  for (const ref of taken) {
    const { element } = await run("element.get", { ref });
    inSelection += types.includes(element.type) ? 1 : 0;
  }
  return { ids, more: Math.max(0, total - inSelection - ids.length), types };
}

/** The placeholder names the target types by name, up to three. */
async function expectPlaceholder(search: Locator, mm: Metamodel, types: readonly string[]): Promise<void> {
  const placeholder = (await search.getAttribute("placeholder")) ?? "";
  if (types.length > 3) {
    expect(placeholder).toBe("Search by ID or words");
    return;
  }
  expect(placeholder).toMatch(/^Search .+ by ID or words$/);
  for (const t of types) {
    expect(placeholder.toLowerCase()).toContain((mm.types.find((x) => x.key === t)?.name ?? t).toLowerCase());
  }
}

test("an empty relation search lists the possible targets on focus, and typing narrows them", async ({
  page,
  open,
  ui,
}) => {
  const { made, kind, first, second } = await byParts(ui.run);
  const { mm, type } = await requirementType(ui.run);
  await open(`/edit/${refOf(made.element)}`);
  const field = page.locator(`.ed-field[data-kind="${kind.key}"]`);
  const searchCss = `.ed-field[data-kind="${kind.key}"] .pick-input`;
  const search = page.locator(searchCss);
  // The element itself and its chosen target are not offered.
  const { ids, more, types } = await possibleTargets(ui.run, mm, kind.key, [made.element.id, first.id]);
  expect(ids.length).toBeGreaterThan(1);
  await expectPlaceholder(search, mm, types);
  await search.focus();
  await expect.poll(() => optionIds(field)).toEqual(ids);
  await expect(field.locator(".pick-more")).toHaveText(
    more > 0 ? `${String(more)} more — search to narrow` : "",
  );
  // The arrow keys move through the list, and a redraw of the form keeps it open with its active target.
  await search.press("ArrowDown");
  const option = field.locator(`[role=option][data-id="${ids[1] ?? ""}"]`);
  await expect(option).toHaveAttribute("aria-selected", "true");
  await mark(page, searchCss);
  await ui.run("element.create", { type: type.key, title: "Made while the list is open" });
  await expect.poll(() => search.evaluate((x: HTMLElement) => x.dataset["before"] ?? "")).toBe("");
  await expect(search).toBeFocused();
  await expect(option).toHaveAttribute("aria-selected", "true");
  // Escape closes the list; a click opens it again.
  await search.press("Escape");
  await expect(field.locator("[role=listbox]")).toBeHidden();
  await search.click();
  await expect(field.locator("[role=listbox]")).toBeVisible();
  // Typing searches as before; clearing the field shows the possible targets again.
  const typed = field.locator(`[role=option][data-id="${second.id}"]`);
  await expect(async () => {
    await search.fill("");
    await search.fill(refOf(second));
    await expect(typed).toBeVisible({ timeout: 2000 });
  }).toPass();
  await expect(field.locator(".pick-more")).toBeHidden();
  // Emptying the field hides the typed hits at once, so Enter cannot pick one before the possible targets come.
  expect(await emptied(page, searchCss)).toBe("false");
  await expect(field.locator(`[role=option][data-id="${ids[0] ?? ""}"]`)).toBeVisible();
  // Enter picks the active one.
  await search.press("Enter");
  await expect(field.locator(`.ed-chip[data-id="${ids[0] ?? ""}"]`)).toBeVisible();
  // A link typed into a text still lists nothing before its query.
  const text = page.locator("#f-text");
  await text.focus();
  await text.press("End");
  await text.pressSequentially(" [[");
  await page.waitForTimeout(300);
  await expect(page.locator(`#${(await text.getAttribute("aria-controls")) ?? ""}`)).toBeHidden();
  // A change on disk draws the form anew; the list of the new text is closed just as well.
  await mark(page, "#f-text");
  await ui.run("element.create", { type: type.key, title: "Made while a link is typed" });
  await expect.poll(() => text.evaluate((x: HTMLElement) => x.dataset["before"] ?? "")).toBe("");
  await expect(page.locator(`#${(await text.getAttribute("aria-controls")) ?? ""}`)).toBeHidden();
  // A plain text box may not have the attribute of a combobox.
  await expect(text).not.toHaveAttribute("aria-expanded");
});

test("the relation search of a new element lists the possible targets on focus", async ({
  page,
  open,
  ui,
}) => {
  const { mm, type } = await requirementType(ui.run);
  await open(`/new?type=${type.key}`);
  const field = page.locator(".ed-group .ed-field").first();
  const kind = (await field.getAttribute("data-kind")) ?? "";
  const { ids, types } = await possibleTargets(ui.run, mm, kind, []);
  test.skip(ids.length === 0, "No element can be a target of the first relation kind");
  const search = field.locator(".pick-input");
  await expectPlaceholder(search, mm, types);
  await search.focus();
  await expect.poll(() => optionIds(field)).toEqual(ids);
  await search.press("Enter");
  await expect(field.locator(`.ed-chip[data-id="${ids[0] ?? ""}"]`)).toBeVisible();
});

test("typed text stays when the workspace changes, and a change of the same file elsewhere stops the save", async ({
  page,
  open,
  ui,
}) => {
  await withRequirement(ui.run, async (ref, id) => {
    await open(`/edit/${ref}`);
    const text = page.locator("#f-text");
    await text.fill("Typed and not saved.");
    // Another element changes: the page reads the workspace again, the form keeps the typed text and its focus.
    const { type } = await requirementType(ui.run);
    await ui.run("element.create", { type: type.key, title: "Made elsewhere" });
    await expect(page.locator("#live")).toContainText("The page is up to date.");
    await expect(text).toHaveValue("Typed and not saved.");
    await expect(text).toBeFocused();
    // The element itself changes on disk: saving over it is refused, and nothing typed is lost.
    const now = await ui.run("element.get", { ref: id });
    await ui.run("element.update", {
      ref: id,
      title: "Changed elsewhere",
      expectedFileSha256: now.fileSha256,
    });
    await expect(page.locator(".ed-elsewhere")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".ed-note.bad")).toBeVisible();
    await expect(text).toHaveValue("Typed and not saved.");
    expect((await ui.run("element.get", { ref: id })).element.text).toBe("Old text.\n");
  });
});

test("leaving a form with typed text asks first", async ({ page, open, ui }) => {
  await withRequirement(ui.run, async (ref) => {
    await open(`/edit/${ref}`);
    await page.locator("#f-title").fill("Not saved");
    await page.getByRole("link", { name: "Cancel" }).click();
    const dialog = page.getByRole("dialog", { name: "Leave without saving?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#f-title")).toHaveValue("Not saved");
    expect(page.url()).toContain(`#/edit/${ref}`);
    // The browser's own way back asks too.
    await page.evaluate(() => {
      history.back();
    });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Leave without saving" }).click();
    await expect(page).not.toHaveURL(new RegExp(`#/edit/`));
    // The history is as it was: the form is still the entry ahead.
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`#/edit/${ref}$`));
    // Opened again, the form shows the element as saved.
    await open(`/edit/${ref}`);
    await expect(page.locator("#f-title")).toHaveValue("To be edited");
  });
});

test("Link element makes the marked words the link and removes no text (#3008)", async ({
  page,
  open,
  ui,
}) => {
  await withRequirement(ui.run, async (ref, id) => {
    const { type } = await requirementType(ui.run);
    const other = await elementOf(ui.run, [type.key], id);
    if (other === undefined) {
      throw new Error("No other requirement");
    }
    await open(`/edit/${ref}`);
    const text = page.locator("#f-text");
    const option = page.locator(`[role=option][data-id="${other.id}"]`).first();
    const link = page.locator(".ed-field", { has: text }).getByRole("button", { name: "Link element" });
    const press = async (value: string, marked: string): Promise<void> => {
      await text.fill(value);
      await text.evaluate((x: HTMLTextAreaElement, words) => {
        x.setSelectionRange(x.value.indexOf(words), x.value.indexOf(words) + words.length);
      }, marked);
      await link.click();
    };
    // The marked words, here with the space a double click marks on Windows, are searched for and stay the text.
    const words = refOf(other).toLowerCase();
    await press(`See ${words} here.`, `${words} `);
    await expect(text).toHaveValue(`See [[${words} here.`);
    await expect(option).toBeVisible();
    await text.press("Enter");
    await expect(text).toHaveValue(`See [${words}](reqseq:${refOf(other)}) here.`);
    // Moving the caret inside them, a `[` before them and going away and back change nothing.
    const linked = `[${words}](reqseq:${refOf(other)})`;
    await press(`See [${words}] here.`, words);
    await text.press("ArrowLeft");
    await expect(option).toBeVisible();
    await text.press("Enter");
    await expect(text).toHaveValue(`See [${linked}] here.`);
    // Changed for the search, they still name the link; a redraw of the form in between keeps them too.
    await press(`See ${words}x here.`, `${words}x`);
    await text.press("Backspace");
    await expect(option).toBeVisible();
    await mark(page, "#f-text");
    await ui.run("element.create", { type: type.key, title: "Made while marked words are linked" });
    await expect(page.locator("#f-text[data-before]")).toHaveCount(0);
    await expect(option).toBeVisible();
    await text.press("Enter");
    await expect(text).toHaveValue(`See [${words}x](reqseq:${refOf(other)}) here.`);
    // More than a search can take: the text stays, and the link comes after it.
    await press("One line\nand another.", "line\nand");
    await expect(text).toHaveValue("One line\nand[[ another.");
  });
});

test("typing [[ in a text links an element, and an added image goes into the text and the workspace", async ({
  page,
  open,
  ui,
}) => {
  await withRequirement(ui.run, async (ref, id) => {
    const { type } = await requirementType(ui.run);
    const other = await elementOf(ui.run, [type.key], id);
    if (other === undefined) {
      throw new Error("No other requirement");
    }
    await open(`/edit/${ref}`);
    const text = page.locator("#f-text");
    const option = page.locator(`[role=option][data-id="${other.id}"]`).first();
    // The UI server learns of an element written just before through its watcher: type again until it is found.
    await expect(async () => {
      await text.fill("See ");
      await text.press("End");
      await text.pressSequentially(`[[${refOf(other)}`);
      await expect(option).toBeVisible({ timeout: 2000 });
    }).toPass();
    await text.press("Enter");
    await expect(text).toHaveValue(new RegExp(`^See \\[.+\\]\\(reqseq:${refOf(other)}\\)$`));
    // An image chosen with the button.
    await page.locator(".ed-md input[type=file]").first().setInputFiles({
      name: "dot.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    await expect(text).toHaveValue(/!\[[^\]]*\]\([^)]*dot\.png\)/);
    await expect(page.locator(".ed-note")).toContainText("dot.png");
    const written = /`?([^`\s]+dot\.png)/.exec(
      (await page.locator(".ed-note code").textContent()) ?? "",
    )?.[1];
    expect(written !== undefined && fs.existsSync(path.join(ui.root, written))).toBe(true);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("#card")).toBeVisible();
    const saved = await ui.run("element.get", { ref: id });
    expect(saved.element.text).toContain(`(reqseq:`);
    expect(saved.element.text).toContain("dot.png");
  });
});

test("an added image shows in the preview and on the element page", async ({ page, open, ui }) => {
  await withRequirement(ui.run, async (ref) => {
    await open(`/edit/${ref}`);
    const text = page.locator("#f-text");
    await text.fill("A picture: ");
    await text.press("End");
    await page.locator(".ed-md input[type=file]").first().setInputFiles({
      name: "seen.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    await expect(text).toHaveValue(/seen\.png\)/);
    const loaded = async (image: Locator): Promise<void> => {
      await expect(image).toHaveAttribute("src", /^blob:/);
      await expect.poll(() => image.evaluate((x: HTMLImageElement) => x.complete && x.naturalWidth)).toBe(1);
    };
    await page.locator("#f-text-preview").click();
    await loaded(page.locator(".ed-preview img"));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("#card")).toBeVisible();
    await loaded(page.locator("#card .prose img"));
  });
});

test("criteria without a key get their keys from the form", async ({ page, open, ui }) => {
  const { mm, type } = await requirementType(ui.run);
  const criteria = mm.properties.find(
    (p) => p.meaning === "acceptance-criteria" && type.properties.includes(p.key),
  );
  test.skip(criteria === undefined, "The requirement type has no acceptance criteria");
  const made = await ui.run("element.create", {
    type: type.key,
    title: "Criteria without keys",
    properties: { [criteria?.key ?? ""]: [{ text: "One" }] },
  });
  // A criterion written by hand, without its key.
  const file = path.join(ui.root, made.files[0] ?? "");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/- key: [a-z0-9]+\n\s+text: One/, "- One"));
  await expect
    .poll(async () =>
      JSON.stringify((await ui.run("element.get", { ref: made.element.id })).element.properties),
    )
    .toContain('"One"');
  await open(`/edit/${refOf(made.element)}`);
  await expect(page.locator(".ed-keys")).toContainText("1 criterion has no key yet");
  await page.getByRole("button", { name: "Give keys" }).click();
  await expect(page.locator(".ed-keys")).toHaveCount(0);
  await expect(page.locator(".ed-key")).toHaveCount(1);
  const after = await ui.run("element.get", { ref: made.element.id });
  expect((after.element.properties[criteria?.key ?? ""] as { key?: string }[])[0]?.key).toMatch(
    /^[a-z][a-z0-9]{3,15}$/,
  );
});

test("the heading of the relations sits inside their box, and a text drawn small keeps one line", async ({
  page,
  open,
  ui,
}) => {
  await withRequirement(ui.run, async (ref) => {
    await open(`/edit/${ref}`);
    // An event of the server that arrives after the form is drawn (such as the change of the element just made)
    // draws the form again, which replaces every node of it, also between two calls of a locator (#2734). So each
    // measure finds its nodes and reads them in one script, where no redraw can come between.
    await expect(page.locator("fieldset.ed-group > legend")).toBeVisible();
    const placed = await page.evaluate(() => {
      const group = document.querySelector("fieldset.ed-group");
      const legend = group?.querySelector(":scope > legend");
      return group === null || legend === null || legend === undefined
        ? null
        : {
            box: group.getBoundingClientRect().top,
            border: parseFloat(getComputedStyle(group).borderTopWidth),
            heading: legend.getBoundingClientRect().top,
          };
    });
    expect(placed).not.toBeNull();
    // Inside the box and below its top border, not drawn into it.
    expect(placed?.heading).toBeGreaterThanOrEqual((placed?.box ?? 0) + (placed?.border ?? 0));
    const drawn = await page.evaluate(() => {
      const e = document.querySelector<HTMLTextAreaElement>("textarea.ed-text");
      if (e === null) {
        return null;
      }
      e.style.height = "4px";
      const s = getComputedStyle(e);
      const line = parseFloat(s.lineHeight);
      const frame = ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"] as const;
      return {
        height: e.getBoundingClientRect().height,
        needed: line + frame.reduce((n, k) => n + parseFloat(s[k]), 0),
      };
    });
    expect(drawn).not.toBeNull();
    expect(drawn?.height).toBeGreaterThanOrEqual(drawn?.needed ?? 0);
  });
});

test("each acceptance criterion is named, and a focused field is clear of the actions", async ({
  page,
  open,
  ui,
}) => {
  const mm = await ui.run("metamodel.get", {});
  const p = mm.properties.find((x) => x.meaning === "acceptance-criteria");
  const type = mm.types.find((t) => !t.abstract && t.properties.includes(p?.key ?? ""));
  test.skip(p === undefined || type === undefined, "No type has acceptance criteria.");
  await page.setViewportSize({ width: 1000, height: 500 });
  await open(`/new?type=${type?.key ?? ""}`);
  const list = page.locator(`[data-key="${p?.key ?? ""}"]`);
  const add = list.locator(".ed-list > .btn");
  await add.click();
  await add.click();
  await expect(list.locator("textarea").nth(0)).toHaveAccessibleName(/^\D+ 1$/);
  await expect(list.locator("textarea").nth(1)).toHaveAccessibleName(/^\D+ 2$/);
  // Through the form by key: no focused control is under the actions at its foot.
  await page.locator("#f-title").focus();
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press("Tab");
    const under = await page.evaluate(() => {
      const at = document.activeElement;
      const foot = document.querySelector(".ed-bar");
      if (at === null || foot === null || foot.contains(at)) {
        return 0;
      }
      const { top, bottom } = at.getBoundingClientRect();
      // Of a text area the browser brings only the caret into view, here on its first line.
      return (at.localName === "textarea" ? top + 24 : bottom) - foot.getBoundingClientRect().top;
    });
    expect(under).toBeLessThanOrEqual(0);
  }
});

test("a form nobody typed into shows what changed elsewhere", async ({ page, open, ui }) => {
  const { type } = await requirementType(ui.run);
  const { partial = [] } = await ui.run("element.list", {
    limit: 1,
    fields: ["title"],
    selection: { where: { type: [type.key] } },
  });
  const { element, fileSha256 } = await ui.run("element.get", { ref: partial[0]?.id ?? "" });
  await open(`/edit/${element.shortId}`);
  const title = page.locator("#f-title");
  await expect(title).toHaveValue(element.title);
  await ui.run("element.update", {
    ref: element.id,
    title: `${element.title} renamed`,
    expectedFileSha256: fileSha256,
  });
  await expect(page.locator("#live")).toHaveText("The workspace changed. The page is up to date.");
  await expect(title).toHaveValue(`${element.title} renamed`);
});
