// The policy a page of the HTML export adds before Mermaid draws (`page-script.ts` in core), in Chromium by `file://`:
// diagrams that name a file, put into the written page past the check of the export (`mermaidRisk`), load nothing.
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { Workspace, invoke } from "@reqseq/core";
import { createFixtureWorkspace } from "@reqseq/testkit";

const ID = "23523523-0000-4000-8000-000000000001";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const HARMLESS = "sequenceDiagram\n  A->>B: harmless";
/** Diagrams that load `url` while Mermaid draws them, each in its own way. */
const loading = (url: string): string[] => [
  `flowchart TD\n  A@{ img: "${url}", w: 60, h: 60 } --> B`,
  `sequenceDiagram\n  participant A\n  properties A: {"class":"x","icon":"${url}"}\n  A->>A: x`,
  `stateDiagram-v2\n  A --> B\n  classDef c background-image:url(${url})\n  class A c`,
];

/** Opens `file`, changes the theme, and gives the files loaded from outside `site` and what the page shows. */
const opened = async (browser: Browser, file: string, site: string) => {
  const page = await browser.newPage({ colorScheme: "light" });
  try {
    const outside: string[] = [];
    page.on("requestfinished", (request) => {
      if (request.url().startsWith("file:") && !request.url().startsWith(pathToFileURL(site).href)) {
        outside.push(path.posix.basename(request.url()));
      }
    });
    await page.goto(pathToFileURL(file).href);
    const drawing = page.locator("img.rq-diagram-image").last();
    await expect(drawing).toBeVisible();
    const light = await drawing.getAttribute("src");
    await page.locator("starlight-theme-select select").first().selectOption("dark");
    await expect(drawing).not.toHaveAttribute("src", light ?? "");
    const own = await page
      .getByRole("img", { name: "own" })
      .evaluate((image) => (image as HTMLImageElement).naturalWidth);
    return { outside: outside.length > 0, own };
  } finally {
    await page.close();
  }
};

test("[SR-235/AK-f3tk] loads no file for a diagram, also when the check of the export lets it through", async ({
  browser,
}) => {
  const fixture = await createFixtureWorkspace({
    fixture: "SR-004/one-repository",
    files: {
      "requirements/SR-000000000001.md": `---\nid: ${ID}\ntype: system-requirement\nstatus: draft\ntitle: Diagram\n---\n\n![own](files/own.png)\n\n\`\`\`mermaid\n${HARMLESS}\n\`\`\`\n`,
    },
  });
  const workspace = new Workspace(fixture.root);
  try {
    await fs.mkdir(path.join(fixture.root, "requirements", "files"), { recursive: true });
    await fs.writeFile(path.join(fixture.root, "requirements", "files", "own.png"), PNG);
    const outside = path.join(fixture.root, "outside.png");
    await fs.writeFile(outside, PNG);
    const site = path.join(fixture.root, "site");
    await invoke("html.export", { output: site }, { workspace });

    const file = path.join(site, "elements", `${ID}.html`);
    const html = await fs.readFile(file, "utf8");
    const block = /<pre[^>]*data-rq-diagram[^>]*>[\s\S]*?<\/pre>/u.exec(html)?.[0] ?? "";
    const text = HARMLESS.replace(">>", "&gt;&gt;");
    expect(block).toContain(text);
    // The harmless diagram stays the last one, so it is drawn after the others.
    const others = loading(pathToFileURL(outside).href).map((source) => block.replace(text, () => source));
    await fs.writeFile(
      file,
      html.replace(block, () => [...others, block].join("\n")),
    );
    expect(await opened(browser, file, site)).toEqual({ outside: false, own: 1 });

    // Without the policy the same page loads the file.
    const script = path.join(site, "assets", "reqseq.js");
    const written = await fs.readFile(script, "utf8");
    await fs.writeFile(script, written.replace("img-src data:;", ""));
    expect(await opened(browser, file, site)).toEqual({ outside: true, own: 1 });
  } finally {
    await workspace.close();
    await fixture.cleanup();
  }
});
