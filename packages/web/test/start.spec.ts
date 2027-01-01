// The way from an empty workspace to its first requirement, and from a need to the requirements for it.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { createCard, drawn, expect, open as openAt, test } from "./fixtures.js";
import { runOn, startUi } from "./start-ui.js";

const title = (page: Page) => page.getByRole("textbox", { name: "Title", exact: true });
const create = (page: Page) => page.locator('[data-ctl="write-save"]');
const steps = (page: Page) => page.locator(".first-steps:visible > li");

/** A new workspace; `change` changes its metamodel. */
async function emptyWorkspace(change: (metamodel: string) => string = (text) => text) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-web-")));
  await runOn(dir)("workspace.init", { path: dir, name: "Empty", skill: false });
  const folder = path.join(dir, "metamodel");
  for (const name of await fs.readdir(folder)) {
    const file = path.join(folder, name);
    await fs.writeFile(file, change(await fs.readFile(file, "utf8")));
  }
  const server = await startUi(dir);
  return {
    dir,
    server,
    run: runOn(dir),
    done: async (): Promise<void> => {
      await server.close();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

test("an empty workspace leads to its first need, and from there to a requirement that derives from it", async ({
  page,
}) => {
  const { server, run, done } = await emptyWorkspace();
  try {
    await openAt(page, server.url, "/q/overview");
    await expect(steps(page).locator("strong")).toHaveText([
      "The first need",
      "A system requirement for it",
      "A test that shows it",
    ]);
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
    await page.getByRole("link", { name: "Create need" }).click();
    await expect(title(page)).toBeFocused();
    await page.keyboard.type("Rent a bike");
    await create(page).click();
    await expect(page.locator(".ehead h1")).toHaveText("Rent a bike");

    // The overview has the next step, for the need that is there.
    await page.getByRole("link", { name: "Back to Overview" }).click();
    await drawn(page, "/q/overview");
    await expect(steps(page).first()).toContainText("(done)");
    await steps(page).getByRole("link", { name: "Create system requirement" }).click();
    await expect(title(page)).toBeFocused();
    // Nothing is written yet, so the page can be left without a question.
    await expect(page.locator('[data-ctl="write-done"]')).toBeVisible();
    await expect(create(page)).toBeDisabled();
    await page.locator('[data-ctl="write-done"]').click();
    await drawn(page, "/q/overview");

    // The page of the need has the same way.
    await page
      .getByRole("link", { name: /Rent a bike/ })
      .first()
      .click();
    await expect(page.locator("#card")).toContainText("No text yet.");
    await page.getByRole("link", { name: "Add system requirement" }).click();
    await expect(title(page)).toBeFocused();
    await expect(page.locator(".col-left [data-link]")).toContainText("Rent a bike");
    await page.keyboard.type("Rent by phone");
    await create(page).click();
    await expect(page.locator(".ehead h1")).toHaveText("Rent by phone");
    await expect(page.locator(".probs")).toContainText(
      "Not filled in yet: Requirement type and Acceptance criteria. Add them with Edit.",
    );
    const { partial = [] } = await run("element.list", { fields: ["title", "type", "relations"] });
    const need = partial.find((e) => e.title === "Rent a bike");
    expect(partial.find((e) => e.title === "Rent by phone")?.relations).toMatchObject([
      { kind: "derives-from", id: need?.id },
    ]);
    // With a requirement the overview is what it is for every workspace.
    await openAt(page, server.url, "/q/overview");
    await expect(page.locator(".headline")).toContainText("are verified");
    await expect(steps(page)).toHaveCount(0);
  } finally {
    await done();
  }
});

test("a new element is a need while there is neither a need nor a requirement, and another type leaves the cursor in the title", async ({
  page,
}) => {
  const { server, run, done } = await emptyWorkspace();
  try {
    await openAt(page, server.url, "/new");
    const type = page.locator('[data-ctl="new-type"]');
    await expect(type).toHaveText("Need");
    await type.click();
    await page.getByRole("button", { name: "System requirement", exact: true }).click();
    await expect(type).toHaveText("System requirement");
    await expect(title(page)).toBeFocused();

    // What each kind of relation is for stands with its name.
    const { relations } = await run("metamodel.get", {});
    const about = relations.find((r) => r.key === "derives-from")?.description ?? "";
    await page.locator('[data-ctl="add-relation"]').click();
    const line = page
      .locator(".pop:not([hidden])")
      .getByRole("button", { name: "Derives from", exact: true });
    const said = (await line.locator(".opt-about").textContent()) ?? "";
    expect(said).not.toBe("");
    expect(about.startsWith(said)).toBe(true);

    await run("element.create", { type: "system-requirement", title: "One" });
    await openAt(page, server.url, "/new");
    await expect(type).toHaveText("System requirement");
  } finally {
    await done();
  }
});

test("the way back to a page of the workspace has its name", async ({ page, open }) => {
  await open(`/new?from=${encodeURIComponent("/w/open")}`);
  await expect(page.locator('[data-ctl="write-back"]')).toHaveText("Back to Workspaces");
});

test("a narrow window shows the first steps until there is a requirement", async ({ page }) => {
  const { server, run, done } = await emptyWorkspace();
  try {
    await page.setViewportSize({ width: 1100, height: 800 });
    await run("element.create", { type: "need", title: "Rent a bike" });
    await openAt(page, server.url, "/q/overview");
    await expect(steps(page)).toHaveCount(3);
    await expect(steps(page).getByRole("link", { name: "Create system requirement" })).toBeVisible();
    await expect(page.getByText("are verified")).toHaveCount(0);
  } finally {
    await done();
  }
});

test("the first steps end with the first need where no type is a requirement", async ({ page }) => {
  const { server, run, done } = await emptyWorkspace((text) =>
    text.replaceAll(/^ *meaning: requirement\r?\n/gm, ""),
  );
  try {
    await openAt(page, server.url, "/q/overview");
    await expect(steps(page)).toHaveCount(1);
    await run("element.create", { type: "need", title: "Rent a bike" });
    await expect(page.locator(".headline")).toBeVisible();
    await expect(steps(page)).toHaveCount(0);
  } finally {
    await done();
  }
});

test("the first steps create a requirement by itself where none derives from a need", async ({ page }) => {
  const { server, run, done } = await emptyWorkspace((text) =>
    text.replaceAll(/^ *meaning: derivation\r?\n/gm, ""),
  );
  try {
    await run("element.create", { type: "need", title: "Rent a bike" });
    await openAt(page, server.url, "/q/overview");
    await steps(page).getByRole("link", { name: "Create system requirement" }).click();
    await expect(page.locator('[data-ctl="new-type"]')).toHaveText("System requirement");
    await expect(title(page)).toBeFocused();
  } finally {
    await done();
  }
});

test("a relation the page came with is nothing to lose when the type changes", async ({ page }) => {
  const { server, run, done } = await emptyWorkspace();
  try {
    const { element } = await run("element.create", { type: "need", title: "Rent a bike" });
    await openAt(page, server.url, `/e/${element.shortId}`);
    await page.getByRole("link", { name: "Add system requirement" }).click();
    const type = page.locator('[data-ctl="new-type"]');
    const choose = async (name: string): Promise<void> => {
      await type.click();
      await page.getByRole("button", { name, exact: true }).click();
      await expect(type).toHaveText(name);
    };
    await choose("Need");
    await expect(page.locator(".wr-bar")).not.toContainText("Not part of this type");
    // It is back with the type that has it.
    await choose("System requirement");
    await expect(page.locator(".col-left [data-link]")).toContainText("Rent a bike");
    await choose("Need");
    await page.locator('[data-ctl="write-done"]').click();
    await expect(page.locator(".ehead h1")).toHaveText("Rent a bike");
  } finally {
    await done();
  }
});

test("an obsolete need is not the first one, and a workspace whose files are faulty says so", async ({
  page,
}) => {
  const { dir, server, run, done } = await emptyWorkspace();
  try {
    const { element } = await run("element.create", { type: "need", title: "Rent a bike" });
    await run("element.setStatus", { refs: [element.id], status: "obsolete" });
    await openAt(page, server.url, "/q/overview");
    await expect(steps(page).getByRole("link", { name: "Create need" })).toBeVisible();
    for (const name of await fs.readdir(path.join(dir, "need"))) {
      const file = path.join(dir, "need", name);
      await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("---\n", "---\n<<<<<<< ours\n"));
    }
    await expect(page.getByText("No element could be read.")).toBeVisible();
  } finally {
    await done();
  }
});

test("creating a workspace over elements that are there says what it wrote and leads to their overview", async ({
  page,
}) => {
  const { dir, server, run, done } = await emptyWorkspace();
  try {
    await run("element.create", { type: "need", title: "Rent a bike" });
    await run("element.create", { type: "system-requirement", title: "Rent by phone" });
    const file = path.join(dir, "reqseq-workspace.yaml");
    await fs.rm(file);
    await page.goto(server.url);
    await drawn(page, "/w/open");
    await createCard(page);
    await page.getByLabel("Folder", { exact: true }).fill(dir);
    await page.getByLabel("Name", { exact: true }).fill("Bikes");
    await page.getByRole("button", { name: "Create and open" }).click();
    const created = page.getByRole("region", { name: "Workspace created" });
    await expect(created).toBeVisible();
    await created.getByRole("button", { name: "Show the overview" }).click();
    await expect(page.locator(".headline")).toContainText("are verified");
    await expect(created).toHaveCount(0);
  } finally {
    await done();
  }
});

test("what derives from an element, or is created from the list of a package, starts in that package", async ({
  page,
}) => {
  // A variant belongs to no package here.
  const { server, run, done } = await emptyWorkspace((metamodel) =>
    metamodel.replace(/(key: variant\r?\n[\s\S]*?properties: \[title), packages/, "$1"),
  );
  try {
    const make = async (type: string, name: string, properties = {}): Promise<string> =>
      (await run("element.create", { type, title: name, properties })).element.id;
    const renting = await make("package", "Renting");
    const need = await make("need", "Rent a bike", { packages: [renting] });
    const packageOf = async (name: string): Promise<readonly string[]> =>
      (await run("element.list", { fields: ["title", "relations"] })).partial
        ?.find((e) => e.title === name)
        ?.relations?.flatMap((r) => (r.kind === "packages" ? [r.id] : [])) ?? [];

    await openAt(page, server.url, `/e/${need}`);
    // Nothing comes before a need, so its page says only what follows from it.
    await expect(page.locator(".trace")).toContainText("Nothing yet.");
    await expect(page.locator(".trace")).not.toContainText("Traces to");
    await page.getByRole("link", { name: "Add system requirement" }).click();
    await expect(title(page)).toBeFocused();
    await expect(page.locator(".card")).toContainText("Renting");
    // What the page starts with is nothing a person wrote: it closes without a question.
    await page.locator('[data-ctl="write-done"]').click();
    await expect(page.locator(".ehead h1")).toHaveText("Rent a bike");
    await page.getByRole("link", { name: "Add system requirement" }).click();
    await expect(title(page)).toBeFocused();
    await page.keyboard.type("Rent by phone");
    await create(page).click();
    await expect(page.locator(".ehead h1")).toHaveText("Rent by phone");
    expect(await packageOf("Rent by phone")).toEqual([renting]);

    await openAt(page, server.url, `/l/package/${renting}`);
    await page.locator(".lv").getByRole("link", { name: "New element" }).click();
    await expect(title(page)).toBeFocused();
    await page.keyboard.type("Rent by card");
    await create(page).click();
    await expect(page.locator(".ehead h1")).toHaveText("Rent by card");
    expect(await packageOf("Rent by card")).toEqual([renting]);

    // A type without packages keeps them for the type chosen after it.
    await openAt(page, server.url, `/new?type=variant&package=${renting}`);
    await expect(title(page)).toBeFocused();
    await expect(page.locator(".card")).not.toContainText("Renting");
    await page.locator('[data-ctl="new-type"]').click();
    await page.getByRole("button", { name: "Need", exact: true }).click();
    await expect(page.locator(".card")).toContainText("Renting");

    // The finder tells the list of the package from the package, and counts what it found.
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Find a list, a page or an element" }).fill("Renting");
    await expect(page.locator(".finder [role=status], .finder .fhint")).toHaveText("1 element found.");
    await expect(page.locator("#finder-list [role=option] .fk")).toHaveText([
      "Elements in it",
      "Package",
      "Search",
    ]);
    await page.keyboard.press("Escape");

    // Drafts of several types stand together on the overview, so each says which it is.
    await openAt(page, server.url, "/q/overview");
    const draft = (name: string) =>
      page.locator('[data-walk] .it, [role="list"] .it').filter({ hasText: name }).last();
    await expect(draft("Rent by phone")).toContainText("System requirement");
    await expect(draft("Rent a bike")).toContainText("Need");

    // A package that is retired takes nothing new.
    await run("element.setStatus", { refs: [renting], status: "obsolete" });
    await openAt(page, server.url, `/l/package/${renting}`);
    await expect(page.locator(".lv")).toContainText("Rent by card");
    await expect(page.locator(".lv").getByRole("link", { name: "New element" })).toHaveCount(0);
  } finally {
    await done();
  }
});
