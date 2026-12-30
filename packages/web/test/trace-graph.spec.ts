// The trace graph on fixtures that have what the copy of the specification has not: a cycle, a target that is not on
// this machine, every verification status, and variants.
import path from "node:path";
import type { Page } from "@playwright/test";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { Run } from "./start-ui.js";
import { runOn, startUi } from "./start-ui.js";
import { drawn, expect, open, test } from "./fixtures.js";

/** Runs `use` with the UI server on a temporary copy of `fixture`, whose workspace file lies in `folder`. */
async function on(
  fixture: string,
  use: (ui: { readonly url: string; readonly run: Run }) => Promise<void>,
  folder = ".",
): Promise<void> {
  const workspace = await createFixtureWorkspace({ fixture });
  const root = path.join(workspace.root, folder);
  const server = await startUi(root);
  try {
    await use({ url: server.url, run: runOn(root) });
  } finally {
    await server.close();
    await workspace.cleanup();
  }
}

/** The full block of the element whose title is `title`. */
const block = (page: Page, title: string) =>
  page.locator(".gblock[data-id]").filter({ has: page.locator(".gt").getByText(title, { exact: true }) });
const strips = (page: Page) => page.locator(".gblock.slim");
const group = (page: Page, name: string) =>
  page.locator(".ggroups section").filter({ has: page.getByRole("heading", { level: 3, name }) });

test("the graph of an element in a cycle ends, with one full block for each element", async ({ page }) => {
  await on("SR-090/cycle", async ({ url, run }) => {
    const { partial = [] } = await run("element.list", { fields: ["title"] });
    for (const { id } of partial) {
      const { nodes } = await run("trace.graph", { ref: id, allLevels: true, meanings: ["derivation"] });
      await open(page, url, `/graph/${id}`);
      const shown = await page
        .locator(".gblock[data-id]")
        .evaluateAll((all) => all.map((x) => x.getAttribute("data-id") ?? ""));
      expect(shown.sort()).toEqual(nodes.map((n) => n.id).sort());
    }
  });
});

test("without a derivation in the metamodel the relations stand below, a target not on this machine without a link", async ({
  page,
}) => {
  await on(
    "SR-089/missing-targets",
    async ({ url }) => {
      await open(page, url, "/graph/SR-c4d5e6f7a8b9");
      await expect(page.locator(".gblock[data-id]")).toHaveCount(1);
      await expect(group(page, "Derives from").getByRole("link")).toHaveCount(2);
      const row = group(page, "Based on").locator(".grow");
      await expect(row).toContainText("not accessible");
      await expect(group(page, "Based on").getByRole("link")).toHaveCount(0);
      await expect(
        page.getByText("A repository of the workspace is not on this machine", { exact: false }),
      ).toBeVisible();
    },
    "system",
  );
});

test("a block says its verification in words, and an open requirement what it waits for", async ({
  page,
}) => {
  await on("SR-136/graph", async ({ url, run }) => {
    await open(page, url, "/graph/N-00a001");
    const { nodes } = await run("trace.graph", {
      ref: "N-00a001",
      allLevels: true,
      meanings: ["derivation"],
      view: "core",
    });
    const words: Readonly<Record<string, string>> = {
      verified: "Verified: ",
      indirect: "Verified through children: ",
      open: "Not yet verified: ",
      failed: "Failed: ",
      outdated: "Evidence outdated: ",
    };
    for (const node of nodes) {
      const status = node.verification?.[0]?.status;
      if (status !== undefined) {
        const box = page.locator(`.gblock[data-id="${node.id}"]`);
        await expect(box).toContainText(words[status] ?? "?");
        await expect(box).toHaveClass(new RegExp(`\\b${status}\\b`));
      }
    }
    await expect(block(page, "Show reading 10")).toContainText("waits for Show reading 10 in detail");
    // The legend names the fills the picture has, no others.
    await expect(page.locator(".glegend")).toContainText("failed");
    await expect(page.locator(".glegend")).not.toContainText("through its children");
  });
});

test("superseded children are struck through, and a switch hides them", async ({ page }) => {
  await on("SR-136/graph", async ({ url }) => {
    await open(page, url, "/graph/SR-00b101");
    const old = block(page, "Show the old gusts");
    await expect(old).toContainText("Obsolete");
    await expect(old.locator(".gt")).toHaveCSS("text-decoration-line", "line-through");
    const toggle = page.getByLabel("Show superseded (1)");
    await expect(toggle).toBeChecked();
    // The mark stays when the page is drawn again.
    await block(page, "Show wind speed").click();
    await toggle.uncheck();
    await drawn(page, "/graph/SR-00b101?superseded=hide");
    await expect(old).toHaveCount(0);
    await expect(block(page, "Show wind speed")).toHaveAttribute("aria-pressed", "true");
    // What the picture leaves out stands below it.
    await page.keyboard.press("Escape");
    await expect(group(page, "Other children")).toContainText("Show the old gusts");
    await toggle.check();
    await expect(old).toBeVisible();
    // No switch where it would change nothing.
    await open(page, url, "/graph/SR-00b111");
    await expect(page.getByLabel(/^Show superseded/)).toHaveCount(0);
  });
});

test("two relations are one block that names both, and a link past the element in the middle has its own row", async ({
  page,
}) => {
  await on("SR-136/graph", async ({ url, run }) => {
    const add = (source: string, kind: string, target: string) =>
      run("relation.add", { source, kind, target });
    await add("SR-00b111", "refines", "SR-00b101");
    await add("SR-00b101", "derives-from", "N-00a001");
    await add("SR-00b112", "derives-from", "N-00a001");
    await open(page, url, "/graph/SR-00b101");
    await expect(block(page, "Show wind speed").locator(".rel")).toHaveText(
      /^(Derives from and refines|Refines and derives from) Show the wind$/,
    );
    await expect(page.locator(".gpast")).toHaveText("Direct links past Show the wind");
    await expect(strips(page)).toHaveCount(2);
    await expect(strips(page).filter({ hasText: "also derives from See the weather" })).toContainText(
      "Show wind direction",
    );
    await expect(strips(page).filter({ hasText: "also derived by Show wind direction" })).toContainText(
      "See the weather",
    );
  });
});

test("a relation whose target changed since says so", async ({ page }) => {
  await on("SR-136/graph", async ({ url, run }) => {
    const { fileSha256 } = await run("element.get", { ref: "SR-00b101" });
    await run("element.update", {
      ref: "SR-00b101",
      text: "The station shows the wind, also at night.",
      expectedFileSha256: fileSha256,
    });
    await open(page, url, "/graph/SR-00b101");
    await expect(block(page, "Show wind speed").locator(".rel")).toHaveText(
      "Derives from Show the wind, changed since",
    );
  });
});

test("other parents are those of the chosen view", async ({ page }) => {
  await on("SR-043/example", async ({ url, run }) => {
    // The variant Coast excludes "Measure the wind".
    await run("relation.add", { source: "SR-0000000000a4", kind: "derives-from", target: "SR-0000000000a2" });
    await run("relation.add", { source: "SR-0000000000a4", kind: "derives-from", target: "SR-0000000000a3" });
    await open(page, url, "/graph/SR-0000000000a3");
    await expect(block(page, "Show the temperature")).toContainText("other parents: Measure the wind");
    await open(page, url, "/q/overview");
    await page.getByRole("combobox", { name: "View" }).selectOption({ label: "Coast" });
    await open(page, url, "/graph/SR-0000000000a3");
    await expect(block(page, "Show the temperature")).toBeVisible();
    await expect(block(page, "Show the temperature")).not.toContainText("other parents");
  });
});

test("a click marks what an element comes from and leads to, and a second one, an empty spot or Esc ends it", async ({
  page,
}) => {
  await on("SR-136/graph", async ({ url }) => {
    await open(page, url, "/graph/N-00a001");
    const parent = block(page, "Show reading 10");
    const child = block(page, "Show reading 10 in detail");
    const other = block(page, "Show reading 1");
    await parent.click();
    await page.mouse.move(0, 0);
    await expect(parent).toHaveClass(/\bsame\b/);
    await expect(child).toHaveClass(/\bon\b.*\bnear\b/);
    await expect(block(page, "See the weather")).toHaveClass(/\bon\b/);
    await expect(other).not.toHaveClass(/\bon\b/);
    await expect(page.locator(".garound h2")).toContainText("Show reading 10");
    await parent.click();
    await expect(parent).toHaveAttribute("aria-pressed", "false");
    await parent.click();
    await page.locator(".gheads").click({ position: { x: 5, y: 5 } });
    await expect(parent).toHaveAttribute("aria-pressed", "false");
    // By keyboard: the focus shows it for a moment, Enter keeps it, Esc ends it.
    await child.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(child).toBeFocused();
    await expect(child).toHaveClass(/\bsame\b/);
    await expect(child).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Enter");
    await expect(child).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(child).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".garound h2")).toContainText("See the weather");
    // A double click makes it the centre.
    await parent.dblclick();
    await expect(page.locator(".gblock.root .gt")).toHaveText("Show reading 10");
  });
});

test("an address of the earlier graph opens this one, and an element without relations says so", async ({
  page,
}) => {
  await on("SR-136/graph", async ({ url, run }) => {
    await open(page, url, "/graph/N-00a001?depth=2&chain=1&evidence=1");
    await expect(page.locator(".gblock[data-id]")).toHaveCount(12);
    const { element } = await run("element.create", { type: "need", title: "Stand alone" });
    await open(page, url, `/graph/${element.shortId}`);
    await expect(page.getByText("Nothing is linked to it yet.")).toBeVisible();
  });
});
