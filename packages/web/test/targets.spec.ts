// Relations whose other end is not here: the element page and the matrix word them as the HTML export does
// (`relationText`) and give no link. On fixture workspaces with a repository that is not on this machine, a
// missing element and a copied element file.
import fs from "node:fs/promises";
import type { FixtureWorkspace } from "@reqseq/testkit";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { Page } from "@playwright/test";
import { expect, open, test } from "./fixtures.js";
import { startUi } from "./start-ui.js";

/** Runs `use` with the UI on the workspace in `system/` of the fixture `name`, changed by `prepare`. */
async function withUi(
  name: string,
  prepare: (fixture: FixtureWorkspace) => Promise<void>,
  use: (url: string) => Promise<void>,
): Promise<void> {
  const fixture = await createFixtureWorkspace({ fixture: name });
  await prepare(fixture);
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
  const prepare = async (fixture: FixtureWorkspace): Promise<void> => {
    await fs.rm(fixture.path("system/needs/N-2c3d4e5f6a7b.md"));
    // The UUID of the need "Gusts visible" a second time, in the repository that is not here.
    const file = "system/requirements/SR-c4d5e6f7a8b9.md";
    const content = await fs.readFile(fixture.path(file), "utf8");
    const far = "see-also:\n  - { id: 7d2c9e4f-1a3b-4c5d-8e6f-0a1b2c3d4e5f, repository: vault }\n";
    await fixture.write(file, content.replace(/see-also:\r?\n/, far));
  };
  await withUi("SR-089/missing-targets", prepare, async (url) => {
    await expectUnlinked(page, url, "SR-f7a8b9", [
      "UNKNOWN-39dbb8, repository vault, not accessible",
      "3b8e1f2a-6c4d-4e7f-9a1b-2c3d4e5f6a7b, not found",
    ]);
    // The relation properties on the card too.
    await open(page, url, "/e/SR-f7a8b9");
    await expect(
      page.locator(".card dd", { hasText: "3b8e1f2a-6c4d-4e7f-9a1b-2c3d4e5f6a7b, not found" }),
    ).toHaveCount(2);
    await expect(
      page.locator(".card dd", {
        hasText: "UNKNOWN-3d4e5f, repository vault, not accessible, Gusts visible",
      }),
    ).toHaveCount(1);
  });
});

test("[SR-088/AK-d138] a relation to a UUID that two files carry is marked as ambiguous", async ({
  page,
}) => {
  await withUi(
    "SR-088/copied-file",
    () => Promise.resolve(),
    async (url) => {
      await expectUnlinked(page, url, "SR-0fcab6", ["in several files"]);
    },
  );
});
