// Relations whose other end is not here: the element page and the matrix word them as the HTML export does
// (`relationText`) and give no link. On fixture workspaces with a repository that is not on this machine, a
// missing element and a copied element file.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { Page } from "@playwright/test";
import { expect, open, test } from "./fixtures.js";
import { startUi } from "./start-ui.js";

/** Runs `use` with the UI on the workspace in `system/` of the fixture `name`, without the files `gone`. */
async function withUi(
  name: string,
  gone: readonly string[],
  use: (url: string) => Promise<void>,
): Promise<void> {
  const fixture = await createFixtureWorkspace({ fixture: name });
  await Promise.all(gone.map((file) => fs.rm(fixture.path(file))));
  const server = await startUi(fixture.path("system"));
  try {
    await use(server.url);
  } finally {
    await server.close();
    await fixture.cleanup();
  }
}

/** The page of `ref` shows each of `texts` among its outgoing relations, without a link. */
async function expectUnlinked(page: Page, url: string, ref: string, texts: readonly string[]): Promise<void> {
  await open(page, url, `/e/${ref}`);
  const left = page.locator(".col-left");
  for (const text of texts) {
    await expect(left.locator(".node.bad", { hasText: text })).not.toHaveCount(0);
    await expect(left.locator("a.node", { hasText: text })).toHaveCount(0);
  }
  await open(page, url, "/matrix?type=system-requirement");
  const row = page.locator(".matrix tbody tr", { has: page.locator(`.rowh a[href*="${ref}"]`) });
  for (const text of texts) {
    await expect(row.locator("span.chip.bad", { hasText: text })).not.toHaveCount(0);
  }
}

test("[SR-006/AK-fbb3] a relation into a repository that is not on this machine names the end of the UUID and the repository", async ({
  page,
}) => {
  await withUi("SR-089/missing-targets", ["system/needs/N-2c3d4e5f6a7b.md"], async (url) => {
    await expectUnlinked(page, url, "SR-f7a8b9", [
      "UNKNOWN-39dbb8, repository vault, not accessible",
      "3b8e1f2a-6c4d-4e7f-9a1b-2c3d4e5f6a7b, not found",
    ]);
    // The relation properties on the card too.
    await open(page, url, "/e/SR-f7a8b9");
    await expect(
      page.locator(".card dd", { hasText: "3b8e1f2a-6c4d-4e7f-9a1b-2c3d4e5f6a7b, not found" }),
    ).toHaveCount(2);
  });
});

test("[SR-088/AK-d138] a relation to a UUID that two files carry is marked as ambiguous", async ({
  page,
}) => {
  await withUi("SR-088/copied-file", [], async (url) => {
    await expectUnlinked(page, url, "SR-0fcab6", ["in several files"]);
  });
});
