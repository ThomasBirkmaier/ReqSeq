// Links typed into a text on a workspace of two repositories (fixtures/SR-005/cross-repository): what the page
// writes into the file of the element.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { Page } from "@playwright/test";
import { write } from "./editor.js";
import { expect, open, test } from "./fixtures.js";
import { runOn, startUi } from "./start-ui.js";

/** The need "Gusts stand out" in `platform`; the requirement edited lies in `system`. */
const NEED = "N-9c0d1e";
const REQUIREMENT = "SR-7b9d0f";

/** Types `[[` and `query` into the text and picks the hit titled `title`. */
async function link(page: Page, query: string, title: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(` [[${query}`);
  await expect(page.getByRole("option", { name: title })).toBeVisible();
  await page.keyboard.press("Enter");
}

test("[SR-005/AK-spnq] a link typed into a text shows the short ID of a target in another repository, and the title of one in its own", async ({
  page,
}) => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-005/cross-repository" });
  const root = workspace.path("system");
  const run = runOn(root);
  const own = await run("element.create", { type: "system-requirement", title: "Show the wind" });
  const server = await startUi(root);
  try {
    const text = page.getByRole("textbox", { name: "Text", exact: true });
    await open(page, server.url, `/e/${REQUIREMENT}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await write(text, "See");
    await link(page, "Gusts", "Gusts stand out");
    await link(page, "wind", "Show the wind");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".wr-bar")).toHaveCount(0);
    const { element } = await run("element.get", { ref: REQUIREMENT });
    expect(element.text).toMatch(
      /^See \[N-9c0d1e\]\(reqseq:[^)]*[?&]repository=platform[^)]*\) \[Show the wind\]\(reqseq:[^)]*\)\n$/,
    );
    const file = await fs.readFile(path.join(root, "requirements", "SR-1a3c5e7b9d0f.md"), "utf8");
    expect(file).toContain(`[${NEED}](reqseq:`);
    expect(file).not.toContain("Gusts stand out");

    // A new element is written into the main repository, `system`.
    await open(page, server.url, "/new?type=system-requirement");
    await write(page.getByRole("textbox", { name: "Title", exact: true }), "Warn of the wind");
    await write(text, "See");
    await link(page, "Gusts", "Gusts stand out");
    await link(page, "wind", "Show the wind");
    await expect(text.getByRole("link")).toHaveText([NEED, "Show the wind"]);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator(".wr-bar")).toHaveCount(0);
    const made = await run("element.search", { query: "Warn of the wind", fields: ["title"] });
    const { element: created } = await run("element.get", { ref: made.hits[0]?.id ?? "" });
    expect(created.repository).toBe(own.element.repository);
    expect(created.text).toMatch(
      /^See \[N-9c0d1e\]\(reqseq:[^)]*[?&]repository=platform[^)]*\) \[Show the wind\]\(reqseq:[^)]*\)\n$/,
    );
  } finally {
    await server.close();
    await workspace.cleanup();
  }
});
