// A new element is written on the page of an element (`#/new`): the type and the identifier it gets, what is missing,
// and creating it. These tests write, so they run on a workspace of their own.
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { Ui } from "./fixtures.js";
import { drawn, expect, open as openAt, test as base } from "./fixtures.js";
import type { Run } from "./start-ui.js";
import { createWorkspace, runOn, startUi } from "./start-ui.js";

type Metamodel = CommandTypes["metamodel.get"]["output"];
type Type = Metamodel["types"][number];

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

const field = (page: Page, name: string): Locator => page.getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });
const control = (page: Page, name: string): Locator => page.locator(`[data-ctl="${name}"]`);
const panel = (page: Page): Locator => page.locator(".pop:not([hidden])");
const bar = (page: Page): Locator => page.locator(".wr-bar [role=status]");
const heading = (page: Page): Locator => page.locator(".ehead h1");
const live = (page: Page): Locator => page.locator("#live");
const create = (page: Page): Locator => control(page, "write-save");

interface World {
  readonly mm: Metamodel;
  /** The first requirement type, and the property of its identifiers and of its criteria where it has them. */
  readonly type: Type;
  readonly id: string | undefined;
  readonly criteria: string | undefined;
}

async function worldOf(run: Run): Promise<World> {
  const mm = await run("metamodel.get", {});
  const type = mm.types.find((t) => t.meaning === "requirement" && !t.abstract);
  if (type === undefined) {
    throw new Error("The workspace has no requirement type");
  }
  const has = (meaning: string): string | undefined =>
    mm.properties.find((p) => p.meaning === meaning && type.properties.includes(p.key))?.key;
  return { mm, type, id: has("identifier"), criteria: has("acceptance-criteria") };
}

const nextOf = async (run: Run, type: string, identifierPrefix?: string): Promise<string | undefined> =>
  (
    await run("element.create", {
      type,
      title: "x",
      nextIdentifier: true,
      dryRun: true,
      ...(identifierPrefix === undefined ? {} : { identifierPrefix }),
    })
  ).element.identifier;

const named = async (run: Run, title: string) => {
  const { partial = [] } = await run("element.list", {
    limit: 5000,
    fields: ["title", "identifier", "type", "status", "properties", "relations"],
  });
  return partial.filter((e) => e.title === title);
};

/** Opens the page and waits for the cursor in the title. */
async function begin(page: Page, open: (route?: string) => Promise<void>, route: string): Promise<void> {
  await open(route);
  await expect(field(page, "Title")).toBeFocused();
}

/** Sets a value of each kind the type has, and gives them as the file has them. */
async function setValues(page: Page, mm: Metamodel, type: Type): Promise<Record<string, unknown>> {
  const values: Record<string, unknown> = {};
  const wanted = { choice: undefined, date: "2026-12-01", number: "7" } as const;
  for (const [kind, value] of Object.entries(wanted)) {
    const p = mm.properties.find(
      (x) => x.kind === kind && x.many !== true && x.meaning === undefined && type.properties.includes(x.key),
    );
    if (p === undefined) {
      continue;
    }
    await page.locator(`[data-ctl="val-${p.key}"], [data-ctl="add-${p.key}"]`).click();
    if (value === undefined) {
      const first = p.choices?.[0];
      await panel(page)
        .getByRole("button", { name: first?.name ?? "" })
        .first()
        .click();
      values[p.key] = first?.key;
    } else {
      await panel(page).locator("input").first().fill(value);
      await page.keyboard.press("Enter");
      values[p.key] = kind === "number" ? Number(value) : value;
    }
  }
  return values;
}

/** Adds the first relation the page offers, with the first element it can have, and gives the ID of that one. */
async function addRelation(page: Page): Promise<string | null> {
  const kinds = page.locator('.col-left [data-ctl^="find-"]');
  if ((await kinds.count()) > 0) {
    await kinds.first().click();
  } else {
    await control(page, "add-relation").click();
    await panel(page).getByRole("button").first().click();
  }
  const target = panel(page).getByRole("option").first();
  const id = await target.getAttribute("data-id");
  await target.click();
  await expect(page.locator(`.col-left [data-link="${id ?? ""}"]`)).toBeVisible();
  return id;
}

test("a new element starts with the title, the text and what its type requires, and says what it gets", async ({
  page,
  open,
  ui,
}) => {
  const { mm, type, id, criteria } = await worldOf(ui.run);
  const next = id === undefined ? undefined : await nextOf(ui.run, type.key);
  await begin(page, open, `/new?type=${type.key}&from=${encodeURIComponent("/l/all")}`);
  await expect(page).toHaveTitle("New element · ReqSeq");
  await expect(control(page, "write-back")).toHaveText("Back to All elements");
  await expect(control(page, "new-type")).toHaveText(new RegExp(type.name, "i"));
  // The next identifier is ReqSeq's, on the page and in the bar.
  if (next === undefined) {
    await expect(control(page, "new-id")).toHaveCount(0);
    await expect(bar(page)).not.toContainText(" ID");
  } else {
    await expect(control(page, "new-id")).toHaveText(next);
    await expect(bar(page)).toContainText(`Gets the next ID, now ${next}.`);
  }
  await expect(bar(page)).toContainText(
    `Still missing: ${mm.properties.find((p) => p.meaning === "title")?.name ?? ""}`,
  );
  // Nothing is written: nothing to create, and "Cancel" leaves without a question.
  await expect(create(page)).toBeDisabled();
  const add = page.getByRole("group", { name: "Add a property" });
  const nameOf = (key: string): string => mm.properties.find((p) => p.key === key)?.name ?? key;
  if (criteria !== undefined && type.required.includes(criteria)) {
    await expect(page.locator(".crit .me")).toHaveCount(1);
  }
  const notes = mm.properties.filter(
    (p) =>
      type.properties.includes(p.key) &&
      !type.required.includes(p.key) &&
      p.meaning === undefined &&
      p.markdown === true,
  );
  for (const { key } of notes) {
    await expect(add.getByRole("button", { name: new RegExp(`^${nameOf(key)}$`, "i") })).toBeVisible();
  }
  await button(page, "Cancel").click();
  await drawn(page, "/l/all");
});

test("an element is created with what is written, its values, its relation and the next identifier", async ({
  page,
  open,
  ui,
}) => {
  const { mm, type, id, criteria } = await worldOf(ui.run);
  const title = "Written on its own page";
  await open("/l/all");
  await begin(page, open, `/new?type=${type.key}&from=${encodeURIComponent("/l/all")}`);
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(field(page, "Text")).toBeFocused();
  await page.keyboard.type("What it must do.");
  if (criteria !== undefined) {
    const first = page.locator(".crit .me").first();
    if ((await first.count()) === 0) {
      await control(page, `add-${criteria}`).click();
    } else {
      await first.click();
    }
    await page.keyboard.type("The one is so.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("The two is so.");
  }
  const values = await setValues(page, mm, type);
  const targetId = await addRelation(page);

  const next = id === undefined ? undefined : await nextOf(ui.run, type.key);
  await create(page).click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(heading(page)).toHaveText(title);
  const [made] = await named(ui.run, title);
  expect(made?.identifier).toBe(next);
  // The status is the one ReqSeq gives a new element.
  expect(made?.status).toBe(mm.statuses.find((s) => s.initial === true)?.key);
  expect(made?.relations?.some((r) => r.direction === "out" && r.id === targetId)).toBe(true);
  const properties = made?.properties ?? {};
  if (criteria !== undefined) {
    expect((properties[criteria] as { text: string }[]).map(({ text }) => text)).toEqual([
      "The one is so.",
      "The two is so.",
    ]);
  }
  expect(properties).toMatchObject(values);
  // The page of the element took the place of the empty one, beside the list, which has it now.
  await expect(page.locator(`.lv .it[data-id="${made?.id ?? ""}"]`)).toHaveAttribute("aria-current", "true");
  await expect(heading(page)).toBeFocused();
  await page.goBack();
  await drawn(page, "/l/all");
});

test("a new element can miss what its type requires, and only what is typed keeps the page", async ({
  page,
  open,
  ui,
}) => {
  const { type } = await worldOf(ui.run);
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Only a title");
  await expect(bar(page)).not.toContainText("Title");
  // Leaving asks, and staying keeps the text.
  await button(page, "Back to Overview").click();
  const dialog = page.getByRole("dialog", { name: "Leave without saving?" });
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(field(page, "Title")).toHaveText("Only a title");
  await create(page).click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(heading(page)).toHaveText("Only a title");
  expect(await named(ui.run, "Only a title")).toHaveLength(1);
  // The other pages know it without a reload.
  const id = (await page.locator("#card").getAttribute("data-id")) ?? "";
  await page.evaluate((key) => {
    location.hash = `#/l/type/${key}`;
  }, type.key);
  await expect(page.locator(`a[data-id="${id}"]`).first()).toBeAttached();
});

test("another type keeps what has a place in it, brings the rest back, and is one step of undo", async ({
  page,
  open,
  ui,
}) => {
  const { mm, type, criteria } = await worldOf(ui.run);
  const other = mm.types.find(
    (t) => !t.abstract && t.key !== type.key && (criteria === undefined || !t.properties.includes(criteria)),
  );
  test.skip(other === undefined || criteria === undefined, "Every type has criteria, or none");
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Changes its type");
  if ((await page.locator(".crit .me").count()) === 0) {
    await control(page, `add-${criteria ?? ""}`).click();
  }
  await page.locator(".crit .me").first().click();
  await page.keyboard.type("Stays in reach.");
  const choose = async (name: string): Promise<void> => {
    await control(page, "new-type").click();
    await panel(page).getByRole("button", { name, exact: true }).click();
    await expect(control(page, "new-type")).toHaveText(name);
    await expect(control(page, "new-type")).toBeFocused();
  };
  const nameOf = (t: Type | undefined): string => {
    const words = (t?.name ?? "").toLowerCase();
    return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  };
  await choose(nameOf(other));
  await expect(field(page, "Title")).toHaveText("Changes its type");
  await expect(page.locator(".crit")).toHaveCount(0);
  await expect(bar(page)).toContainText("Not part of this type, so not created:");
  await choose(nameOf(type));
  await expect(page.locator(".crit .me").first()).toHaveText("Stays in reach.");
  await expect(bar(page)).not.toContainText("Not part of this type");
  // Undo goes back over both choices, then into the text, and redo comes back.
  for (const name of [nameOf(other), nameOf(type)]) {
    await button(page, "Undo").click();
    await expect(control(page, "new-type")).toHaveText(name);
  }
  await expect(page.locator(".crit .me").first()).toHaveText("Stays in reach.");
  await button(page, "Undo").click();
  await expect(page.locator(".crit .me").first()).not.toHaveText("Stays in reach.");
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ControlOrMeta+Shift+z");
  }
  await expect(control(page, "new-type")).toHaveText(nameOf(type));
  await expect(page.locator(".crit .me").first()).toHaveText("Stays in reach.");
});

test("a prefix or an own ID can be typed, and one in use is asked about", async ({ page, open, ui }) => {
  const { type, id } = await worldOf(ui.run);
  test.skip(id === undefined, "The type has no identifiers");
  const next = (await nextOf(ui.run, type.key)) ?? "";
  const own = next.replace(/\d+$/, "907");
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Has an ID of its own");
  await expect(control(page, "new-id")).toHaveText(next);
  await control(page, "new-id").click();
  await expect(panel(page)).toContainText(`The next one is ${next}.`);
  await panel(page).getByRole("textbox", { name: "Prefix of the ID" }).fill("NEW-");
  await expect(panel(page)).toContainText("The next one is NEW-1.");
  await panel(page).getByRole("textbox").fill("NEW-1");
  await expect(panel(page)).toContainText('The prefix "NEW-1" ends with a digit.');
  // What ReqSeq refuses is not sent: the panel stays the place to change it.
  await page.keyboard.press("Enter");
  await expect(control(page, "new-id")).toHaveText("Choose an ID");
  await create(page).click();
  await expect(panel(page).getByRole("textbox")).toBeFocused();
  // An own one that another element has.
  const [taken] = (
    await ui.run("element.list", {
      limit: 1,
      fields: ["identifier", "title"],
      selection: { where: { type: [type.key], subtypes: false } },
    })
  ).partial ?? [undefined];
  await panel(page).getByRole("button", { name: "Own ID" }).click();
  await panel(page)
    .getByRole("textbox", { name: "ID", exact: true })
    .fill((taken?.identifier ?? "").toLowerCase());
  await expect(panel(page)).toContainText("already has this ID.");
  await page.keyboard.press("Enter");
  await create(page).click();
  const dialog = page.getByRole("dialog", { name: "Use the same ID twice?" });
  await dialog.getByRole("button", { name: "Change the ID" }).click();
  await expect(panel(page).getByRole("textbox")).toBeFocused();
  await panel(page).getByRole("textbox").fill(own);
  await page.keyboard.press("Enter");
  await expect(bar(page)).toContainText(`Gets the ID ${own}.`);
  // Each visit is one step.
  await button(page, "Undo").click();
  await expect(control(page, "new-id")).toHaveText((taken?.identifier ?? "").toLowerCase());
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(control(page, "new-id")).toHaveText(own);
  await create(page).click();
  await expect(page).toHaveURL(new RegExp(`#/e/${own}$`));
  await expect(heading(page)).toHaveText("Has an ID of its own");
});

test("an element without an ID can be created", async ({ page, open, ui }) => {
  const { type, id } = await worldOf(ui.run);
  test.skip(id === undefined, "The type has no identifiers");
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Has no ID");
  await control(page, "new-id").click();
  await panel(page).getByRole("button", { name: "Own ID" }).click();
  await page.keyboard.press("Enter");
  await expect(control(page, "new-id")).toHaveText("No ID");
  await expect(bar(page)).toContainText("Gets no ID.");
  await create(page).click();
  await expect(heading(page)).toHaveText("Has no ID");
  expect((await named(ui.run, "Has no ID"))[0]?.identifier).toBeUndefined();
});

test("a number taken by another process meanwhile is not claimed any more", async ({ page, open, ui }) => {
  const { type, id } = await worldOf(ui.run);
  test.skip(id === undefined, "The type has no identifiers");
  const next = (await nextOf(ui.run, type.key)) ?? "";
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Comes second");
  await expect(bar(page)).toContainText(`now ${next}.`);
  // The panel of the identifier is open while it happens, and stays with what is typed in it.
  await control(page, "new-id").click();
  await ui.run("element.create", { type: type.key, title: "Came first", nextIdentifier: true });
  const after = (await nextOf(ui.run, type.key)) ?? "";
  await expect(panel(page)).toContainText(`The next one is ${after}.`);
  await expect(panel(page).getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bar(page)).toContainText(`now ${after}.`);
  await expect(field(page, "Title")).toHaveText("Comes second");
  await create(page).click();
  await expect(heading(page)).toHaveText("Comes second");
  expect((await named(ui.run, "Comes second"))[0]?.identifier).toBe(after);
});

test("a change outside leaves the page, its cursor and an open panel alone", async ({ page, open, ui }) => {
  const { type } = await worldOf(ui.run);
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Half a ti");
  const outside = async (title: string): Promise<void> => {
    await page.evaluate(() => {
      document.getElementById("live")?.replaceChildren();
    });
    await ui.run("element.create", { type: type.key, title });
    await expect(live(page)).toContainText("The page is up to date.");
  };
  await outside("Made outside");
  await page.keyboard.type("tle");
  await expect(field(page, "Title")).toHaveText("Half a title");
  // A search of a relation stays open with its words.
  const find = page.locator('.col-left [data-ctl^="find-"]');
  if ((await find.count()) > 0) {
    await find.first().click();
  } else {
    await control(page, "add-relation").click();
    await panel(page).getByRole("button").first().click();
  }
  await page.keyboard.type("the");
  await outside("Made outside again");
  await expect(panel(page).getByRole("combobox")).toBeFocused();
  await expect(panel(page).getByRole("combobox")).toHaveValue("the");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator(".col-left button:focus")).toHaveCount(1);
  // What was written before the changes can still be undone.
  await button(page, "Undo").click();
  await expect(field(page, "Title")).not.toHaveText("Half a title");
});

test("a slow answer and a second press create one element", async ({ page, open, ui }) => {
  const { type } = await worldOf(ui.run);
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Created once");
  await page.route("**/api/element.create", async (route) => {
    if (!(route.request().postData() ?? "").includes("dryRun")) {
      await new Promise((done) => setTimeout(done, 700));
    }
    await route.continue();
  });
  await create(page).dblclick();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(heading(page)).toHaveText("Created once");
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  expect(await named(ui.run, "Created once")).toHaveLength(1);
});

test("leaving while the element is created waits for the answer", async ({ page, open, ui }) => {
  const { type } = await worldOf(ui.run);
  await open("/l/all");
  await begin(page, open, `/new?type=${type.key}&from=${encodeURIComponent("/l/all")}`);
  await page.keyboard.type("Left early");
  let answer = (): void => undefined;
  await page.route("**/api/element.create", async (route) => {
    if (!(route.request().postData() ?? "").includes("dryRun")) {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
    }
    await route.continue();
  });
  await create(page).click();
  await page.evaluate(() => {
    history.back();
  });
  const dialog = page.getByRole("dialog", { name: "Leave now?" });
  await expect(dialog).toContainText("What you typed is being saved.");
  await expect(dialog).not.toContainText("lost");
  // The answer settles it: there is nothing to ask any more.
  answer();
  await expect(dialog).toHaveCount(0);
  await drawn(page, "/l/all");
  expect(await named(ui.run, "Left early")).toHaveLength(1);
});

const edgesOf = (page: Page, name: string): Promise<{ left: number; right: number }> =>
  control(page, name).evaluate((x) => {
    const { left, right } = x.getBoundingClientRect();
    return { left, right };
  });

test("leaving while the element is created stays when that fails, with the focus where it was", async ({
  page,
  open,
  ui,
}) => {
  const { type } = await worldOf(ui.run);
  await open("/l/all");
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Refused late");
  let answer = (): void => undefined;
  await page.route("**/api/element.create", async (route) => {
    if ((route.request().postData() ?? "").includes("dryRun")) {
      await route.continue();
      return;
    }
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    await route.fulfill({ status: 400, json: { code: "input.invalid", message: "Not like this" } });
  });
  const dialog = page.getByRole("dialog", { name: "Leave now?" });
  for (const at of [field(page, "Title"), create(page)]) {
    await expect(create(page)).toBeEnabled();
    await at.focus();
    await page.keyboard.press("ControlOrMeta+s");
    await page.evaluate(() => {
      history.back();
    });
    await expect(dialog).toBeVisible();
    answer();
    await expect(dialog).toHaveCount(0);
    await expect(bar(page)).toContainText("Not like this.");
    await expect(at).toBeFocused();
  }
});

test("Undo that leaves nothing to create gives the focus to Cancel", async ({ page, open, ui }) => {
  const { type } = await worldOf(ui.run);
  await begin(page, open, `/new?type=${type.key}`);
  await addRelation(page);
  await create(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(create(page)).toBeDisabled();
  await expect(control(page, "write-done")).toBeFocused();
});

test("the button that writes never comes where another one was", async ({ page, open, ui }) => {
  const { type } = await worldOf(ui.run);
  const { element } = await ui.run("element.create", { type: type.key, title: "Has a bar" });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const route of [`/new?type=${type.key}`, `/e/${element.shortId}`]) {
      await open(route);
      if (route.startsWith("/e/")) {
        await button(page, "Edit").click();
      }
      await field(page, "Title").click();
      const out = await edgesOf(page, "write-done");
      await page.keyboard.type("O");
      await expect(create(page)).toBeEnabled();
      const main = await edgesOf(page, "write-save");
      expect(main.left, `${route} at ${String(width)}`).toBeGreaterThanOrEqual(out.right);
      // Nor does the way out come where "Discard" was.
      const discard = await edgesOf(page, "write-discard");
      await control(page, "write-discard").click();
      const { right } = await edgesOf(page, "write-done");
      expect(right).toBeLessThanOrEqual((discard.left + discard.right) / 2);
    }
  }
});

test("the page says what the metamodel says of a property, and stays while the metamodel is faulty", async ({
  page,
  kind,
}) => {
  const workspace = await createWorkspace(kind);
  const run = runOn(workspace.root);
  const { type, id } = await worldOf(run);
  const folder = path.join(workspace.root, "metamodel");
  const file = path.join(folder, fs.readdirSync(folder)[0] ?? "");
  const [supplier, remark] = ["Only the supplier code in capitals.", "What a reader should know."];
  for (const [property, about] of [
    ["supplier", supplier],
    ["remark", remark],
  ] as const) {
    await run("metamodel.addProperty", {
      type: type.key,
      key: property,
      name: property === "remark" ? "Remark" : "Supplier",
      kind: "text",
      required: false,
    });
    const text = fs.readFileSync(file, "utf8");
    const own = new RegExp(`^( *)- key: ${property}$`, "m");
    expect(text).toMatch(own);
    fs.writeFileSync(
      file,
      text.replace(
        own,
        `$&\n$1  description: "${about}"${property === "remark" ? "\n$1  markdown: true" : ""}`,
      ),
    );
  }
  const server = await startUi(workspace.root);
  try {
    await openAt(page, server.url, `/new?type=${type.key}`);
    await expect(field(page, "Title")).toBeFocused();
    await page.keyboard.type("Stays on the page");
    await control(page, "add-supplier").click();
    await expect(panel(page)).toContainText("Only the supplier code in capitals.");
    await expect(panel(page).getByRole("textbox")).toHaveAccessibleDescription(
      "Only the supplier code in capitals.",
    );
    await page.keyboard.press("Escape");
    await expect(control(page, "add-remark")).toHaveAttribute("title", "What a reader should know.");
    await control(page, "add-remark").click();
    await expect(field(page, "Remark")).toHaveAttribute("aria-description", "What a reader should know.");
    await expect(page.getByText("Remark.", { exact: true })).toHaveAttribute(
      "title",
      "What a reader should know.",
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.keyboard.type("Remarked.");
    if (id !== undefined) {
      await control(page, "new-id").click();
      await panel(page).getByRole("button", { name: "Own ID" }).click();
      await panel(page).getByRole("textbox").fill("G-77");
      await page.keyboard.press("Enter");
      await expect(bar(page)).toContainText("Gets the ID G-77.");
    }

    const whole = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, "types: [\n");
    await expect(bar(page)).toContainText("metamodel");
    await expect(bar(page)).not.toContainText("Not part of this type");
    await expect(field(page, "Title")).toHaveText("Stays on the page");
    await expect(field(page, "Remark")).toHaveText("Remarked.");
    // A page opened now says so in its tab too.
    const other = await page.context().newPage();
    await openAt(other, server.url, "/l/all");
    await openAt(other, server.url, "/new");
    await expect(other.locator(".notice")).toContainText("Read only.");
    await expect(other).toHaveTitle("New element · ReqSeq");
    await other.close();
    fs.writeFileSync(file, whole);
    await expect(bar(page)).toContainText(/Not filled in yet|Starts as/);
    await expect(control(page, "add-supplier")).toBeVisible();
    for (let i = 0; i < (id === undefined ? 1 : 2); i++) {
      await button(page, "Undo").click();
    }
    await expect(field(page, "Remark")).not.toHaveText("Remarked.");
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("the bar says that an ID goes with the type, and that an element starts without a status", async ({
  page,
  open,
  ui,
}) => {
  const { mm, type, id } = await worldOf(ui.run);
  const other = mm.types.find((t) => !t.abstract && !t.properties.includes(id ?? ""));
  test.skip(other === undefined || id === undefined, "Every type has identifiers, or none");
  // A type whose statuses are all invalid gives its elements none (SR-064 AK3).
  await page.route("**/api/element.create", async (route) => {
    const response = await route.fetch();
    const { status: _, ...element } = ((await response.json()) as { element: { status?: string } }).element;
    await route.fulfill({ response, json: { answer: "", files: [], next: [], element } });
  });
  await begin(page, open, `/new?type=${type.key}`);
  await expect(bar(page)).toContainText("Starts without a status.");
  await control(page, "new-id").click();
  await panel(page).getByRole("button", { name: "Own ID" }).click();
  await panel(page).getByRole("textbox").fill("G-77");
  await page.keyboard.press("Enter");
  await control(page, "new-type").click();
  await panel(page)
    .getByRole("button", { name: new RegExp(`^${other?.name ?? ""}$`, "i") })
    .click();
  await expect(bar(page)).toContainText("Not part of this type, so not created: ID.");
  await expect(bar(page)).toContainText(
    other?.statuses.length === 0 ? "Nothing is missing." : "Starts without a status.",
  );
  await button(page, "Undo").click();
  await expect(control(page, "new-id")).toHaveText("G-77");
});

test("Get started creates its requirement by the names it gives", async ({ page }) => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-140/get-started" });
  const server = await startUi(workspace.root);
  try {
    const guide = fs.readFileSync(
      path.join(import.meta.dirname, "../../../docs/guide/start/get-started.md"),
      "utf8",
    );
    const [, add = "", save = ""] =
      /In the web UI: \*\*(.+?)\*\* on the need's page.*?click \*\*(.+?)\*\*/.exec(guide) ?? [];
    const run = runOn(workspace.root);
    const { partial = [] } = await run("element.list", { fields: ["title", "type"] });
    const need = partial.find((e) => e.type === "need");
    await openAt(page, server.url, `/e/${need?.shortId ?? ""}`);
    await page.getByRole("link", { name: add, exact: true }).click();
    await expect(field(page, "Title")).toBeFocused();
    await page.keyboard.type("Show the gusts");
    await button(page, save).click();
    await expect(heading(page)).toHaveText("Show the gusts");
    await expect(page.locator(".col-left [data-link]")).toContainText(need?.title ?? "-");
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("a refusal keeps what is written, and a lost answer is asked about before a second element", async ({
  page,
  open,
  ui,
}) => {
  const { type } = await worldOf(ui.run);
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Answer lost");
  let isRefused = true;
  await page.route("**/api/element.create", async (route) => {
    if ((route.request().postData() ?? "").includes("dryRun")) {
      await route.continue();
      return;
    }
    if (!isRefused) {
      // It arrives, and the answer does not.
      await route.fetch();
    }
    await (isRefused
      ? route.fulfill({ status: 400, json: { code: "input.invalid", message: "Not like this" } })
      : route.abort());
  });
  await create(page).click();
  await expect(bar(page)).toContainText("Not like this.");
  await expect(field(page, "Title")).toHaveText("Answer lost");
  await expect(create(page)).toBeFocused();
  isRefused = false;
  await create(page).click();
  await expect(bar(page).locator("strong")).toContainText("Start ReqSeq again.");
  await expect(field(page, "Title")).toHaveText("Answer lost");
  await page.unroute("**/api/element.create");
  await create(page).click();
  const dialog = page.getByRole("dialog", { name: "Create it a second time?" });
  await expect(dialog).toContainText("“Answer lost” is there now.");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  expect(await named(ui.run, "Answer lost")).toHaveLength(1);
  // Also when the title was corrected meanwhile: what was sent counts.
  await field(page, "Title").click();
  await page.keyboard.press("End");
  await page.keyboard.type(", corrected");
  await control(page, "new-type").click();
  await panel(page).locator('[aria-pressed="false"]').first().click();
  await create(page).click();
  await expect(dialog).toContainText("“Answer lost” is there now.");
  await dialog.getByRole("button", { name: "Create another one" }).click();
  await expect(heading(page)).toHaveText("Answer lost, corrected");
  expect(await named(ui.run, "Answer lost")).toHaveLength(1);
});

test("Discard empties the page in one step, and an image waits for the element", async ({
  page,
  open,
  ui,
}) => {
  const { type } = await worldOf(ui.run);
  await begin(page, open, `/new?type=${type.key}`);
  await page.keyboard.type("Thrown away");
  await page.keyboard.press("Enter");
  await page.keyboard.type("With a text.");
  await field(page, "Text").evaluate((x) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([1])], "dot.png", { type: "image/png" }));
    x.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(bar(page)).toContainText("An image can be added once the element is created.");
  await expect(control(page, "write-image")).toHaveCount(0);
  await button(page, "Discard").click();
  await expect(field(page, "Title")).toHaveText("");
  await expect(field(page, "Title")).toBeFocused();
  await expect(create(page)).toBeDisabled();
  await button(page, "Undo").click();
  await expect(field(page, "Title")).toHaveText("Thrown away");
  await expect(field(page, "Text")).toHaveText("With a text.");
});

test("an old address of the form leads to the page of the element, to write on", async ({
  page,
  open,
  ui,
}) => {
  const { type } = await worldOf(ui.run);
  const { element } = await ui.run("element.create", { type: type.key, title: "Kept as a bookmark" });
  const ref = element.identifier ?? element.shortId;
  await open("/l/all");
  await page.reload();
  await drawn(page, "/l/all");
  await page.evaluate(
    (hash) => {
      location.hash = hash;
    },
    `/edit/${ref}?from=${encodeURIComponent("/l/all")}`,
  );
  await expect(page).toHaveURL(new RegExp(`#/e/${ref}\\?from=%2Fl%2Fall$`));
  await expect(field(page, "Text")).toBeFocused();
  await expect(field(page, "Title")).toHaveText("Kept as a bookmark");
  await page.goBack();
  await drawn(page, "/l/all");
  // With the page of the element as the way back, that one shows, with its own.
  const own = `/e/${ref}?from=${encodeURIComponent("/l/all")}`;
  await page.evaluate(
    (hash) => {
      location.hash = hash;
    },
    `/edit/${ref}?from=${encodeURIComponent(own)}`,
  );
  await expect(page).toHaveURL(new RegExp(`#/e/${ref}\\?from=%2Fl%2Fall$`));
  await expect(field(page, "Text")).toBeFocused();
  // An element that is not there says so.
  await page.evaluate(() => {
    location.hash = "/edit/NOT-THERE";
  });
  await expect(page).toHaveURL(/#\/e\/NOT-THERE$/);
  await expect(page.locator("#main")).toContainText("NOT-THERE");
});

test("criteria without a key get theirs on the page, once nothing is changed", async ({ page, open, ui }) => {
  const { type, criteria = "" } = await worldOf(ui.run);
  test.skip(criteria === "", "The requirement type has no acceptance criteria");
  const made = await ui.run("element.create", {
    type: type.key,
    title: "Criteria without keys",
    properties: { [criteria]: [{ text: "One" }] },
  });
  // A criterion written by hand, without its key.
  const file = path.join(ui.root, made.files[0] ?? "");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/- key: [a-z0-9]+\n\s+text: One/, "- One"));
  await open(`/e/${made.element.shortId}`);
  await page.reload();
  await button(page, "Edit").click();
  const note = page.locator(".wr-keys");
  await expect(note).toContainText("1 criterion has no key yet.");
  await field(page, "Text").click();
  await page.keyboard.type("Changed.");
  await expect(note).toContainText("Save or discard first.");
  await expect(button(page, "Give keys")).toBeHidden();
  await button(page, "Discard").click();
  await button(page, "Give keys").click();
  await expect(note).toHaveCount(0);
  await expect(page.locator(".crit .me").first()).toBeFocused();
  const after = await ui.run("element.get", { ref: made.element.id });
  expect((after.element.properties[criteria] as { key?: string }[])[0]?.key).toMatch(/^[a-z][a-z0-9]{3,15}$/);
});

test("the button adds an image where the cursor was", async ({ page, open, ui }) => {
  const { type } = await worldOf(ui.run);
  const { element } = await ui.run("element.create", {
    type: type.key,
    title: "Gets a picture",
    text: "Before.\n",
  });
  await open(`/e/${element.shortId}`);
  await page.reload();
  await button(page, "Edit").click();
  await field(page, "Text").click();
  await page.keyboard.press("ControlOrMeta+End");
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Add image").click();
  await (
    await chooser
  ).setFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(bar(page)).toContainText("The image is copied into the workspace:");
  await expect(field(page, "Text")).toBeFocused();
  await button(page, "Save").click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
  await expect(page.locator("#card .prose img")).toHaveAttribute("src", /^blob:/);
  expect((await ui.run("element.get", { ref: element.id })).element.text).toMatch(
    /^Before\.[\s\S]*dot\.png\)/,
  );
});

test("the empty page has no accessibility violation, and fits a small window by keyboard", async ({
  page,
  open,
  ui,
}) => {
  const { type } = await worldOf(ui.run);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await begin(page, open, `/new?type=${type.key}`);
    await expect(bar(page)).toContainText("Still missing");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await button(page, "Cancel").click();
  }
  await page.setViewportSize({ width: 360, height: 500 });
  await begin(page, open, `/new?type=${type.key}`);
  await expect(bar(page)).toContainText("Still missing");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  // No focused control lies under the bar.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const under = await page.evaluate(() => {
      const at = document.activeElement;
      const foot = document.querySelector(".wr-bar");
      return at === null || foot === null || foot.contains(at) || at === document.body
        ? 0
        : at.getBoundingClientRect().top + 16 - foot.getBoundingClientRect().top;
    });
    expect(
      under,
      await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200)),
    ).toBeLessThanOrEqual(0);
  }
});
