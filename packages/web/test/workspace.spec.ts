// The workspace area: open and create workspaces, the problems of the workspace, exports into its repositories,
// the ReqIF import and the settings. What each page shows is what core answers on the same folder.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { CommandRunner } from "@reqseq/api";
import type { InvokeContext, MetamodelGetOutput } from "@reqseq/core";
import { getCommandRuntime, rememberWorkspace } from "@reqseq/core";
import { createCard, drawn, expect, folderField, open as openUrl, test } from "./fixtures.js";
import { createWorkspace, runOn, runner, startUi, withOsCache } from "./start-ui.js";

const SETTINGS = ["workspace", "agents", "metamodel", "appearance", "about"].map((a) => `/w/settings/${a}`);
const AREA = ["/w/open", "/w/problems", "/w/export", "/w/import", "/w/settings", ...SETTINGS];

/** A folder of its own for a test, removed by `done`. */
async function scratch(): Promise<{ readonly dir: string; readonly done: () => Promise<void> }> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-web-")));
  return { dir, done: () => fs.rm(dir, { recursive: true, force: true }) };
}

const workspaceName = (page: Page) => page.getByRole("navigation", { name: "Workspace" }).locator(".wsn");

test("without a workspace only the page to open one is shown, and opening one shows its overview", async ({
  page,
}) => {
  const workspace = await createWorkspace("no-identifier");
  const server = await startUi();
  try {
    await page.goto(server.url);
    await drawn(page, "/w/open");
    await expect(
      page.getByRole("heading", { level: 1, name: /^(Welcome to ReqSeq|Workspaces)$/ }),
    ).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Workspace" })).toHaveCount(0);
    // Any other page leads back to it.
    await page.evaluate(() => {
      location.hash = "/q/drafts";
    });
    await expect(page).toHaveURL(/#\/w\/open$/);
    await drawn(page, "/w/open");

    await (await folderField(page)).fill(workspace.root);
    await page
      .getByRole("region", { name: "Open a workspace" })
      .getByRole("button", { name: "Open", exact: true })
      .click();
    await drawn(page, "/q/overview");
    const status = await runOn(workspace.root)("workspace.status");
    await expect(workspaceName(page)).toHaveText(status.name);
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("[SR-256/AK-mh43] [SR-256/AK-t34c] recent workspaces are removed one by one or all not found, without the open one", async ({
  page,
}) => {
  const workspace = await createWorkspace("no-identifier");
  const folder = await scratch();
  try {
    await withOsCache(async () => {
      // The product's runtime, its calls of workspace.forget recorded.
      const runtime = getCommandRuntime();
      const forgets: unknown[] = [];
      const recording: CommandRunner = {
        contracts: runtime.contracts,
        invoke: (name: string, input: unknown, ctx: InvokeContext) => {
          if (name === "workspace.forget") {
            forgets.push(input);
          }
          return runtime.invoke(name, input, ctx);
        },
      };
      const other = path.join(folder.dir, "other");
      await fs.mkdir(other);
      await fs.writeFile(path.join(other, "reqseq-workspace.yaml"), "reqseq-workspace: 1\nname: Other\n");
      const moved = path.join(folder.dir, "moved");
      const deleted = path.join(folder.dir, "deleted");
      for (const [hour, root] of [deleted, moved, other].entries()) {
        await rememberWorkspace(root, { now: new Date(Date.UTC(2026, 10, 1, hour)) });
      }
      // The server marks the workspace it opens first.
      const server = await startUi(workspace.root, recording);
      try {
        await page.goto(server.url);
        await page.evaluate(() => {
          location.hash = "/w/open";
        });
        await drawn(page, "/w/open");
        const card = page.getByRole("region", { name: "Recently opened" });
        const rows = card.getByRole("listitem");
        const status = page.getByRole("status");
        await expect(rows).toHaveCount(4);
        // With its buttons the card meets WCAG 2.1 AA and fits a phone.
        const axe = await new AxeBuilder({ page })
          .include(".wcard")
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect(axe.violations.map((v) => v.id)).toEqual([]);
        await page.setViewportSize({ width: 390, height: 800 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        await page.setViewportSize({ width: 1440, height: 900 });
        // The open workspace stands first and says so, with nothing to press; the others open by a click.
        await expect(rows.first()).toContainText(workspace.root);
        await expect(rows.first()).toContainText("Open now");
        await expect(rows.first().getByRole("button")).toHaveCount(0);
        await expect(card.getByRole("button", { name: `Other ${other}` })).toBeVisible();
        await expect(rows.filter({ hasText: moved })).toContainText("Not found at this place");
        await expect(
          card.getByRole("button", { name: `Remove ${workspace.root} from the list` }),
        ).toHaveCount(0);
        await expect(card.getByRole("button", { name: /^Remove .* from the list$/ })).toHaveCount(3);

        // A folder that is there again when the button is pressed stays in the list, and the page says so.
        for (const back of [moved, deleted]) {
          await fs.mkdir(back);
          await fs.writeFile(path.join(back, "reqseq-workspace.yaml"), "reqseq-workspace: 1\nname: Back\n");
        }
        await card.getByRole("button", { name: "Remove not found (2)" }).click();
        await expect(status).toHaveText("Nothing to remove: every workspace in the list was found.");
        for (const gone of [moved, deleted]) {
          await fs.rm(gone, { recursive: true });
        }
        await page.reload();
        await drawn(page, "/w/open");

        await card.getByRole("button", { name: `Remove ${other} from the list` }).click();
        await expect(status).toHaveText("Removed Other from the list. The folder stays as it is.");
        await expect(rows).toHaveCount(3);
        await expect(card.getByText(other)).toHaveCount(0);

        await card.getByRole("button", { name: "Remove not found (2)" }).click();
        await expect(status).toHaveText("Removed moved, deleted from the list.");
        await expect(rows).toHaveCount(1);
        await expect(card.getByRole("button", { name: /Remove not found/ })).toHaveCount(0);
        // The bulk action asks for those the command finds missing, not for the paths the page showed.
        expect(forgets).toEqual([{ missing: true }, { roots: [other] }, { missing: true }]);
      } finally {
        await server.close();
      }

      // Without an open workspace, every entry can be removed; an empty list is not shown.
      const none = await startUi(undefined, recording);
      try {
        await page.goto(none.url);
        await drawn(page, "/w/open");
        const card = page.getByRole("region", { name: "Recently opened" });
        await card.getByRole("button", { name: `Remove ${workspace.root} from the list` }).click();
        await expect(page.getByRole("status")).toContainText("from the list. The folder stays as it is.");
        await expect(card).toBeHidden();
        await expect(page.getByRole("heading", { level: 1, name: "Welcome to ReqSeq" })).toBeVisible();
      } finally {
        await none.close();
      }
    });
  } finally {
    await folder.done();
    await workspace.cleanup();
  }
});

test("one click on a recent workspace, named by its name, opens it", async ({ page }) => {
  const [first, second] = [await createWorkspace("no-identifier"), await createWorkspace("orbit")];
  try {
    await withOsCache(async () => {
      await rememberWorkspace(second.root);
      const server = await startUi(first.root);
      try {
        await openUrl(page, server.url, "/w/open");
        const { name } = await runOn(second.root)("workspace.status");
        const row = page.getByRole("region", { name: "Recently opened" }).getByRole("button", { name });
        await row.filter({ hasNotText: "Remove" }).click();
        await drawn(page, "/q/overview");
        await expect(workspaceName(page)).toHaveText(name);
      } finally {
        await server.close();
      }
    });
  } finally {
    await first.cleanup();
    await second.cleanup();
  }
});

test("the menu of the rail switches to a recent workspace, and asks first where text is not saved", async ({
  page,
}) => {
  const [first, second] = [await createWorkspace("no-identifier"), await createWorkspace("orbit")];
  const gone = await scratch();
  try {
    await withOsCache(async () => {
      await rememberWorkspace(first.root);
      await rememberWorkspace(gone.dir);
      await rememberWorkspace(second.root);
      const server = await startUi(first.root);
      try {
        await openUrl(page, server.url, "/new");
        const { name: here } = await runOn(first.root)("workspace.status");
        const { name: there } = await runOn(second.root)("workspace.status");
        const title = page.getByRole("textbox", { name: "Title" });
        await title.fill("Not saved yet");

        // Only the other workspace that is still there is offered.
        const opener = page.locator('[data-ctl="workspace-menu"]');
        const others = page.getByRole("group", { name: "Switch to" }).getByRole("button");
        await opener.click();
        await expect(others).toHaveText([there]);
        await others.click();
        await page.getByRole("button", { name: "Keep editing" }).click();
        await expect(title).toHaveText("Not saved yet");
        await expect(workspaceName(page)).toHaveText(here);
        await expect(opener).toBeFocused();

        // One that does not open leaves the page with its text, and the menu says why, also after it was closed.
        const file = path.join(second.root, "reqseq-workspace.yaml");
        const right = await fs.readFile(file, "utf8");
        await opener.click();
        await expect(others).toHaveText([there]);
        await fs.writeFile(file, "name: [");
        for (const isClosed of [false, true]) {
          await others.click();
          const route = "**/ui/workspace";
          if (isClosed) {
            await page.route(route, async (request) => {
              await page.keyboard.press("Escape");
              await request.continue();
            });
          }
          await page.getByRole("button", { name: "Leave without saving" }).click();
          await expect(page.locator(".rail-foot .wm-out")).toContainText("reqseq-workspace.yaml");
          await expect(title).toHaveText("Not saved yet");
          await page.unroute(route);
        }
        await fs.writeFile(file, right);
        await opener.click();
        await expect(others).toBeHidden();

        await opener.click();
        await others.click();
        await page.getByRole("button", { name: "Leave without saving" }).click();
        await drawn(page, "/q/overview");
        await expect(workspaceName(page)).toHaveText(there);
        await expect(others).toBeHidden();
        // And back, without a question.
        await opener.click();
        await expect(others).toHaveText([here]);
        await others.click();
        await expect(workspaceName(page)).toHaveText(here);
      } finally {
        await server.close();
      }
    });
  } finally {
    await gone.done();
    await first.cleanup();
    await second.cleanup();
  }
});

test("a switch that fails says why, also where the menu was drawn again or its entry is gone", async ({
  page,
}) => {
  const first = await createWorkspace("no-identifier");
  const second = await createWorkspace("orbit");
  try {
    await withOsCache(async () => {
      await rememberWorkspace(first.root);
      await rememberWorkspace(second.root);
      const server = await startUi(first.root);
      const run = runOn(first.root);
      const file = path.join(second.root, "reqseq-workspace.yaml");
      const route = "**/ui/workspace";
      const reason = page.locator(".rail-foot .wm-out");
      const other = page.getByRole("group", { name: "Switch to" }).getByRole("button");
      try {
        const { partial = [] } = await run("element.list", { fields: ["title"], limit: 1 });
        const id = partial[0]?.id ?? "";
        await openUrl(page, server.url, `/e/${id}`);
        for (const isClosed of [false, true]) {
          await page.locator('[data-ctl="workspace-menu"]').click();
          await expect(other).toHaveCount(1);
          const before = await reason.elementHandle();
          await fs.rename(file, `${file}.away`);
          await page.route(route, async (request) => {
            if (isClosed) {
              await page.keyboard.press("Escape");
            } else {
              const { fileSha256 } = await run("element.get", { ref: id });
              await run("element.update", {
                ref: id,
                text: "Changed meanwhile.",
                expectedFileSha256: fileSha256,
              });
              await expect.poll(() => before.evaluate((box) => box.isConnected)).toBe(false);
            }
            await request.continue();
          });
          await other.click();
          await expect(reason).toContainText("reqseq-workspace.yaml");
          await page.unroute(route);
          await fs.rename(`${file}.away`, file);
          await page.keyboard.press("Escape");
          await expect(reason).toBeHidden();
        }
      } finally {
        await server.close();
      }
    });
  } finally {
    await first.cleanup();
    await second.cleanup();
  }
});

test("the open workspace stands once in the list, also when it was marked by another path", async ({
  page,
}) => {
  const workspace = await createWorkspace("no-identifier");
  const folder = await scratch();
  try {
    await withOsCache(async () => {
      const link = path.join(folder.dir, "link");
      await fs.symlink(workspace.root, link, "dir");
      const server = await startUi(workspace.root, getCommandRuntime());
      try {
        await openUrl(page, server.url);
        await rememberWorkspace(link);
        // The menu of the rail does not offer it as another one.
        await page.locator('[data-ctl="workspace-menu"]').click();
        await expect(page.locator(".wm-path")).toHaveText(workspace.root);
        await expect(page.getByRole("group", { name: "Switch to" })).toHaveCount(0);
        await openUrl(page, server.url, "/w/open");
        const list = page.getByRole("region", { name: "Recently opened" });
        await expect(list.getByRole("listitem")).toHaveCount(1);
        await expect(list.getByRole("listitem")).toContainText("Open now");
      } finally {
        await server.close();
      }
    });
  } finally {
    await folder.done();
    await workspace.cleanup();
  }
});

test("the first start offers two ways, each shows its step, and both stay", async ({ page }) => {
  await withOsCache(async () => {
    const server = await startUi();
    try {
      await page.goto(server.url);
      await drawn(page, "/w/open");
      const opening = page.getByRole("button", { name: /^Open a workspace/ });
      const creating = page.getByRole("button", { name: /^Create a workspace/ });
      const openStep = page.getByRole("region", { name: "Open a workspace" });
      const createStep = page.getByRole("region", { name: "Create a workspace" });
      await expect(opening).toBeVisible();
      await expect(creating).toBeVisible();
      for (const part of [openStep, createStep, page.getByRole("region", { name: "Recently opened" })]) {
        await expect(part).toBeHidden();
      }
      for (const [pressed, shown, other] of [
        [opening, openStep, createStep],
        [creating, createStep, openStep],
        [creating, createStep, openStep],
      ] as const) {
        await pressed.click();
        await expect(shown).toBeVisible();
        await expect(other).toBeHidden();
        await expect(opening).toBeVisible();
        await expect(creating).toBeVisible();
        await expect(pressed).toHaveAttribute("aria-expanded", "true");
        await expect(shown.getByRole("combobox").first()).toBeFocused();
      }
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(axe.violations.map((v) => v.id)).toEqual([]);
      await page.setViewportSize({ width: 390, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally {
      await server.close();
    }
  });
});

test("a folder that is not the one meant leads on: a workspace below, none yet, or one already", async ({
  page,
}) => {
  const folder = await scratch();
  try {
    const project = path.join(folder.dir, "brakes");
    await fs.mkdir(path.join(project, "spec"), { recursive: true });
    await runOn(folder.dir)("workspace.init", {
      path: path.join(project, "spec"),
      name: "Brakes",
      skill: false,
    });
    const empty = path.join(folder.dir, "weather-station");
    await fs.mkdir(empty);
    const server = await startUi();
    try {
      await page.goto(server.url);
      await drawn(page, "/w/open");
      const step = page.getByRole("region", { name: "Open a workspace" });
      const open = step.getByRole("button", { name: "Open", exact: true });
      // None yet: the step to create one takes the folder and proposes its name.
      await (await folderField(page)).fill(empty);
      await open.click();
      await expect(step.getByRole("status")).toContainText("There is no workspace in weather-station yet.");
      await step.getByRole("button", { name: "Create one there" }).click();
      const creating = await createCard(page);
      await expect(creating.getByLabel("Folder", { exact: true })).toHaveValue(empty);
      await expect(creating.getByLabel("Name", { exact: true })).toHaveValue("Weather station");
      await expect(creating.getByLabel("Name", { exact: true })).toBeFocused();
      // Typing replaces the proposed name, also after a click into the field; a second click sets the cursor.
      const name = creating.getByLabel("Name", { exact: true });
      await creating.getByLabel("Folder", { exact: true }).focus();
      await name.click();
      await page.keyboard.type("Harbour");
      await expect(name).toHaveValue("Harbour");
      await name.fill("Weather station");
      await creating.getByLabel("Folder", { exact: true }).focus();
      await name.click();
      await name.click({ position: { x: 300, y: 10 } });
      await page.keyboard.type(" 2");
      await expect(name).toHaveValue("Weather station 2");
      // One already.
      await creating.getByLabel("Folder", { exact: true }).fill(path.join(project, "spec"));
      await creating.getByRole("button", { name: "Create and open" }).click();
      await expect(creating.getByRole("status")).toContainText("spec already has a workspace.");
      await expect(creating.getByRole("button", { name: "Open it" })).toBeVisible();
      // The project folder, with the workspace one level below.
      await (await folderField(page)).fill(project);
      await open.click();
      await expect(step.getByRole("status")).toContainText("The workspace of brakes is in its folder spec.");
      await step.getByRole("button", { name: "Open spec" }).click();
      await drawn(page, "/q/overview");
      await expect(workspaceName(page)).toHaveText("Brakes");
    } finally {
      await server.close();
    }
  } finally {
    await folder.done();
  }
});

test("a step being filled in stays when another tab opens a workspace", async ({ page, context }) => {
  const workspace = await createWorkspace("no-identifier");
  const server = await startUi();
  try {
    await page.goto(server.url);
    await drawn(page, "/w/open");
    const creating = await createCard(page);
    await creating.getByLabel("Folder", { exact: true }).fill("/work/brake-pads");
    const other = await context.newPage();
    await other.goto(server.url);
    await drawn(other, "/w/open");
    await (await folderField(other)).fill(workspace.root);
    await other
      .getByRole("region", { name: "Open a workspace" })
      .getByRole("button", { name: "Open", exact: true })
      .click();
    await drawn(other, "/q/overview");
    await expect(workspaceName(page)).toBeVisible();
    await expect(creating.getByLabel("Folder", { exact: true })).toHaveValue("/work/brake-pads");
    await expect(creating.getByLabel("Name", { exact: true })).toHaveValue("Brake pads");
    await expect(creating).toBeVisible();
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});

test("in the desktop shell the way to open a workspace starts with the folder dialog", async ({ page }) => {
  const workspace = await createWorkspace("no-identifier");
  const folder = await scratch();
  const server = await startUi();
  try {
    // The desktop shell as the page sees it: each dialog gives the next answer.
    await page.addInitScript(
      (answers) => {
        Object.assign(window, {
          isTauri: true,
          __TAURI_INTERNALS__: {
            invoke: (command: string) => {
              if (command !== "pick_folder") {
                return Promise.reject(new Error(command));
              }
              const next = answers.shift();
              return next === undefined ? Promise.reject(new Error("no dialog")) : Promise.resolve(next);
            },
          },
        });
      },
      [null, folder.dir, null, workspace.root] as (string | null)[],
    );
    await page.goto(server.url);
    await drawn(page, "/w/open");
    const step = page.getByRole("region", { name: "Open a workspace" });
    // Cancelled: the step stays and shows the field for a path as the other way.
    await page.getByRole("button", { name: /^Open a workspace/ }).click();
    await expect(step.getByRole("button", { name: "Choose folder…" })).toBeFocused();
    await expect(page.getByLabel("Folder of the workspace")).toBeVisible();
    // A folder without a workspace.
    await step.getByRole("button", { name: "Choose folder…" }).click();
    await expect(step.getByRole("button", { name: "Create one there" })).toBeVisible();
    await step.getByRole("button", { name: "Choose another folder…" }).click();
    await expect(step.getByRole("button", { name: "Create one there" })).toHaveCount(0);
    // A workspace opens at once.
    await step.getByRole("button", { name: "Choose folder…" }).click();
    await drawn(page, "/q/overview");
    await expect(workspaceName(page)).toHaveText((await runOn(workspace.root)("workspace.status")).name);
    // A dialog that fails says so, and how to go on.
    await page.locator('[data-ctl="workspace-menu"]').click();
    await page.getByRole("link", { name: "Open or create workspace…" }).click();
    await drawn(page, "/w/open");
    await page.getByRole("button", { name: /^Open another workspace/ }).click();
    await expect(page.getByRole("alert")).toContainText("The folder dialog did not open.");
  } finally {
    await server.close();
    await folder.done();
    await workspace.cleanup();
  }
});

test("a folder without a workspace is refused in plain words", async ({ page }) => {
  const folder = await scratch();
  const server = await startUi();
  try {
    await page.goto(server.url);
    await drawn(page, "/w/open");
    await (await folderField(page)).fill(path.join(folder.dir, "missing", "folder"));
    await page
      .getByRole("region", { name: "Open a workspace" })
      .getByRole("button", { name: "Open", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText("There is no workspace in this folder.");
    await expect(
      page.getByRole("heading", { level: 1, name: /^(Welcome to ReqSeq|Workspaces)$/ }),
    ).toBeVisible();
    // A relative path is refused: the server and the commands would resolve it from different folders.
    await (await folderField(page)).fill("some/folder");
    await page
      .getByRole("region", { name: "Open a workspace" })
      .getByRole("button", { name: "Open", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText("This needs the full path of the folder.");
  } finally {
    await server.close();
    await folder.done();
  }
});

test("a new workspace is created in the folder named and opened", async ({ page }) => {
  const folder = await scratch();
  const server = await startUi();
  try {
    await page.goto(server.url);
    await drawn(page, "/w/open");
    const root = path.join(folder.dir, "new-space");
    await createCard(page);
    // The name follows the folder, for a folder `spec` the project it is in, until the person gives one.
    const named = page.getByLabel("Name", { exact: true });
    await page.getByLabel("Folder", { exact: true }).fill("/work/brake-controller/spec");
    await expect(named).toHaveValue("Brake controller");
    await page.getByLabel("Folder", { exact: true }).fill(root);
    await expect(named).toHaveValue("New space");
    await named.fill("Brakes");
    await page.getByLabel("Folder", { exact: true }).fill(`${root}/`);
    await expect(named).toHaveValue("Brakes");
    // A folder and a name are enough; what has a default is folded.
    await expect(page.getByLabel("Metamodel folder")).toBeHidden();
    await page.getByText(/^More options/).click();
    await page.getByLabel("Write the skill files for AI agents").uncheck();
    await page.getByRole("button", { name: "Create and open" }).click();
    // Its overview says what was written and what to do first.
    await expect(workspaceName(page)).toHaveText("Brakes");
    await drawn(page, "/q/overview");
    await expect(page.getByRole("region", { name: "Workspace created" })).toBeVisible();
    expect((await runOn(root)("workspace.status")).name).toBe("Brakes");
  } finally {
    await server.close();
    await folder.done();
  }
});

test("a workspace whose metamodel repository is missing opens read only and its pages show why (#2667)", async ({
  page,
}) => {
  const folder = await scratch();
  const server = await startUi();
  try {
    // The metamodel lies in a repository of its own, `models`, that is not on this machine.
    const root = path.join(folder.dir, "own");
    await runOn(folder.dir)("workspace.init", {
      path: root,
      name: "Own",
      skill: false,
      metamodel: { repository: "models", path: "mm" },
    });
    const status = await runOn(root)("workspace.status");
    expect(status.readOnly).toBe(true);
    const invalid = status.problems?.find((p) => p.code === "metamodel.invalid");
    expect(invalid).toBeDefined();

    await page.goto(server.url);
    await drawn(page, "/w/open");
    await (await folderField(page)).fill(root);
    await page
      .getByRole("region", { name: "Open a workspace" })
      .getByRole("button", { name: "Open", exact: true })
      .click();
    await drawn(page, "/q/overview");
    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toHaveCount(0);
    await expect(workspaceName(page)).toHaveText("Own");

    // Every page of the rail is drawn.
    const hrefs = await page
      .locator(".rail a[href^='#/']")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
    expect(hrefs).toContain("#/w/problems");
    for (const href of hrefs) {
      await page.evaluate((hash) => {
        location.hash = hash;
      }, href);
      await drawn(page, href.slice(1));
      await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toHaveCount(0);
    }

    // The rail leads to the problems, which name the missing metamodel repository.
    const rail = page.getByRole("navigation", { name: "Workspace" });
    await rail.getByRole("link", { name: /^Problems/ }).click();
    await drawn(page, "/w/problems");
    await expect(page.locator('.msgs[data-severity="error"]')).toContainText(invalid?.message ?? "");

    await rail.locator('[data-ctl="workspace-menu"]').click();
    await rail.getByRole("link", { name: "Settings" }).click();
    await drawn(page, "/w/settings");
    await expect(
      page.getByText("The workspace opens read only: its metamodel is missing or faulty."),
    ).toBeVisible();
    await expect(page.getByText(invalid?.message ?? "")).toBeVisible();
    await expect(settingsMenu(page).getByRole("link", { name: /^Workspace/ })).toContainText(
      "Opens read only",
    );
    await expect(settingsMenu(page).getByRole("link", { name: /^Metamodel/ })).toContainText(
      "Missing or faulty",
    );
    await settingsMenu(page)
      .getByRole("link", { name: /^Metamodel/ })
      .click();
    await drawn(page, "/w/settings/metamodel");
    await expect(page.locator(".sarea .notice.bad")).toContainText("The metamodel is missing or faulty");
    await expect(page.getByText("The metamodel has no types.")).toHaveCount(0);
  } finally {
    await server.close();
    await folder.done();
  }
});

test("without a relation kind of the meaning derivation the queue of needs not yet covered says why (#2667)", async ({
  page,
}) => {
  const folder = await scratch();
  const root = path.join(folder.dir, "plain");
  await runOn(folder.dir)("workspace.init", { path: root, name: "Plain", skill: false });
  // A readable metamodel without the meaning derivation, and one need.
  const model = path.join(root, "metamodel", "standard-model.yaml");
  const text = await fs.readFile(model, "utf8");
  await fs.writeFile(model, text.replace(/^ *meaning: derivation\r?\n/gm, ""));
  const run = runOn(root);
  await run("element.create", { type: "need", title: "Brake softly" });
  const refused = await run("evidence.coverage").then(
    () => undefined,
    (error: unknown) => (error as Error).message,
  );
  expect(refused).toContain("derivation");
  const server = await startUi(root);
  try {
    await openUrl(page, server.url, "/q/needs-without");
    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toHaveCount(0);
    await expect(page.locator(".lscroll .empty")).toHaveText(refused ?? "");
  } finally {
    await server.close();
    await folder.done();
  }
});

test("the folder field completes the folders of the typed path", async ({ page, open }) => {
  const folder = await scratch();
  try {
    await fs.mkdir(path.join(folder.dir, "alpha"));
    await fs.mkdir(path.join(folder.dir, "beta"));
    await open("/w/open");
    const field = await folderField(page);
    // The dialog of the operating system is only in the desktop shell (SR-253); the browser keeps the field.
    await expect(page.getByRole("button", { name: /^Choose/ })).toHaveCount(0);
    await field.fill(`${folder.dir}/`);
    const options = page.locator(`#${(await field.getAttribute("list")) ?? ""} option`);
    await expect(options).toHaveCount(2);
    expect(await options.evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value))).toEqual([
      `${folder.dir}/alpha/`,
      `${folder.dir}/beta/`,
    ]);
  } finally {
    await folder.done();
  }
});

test("the problems page lists what the check of the workspace finds", async ({ page, open, ui }) => {
  const check = await ui.run("workspace.check", { severity: "info" });
  await open("/w/problems");
  await expect(page.getByRole("status").first()).toHaveText(check.answer);
  for (const severity of ["error", "warning", "info"] as const) {
    const count = check.problems.filter((p) => p.severity === severity).length;
    // A hint its title says it all of is a line that opens, with each of its messages in it.
    const lines = page.locator(`.msgs[data-severity="${severity}"] > li`);
    const messages = lines.filter({ hasNot: page.locator("details") }).or(lines.locator("details > p"));
    await expect(messages).toHaveCount(Math.min(count, 500));
  }
  const broken = check.problems.filter((p) => p.severity !== "info").length;
  await expect(page.locator('[data-num="q:w-problems"]')).toHaveText(String(broken));
});

test("each export writes into the folder named and shows the path written", async ({ page, open, ui }) => {
  // Each export creates the missing folder exports/ itself.
  await expect(fs.stat(path.join(ui.root, "exports"))).rejects.toThrow();
  try {
    await open("/w/export");
    const html = page.getByRole("region", { name: "HTML pages" });
    await html.getByRole("button", { name: "Export HTML" }).click();
    await expect(html.getByRole("status")).toContainText("Written to exports/html");
    await expect(fs.stat(path.join(ui.root, "exports", "html", "index.html"))).resolves.toBeTruthy();

    const reqif = page.getByRole("region", { name: "ReqIF" });
    const file = await reqif.getByLabel("File").inputValue();
    expect(file).toMatch(/^exports\/[a-z0-9-]+\.reqif$/);
    await reqif.getByRole("button", { name: "Export ReqIF" }).click();
    await expect(reqif.getByRole("status")).toContainText(`Written to ${file}`);
    await expect(fs.stat(path.join(ui.root, file))).resolves.toBeTruthy();

    const json = page.getByRole("region", { name: "JSON" });
    await json.getByRole("button", { name: "Export JSON" }).click();
    await expect(json.getByRole("status")).toContainText("Written to exports/json/");
    expect((await fs.readdir(path.join(ui.root, "exports", "json"))).length).toBe(1);
  } finally {
    await fs.rm(path.join(ui.root, "exports"), { recursive: true, force: true });
  }
});

test("an export says that it runs until ReqSeq answers", async ({ page, open }) => {
  await open("/w/export");
  const release: (() => void)[] = [];
  await page.route("**/api/html.export", async (route) => {
    await new Promise<void>((resolve) => release.push(resolve));
    await route.fulfill({ status: 500, json: { code: "internal", message: "Stopped by the test" } });
  });
  const html = page.getByRole("region", { name: "HTML pages" });
  await html.getByRole("button", { name: "Export HTML" }).click();
  await expect(html.getByText("Exporting…")).toBeVisible();
  release.forEach((go) => {
    go();
  });
  await expect(html.getByRole("alert")).toBeVisible();
  await expect(html.getByText("Exporting…")).toBeHidden();
});

test("an export into missing folders of the repository creates them", async ({ page, open, ui }) => {
  try {
    await open("/w/export");
    const html = page.getByRole("region", { name: "HTML pages" });
    await html.getByLabel("Folder").fill("nowhere/deeper/html");
    await html.getByRole("button", { name: "Export HTML" }).click();
    await expect(html.getByRole("status")).toContainText("Written to nowhere/deeper/html");
    await expect(
      fs.stat(path.join(ui.root, "nowhere", "deeper", "html", "index.html")),
    ).resolves.toBeTruthy();
  } finally {
    await fs.rm(path.join(ui.root, "nowhere"), { recursive: true, force: true });
  }
});

test("a ReqIF file is checked first and then imported with the delivery named", async ({ page }) => {
  const source = await createWorkspace("no-identifier");
  const target = await scratch();
  try {
    await runOn(source.root)("reqif.export", { output: "delivery.reqif" });
    await runOn(target.dir)("workspace.init", { path: target.dir, name: "Target", skill: false });
    await fs.mkdir(path.join(target.dir, "in"));
    await fs.copyFile(
      path.join(source.root, "delivery.reqif"),
      path.join(target.dir, "in", "delivery.reqif"),
    );
    const run = runOn(target.dir);
    const analysis = await run("reqif.analyze", { file: "in/delivery.reqif" });
    const server = await startUi(target.dir);
    try {
      await openUrl(page, server.url, "/w/import");
      await page.getByLabel("ReqIF file").fill("in/delivery.reqif");
      await page.getByRole("button", { name: "Check file" }).click();
      await expect(page.getByRole("status").first()).toHaveText(analysis.answer);
      const plan = page.getByRole("region", { name: "What the import would do" });
      await expect(plan.locator("dt", { hasText: "New elements" }).locator("+ dd")).toHaveText(
        String(analysis.new.length),
      );
      await plan.getByLabel("Name of the delivery").fill("First delivery");
      await plan.getByRole("button", { name: "Import" }).click();
      const done = plan.getByRole("status");
      await expect(done).toContainText(`Files written: `);
      const list = await run("element.list", { limit: 1 });
      expect(list.total).toBe(analysis.new.length);
      // The import changed the workspace; the page keeps its answer when it hears of the change.
      await page.waitForTimeout(1500);
      await expect(done).toContainText("Files written: ");
      await expect(plan.getByLabel("Name of the delivery")).toHaveValue("First delivery");
      // The other pages know the imported elements.
      await openUrl(page, server.url, "/l/all");
      await expect(page.locator(".count")).toHaveAttribute("data-count", String(list.total));
      await expect(page.locator('.rail a[href="#/l/all"]')).toContainText(String(list.total));
    } finally {
      await server.close();
    }
  } finally {
    await source.cleanup();
    await target.done();
  }
});

/** A ReqIF file of another tool: two object types (one with an enumeration), a relation type and three objects. */
const FOREIGN = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<REQ-IF xmlns="http://www.omg.org/spec/ReqIF/20110401/reqif.xsd"><THE-HEADER><REQ-IF-HEADER IDENTIFIER="h"/></THE-HEADER>',
  "<CORE-CONTENT><REQ-IF-CONTENT><DATATYPES>",
  '<DATATYPE-DEFINITION-STRING IDENTIFIER="dt-s" MAX-LENGTH="1000"/>',
  '<DATATYPE-DEFINITION-ENUMERATION IDENTIFIER="dt-k"><SPECIFIED-VALUES>',
  ...["Functional", "Quality"].map(
    (v) =>
      `<ENUM-VALUE IDENTIFIER="k-${v}" LONG-NAME="${v}"><PROPERTIES><EMBEDDED-VALUE KEY="0" OTHER-CONTENT=""/></PROPERTIES></ENUM-VALUE>`,
  ),
  "</SPECIFIED-VALUES></DATATYPE-DEFINITION-ENUMERATION></DATATYPES><SPEC-TYPES>",
  '<SPEC-OBJECT-TYPE IDENTIFIER="ot-r" LONG-NAME="Requirement"><SPEC-ATTRIBUTES>',
  '<ATTRIBUTE-DEFINITION-STRING IDENTIFIER="a-t" LONG-NAME="Title"><TYPE><DATATYPE-DEFINITION-STRING-REF>dt-s</DATATYPE-DEFINITION-STRING-REF></TYPE></ATTRIBUTE-DEFINITION-STRING>',
  '<ATTRIBUTE-DEFINITION-ENUMERATION IDENTIFIER="a-k" LONG-NAME="Requirement type" MULTI-VALUED="false"><TYPE><DATATYPE-DEFINITION-ENUMERATION-REF>dt-k</DATATYPE-DEFINITION-ENUMERATION-REF></TYPE></ATTRIBUTE-DEFINITION-ENUMERATION>',
  '<ATTRIBUTE-DEFINITION-STRING IDENTIFIER="a-l" LONG-NAME="Legacy"><TYPE><DATATYPE-DEFINITION-STRING-REF>dt-s</DATATYPE-DEFINITION-STRING-REF></TYPE></ATTRIBUTE-DEFINITION-STRING>',
  "</SPEC-ATTRIBUTES></SPEC-OBJECT-TYPE>",
  '<SPEC-OBJECT-TYPE IDENTIFIER="ot-h" LONG-NAME="Heading"><SPEC-ATTRIBUTES>',
  '<ATTRIBUTE-DEFINITION-STRING IDENTIFIER="a-h" LONG-NAME="Caption"><TYPE><DATATYPE-DEFINITION-STRING-REF>dt-s</DATATYPE-DEFINITION-STRING-REF></TYPE></ATTRIBUTE-DEFINITION-STRING>',
  "</SPEC-ATTRIBUTES></SPEC-OBJECT-TYPE>",
  '<SPEC-RELATION-TYPE IDENTIFIER="rt" LONG-NAME="satisfies"/>',
  "</SPEC-TYPES><SPEC-OBJECTS>",
  ...[
    ["R-1", "One", "Functional"],
    ["R-2", "Two", "Quality"],
  ].map(
    ([id, title, kind]) =>
      `<SPEC-OBJECT IDENTIFIER="${String(id)}"><VALUES><ATTRIBUTE-VALUE-STRING THE-VALUE="${String(title)}"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>a-t</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING><ATTRIBUTE-VALUE-ENUMERATION><DEFINITION><ATTRIBUTE-DEFINITION-ENUMERATION-REF>a-k</ATTRIBUTE-DEFINITION-ENUMERATION-REF></DEFINITION><VALUES><ENUM-VALUE-REF>k-${String(kind)}</ENUM-VALUE-REF></VALUES></ATTRIBUTE-VALUE-ENUMERATION></VALUES><TYPE><SPEC-OBJECT-TYPE-REF>ot-r</SPEC-OBJECT-TYPE-REF></TYPE></SPEC-OBJECT>`,
  ),
  '<SPEC-OBJECT IDENTIFIER="H-1"><VALUES/><TYPE><SPEC-OBJECT-TYPE-REF>ot-h</SPEC-OBJECT-TYPE-REF></TYPE></SPEC-OBJECT>',
  "</SPEC-OBJECTS><SPEC-RELATIONS>",
  '<SPEC-RELATION IDENTIFIER="L-1"><SOURCE><SPEC-OBJECT-REF>R-1</SPEC-OBJECT-REF></SOURCE><TARGET><SPEC-OBJECT-REF>R-2</SPEC-OBJECT-REF></TARGET><TYPE><SPEC-RELATION-TYPE-REF>rt</SPEC-RELATION-TYPE-REF></TYPE></SPEC-RELATION>',
  "</SPEC-RELATIONS></REQ-IF-CONTENT></CORE-CONTENT></REQ-IF>",
  "",
].join("\n");

/** The keys the mapping test picks: a concrete requirement type, a choice property of it with two choices, a relation kind. */
function targetsOf(mm: MetamodelGetOutput): {
  readonly type: string;
  readonly property: string;
  readonly first: string;
  readonly second: string;
  readonly relation: string;
} {
  const type = mm.types.find((t) => t.meaning === "requirement" && !t.abstract);
  const property = mm.properties.find(
    (p) => p.kind === "choice" && type?.properties.includes(p.key) === true && p.meaning === undefined,
  );
  const [first, second] = property?.choices ?? [];
  const relation = mm.relations[0];
  if (
    type === undefined ||
    property === undefined ||
    first === undefined ||
    second === undefined ||
    relation === undefined
  ) {
    throw new Error(
      "the standard metamodel lacks a requirement type with a choice property, or a relation kind",
    );
  }
  return {
    type: type.key,
    property: property.key,
    first: first.key,
    second: second.key,
    relation: relation.key,
  };
}

test("the mapping of a file of another tool is chosen on the page, saved, and the file imported with it", async ({
  page,
}) => {
  const target = await scratch();
  try {
    const run = runOn(target.dir);
    await run("workspace.init", { path: target.dir, name: "Target", skill: false });
    await fs.mkdir(path.join(target.dir, "in"));
    await fs.writeFile(path.join(target.dir, "in", "tool.reqif"), FOREIGN);
    const to = targetsOf(await run("metamodel.get"));
    const server = await startUi(target.dir);
    try {
      await openUrl(page, server.url, "/w/import");
      await page.getByLabel("ReqIF file").fill("in/tool.reqif");
      await page.getByRole("button", { name: "Check file" }).click();
      const map = page.getByRole("region", { name: "Map the file" });
      await expect(map).toBeVisible();
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(axe.violations.map((v) => v.id)).toEqual([]);
      await expect(map.getByLabel("Name of the source")).toHaveValue("tool");
      await map.getByLabel("Name of the source").fill("Other tool");

      const requirement = map.getByRole("group", { name: "Type Requirement" });
      // The enumeration values wait until the attribute goes to a property with fixed values.
      const values = map.getByRole("group", { name: "Values of Requirement type (Requirement)" });
      await expect(values).toBeHidden();
      await requirement.getByLabel("Import as").selectOption(`=${to.type}`);
      // The attribute named like the title is guessed; a property is picked by its name.
      await expect(requirement.getByLabel("Title", { exact: true })).toHaveValue("=title");
      // Each attribute shows its datatype; the enumeration values come in the same step once the attribute goes to a
      // choice property (SR-168), each with a first guess or none.
      await expect(requirement.getByLabel("Requirement type")).toHaveAccessibleDescription(
        "ENUMERATION, one value",
      );
      await expect(requirement.getByLabel("Legacy")).toHaveAccessibleDescription("STRING, one value");
      await requirement.getByLabel("Requirement type").selectOption(`=${to.property}`);
      await expect(values).toBeVisible();
      for (const v of ["Functional", "Quality"]) {
        await values.getByLabel(v).selectOption(`=${v === "Functional" ? to.first : to.second}`);
      }
      await requirement.getByLabel("Legacy").selectOption({ label: "Leave out" });

      const heading = map.getByRole("group", { name: "Type Heading" });
      await heading.getByLabel("Import as").selectOption({ label: "Leave out" });
      await expect(heading.getByLabel("Caption")).toBeHidden();
      await map
        .getByRole("group", { name: "Relation types" })
        .getByLabel("satisfies")
        .selectOption(`=${to.relation}`);
      const axe2 = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(axe2.violations.map((v) => v.id)).toEqual([]);
      // One save maps the whole file.
      await map.getByRole("button", { name: "Save mapping" }).click();
      await expect(page.getByRole("status").first()).toContainText("Saved the mapping in");
      const mappingFile = await page.getByLabel("Mapping file").inputValue();
      expect(mappingFile).toMatch(/\.yaml$/);
      await expect(map).toHaveCount(0);

      const analysis = await run("reqif.analyze", { file: "in/tool.reqif", mapping: mappingFile });
      expect(analysis.unmapped).toEqual([]);
      const plan = page.getByRole("region", { name: "What the import would do" });
      await expect(plan.locator("dt", { hasText: "New elements" }).locator("+ dd")).toHaveText("2");
      await plan.getByLabel("Name of the delivery").fill("First");
      await plan.getByRole("button", { name: "Import" }).click();
      await expect(plan.getByRole("status")).toContainText(/\S/);
      const list = await run("element.list", { limit: 5 });
      expect(list.total).toBe(2);
      const one = list.elements?.find((e) => e.title === "One");
      expect(one?.properties[to.property]).toBe(to.first);
    } finally {
      await server.close();
    }
  } finally {
    await target.done();
  }
});

test("a mapping that leaves out everything not named is saved from the page with the parts chosen", async ({
  page,
}) => {
  const target = await scratch();
  try {
    const run = runOn(target.dir);
    await run("workspace.init", { path: target.dir, name: "Target", skill: false });
    await fs.mkdir(path.join(target.dir, "in"));
    await fs.writeFile(path.join(target.dir, "in", "tool.reqif"), FOREIGN);
    const to = targetsOf(await run("metamodel.get"));
    const server = await startUi(target.dir);
    try {
      await openUrl(page, server.url, "/w/import");
      await page.getByLabel("ReqIF file").fill("in/tool.reqif");
      await page.getByRole("button", { name: "Check file" }).click();
      const map = page.getByRole("region", { name: "Map the file" });
      const others = map.getByLabel("Leave out everything not named");
      await expect(others).not.toBeChecked();
      await expect(others).toHaveAccessibleDescription(/without a choice is left out/);
      // Only the type and its title are chosen; every other part stays without a choice.
      const requirement = map.getByRole("group", { name: "Type Requirement" });
      await requirement.getByLabel("Import as").selectOption(`=${to.type}`);
      await expect(requirement.getByLabel("Title", { exact: true })).toHaveValue("=title");
      for (const select of [
        requirement.getByLabel("Requirement type"),
        requirement.getByLabel("Legacy"),
        map.getByRole("group", { name: "Type Heading" }).getByLabel("Import as"),
        map.getByRole("group", { name: "Relation types" }).getByLabel("satisfies"),
      ]) {
        await select.selectOption({ label: "Not chosen" });
      }
      await others.check();
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(axe.violations.map((v) => v.id)).toEqual([]);
      await map.getByRole("button", { name: "Save mapping" }).click();
      await expect(page.getByRole("status").first()).toContainText("Saved the mapping in");
      // Nothing is unmapped any more, so the choices are gone and the import is planned.
      await expect(map).toHaveCount(0);
      const mappingFile = await page.getByLabel("Mapping file").inputValue();
      const saved = await fs.readFile(path.join(target.dir, mappingFile), "utf8");
      expect(saved).toContain("omit-others: true");
      const analysis = await run("reqif.analyze", { file: "in/tool.reqif", mapping: mappingFile });
      expect(analysis.unmapped).toEqual([]);
      const plan = page.getByRole("region", { name: "What the import would do" });
      await expect(plan.locator("dt", { hasText: "New elements" }).locator("+ dd")).toHaveText("2");
      await expect(plan.locator("dt", { hasText: "Not taken over without loss" }).locator("+ dd")).toHaveText(
        String(analysis.losses.length),
      );
      expect(analysis.losses.length).toBeGreaterThan(0);
    } finally {
      await server.close();
    }
  } finally {
    await target.done();
  }
});

test("a saved mapping that ReqSeq refuses keeps its choices on the page to change the refused one", async ({
  page,
}) => {
  const target = await scratch();
  try {
    const run = runOn(target.dir);
    await run("workspace.init", { path: target.dir, name: "Target", skill: false });
    await fs.mkdir(path.join(target.dir, "in"));
    await fs.writeFile(path.join(target.dir, "in", "tool.reqif"), FOREIGN);
    const to = targetsOf(await run("metamodel.get"));
    const server = await startUi(target.dir);
    try {
      await openUrl(page, server.url, "/w/import");
      await page.getByLabel("ReqIF file").fill("in/tool.reqif");
      await page.getByRole("button", { name: "Check file" }).click();
      const map = page.getByRole("region", { name: "Map the file" });
      const requirement = map.getByRole("group", { name: "Type Requirement" });
      await requirement.getByLabel("Import as").selectOption(`=${to.type}`);
      // A text attribute into a choice property: ReqSeq refuses it when it checks the file with the mapping.
      await requirement.getByLabel("Legacy").selectOption(`=${to.property}`);
      await requirement.getByLabel("Requirement type").selectOption({ label: "Leave out" });
      await map
        .getByRole("group", { name: "Type Heading" })
        .getByLabel("Import as")
        .selectOption({ label: "Leave out" });
      await map
        .getByRole("group", { name: "Relation types" })
        .getByLabel("satisfies")
        .selectOption({ label: "Leave out" });
      await map.getByRole("button", { name: "Save mapping" }).click();
      await expect(page.getByRole("alert")).toContainText("Legacy");
      await expect(requirement.getByLabel("Legacy")).toHaveValue(`=${to.property}`);
      await expect(requirement.getByLabel("Import as")).toHaveValue(`=${to.type}`);

      await requirement.getByLabel("Legacy").selectOption({ label: "Leave out" });
      await map.getByRole("button", { name: "Save mapping" }).click();
      await expect(map).toHaveCount(0);
      const plan = page.getByRole("region", { name: "What the import would do" });
      await expect(plan.locator("dt", { hasText: "New elements" }).locator("+ dd")).toHaveText("2");
    } finally {
      await server.close();
    }
  } finally {
    await target.done();
  }
});

test("a mapping file this page did not build is not changed here", async ({ page }) => {
  const target = await scratch();
  try {
    const run = runOn(target.dir);
    await run("workspace.init", { path: target.dir, name: "Target", skill: false });
    await fs.mkdir(path.join(target.dir, "in"));
    await fs.writeFile(path.join(target.dir, "in", "tool.reqif"), FOREIGN);
    await fs.writeFile(
      path.join(target.dir, "in", "map.yaml"),
      "reqseq-reqif-mapping: 1\nsource: { name: Other }\ntypes: [{ source: Heading, omit: true }]\n",
    );
    const server = await startUi(target.dir);
    try {
      await openUrl(page, server.url, "/w/import");
      await page.getByLabel("ReqIF file").fill("in/tool.reqif");
      await page.getByLabel("Mapping file").fill("in/map.yaml");
      await page.getByRole("button", { name: "Check file" }).click();
      const plan = page.getByRole("region", { name: "What the import would do" });
      await expect(plan).toContainText("this page chooses only for a mapping it builds itself");
      await expect(page.getByRole("region", { name: "Map the file" })).toHaveCount(0);
    } finally {
      await server.close();
    }
  } finally {
    await target.done();
  }
});

const settingsMenu = (page: Page) => page.getByRole("navigation", { name: "Settings" });

test("the settings are a menu of areas with their state, each with an address of its own", async ({
  page,
  open,
  ui,
}) => {
  const [status, mm, info] = await Promise.all([
    ui.run("workspace.status"),
    ui.run("metamodel.get"),
    ui.run("tool.info"),
  ]);
  await open("/w/settings");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  const menu = settingsMenu(page);
  const count = mm.types.filter((t) => !t.abstract).length;
  await expect(menu.getByRole("link")).toHaveText([
    /^Workspace ./,
    /^AI agents ./,
    `Metamodel ${String(count)} types of elements`,
    "Appearance As the system",
    `About ReqSeq Version ${info.versions.cli}`,
  ]);
  // Without an area in the address the first one shows.
  await expect(menu.getByRole("link", { name: /^Workspace/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: status.name, exact: true })).toContainText(
    info.workspace.path,
  );
  const sources = page.getByRole("region", { name: "What ReqSeq reads" });
  await expect(sources.getByRole("listitem")).toHaveCount(
    status.repositories.length + 1 + status.evidence.length,
  );

  await menu.getByRole("link", { name: /^About ReqSeq/ }).click();
  await drawn(page, "/w/settings/about");
  await expect(page).toHaveTitle("About ReqSeq · Settings · ReqSeq");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("About ReqSeq");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(menu.getByRole("link", { name: /^About ReqSeq/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "ReqSeq", exact: true })).toContainText(
    `ReqSeq ${info.versions.cli}`,
  );
  const more = page.getByRole("region", { name: "Read more" });
  await expect(more).toContainText(info.documentation.online);
  await expect(more).toContainText(info.documentation.releases);
  await page.getByText("Details for a bug report").click();
  await expect(page.getByRole("region", { name: "Details" }).locator("pre")).toContainText(
    `Node: ${info.runtime.node}`,
  );
  await expect(page.getByRole("region", { name: "License" })).toContainText(info.license.notice[0] ?? "");

  // An unknown area leads to the menu.
  await page.evaluate(() => {
    location.hash = "/w/settings/nothing";
  });
  await expect(page).toHaveURL(/#\/w\/settings$/);
});

test("a narrow window shows the menu of the settings or one area with the way back", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await open("/w/settings");
  const menu = settingsMenu(page);
  await expect(menu).toBeVisible();
  await expect(page.locator(".sarea")).toBeHidden();
  await menu.getByRole("link", { name: /^Appearance/ }).click();
  await drawn(page, "/w/settings/appearance");
  await expect(menu).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Appearance" })).toBeFocused();
  await page.locator(".sarea").getByRole("link", { name: "Settings" }).click();
  await drawn(page, "/w/settings");
  await expect(menu).toBeVisible();
});

test("the settings show the setup of the chosen agent step by step", async ({ page, open, ui }) => {
  const { clients = [] } = await ui.run("workspace.connectAgent");
  await open("/w/settings/agents");
  const programs = page.getByRole("group", { name: "Program" });
  await expect(programs.getByRole("radio")).toHaveCount(clients.length);
  const plain = (text: string): string => text.replaceAll("`", "");
  for (const { value, title } of clients) {
    const setup = await ui.run("workspace.connectAgent", { client: value });
    await programs.getByRole("radio", { name: title, exact: true }).click();
    await expect(page.locator("[data-setup]")).toHaveText(setup.setup?.text ?? "");
    await expect(programs.getByRole("radio", { name: title, exact: true })).toBeFocused();
    const steps = page.locator(".ssteps > li");
    await expect(steps.first()).toContainText(setup.answer);
    await expect(steps.first()).toContainText(plain(setup.note ?? ""));
    expect((await steps.allTextContents()).slice(1)).toEqual((setup.steps ?? []).map(plain));
    expect(await page.locator("[data-skill]").allTextContents()).toEqual(
      setup.skillFiles === undefined ? [] : [setup.skillFiles.command],
    );
  }
});

test("the settings show Claude Code's entry for .mcp.json, per system and with its folder (SR-227 AK7)", async ({
  page,
  open,
  ui,
}) => {
  const { mcpJson } = await ui.run("workspace.connectAgent", { client: "claude-code" });
  const entries = mcpJson?.entries ?? [];
  expect(entries.length).toBeGreaterThan(1);
  await open("/w/settings/agents");
  await page.getByRole("radio", { name: "Claude Code" }).check();
  await page.getByText("Share the connection with your team").click();
  const team = page.locator("[data-mcp-json]");
  await expect(team).toContainText(mcpJson?.folder ?? "");
  await expect(team).toContainText(mcpJson?.note ?? "");
  for (const entry of entries) {
    await team.getByRole("radio", { name: entry.title }).check();
    await expect(team.locator("pre:visible")).toHaveText(entry.text);
    await expect(team.getByRole("button", { name: `Copy the entry for ${entry.title}` })).toBeVisible();
  }
});

test("the settings show each type of the metamodel with what it carries", async ({ page, open, ui }) => {
  const mm = await ui.run("metamodel.get");
  await open("/w/settings/metamodel");
  const types = mm.types.filter((t) => !t.abstract);
  await expect(page.locator("[data-type]")).toHaveCount(types.length);
  // The type with the meaning requirement is open at once.
  const requirement = types.find((t) => t.meaning === "requirement");
  await expect(page.locator("[data-type][open]")).toHaveAttribute("data-type", requirement?.key ?? "");
  for (const type of types) {
    const row = page.locator(`[data-type="${type.key}"]`);
    if ((await row.getAttribute("open")) === null) {
      await row.locator("summary").click();
    }
    for (const key of type.properties) {
      const name = mm.properties.find((p) => p.key === key)?.name ?? "";
      await expect(
        row
          .locator("dt")
          .getByText(new RegExp(`^${name}$`, "i"))
          .first(),
        key,
      ).toBeVisible();
    }
    for (const { kind } of mm.relationKinds[type.key] ?? []) {
      const relation = mm.relations.find((r) => r.key === kind);
      const place = relation?.["source-types"] === undefined ? page.locator("body") : row;
      await expect(
        place
          .locator(".srels")
          .getByText(relation?.name ?? "")
          .first(),
        kind,
      ).toBeVisible();
    }
  }
});

test("the settings name the evidence folder in its repository, and a repository that is not here", async ({
  page,
}) => {
  const folder = await scratch();
  const root = path.join(folder.dir, "own");
  await runOn(folder.dir)("workspace.init", { path: root, name: "Own", skill: false });
  await fs.mkdir(path.join(folder.dir, "tests", "results"), { recursive: true });
  const file = path.join(root, "reqseq-workspace.yaml");
  const text = await fs.readFile(file, "utf8");
  await fs.writeFile(
    file,
    text
      .replace(
        /^repositories:\n/m,
        "repositories:\n  - { name: tests, url: https://example.com/tests.git, path: ../tests }\n",
      )
      .replace(/^evidence:\n(?: .*\n)+/m, "evidence:\n  - { repository: tests, path: results }\n"),
  );
  const server = await startUi(root);
  try {
    await openUrl(page, server.url, "/w/settings/workspace");
    const row = page
      .getByRole("region", { name: "What ReqSeq reads" })
      .getByRole("listitem")
      .filter({ hasText: "Evidence" });
    await expect(row.locator("code")).toHaveText("tests/results");
    // The area follows a change of the workspace, and so does its state.
    await fs.rename(path.join(folder.dir, "tests"), path.join(folder.dir, "gone"));
    await fs.appendFile(file, "# changed\n");
    await expect(settingsMenu(page).getByRole("link", { name: /^Workspace/ })).toHaveText(
      "Workspace 1 repository missing",
    );
    await expect(page.getByText("Not on this computer")).toBeVisible();
  } finally {
    await server.close();
    await folder.done();
  }
});

test("the metamodel keeps its place and its open rows when the workspace changes", async ({ page }) => {
  const folder = await scratch();
  const root = path.join(folder.dir, "own");
  await runOn(folder.dir)("workspace.init", { path: root, name: "Own", skill: false });
  const server = await startUi(root);
  try {
    await page.setViewportSize({ width: 1280, height: 400 });
    await openUrl(page, server.url, "/w/settings/metamodel");
    const rows = page.locator("[data-type]");
    const count = await rows.count();
    await page.locator("[data-type][open] summary").click();
    await rows.first().locator("summary").click();
    await expect(page.locator("[data-type][open]")).toHaveCount(1);
    const area = page.locator(".wbody");
    await area.evaluate((x) => {
      x.scrollTop = 120;
    });
    await runOn(root)("metamodel.addType", { key: "hazard", name: "Hazard", prefix: "HZ" });
    await expect(rows).toHaveCount(count + 1);
    await expect(settingsMenu(page).getByRole("link", { name: /^Metamodel/ })).toHaveText(
      `Metamodel ${String(count + 1)} types of elements`,
    );
    await expect(page.locator("[data-type][open]")).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute("open", "");
    expect(await area.evaluate((x) => x.scrollTop)).toBe(120);
  } finally {
    await server.close();
    await folder.done();
  }
});

for (const [answer, state, text] of [
  [{ recorded: false, connected: [], last: null }, "Connections not known", "Connections not known"],
  [{ recorded: true, connected: [], last: null }, "None connected yet", "No agent has connected"],
  [
    { recorded: true, connected: [], last: { client: "claude-code", at: "2026-01-02T03:04:05Z" } },
    "None connected now",
    "Last connected: claude-code",
  ],
  [
    { recorded: true, connected: [{ client: "cursor", since: "2026-01-02T03:04:05Z" }], last: null },
    "cursor connected",
    "cursor is connected",
  ],
] as const) {
  test(`the settings show the connections of agents: ${state}`, async ({ page, ui }) => {
    const server = await startUi(ui.root, {
      contracts: runner.contracts,
      invoke: (name: string, input: unknown, ctx: InvokeContext): Promise<unknown> =>
        name === "workspace.agents"
          ? Promise.resolve({ answer: "Agents.", ...answer })
          : runner.invoke(name, input, ctx),
    });
    try {
      await openUrl(page, server.url, "/w/settings/agents");
      await expect(settingsMenu(page).getByRole("link", { name: /^AI agents/ })).toHaveText(
        `AI agents ${state}`,
      );
      await expect(page.getByRole("region", { name: "Connection" })).toContainText(text);
    } finally {
      await server.close();
    }
  });
}

test("an agent that connects while its setup is shown appears there, and the setup stays", async ({
  page,
}) => {
  const folder = await scratch();
  const root = path.join(folder.dir, "own");
  await runOn(folder.dir)("workspace.init", { path: root, name: "Own", skill: false });
  let connected: readonly { readonly client: string; readonly since: string }[] = [];
  const server = await startUi(root, {
    contracts: runner.contracts,
    invoke: (name: string, input: unknown, ctx: InvokeContext): Promise<unknown> =>
      name === "workspace.agents"
        ? Promise.resolve({ answer: "Agents.", recorded: true, connected, last: null })
        : runner.invoke(name, input, ctx),
  });
  try {
    await openUrl(page, server.url, "/w/settings/agents");
    const connection = page.getByRole("region", { name: "Connection" });
    await expect(connection).toContainText("No agent has connected");
    await page.getByRole("radio", { name: "Cursor" }).check();
    await expect(page.locator("[data-setup]")).toContainText("mcpServers");
    connected = [{ client: "cursor", since: "2026-01-02T03:04:05Z" }];
    await runOn(root)("element.create", { type: "need", title: "Brake softly" });
    await expect(connection).toContainText("cursor is connected");
    await expect(page.getByRole("region", { name: "Connect another agent" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Cursor" })).toBeChecked();
    await expect(page.locator("[data-setup]")).toContainText("mcpServers");
  } finally {
    await server.close();
    await folder.done();
  }
});

test("the settings change the colours at once, and the menu says so", async ({ page, open }) => {
  await open("/w/settings/appearance");
  const state = settingsMenu(page).getByRole("link", { name: /^Appearance/ });
  await page.getByRole("radio", { name: "Dark" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(state).toHaveText("Appearance Dark");
  await page.getByRole("radio", { name: "As the system" }).check();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
  await expect(state).toHaveText("Appearance As the system");
});

for (const scheme of ["light", "dark"] as const) {
  test(`the pages of the area have no WCAG 2.1 AA violations (${scheme})`, async ({ page, open }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const problems: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    for (const route of AREA) {
      await open(route);
      await expect(page.locator(".notice.bad:visible")).toHaveCount(0);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      for (const v of result.violations) {
        problems.push(`${route}: ${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
      }
    }
    expect(errors).toEqual([]);
    expect(problems, problems.join("\n")).toEqual([]);
  });
}

test("on a phone the pages of the area fit the width", async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  for (const route of AREA) {
    await open(route);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(390);
  }
});
