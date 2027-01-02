// The values and the relations on the written page of an element: each changes where it is read, together with the texts
// in one undo and one save. These tests write, so they run on a workspace of their own, each on an element of its own.
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import type { Ui } from "./fixtures.js";
import { expect, test as base } from "./fixtures.js";
import { createWorkspace, runOn, startUi, withRun } from "./start-ui.js";

type Metamodel = CommandTypes["metamodel.get"]["output"];
type Property = Metamodel["properties"][number];
type Got = CommandTypes["element.get"]["output"];

interface Made {
  readonly id: string;
  readonly ref: string;
}

interface World {
  readonly pool: Made[];
  /** Elements whose files hold values that do not fit, and a relation the type does not allow (`stray`). */
  readonly odd: Made[];
  stray: string;
  /** An element without any value in a list of its page. */
  readonly plain: Made[];
  /** A variant in another repository, where the workspace knows variants. */
  readonly far: string | undefined;
  /** A text beside the text of the element. */
  readonly note: string;
  readonly mm: Metamodel;
  /** The requirement type the elements have, and what it can have. */
  readonly type: Metamodel["types"][number];
  readonly criteria: string;
}

const CRITERIA = ["The one is so.", "The two is so."];
const UNKNOWN = "of-another-tool";
const EXTRA = [
  { key: "weight", kind: "number" },
  { key: "weights", kind: "number", many: true },
  { key: "owner", kind: "text" },
  {
    key: "marks",
    kind: "choice",
    many: true,
    choices: [
      { key: "a", name: "Alpha" },
      { key: "b", name: "Beta" },
      { key: "c", name: "Gamma" },
    ],
  },
] as const;

const test = base.extend<object, { ui: Ui; world: World }>({
  world: [
    { pool: [], odd: [], plain: [], mm: undefined, type: undefined, criteria: "" } as never,
    { scope: "worker" },
  ],
  ui: [
    async ({ kind, world }, use) => {
      const workspace = await createWorkspace(kind);
      const run = runOn(workspace.root);
      const typeIn = ({ types }: Metamodel, checks: string): Metamodel["types"][number] | undefined =>
        types.find((t) => t.meaning === "requirement" && !t.abstract && t.properties.includes(checks));
      const was = await run("metamodel.get", {});
      const criteria = was.properties.find((p) => p.meaning === "acceptance-criteria")?.key ?? "";
      // Kinds of values that not every workspace has.
      for (const property of EXTRA) {
        const to = typeIn(was, criteria)?.key ?? "";
        await run("metamodel.addProperty", { type: to, required: false, name: property.key, ...property });
      }
      // A part of the version, so changing it makes evidence outdated.
      await run("metamodel.changeProperty", { property: "weight", content: true });
      const mm = await run("metamodel.get", {});
      const type = typeIn(mm, criteria);
      const note = mm.properties.find(
        (p) => type?.properties.includes(p.key) === true && p.markdown === true && p.many !== true,
      );
      const products = path.join(workspace.root, "..", `${path.basename(workspace.root)}-products`);
      const variant = mm.types.find((t) => t.meaning === "variant" && !t.abstract)?.key;
      let far: string | undefined;
      if (variant !== undefined) {
        const file = path.join(workspace.root, "reqseq-workspace.yaml");
        const more = `$1main: true\n  - name: products\n    url: ""\n    path: ../${path.basename(products)}\n`;
        fs.mkdirSync(products);
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/( +)main: true\r?\n/, more));
        const input = { type: variant, title: "Far variant", repository: "products" };
        far = (await run("element.create", input)).element.id;
      }
      Object.assign(world, { mm, type, criteria, far, note: note?.key });
      await withRun(workspace.root, async (one) => {
        /** Makes an element whose file has `lines` of its own. */
        const make = async (title: string, lines: string): Promise<Made> => {
          const { element } = await one("element.create", {
            type: type?.key ?? "",
            title,
            text: "It shows the speed.\n",
            properties: { [criteria]: CRITERIA },
          });
          const file = path.join(workspace.root, element.file);
          const text = fs.readFileSync(file, "utf8");
          fs.writeFileSync(file, text.replace(/^title:/m, `${lines}\ntitle:`));
          return { id: element.id, ref: element.identifier ?? element.shortId };
        };
        // A property the metamodel does not have, as another tool may leave it.
        for (let i = 0; i < 38; i++) {
          world.pool.push(await make(`Valued on the page ${String(i)}`, `${UNKNOWN}: kept as it is`));
        }
        world.plain.push(await make("Without values", ""));
        const [{ id: target }] = world.pool as [Made];
        const { kinds } = await one("relation.options", { ref: target });
        const stray = mm.relations.find(
          (k) => k.meaning !== "succession" && !kinds.some(({ kind }) => kind === k.key),
        );
        world.stray = stray?.key ?? "";
        const odd = [
          "weight: 5",
          'weights: [1, "heavy", 3]',
          "owner: [Ann, Bob]",
          "marks: [b, a]",
          `${note?.key ?? ""}: [One, Two]`,
          `${world.stray}: [{ id: ${target}, version: "n2:0000000000000000" }]`,
        ];
        for (let i = 0; i < 3; i++) {
          world.odd.push(await make(`Filled by hand ${String(i)}`, odd.join("\n")));
        }
      });
      const server = await startUi(workspace.root);
      await use({ server, root: workspace.root, run });
      await server.close();
      await workspace.cleanup();
      fs.rmSync(products, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
});

const take = ({ pool }: { readonly pool: Made[] }): Made => {
  const made = pool.pop();
  if (made === undefined) {
    throw new Error("The pool is empty");
  }
  return made;
};

const field = (page: Page, name: string): Locator => page.getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });
const control = (page: Page, name: string): Locator => page.locator(`[data-ctl="${name}"]`);
/** What opens the value `key`: where it stands, or in the line of the empty ones. */
const value = (page: Page, key: string): Locator =>
  page.locator(`[data-ctl="val-${key}"], [data-ctl="add-${key}"]`);
const panel = (page: Page): Locator => page.locator(".pop:not([hidden])");
const undo = (page: Page): Promise<void> => button(page, "Undo").click();
const get = ({ run }: Ui, { id }: Made): Promise<Got> => run("element.get", { ref: id });
const targets = ({ element }: Got, kind: string): string[] =>
  element.relations.filter((r) => r.kind === kind && r.direction === "out").map((r) => r.id);

/** The properties of the type of one kind that hold one value. */
const single = ({ mm, type }: World, kind: Property["kind"], isMany = false): Property[] =>
  mm.properties.filter(
    (p) => type.properties.includes(p.key) && p.kind === kind && (p.many === true) === isMany,
  );

async function begin(page: Page, open: (route: string) => Promise<void>, { ref }: Made): Promise<void> {
  await open(`/e/${ref}`);
  await button(page, "Edit").click();
  await expect(field(page, "Text")).toBeFocused();
}

async function save(page: Page): Promise<void> {
  await button(page, "Save").click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(button(page, "Edit")).toBeFocused();
}

/** The inputs of the updates the page sent since, without those that only ask what they would do. */
function updates(page: Page): Record<string, unknown>[] {
  const sent: Record<string, unknown>[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("element.update")) {
      const input = request.postDataJSON() as Record<string, unknown>;
      if (input["dryRun"] !== true) {
        sent.push(input);
      }
    }
  });
  return sent;
}

const isChange = (key: string): boolean => !["ref", "repository", "expectedFileSha256"].includes(key);
const changeOf = (input: Record<string, unknown> = {}): Record<string, unknown> =>
  Object.fromEntries(Object.entries(input).filter(([key]) => isChange(key)));

/** The kinds of relations the element can have, with their targets, in the order of the page. */
async function kindsOf(ui: Ui, { mm }: World, { id }: Made) {
  const { kinds } = await ui.run("relation.options", { ref: id });
  const succession = mm.relations.filter((k) => k.meaning === "succession").map((k) => k.key);
  return {
    kinds: kinds.filter(({ kind }) => !succession.includes(kind)),
    superseding: kinds.filter(({ kind }) => succession.includes(kind)),
  };
}

/** Opens the search for a target of `kind`, wherever the page has it. */
async function find(page: Page, { kind, name }: { kind: string; name: string }): Promise<void> {
  if ((await control(page, `find-${kind}`).count()) === 0) {
    await control(page, "add-relation").click();
    await panel(page).getByRole("button", { name, exact: true }).click();
  } else {
    await control(page, `find-${kind}`).click();
  }
  await expect(panel(page).getByRole("combobox")).toBeFocused();
}

test("a click on a value opens what it can be, and only the change is sent", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  const sent = updates(page);
  await begin(page, open, made);
  const set: Record<string, unknown> = {};
  for (const { key, choices = [] } of single(world, "choice")) {
    // What is rarely needed waits behind "More", which stays open.
    const more = control(page, "more-properties");
    if (!(await value(page, key).isVisible())) {
      await more.click();
    }
    await value(page, key).click();
    const last = choices.at(-1);
    await expect(panel(page).locator(".opt")).toHaveText(choices.map(({ name }) => name));
    await panel(page)
      .getByRole("button", { name: last?.name ?? "", exact: true })
      .click();
    await expect(panel(page)).toHaveCount(0);
    await expect(control(page, `val-${key}`)).toBeFocused();
    await expect(control(page, `val-${key}`)).toHaveText(last?.name ?? "");
    set[key] = last?.key;
  }
  for (const { key } of single(world, "number")) {
    await value(page, key).click();
    await page.keyboard.type("4.5");
    await page.keyboard.press("Enter");
    await expect(control(page, `val-${key}`)).toHaveText("4.5");
    set[key] = 4.5;
  }
  expect(Object.keys(set).length).toBeGreaterThan(0);
  await save(page);
  expect(sent.map(changeOf)).toEqual([{ set }]);
  expect((await get(ui, made)).element.properties).toMatchObject(set);
});

test("the empty properties are one line, and a text or a target added there is saved", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  const { mm, type } = world;
  const note = single(world, "text").find((p) => p.markdown === true)?.key ?? "";
  const packages = mm.properties.find((p) => p.meaning === "packages")?.key ?? "";
  await begin(page, open, made);
  const line = page.getByRole("group", { name: "Add a property" });
  // What is required and empty keeps its place and says so.
  for (const key of type.required.filter((k) => single(world, "choice").some((p) => p.key === k))) {
    await expect(control(page, `val-${key}`)).toBeVisible();
    await expect(control(page, `add-${key}`)).toHaveCount(0);
  }
  const before = await line.getByRole("button").count();
  await control(page, `add-${packages}`).click();
  // The choices lie over the page and move nothing.
  await expect(panel(page)).toHaveCSS("position", "absolute");
  await panel(page).getByRole("option").first().click();
  await expect(panel(page).locator('.opt[aria-pressed="true"]')).toHaveCount(1);
  // The next click counts, also while a panel is open.
  await control(page, `add-${note}`).click();
  await expect(control(page, `val-${packages}`)).toBeVisible();
  await expect(page.locator(".rationale .me-box:focus-within")).toBeInViewport();
  await page.keyboard.type("Because.");
  await expect(line.getByRole("button")).toHaveCount(before - 2);
  await save(page);
  const { properties } = (await get(ui, made)).element;
  expect(properties[note]).toBe("Because.");
  expect(properties[packages]).toHaveLength(1);
});

test("properties that are rarely needed wait behind More, each with what it is for", async ({
  page,
  open,
  world,
}) => {
  const rare = world.mm.properties.filter(
    ({ key, meaning }) =>
      (meaning === "emergent" || meaning === "statement") &&
      world.type.properties.includes(key) &&
      !world.type.required.includes(key),
  );
  test.skip(rare.length === 0, "The metamodel has no such property");
  await begin(page, open, take(world));
  const more = control(page, "more-properties");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  for (const { key } of rare) {
    await expect(control(page, `add-${key}`)).toBeHidden();
  }
  // The line is drawn again when a panel in it closes, and the button keeps the focus that moved to it.
  await value(page, "owner").click();
  await expect(panel(page)).toHaveCount(1);
  await more.focus();
  await expect(panel(page)).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  for (const { key, description = "" } of rare) {
    await expect(control(page, `add-${key}`)).toBeVisible();
    await expect(page.locator(".wr-props .rare")).toContainText(
      (description.replaceAll("`", "").split(". ")[0] ?? "").trim(),
    );
  }
});

test("a relation is added and removed where it is read, and only that is sent", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  const { kinds, superseding } = await kindsOf(ui, world, made);
  const [kind] = kinds;
  if (kind === undefined) {
    throw new Error("The type has no relation kinds");
  }
  const sent = updates(page);
  await begin(page, open, made);
  await control(page, "add-relation").click();
  const offered = await panel(page).locator(".opt").allTextContents();
  expect(kinds.map(({ name }) => name)).toEqual(expect.arrayContaining(offered));
  for (const { name } of superseding) {
    expect(offered).not.toContain(name);
  }
  // One Escape closes the search with its hits.
  await page.keyboard.press("Escape");
  await find(page, kind);
  await expect(panel(page).getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator(".wr-bar")).toBeVisible();
  await find(page, kind);
  const first = panel(page).getByRole("option").first();
  const target = (await first.getAttribute("data-id")) ?? "";
  await page.keyboard.press("Enter");
  const node = page.locator(`.nodes [data-link="${target}"]`);
  await expect(node).toHaveClass(/new/);
  await expect(control(page, `find-${kind.kind}`)).toBeFocused();
  await undo(page);
  await expect(node).toHaveCount(0);
  await find(page, kind);
  await panel(page).locator(`[data-id="${target}"]`).click();
  await save(page);
  expect(targets(await get(ui, made), kind.kind)).toEqual([target]);
  await button(page, "Edit").click();
  await expect(node).not.toHaveClass(/new/);
  await node.getByRole("button", { name: /^Remove / }).focus();
  await page.keyboard.press("Enter");
  await expect(node).toHaveCount(0);
  await save(page);
  expect(targets(await get(ui, made), kind.kind)).toEqual([]);
  expect(sent.map(changeOf)).toEqual([
    { addRelations: { [kind.kind]: [target] } },
    { removeRelations: { [kind.kind]: [target] } },
  ]);
});

test("values, relations and texts share undo and Discard, and a visit to a value is one step", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  const { fileSha256 } = await get(ui, made);
  const [kind] = (await kindsOf(ui, world, made)).kinds;
  const choice = single(world, "choice")[0];
  const packages = world.mm.properties.find((p) => p.meaning === "packages")?.key ?? "";
  await begin(page, open, made);
  await page.keyboard.type("Soon ");
  await value(page, choice?.key ?? "").click();
  await panel(page).locator(".opt").first().click();
  await value(page, packages).click();
  await panel(page).getByRole("option").first().click();
  await expect(panel(page).locator('.opt[aria-pressed="true"]')).toHaveCount(1);
  await panel(page).getByRole("option").first().click();
  await expect(panel(page).locator('.opt[aria-pressed="true"]')).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(control(page, `val-${packages}`)).toBeFocused();
  await find(page, kind ?? { kind: "", name: "" });
  await expect(panel(page).getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".node.new")).toHaveCount(1);
  await button(page, "Discard").click();
  await expect(page.locator(".node.new")).toHaveCount(0);
  await expect(control(page, `val-${packages}`)).toHaveCount(0);
  await expect(field(page, "Text")).toHaveText("It shows the speed.");
  await undo(page);
  await expect(page.locator(".node.new")).toHaveCount(1);
  await expect(control(page, `val-${packages}`)).toBeVisible();
  await undo(page);
  await expect(page.locator(".node.new")).toHaveCount(0);
  await undo(page);
  await expect(control(page, `add-${packages}`)).toBeVisible();
  await undo(page);
  await expect(field(page, "Text")).toHaveText("Soon It shows the speed.");
  await undo(page);
  await expect(field(page, "Text")).toHaveText("It shows the speed.");
  await expect(button(page, "Done")).toBeVisible();
  // Nothing was written.
  expect((await get(ui, made)).fileSha256).toBe(fileSha256);
});

test("a required property that is empty and an unknown one stay as they are when something else is saved", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  const before = (await get(ui, made)).element;
  await begin(page, open, made);
  const entry = page.locator(".pdl > div").filter({ hasText: UNKNOWN });
  await expect(entry).toHaveText(`${UNKNOWN}kept as it is`);
  await expect(entry.getByRole("button")).toHaveCount(0);
  await field(page, "Title").click();
  await page.keyboard.press("End");
  await page.keyboard.type(", renamed");
  await save(page);
  const after = (await get(ui, made)).element;
  expect(after.properties).toEqual(before.properties);
  expect(after.properties[UNKNOWN]).toBe("kept as it is");
  const codes = (e: Got["element"]): string[] => (e.problems ?? []).map((p) => p.code);
  expect(codes(after)).toEqual(codes(before));
});

test("where a criterion applies is changed at the criterion", async ({ page, open, ui, world }) => {
  const { mm, criteria } = world;
  const types = mm.types.filter((t) => t.meaning === "variant").map((t) => t.key);
  const { partial = [] } =
    types.length === 0
      ? {}
      : await ui.run("element.list", { limit: 1, fields: ["title"], selection: { where: { type: types } } });
  const [variant] = partial;
  test.skip(variant === undefined, "The workspace has no variants");
  const made = take(world);
  const sent = updates(page);
  const appliesTo = async (mode: string): Promise<void> => {
    await button(page, "More for criterion 2").click();
    await panel(page)
      .getByRole("button", { name: /Applies only in some variants|Change where it applies/ })
      .click();
    await button(page, mode).click();
  };
  await begin(page, open, made);
  await appliesTo("Only in");
  await expect(panel(page).getByRole("status")).toHaveText("Choose at least one variant.");
  await expect(button(page, "Done")).toBeVisible();
  await panel(page)
    .getByRole("button", { name: variant?.title ?? "" })
    .click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".crit").nth(1).locator(".crit-val")).toHaveText(
    `Only in ${variant?.title ?? ""}`,
  );
  await button(page, "Show 1 change").click();
  await expect(page.locator(".crit-val.wr-diff")).toHaveText(`EverywhereOnly in ${variant?.title ?? ""}`);
  await save(page);
  await button(page, "Edit").click();
  await appliesTo("Everywhere");
  await expect(page.locator(".crit-val")).toHaveCount(0);
  await save(page);
  expect(sent.map(changeOf)).toEqual([
    { setItems: { [criteria]: { 2: { "only-in": [variant?.id] } } } },
    { setItems: { [criteria]: { 2: { "only-in": null } } } },
  ]);
});

test("an identifier that is in use asks first, and the page goes on under a new one", async ({
  page,
  open,
  ui,
  world,
}) => {
  const key = world.mm.properties.find((p) => p.meaning === "identifier")?.key;
  test.skip(key === undefined || !world.type.properties.includes(key), "The type has no identifier");
  const made = take(world);
  const { partial = [] } = await ui.run("element.list", {
    limit: 5000,
    fields: ["identifier"],
    selection: { where: { type: [world.type.key] } },
  });
  const used = partial.find((e) => e.identifier !== undefined)?.identifier ?? "";
  await begin(page, open, made);
  const change = async (identifier: string): Promise<void> => {
    await value(page, key ?? "").click();
    await page.keyboard.type(identifier);
    await page.keyboard.press("Enter");
    await button(page, "Save").click();
  };
  await change(used);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(used);
  await button(page, "Change the ID").click();
  await expect(value(page, key ?? "")).toBeFocused();
  expect((await get(ui, made)).element.identifier).not.toBe(used);
  await change("NEW-77");
  await expect(page).toHaveURL(/#\/e\/NEW-77$/);
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(page.locator(".kick b").first()).toHaveText("NEW-77");
});

test("a value and a relation changed here stay when the file changes outside", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  const [kind] = (await kindsOf(ui, world, made)).kinds;
  const choice = single(world, "choice")[0];
  await begin(page, open, made);
  await value(page, choice?.key ?? "").click();
  await panel(page).locator(".opt").first().click();
  await find(page, kind ?? { kind: "", name: "" });
  await expect(panel(page).getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
  const { fileSha256 } = await get(ui, made);
  await ui.run("element.update", { ref: made.id, expectedFileSha256: fileSha256, title: "Named elsewhere" });
  await expect(field(page, "Title")).toHaveText("Named elsewhere");
  await expect(page.locator(".node.new")).toHaveCount(1);
  await expect(control(page, `val-${choice?.key ?? ""}`)).toHaveText(choice?.choices?.[0]?.name ?? "");
  await button(page, "Save").click();
  await button(page, "Save my changes").click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  const { element } = await get(ui, made);
  expect(element.title).toBe("Named elsewhere");
  expect(element.properties[choice?.key ?? ""]).toBe(choice?.choices?.[0]?.key);
  expect(element.relations.filter((r) => r.kind === kind?.kind)).toHaveLength(1);
});

test("a value that was just added takes what is typed into it", async ({ page, open, ui, world }) => {
  const made = take({ pool: world.plain });
  await begin(page, open, made);
  for (const typed of ["42", "789"]) {
    await value(page, "weight").click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(typed);
    await page.keyboard.press("Enter");
    await expect(control(page, "val-weight")).toHaveText(typed);
  }
  await save(page);
  expect((await get(ui, made)).element.properties["weight"]).toBe(789);
});

test("what is no number yet leaves the value as it was and says so", async ({ page, open, world }) => {
  await begin(page, open, take({ pool: world.odd }));
  await value(page, "weight").click();
  await page.keyboard.press("End");
  await page.keyboard.type("e");
  await expect(panel(page).getByRole("status")).toHaveText("This is no number yet.");
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("spinbutton")).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expect(control(page, "val-weight")).toHaveText("5");
  await expect(button(page, "Done")).toBeVisible();
});

test("values that do not fit are shown and stay when one beside them changes", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take({ pool: world.odd });
  const { note } = world;
  const before = (await get(ui, made)).element.properties;
  await begin(page, open, made);
  await expect(control(page, `add-${note}`)).toHaveCount(0);
  await expect(control(page, `val-${note}`)).toHaveText("One, Two");
  const change = async (key: string, first: string, all: string[]): Promise<void> => {
    await value(page, key).click();
    const fields = panel(page).locator("input, textarea");
    await expect
      .poll(() => fields.evaluateAll((x) => x.map((f) => (f as HTMLInputElement).value)))
      .toEqual(all);
    await fields.first().fill(first);
    await page.keyboard.press("Escape");
  };
  await change("weights", "7", ["1", "heavy", "3", ""]);
  await change("owner", "Cid", ["Ann", "Bob", ""]);
  await change(note, "New", ["One", "Two", ""]);
  await save(page);
  expect((await get(ui, made)).element.properties).toEqual({
    ...before,
    weights: [7, "heavy", 3],
    owner: ["Cid", "Bob"],
    [note]: ["New", "Two"],
  });
});

test("a change outside waits for an open panel, so nothing typed is lost", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  await begin(page, open, made);
  await value(page, "owner").click();
  await page.keyboard.type("Spe");
  const { fileSha256 } = await get(ui, made);
  const heard = page.waitForResponse((r) => r.url().includes("element.get"));
  await ui.run("element.update", { ref: made.id, expectedFileSha256: fileSha256, title: "Named elsewhere" });
  await heard;
  await page.waitForTimeout(500);
  await page.keyboard.type("ed limit");
  await page.keyboard.press("Enter");
  await expect(field(page, "Title")).toHaveText("Named elsewhere");
  await expect(control(page, "val-owner")).toHaveText("Speed limit");
});

test("a new identifier does not pull back a person who went on", async ({ page, open, world }) => {
  const key = world.mm.properties.find((p) => p.meaning === "identifier")?.key ?? "";
  test.skip(!world.type.properties.includes(key), "The type has no identifier");
  const [made, other] = [take(world), take(world)];
  await begin(page, open, made);
  await value(page, key).click();
  await page.keyboard.type("NEW-88");
  await page.keyboard.press("Enter");
  let pass = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    pass = resolve;
  });
  // What the page reads after the save comes late.
  const lists = "**/element.list";
  const updated = page.waitForResponse(
    (r) =>
      r.url().includes("element.update") &&
      (r.request().postDataJSON() as { dryRun?: boolean }).dryRun !== true,
  );
  await page.route(lists, async (route) => {
    await gate;
    await route.continue();
  });
  await button(page, "Save").click();
  await updated;
  await page.evaluate((ref) => {
    location.hash = `#/e/${ref}`;
  }, other.ref);
  await page.waitForTimeout(300);
  pass();
  await expect(button(page, "Edit")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(page.url()).toContain(`#/e/${other.ref}`);
});

test("there and back is no change, and a choice that is set already no step", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take({ pool: world.odd });
  await begin(page, open, made);
  for (let i = 0; i < 2; i++) {
    await value(page, "marks").click();
    await panel(page).getByRole("button", { name: "Gamma" }).click();
    await page.keyboard.press("Escape");
  }
  await expect(control(page, "val-marks")).toHaveText("Beta, Alpha");
  await expect(button(page, "Done")).toBeVisible();
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await expect(button(page, "Undo")).toHaveCount(0);
  const choice = single(world, "choice")[0]?.key ?? "";
  for (let i = 0; i < 2; i++) {
    await value(page, choice).click();
    await panel(page).locator(".opt").first().click();
  }
  await button(page, "Undo").click();
  await expect(button(page, "Undo")).toHaveCount(0);
  // A relation the type does not allow can only be taken away.
  await expect(control(page, `find-${world.stray}`)).toHaveCount(0);
  await page.locator(`[data-ctl^="drop-${world.stray}-"]`).click();
  await expect(page.locator(`[data-ctl^="drop-${world.stray}-"]`)).toHaveCount(0);
  await save(page);
  expect(targets(await get(ui, made), world.stray)).toEqual([]);
});

test("a save that fails from a panel gives the focus back", async ({ page, open, world }) => {
  await begin(page, open, take(world));
  await page.route("**/element.update", (route) => route.abort());
  await value(page, "owner").click();
  await page.keyboard.type("Zed");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(control(page, "val-owner")).toBeFocused();
  await expect(control(page, "val-owner")).toHaveText("Zed");
});

test("the search for a target stays in the window", async ({ page, open, ui, world }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  const type = world.mm.types.find((t) => t.meaning === "package" && !t.abstract)?.key;
  test.skip(type === undefined, "The workspace has no packages");
  const { partial = [] } = await ui.run("element.list", {
    limit: 1,
    fields: ["identifier"],
    selection: { where: { type: [type ?? ""] } },
  });
  await open(`/e/${partial[0]?.identifier ?? partial[0]?.shortId ?? ""}`);
  await button(page, "Edit").click();
  await expect(page.locator(".wr-bar")).toBeVisible();
  const add = control(page, "add-relation");
  test.skip((await add.count()) === 0, "The type has no relation to add");
  await add.click();
  await panel(page).locator(".opt").first().click();
  await expect(panel(page).getByRole("combobox")).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1200);
});

const bar = (page: Page): Locator => page.locator(".wr-bar [role=status]");
const NO_EFFECT = "Evidence, status and other elements stay as they are.";

test("the bar says what changed values and relations do, as saving does it", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  const status = world.mm.statuses.find(
    (s) => world.type.statuses.includes(s.key) && s.initial !== true && s.invalid !== true,
  );
  await ui.run("element.setStatus", { refs: [made.id], status: status?.key ?? "" });
  await ui.run("evidence.record", {
    ref: made.id,
    kind: "verification",
    method: "test",
    result: "passed",
    item: "build 1",
    evidence: "reports/run",
  });
  const [kind] = (await kindsOf(ui, world, made)).kinds;
  await begin(page, open, made);
  await find(page, kind ?? { kind: "", name: "" });
  const first = panel(page).getByRole("option").first();
  const target = (await first.getAttribute("data-id")) ?? "";
  await page.keyboard.press("Enter");
  // A relation is no part of the version.
  await expect(bar(page)).toHaveText(NO_EFFECT);
  await value(page, "weight").click();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  const words = `New version: evidence becomes outdated. ${status?.name ?? ""} stays, marked as changed.`;
  await expect(bar(page)).toHaveText(words);
  await undo(page);
  await expect(bar(page)).toHaveText(NO_EFFECT);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(bar(page)).toHaveText(words);
  expect((await get(ui, made)).element.properties["weight"]).toBeUndefined();
  await save(page);
  const after = await get(ui, made);
  expect(after.element.properties["weight"]).toBe(5);
  expect(targets(after, kind?.kind ?? "")).toEqual([target]);
  const codes = (after.element.problems ?? []).map(({ code }) => code);
  expect(codes).toEqual(expect.arrayContaining(["evidence.outdated"]));
});

test("Show changes marks values and relations, the old and the new by the names on the page", async ({
  page,
  open,
  ui,
  world,
}) => {
  const [made, was, next] = [take(world), take(world), take(world)];
  // One that can lead to another element of the same type.
  const kind = (await kindsOf(ui, world, made)).kinds.find((k) => k.targetTypes.includes(world.type.key));
  test.skip(kind === undefined, "No relation leads to an element of the same type");
  const key = kind?.kind ?? "";
  const { fileSha256 } = await get(ui, made);
  const names = await Promise.all([was, next].map(async (x) => (await get(ui, x)).element));
  await ui.run("element.update", {
    ref: made.id,
    expectedFileSha256: fileSha256,
    set: { weight: 5, marks: ["a", "b"], owner: "Ann" },
    addRelations: { [key]: [was.id] },
  });
  await begin(page, open, made);
  await value(page, "weight").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await value(page, "marks").click();
  await panel(page).getByRole("button", { name: "Beta" }).click();
  await panel(page).getByRole("button", { name: "Gamma" }).click();
  await page.keyboard.press("Escape");
  await value(page, "owner").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await page.locator(`[data-ctl="drop-${key}-${was.id}"]`).click();
  await find(page, kind ?? { kind: "", name: "" });
  await page.keyboard.type(names[1]?.title ?? "");
  await panel(page).locator(`[data-id="${next.id}"]`).click();
  await button(page, "Show 5 changes").click();
  const values = page.locator(".pdl .wr-diff");
  await expect(values).toHaveCount(3);
  await expect(page.locator(".pdl > div", { hasText: "weight5 7" }).locator("del")).toHaveText("5");
  await expect(page.locator(".pdl > div", { hasText: "weight5 7" }).locator("ins")).toHaveText("7");
  const marks = page.locator(".pdl > div", { hasText: "marks" });
  await expect(marks).toHaveText("marksAlpha, Beta, Gamma");
  await expect(marks.locator("del")).toHaveText("Beta");
  await expect(marks.locator("ins")).toHaveText("Gamma");
  await expect(page.locator(".pdl > div", { hasText: "owner" }).locator("del")).toHaveText("Ann");
  const gone = page.locator(".node.wr-diff > del");
  const added = page.locator(".node.wr-diff > ins");
  const nameOf = (e: Got["element"] | undefined): RegExp =>
    new RegExp(`${e?.identifier ?? ""}.*${e?.title ?? ""}$`, "s");
  await expect(gone).toHaveText(nameOf(names[0]));
  await expect(added).toHaveText(nameOf(names[1]));
  // Nothing there can be written in.
  await expect(page.locator(".val, .node .x, .wr-props:not([hidden]), .plus, .another")).toHaveCount(0);
  // Until the answer for the last change is there, the words stay dimmed.
  await expect(page.locator(".is-older")).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  // Undo changes what is shown.
  await undo(page);
  await expect(added).toHaveCount(0);
  await expect(button(page, "Back to editing")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "Show 4 changes")).toBeVisible();
  await expect(control(page, "val-weight")).toHaveText("7");
  await expect(control(page, `find-${key}`).or(control(page, "add-relation")).first()).toBeVisible();
  await button(page, "Show 4 changes").click();
  await save(page);
  const { element } = await get(ui, made);
  expect(element.properties).toMatchObject({ weight: 7, marks: ["a", "c"] });
  expect(element.properties["owner"]).toBeUndefined();
  expect(targets({ element } as Got, key)).toEqual([]);
});

test("a value changed on both sides is named before saving", async ({ page, open, ui, world }) => {
  const made = take(world);
  await begin(page, open, made);
  for (const [key, typed] of [
    ["weight", "5"],
    ["owner", "Ann"],
  ] as const) {
    await value(page, key).click();
    await page.keyboard.type(typed);
    await page.keyboard.press("Enter");
  }
  const { fileSha256 } = await get(ui, made);
  await ui.run("element.update", { ref: made.id, expectedFileSha256: fileSha256, set: { owner: "Bob" } });
  await expect(bar(page)).toContainText("The file changed outside.", { timeout: 20_000 });
  await expect(control(page, "val-owner")).toBeFocused();
  await button(page, "Show 2 changes").click();
  await expect(page.locator(".pdl .wr-diff", { hasText: "Bob" })).toHaveText("Bob Ann");
  await button(page, "Save").click();
  await expect(page.getByRole("dialog")).toContainText("Changed in both: owner.");
  await button(page, "Save my changes").click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  expect((await get(ui, made)).element.properties).toMatchObject({ weight: 5, owner: "Ann" });
});

/** Changes the element of `made` outside the page. */
async function outside(ui: Ui, made: Made, change: Record<string, unknown>): Promise<void> {
  const { fileSha256 } = await get(ui, made);
  await ui.run("element.update", { ref: made.id, expectedFileSha256: fileSha256, ...change });
}

/** Types `text` into the value `key` in place of what it has. */
async function type(page: Page, key: string, text: string): Promise<void> {
  await value(page, key).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

/** Saves on a file that changed outside; gives what the page asks before. */
async function saveOver(page: Page): Promise<string> {
  await button(page, "Save").click();
  const asked = await page.getByRole("dialog").innerText();
  await button(page, "Save my changes").click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  return asked;
}

test("a list of numbers stays in its order when the file changes outside, and is shown as it is saved", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  await outside(ui, made, { set: { weights: [5, 5, 7] } });
  const sent = updates(page);
  await begin(page, open, made);
  await value(page, "weights").click();
  await panel(page).getByRole("spinbutton").first().fill("9");
  await page.keyboard.press("Escape");
  await outside(ui, made, { title: "Named elsewhere" });
  await expect(field(page, "Title")).toHaveText("Named elsewhere");
  await expect(control(page, "val-weights")).toHaveText("9, 5, 7");
  await button(page, "Show 1 change").click();
  const shown = page.locator(".pdl .wr-diff > *");
  await expect(shown).toHaveText(["5", "9", "5", "7"]);
  await expect(page.locator(".pdl .wr-diff > :is(del, ins)")).toHaveText(["5", "9"]);
  expect(await saveOver(page)).not.toContain("Changed in both");
  expect(sent.map(changeOf)).toEqual([{ setItems: { weights: { 1: 9 } } }]);
  expect((await get(ui, made)).element.properties["weights"]).toEqual([9, 5, 7]);
});

test("a text that was just added stays with the focus when the file changes outside", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  await begin(page, open, made);
  await control(page, `add-${world.note}`).click();
  await expect(page.locator(".rationale .me-box:focus-within")).toHaveCount(1);
  await outside(ui, made, { title: "Named elsewhere" });
  await expect(field(page, "Title")).toHaveText("Named elsewhere");
  await page.keyboard.type("Because it is so.");
  await save(page);
  expect((await get(ui, made)).element.properties[world.note]).toBe("Because it is so.");
});

test("a text that redo brings back while the changes are shown stands on the page", async ({
  page,
  open,
  world,
}) => {
  await begin(page, open, take(world));
  await field(page, "Title").click();
  await page.keyboard.type("X");
  await control(page, `add-${world.note}`).click();
  await page.keyboard.type("Because.");
  await button(page, "Show 2 changes").click();
  const note = page.locator(".rationale");
  await expect(note.locator("ins")).toHaveText("Because.");
  await undo(page);
  await undo(page);
  await expect(note).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(note.locator("ins")).toHaveText("Because.");
  await button(page, "Back to editing").click();
  await expect(note.locator(".me")).toHaveText("Because.");
});

test("a criterion applies only in a variant of another repository", async ({ page, open, ui, world }) => {
  test.skip(world.far === undefined, "The workspace has no variants");
  const made = take(world);
  await begin(page, open, made);
  await button(page, "More for criterion 1").click();
  await panel(page).getByRole("button", { name: "Applies only in some variants" }).click();
  await button(page, "Only in").click();
  await panel(page).getByRole("button", { name: "Far variant" }).click();
  await page.keyboard.press("Escape");
  await expect(bar(page)).toContainText(/New version|stay as they are/);
  await save(page);
  const criteria = (await get(ui, made)).element.properties[world.criteria] as readonly object[];
  expect(criteria[0]).toMatchObject({ "only-in": [{ id: world.far, repository: "products" }] });
});

test("the focus stays in the page when Tab leaves a new value and when undo takes something back", async ({
  page,
  open,
  ui,
  world,
}) => {
  const [made, target] = [take(world), take(world)];
  const kind = (await kindsOf(ui, world, made)).kinds.find((k) => k.targetTypes.includes(world.type.key));
  if (kind !== undefined) {
    await outside(ui, made, { addRelations: { [kind.kind]: [target.id] } });
  }
  await begin(page, open, made);
  const line = page.getByRole("group", { name: "Add a property" });
  const names = await line.getByRole("button").allInnerTexts();
  const next = names[names.indexOf("weight") + 1] ?? "";
  for (const typed of ["", "5"]) {
    await control(page, "add-weight").click();
    await page.keyboard.type(typed);
    await page.keyboard.press("Tab");
    await expect(line.getByRole("button", { name: next, exact: true })).toBeFocused();
  }
  await expect(control(page, "val-weight")).toHaveText("5");
  await control(page, "val-weight").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(control(page, "add-weight")).toBeFocused();
  if (kind !== undefined) {
    const cross = control(page, `drop-${kind.kind}-${target.id}`);
    await cross.focus();
    await page.keyboard.press("Enter");
    await expect(cross).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(cross).toHaveCount(1);
    await expect(page.locator(".col-left :focus")).toHaveCount(1);
  }
});

test("only what replaces a change from outside is named, and no longer once it was given up", async ({
  page,
  open,
  ui,
  world,
}) => {
  const made = take(world);
  await outside(ui, made, { set: { marks: ["a"] } });
  await begin(page, open, made);
  await value(page, "marks").click();
  await panel(page).getByRole("button", { name: "Beta" }).click();
  await page.keyboard.press("Escape");
  await type(page, "owner", "Ann");
  await outside(ui, made, { set: { marks: ["a", "c"], owner: "Bob" } });
  await expect(control(page, "val-marks")).toHaveText("Alpha, Gamma, Beta");
  const dialog = page.getByRole("dialog");
  await button(page, "Save").click();
  await expect(dialog).toContainText("Changed in both: owner.");
  await button(page, "Keep editing").click();
  await button(page, "Discard").click();
  await expect(control(page, "val-owner")).toHaveText("Bob");
  // Undo brings the own one back, and what it replaces with it.
  await undo(page);
  await button(page, "Save").click();
  await expect(dialog).toContainText("Changed in both: owner.");
  await button(page, "Keep editing").click();
  await button(page, "Discard").click();
  await type(page, "owner", "Cid");
  expect(await saveOver(page)).not.toContain("Changed in both");
  expect((await get(ui, made)).element.properties).toMatchObject({ marks: ["a", "c"], owner: "Cid" });
});

test("what was written in a text that is a list in the file now is said, and another way to write a number is no change", async ({
  page,
  open,
  ui,
  world,
}) => {
  const { note } = world;
  const made = take(world);
  await outside(ui, made, { set: { [note]: "One", weight: 5 } });
  await begin(page, open, made);
  await type(page, "weight", "5.0");
  await expect(button(page, "Done")).toBeVisible();
  await expect(button(page, "Undo")).toHaveCount(0);
  await page.locator(".rationale .me").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Mine.");
  await expect(button(page, "Show 1 change")).toBeVisible();
  const file = path.join(ui.root, (await get(ui, made)).element.file);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(`${note}: One`, `${note}: [One, Two]`));
  await expect(bar(page)).toContainText("What you wrote there cannot be saved: Mine.");
  await expect(control(page, `val-${note}`)).toHaveText("One, Two");
  await expect(button(page, "Undo")).toHaveCount(0);
});

test("the panels and the relations are accessible, also in a narrow window below the text", async ({
  page,
  open,
  ui,
  world,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const made = take(world);
  const [kind] = (await kindsOf(ui, world, made)).kinds;
  const check = async (): Promise<void> => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  };
  await begin(page, open, made);
  await value(page, single(world, "choice")[0]?.key ?? "").click();
  await check();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 800 });
  await find(page, kind ?? { kind: "", name: "" });
  await expect(panel(page).getByRole("option").first()).toBeVisible();
  await expect(panel(page).getByRole("combobox")).toBeInViewport();
  await check();
  await page.keyboard.press("Enter");
  const isBelow = await page.evaluate(() => {
    const topOf = (at: string): number => document.querySelector(at)?.getBoundingClientRect().top ?? 0;
    return topOf(".node.new") > topOf(".card .prose");
  });
  expect(isBelow).toBe(true);
  await expect(button(page, "Save")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
