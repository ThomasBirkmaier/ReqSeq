// The fixtures of the tests of the Markdown editor: they build the page that shows it (`page.ts`) as the product's
// pages are built, and serve it with the UI server, so the page has the policy of the product (ADR-0020).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { test as base, expect } from "@playwright/test";
import { createUiServer } from "@reqseq/api";
import { build } from "vite";
import { isLoopback } from "../contract.js";
import { runner } from "../start-ui.js";
import type { Pages, Shown } from "./page.js";

/**
 * Chromium 156 names each event handler in the HTML it parses, also in a document that is never shown, where none can
 * run (`DOMParser`, `template`); later versions do not. That none runs is a check of its own in the test that pastes.
 */
const NEVER_RUN = "Executing inline event handler violates the following Content Security Policy directive";

export type PagesWindow = Window & { readonly pages: Pages };

export const test = base.extend<
  { show: (...all: readonly Shown[]) => Promise<void>; markdown: (at?: number) => Promise<string> },
  { pages: { readonly folder: string; readonly url: string } }
>({
  pages: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures from the first parameter.
    async ({}, use) => {
      const folder = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-editor-"));
      await build({
        configFile: path.join(import.meta.dirname, "..", "..", "vite.config.ts"),
        root: import.meta.dirname,
        logLevel: "warn",
        build: { outDir: folder, emptyOutDir: true },
      });
      const server = await createUiServer({ pages: folder, runner });
      await use({ folder, url: server.url.replace(/#.*$/u, "") });
      await server.close();
      await fs.rm(folder, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  // Every test ends without a message on the console, a refusal of the policy among them, and without a request to
  // another machine.
  page: async ({ page, pages }, use) => {
    const messages: string[] = [];
    page.on("console", (message) => {
      if (!message.text().startsWith(NEVER_RUN)) {
        messages.push(message.text());
      }
    });
    page.on("pageerror", (error) => messages.push(String(error)));
    page.on("request", (request) => {
      if (/^https?:/u.test(request.url()) && !isLoopback(new URL(request.url()))) {
        messages.push(`request to ${request.url()}`);
      }
    });
    await page.goto(pages.url);
    await page.waitForFunction(() => "pages" in window);
    await use(page);
    expect(messages).toEqual([]);
  },
  show: async ({ page }, use) => {
    await use((...all) =>
      page.evaluate((shown) => (window as unknown as PagesWindow).pages.show(...shown), [...all]),
    );
  },
  markdown: async ({ page }, use) => {
    await use(async (at = 0) => {
      await settled(page);
      return page.evaluate((i) => (window as unknown as PagesWindow).pages.editors()[i]?.markdown ?? "", at);
    });
  },
});

/** Two frames later the editor has heard of what the browser did. */
const settled = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

/**
 * Presses a key of the editor, `Mod` being the key it takes on the system the browser names, which is not always the
 * one it runs on.
 */
export const press = async (page: Page, key: string): Promise<void> => {
  const isMac = await page.evaluate(() => /Mac|iP(?:hone|[oa]d)/u.test(navigator.platform));
  await settled(page);
  await page.keyboard.press(key.replace("Mod", isMac ? "Meta" : "Control"));
};

/** Pastes as the browser does it, with what another program put on the clipboard. */
export const paste = async (page: Page, data: Readonly<Record<string, string>>): Promise<void> => {
  await settled(page);
  await page.evaluate((given) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(given)) {
      clipboardData.setData(type, value);
    }
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    document.activeElement?.dispatchEvent(event);
  }, data);
};

export { expect };
