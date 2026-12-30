// Setting up a workspace in the app: Create a workspace with its metamodel folder, the pinned ReqSeq version and
// `.mcp.json`, and the pinned ReqSeq version in Settings and Problems. What each page shows is what core answers on
// the same folder, or on a folder of the same layout through the same access.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import { Workspace, invoke } from "@reqseq/core";
import { drawn, expect, open, test } from "./fixtures.js";
import { runOn, startUi } from "./start-ui.js";

/** A folder of its own for a test, removed by `done`. */
async function scratch(): Promise<{ readonly dir: string; readonly done: () => Promise<void> }> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-web-")));
  return { dir, done: () => fs.rm(dir, { recursive: true, force: true }) };
}

/** A `.git` folder that ReqSeq takes for the root of a Git repository, without running git. */
async function gitRoot(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, ".git", "objects"), { recursive: true });
  await fs.mkdir(path.join(dir, ".git", "refs"), { recursive: true });
  await fs.writeFile(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
}

/** `workspace.init` through the access of the web UI, as the page calls it, in a folder of the same layout. */
async function initAsUi(input: {
  readonly path: string;
  readonly name: string;
  readonly metamodel?: { readonly repository?: string; readonly path?: string };
  readonly skill?: boolean;
  readonly mcpJson?: boolean;
  readonly practices?: boolean;
}): Promise<CommandTypes["workspace.init"]["output"]> {
  const workspace = new Workspace(input.path);
  try {
    return (await invoke("workspace.init", input, { workspace, access: "ui" })) as never;
  } finally {
    await workspace.close();
  }
}

const workspaceName = (page: Page) => page.getByRole("navigation", { name: "Workspace" }).locator(".wsn");

/** The WCAG 2.1 AA violations of the page as drawn now. */
async function violations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return result.violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

/** Opens what the card "Create a workspace" folds. */
async function moreOptions(card: Locator): Promise<void> {
  const fold = card.locator("details.wmore");
  if ((await fold.getAttribute("open")) === null) {
    await fold.locator("summary").click();
  }
}

/** Fills the card "Create a workspace" and presses its button. */
async function create(
  page: Page,
  fields: {
    readonly folder: string;
    readonly name: string;
    readonly metamodel?: string;
    readonly repository?: string;
    readonly mcpJson?: boolean;
    readonly practices?: boolean;
  },
): Promise<void> {
  const card = page.getByRole("region", { name: "Create a workspace" });
  await card.getByLabel("Folder", { exact: true }).fill(fields.folder);
  await card.getByLabel("Name", { exact: true }).fill(fields.name);
  await moreOptions(card);
  if (fields.repository !== undefined) {
    await card.getByLabel("Metamodel repository").fill(fields.repository);
  }
  if (fields.metamodel !== undefined) {
    await card.getByLabel("Metamodel folder").fill(fields.metamodel);
  }
  await card.getByLabel("Write the skill files for AI agents").uncheck();
  if (fields.mcpJson === true) {
    await card.getByLabel("Write .mcp.json for Claude Code").check();
  }
  if (fields.practices === true) {
    await card.getByLabel("Write the practices for requirements work").check();
  }
  await card.getByRole("button", { name: "Create and open" }).click();
}

test("[SR-014/AK-yh7s] [SR-226/AK-sz63] a new workspace takes the metamodel in the folder named, opens, and shows what was written and the next steps", async ({
  page,
}) => {
  const folder = await scratch();
  const server = await startUi();
  try {
    // The expected output: the same layout created through the access of the web UI.
    const layout = async (root: string): Promise<void> => {
      await fs.mkdir(path.join(root, "model"), { recursive: true });
      await fs.writeFile(
        path.join(root, "model", "spec-model.yaml"),
        await fs.readFile(
          path.join(import.meta.dirname, "..", "..", "..", "spec", "metamodel", "spec-model.yaml"),
        ),
      );
    };
    const twin = path.join(folder.dir, "twin");
    await layout(twin);
    const expected = await initAsUi({
      path: twin,
      name: "Brakes",
      metamodel: { path: "model" },
      skill: false,
    });
    expect(expected.existingMetamodel?.files).toBe(1);

    const root = path.join(folder.dir, "new-space");
    await layout(root);
    await page.goto(server.url);
    await drawn(page, "/w/open");
    await create(page, { folder: root, name: "Brakes", metamodel: "model" });

    // The page stays, in the frame of the new workspace, with the result of the call.
    await expect(workspaceName(page)).toHaveText("Brakes");
    const out = page.getByRole("region", { name: "Create a workspace" }).getByRole("status");
    await expect(out.locator("> p").first()).toHaveText(expected.answer);
    await expect(out.getByRole("list", { name: "Files written" }).getByRole("listitem")).toHaveText(
      expected.files,
    );
    expect(expected.files).not.toContain("model/standard-model.yaml");
    await expect(fs.access(path.join(root, "model", "standard-model.yaml"))).rejects.toThrow();
    // The next steps in the order of the output: Show metamodel, Connect AI agent, Create element.
    expect(expected.next.map((s) => s.command)).toEqual([
      "metamodel.get",
      "workspace.connectAgent",
      "element.create",
    ]);
    const next = out.locator(".wnext").getByRole("link");
    await expect(next).toHaveText(["Show metamodel", "Connect AI agent", "Create element"]);
    await next.last().click();
    await drawn(page, "/new");
    expect((await runOn(root)("workspace.status")).metamodel).toMatchObject({ path: "model", valid: true });
  } finally {
    await server.close();
    await folder.done();
  }
});

test("[SR-014/AK-yh7s] a metamodel in a repository of its own is named in the new workspace, and nothing is written there", async ({
  page,
}) => {
  const folder = await scratch();
  const server = await startUi();
  try {
    // The repository `models` next to the workspace folder, its default place, with a metamodel in `mm`.
    const models = async (base: string): Promise<string> => {
      const file = path.join(base, "models", "mm", "spec-model.yaml");
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.copyFile(
        path.join(import.meta.dirname, "..", "..", "..", "spec", "metamodel", "spec-model.yaml"),
        file,
      );
      return file;
    };
    const metamodel = { repository: "models", path: "mm" };
    await models(path.join(folder.dir, "a"));
    const expected = await initAsUi({
      path: path.join(folder.dir, "a", "own"),
      name: "Own",
      metamodel,
      skill: false,
    });

    const base = path.join(folder.dir, "b");
    const file = await models(base);
    const before = await fs.readdir(path.join(base, "models"), { recursive: true });
    const root = path.join(base, "own");
    await page.goto(server.url);
    await drawn(page, "/w/open");
    await create(page, { folder: root, name: "Own", repository: "models", metamodel: "mm" });

    await expect(workspaceName(page)).toHaveText("Own");
    const out = page.getByRole("region", { name: "Create a workspace" }).getByRole("status");
    await expect(out.locator("> p").first()).toHaveText(expected.answer);
    await expect(out.getByRole("list", { name: "Files written" }).getByRole("listitem")).toHaveText(
      expected.files,
    );
    await expect(out.locator("> .wproblems li")).toHaveCount(expected.problems?.length ?? 0);
    expect(await fs.readdir(path.join(base, "models"), { recursive: true })).toEqual(before);
    expect(await fs.readFile(file, "utf8")).toBe(
      await fs.readFile(
        path.join(import.meta.dirname, "..", "..", "..", "spec", "metamodel", "spec-model.yaml"),
        "utf8",
      ),
    );
    expect((await runOn(root)("workspace.status")).metamodel).toEqual({ ...metamodel, valid: true });
  } finally {
    await server.close();
    await folder.done();
  }
});

test("[SR-227/AK-c8jg] .mcp.json in a subfolder of a Git repository is not written, and the page says why and shows the entries", async ({
  page,
}) => {
  const folder = await scratch();
  const server = await startUi();
  try {
    const twin = path.join(folder.dir, "twin");
    await gitRoot(twin);
    const expected = await initAsUi({
      path: path.join(twin, "spec"),
      name: "Spec",
      skill: false,
      mcpJson: true,
    });
    const refusal = expected.problems?.find((p) => p.code === "workspace.mcp-json-not-written");
    expect(refusal?.message).toContain("outside the repositories");
    expect(expected.mcpJson?.written).toBeUndefined();

    const repo = path.join(folder.dir, "repo");
    await gitRoot(repo);
    await page.goto(server.url);
    await drawn(page, "/w/open");
    await create(page, { folder: path.join(repo, "spec"), name: "Spec", mcpJson: true });

    await expect(workspaceName(page)).toHaveText("Spec");
    const mcp = page.getByRole("region", { name: "Create a workspace" }).locator("[data-mcp-json]");
    await expect(mcp.locator("> p").first()).toHaveText("Not written.");
    expect(refusal?.message).toContain(expected.mcpJson?.path ?? "-");
    // The warning with its place and reason.
    const shown = mcp.locator(".wproblems li");
    await expect(shown).toHaveCount(1);
    await expect(shown).toContainText(`warning${refusal?.message ?? ""}`);
    // Every entry there is, to put into the file by hand.
    expect(expected.mcpJson?.entries.length).toBeGreaterThan(0);
    for (const entry of expected.mcpJson?.entries ?? []) {
      await expect(mcp.locator(`[data-systems="${entry.systems}"] pre`)).toHaveText(entry.text);
      await expect(mcp.getByRole("button", { name: `Copy for ${entry.title}` })).toBeVisible();
    }
    await expect(fs.access(path.join(repo, ".mcp.json"))).rejects.toThrow();
    expect(await violations(page)).toEqual([]);
  } finally {
    await server.close();
    await folder.done();
  }
});

test("[SR-227/AK-c8jg] .mcp.json is written in a folder without Git, and the page names the operating systems, the other entries and the PATH", async ({
  page,
}) => {
  const folder = await scratch();
  const server = await startUi();
  try {
    const expected = await initAsUi({
      path: path.join(folder.dir, "twin"),
      name: "Plain",
      skill: false,
      mcpJson: true,
    });
    expect(expected.mcpJson?.written).toBeDefined();

    const root = path.join(folder.dir, "plain");
    await page.goto(server.url);
    await drawn(page, "/w/open");
    await create(page, { folder: root, name: "Plain", mcpJson: true });

    await expect(workspaceName(page)).toHaveText("Plain");
    const mcp = page.getByRole("region", { name: "Create a workspace" }).locator("[data-mcp-json]");
    const systems = expected.mcpJson?.written === "windows" ? "Windows" : "macOS and Linux";
    await expect(mcp).toContainText(`Written for ${systems}: .mcp.json`);
    for (const entry of expected.mcpJson?.entries ?? []) {
      await expect(mcp.locator(`[data-systems="${entry.systems}"] pre`)).toHaveText(entry.text);
    }
    // That the server of the file does not start for the PATH of this process, when core says so.
    await expect(mcp.locator(".notice.wwarn")).toHaveCount(expected.mcpJson?.pathNote === undefined ? 0 : 1);
    const written = await fs.readFile(path.join(root, ".mcp.json"), "utf8");
    const setup = await runOn(root)("workspace.connectAgent", { client: "claude-code" });
    const own = setup.mcpJson?.entries.find((e) => e.systems === expected.mcpJson?.written);
    expect(written).toBe(`${own?.text ?? ""}\n`);
  } finally {
    await server.close();
    await folder.done();
  }
});

/** A new workspace whose workspace file pins `pinned` (null: no line `reqseq-version`). */
async function pinnedWorkspace(dir: string, pinned: string | null): Promise<string> {
  const root = path.join(dir, "pinned");
  await runOn(dir)("workspace.init", { path: root, name: "Pinned", skill: false });
  const file = path.join(root, "reqseq-workspace.yaml");
  const text = (await fs.readFile(file, "utf8")).replace(/^reqseq-version: .*\n/m, "");
  await fs.writeFile(file, pinned === null ? text : `${text}reqseq-version: ${pinned}\n`);
  return root;
}

test("[SR-255/AK-dt1j] [SR-255/AK-k0qq] [SR-161/AK-hbxy] Settings show the pinned ReqSeq version and pin the running one after a confirmation", async ({
  page,
}) => {
  const folder = await scratch();
  const root = await pinnedWorkspace(folder.dir, "0.0.1");
  const server = await startUi(root);
  try {
    const run = runOn(root);
    const [status, info] = await Promise.all([run("workspace.status"), run("tool.info")]);
    const running = info.versions.cli;
    const warning = status.problems?.find((p) => p.code === "workspace.pinned-version-mismatch");
    expect(warning?.severity).toBe("warning");
    expect(status.next?.map((s) => s.command)).toEqual(["workspace.pinVersion"]);

    await open(page, server.url, "/w/settings");
    const card = page.getByRole("region", { name: "ReqSeq version for this workspace" });
    await expect(card.locator("[data-pinned]")).toHaveText(`0.0.1 you use ${running}`);
    await expect(card.locator(".spin .notice.wwarn")).toHaveText(warning?.message ?? "");
    const state = page
      .getByRole("navigation", { name: "Settings" })
      .getByRole("link", { name: /^Workspace/ });
    await expect(state).toHaveText("Workspace ReqSeq version differs");

    // The button asks first; Cancel writes nothing.
    const file = path.join(root, "reqseq-workspace.yaml");
    const before = await fs.readFile(file, "utf8");
    await card.getByRole("button", { name: `Pin ReqSeq ${running}` }).click();
    const confirm = card.getByRole("group", { name: "Pin ReqSeq version" });
    await expect(confirm).toContainText(
      `Everyone who works on this workspace, and its pipeline, then needs ReqSeq ${running}.`,
    );
    expect(await violations(page)).toEqual([]);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toHaveCount(0);
    expect(await fs.readFile(file, "utf8")).toBe(before);

    await card.getByRole("button", { name: `Pin ReqSeq ${running}` }).click();
    await confirm.getByRole("button", { name: `Pin ReqSeq ${running}` }).click();
    await expect(card.getByRole("status")).toContainText("reqseq-workspace.yaml");
    // The answer takes the focus, as every answer of a command on a workspace page.
    await expect(card.locator(".notice.wok")).toBeFocused();
    expect(await fs.readFile(file, "utf8")).toBe(
      before.replace("reqseq-version: 0.0.1", `reqseq-version: ${running}`),
    );
    await expect(card.locator("[data-pinned]")).toHaveText(`${running} the version you use`);
    await expect(card.locator(".spin .notice.wwarn")).toHaveCount(0);
    await expect(state).not.toContainText("ReqSeq version");
    expect((await run("tool.info")).workspace.pinnedVersion).toBe(running);
  } finally {
    await server.close();
    await folder.done();
  }
});

test("[SR-255/AK-dt1j] a pinned ReqSeq version newer than the running one is a warning without the button to pin", async ({
  page,
}) => {
  const folder = await scratch();
  const root = await pinnedWorkspace(folder.dir, "99999.0.0");
  const server = await startUi(root);
  try {
    const status = await runOn(root)("workspace.status");
    const warning = status.problems?.find((p) => p.code === "workspace.pinned-version-mismatch");
    expect(status.next).toBeUndefined();

    await open(page, server.url, "/w/settings");
    const card = page.getByRole("region", { name: "ReqSeq version for this workspace" });
    await expect(card.locator(".spin .notice.wwarn")).toHaveText(warning?.message ?? "");
    await expect(card.getByRole("button", { name: /^Pin ReqSeq/ })).toHaveCount(0);

    await open(page, server.url, "/w/problems");
    const row = page.locator('.plist[data-severity="warning"] li', { hasText: warning?.message ?? "" });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("link", { name: "Pin ReqSeq version" })).toHaveCount(0);
  } finally {
    await server.close();
    await folder.done();
  }
});

test("[SR-255/AK-g2kw] a workspace without a pinned ReqSeq version shows the info in Problems, with the step to pin it", async ({
  page,
}) => {
  const folder = await scratch();
  const root = await pinnedWorkspace(folder.dir, null);
  const server = await startUi(root);
  try {
    const check = await runOn(root)("workspace.check", { severity: "info" });
    const info = check.problems.find((p) => p.code === "workspace.pinned-version-missing");
    expect(info?.severity).toBe("info");
    expect(check.next?.[0]?.command).toBe("workspace.pinVersion");

    await open(page, server.url, "/w/problems");
    const row = page.locator('.plist[data-severity="info"] li', { hasText: info?.message ?? "" });
    await expect(row).toContainText("reqseq-workspace.yaml");
    await row.getByRole("link", { name: "Pin ReqSeq version" }).click();
    await drawn(page, "/w/settings/workspace");
    const card = page.getByRole("region", { name: "ReqSeq version for this workspace" });
    await expect(card.locator("[data-pinned]")).toContainText("None pinned");
    await expect(card.locator(".spin .notice")).toHaveText(info?.message ?? "");
    await expect(card.getByRole("button", { name: /^Pin ReqSeq / })).toBeVisible();
  } finally {
    await server.close();
    await folder.done();
  }
});

test("[SR-270/AK-b4sq] [SR-270/AK-vv1p] the practices are offered unchecked, written at the Git root when checked, and every file is listed", async ({
  page,
}) => {
  const folder = await scratch();
  const server = await startUi();
  try {
    const twin = path.join(folder.dir, "twin");
    await gitRoot(twin);
    const expected = await initAsUi({
      path: path.join(twin, "spec"),
      name: "Spec",
      skill: false,
      practices: true,
    });
    expect(expected.practices?.path).toBe("../reqseq-practices");

    const repo = path.join(folder.dir, "repo");
    await gitRoot(repo);
    await page.goto(server.url);
    await drawn(page, "/w/open");
    const card = page.getByRole("region", { name: "Create a workspace" });
    await moreOptions(card);
    const box = card.getByLabel("Write the practices for requirements work");
    await expect(box).not.toBeChecked();
    await expect(box).toHaveAccessibleDescription(
      /Without Git, or when something named reqseq-practices is there already, no folder is written\./,
    );
    // Unchecked, nothing named reqseq-practices is written (AK3).
    await create(page, { folder: path.join(repo, "plain"), name: "Plain" });
    await expect(workspaceName(page)).toHaveText("Plain");
    await expect(fs.lstat(path.join(repo, "reqseq-practices"))).rejects.toThrow();

    // The page stays on the workspaces page, in the frame of the new workspace, with the form for the next one.
    await drawn(page, "/w/open");
    await create(page, { folder: path.join(repo, "spec"), name: "Spec", practices: true });
    await expect(workspaceName(page)).toHaveText("Spec");
    const out = page.getByRole("region", { name: "Create a workspace" }).getByRole("status");
    await expect(out.locator("> p").first()).toHaveText(expected.answer);
    await expect(out.getByRole("list", { name: "Files written" }).getByRole("listitem")).toHaveText(
      expected.files,
    );
    expect(await fs.readdir(path.join(repo, "reqseq-practices"))).toContain("reqseq-workspace.yaml");
  } finally {
    await server.close();
    await folder.done();
  }
});
