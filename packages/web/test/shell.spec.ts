// The foundation every page stands on: the token from the address, the headers of every call, the one event
// stream of the browser, and a change of the workspace outside the page.
import { write } from "./editor.js";
import { drawn, expect, open as openIn, test } from "./fixtures.js";

test("the page takes the token from the address and keeps it out of every request line", async ({
  page,
  ui,
}) => {
  const urls: string[] = [];
  const headers: Record<string, string>[] = [];
  page.on("request", (r) => {
    urls.push(r.url());
    if (new URL(r.url()).pathname.startsWith("/api/")) {
      headers.push(r.headers());
    }
  });
  await page.goto(ui.server.url);
  await drawn(page, "/q/overview");
  expect(page.url()).not.toContain(ui.server.token);
  expect(await page.evaluate(() => sessionStorage.getItem("reqseq.token"))).toBe(ui.server.token);
  expect(urls.filter((u) => u.includes(ui.server.token))).toEqual([]);
  expect(headers.length).toBeGreaterThan(0);
  for (const h of headers) {
    expect(h["authorization"]).toBe(`Bearer ${ui.server.token}`);
  }
  expect(headers.filter((h) => h["x-reqseq-workspace"] !== undefined).length).toBe(headers.length - 1);
});

test("without a token the page says what to open and calls nothing", async ({ page, ui }) => {
  const calls: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) {
      calls.push(r.url());
    }
  });
  await page.goto(ui.server.url.replace(/#.*$/, ""));
  await expect(
    page.getByRole("heading", { level: 1, name: "Open the address reqseq ui printed" }),
  ).toBeVisible();
  expect(calls).toEqual([]);
});

test("a refused token gets the same message", async ({ page, ui }) => {
  await page.goto(ui.server.url.replace(/#token=.*$/, "#token=not-the-token"));
  await expect(
    page.getByRole("heading", { level: 1, name: "Open the address reqseq ui printed" }),
  ).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("reqseq.token"))).toBeNull();
});

test("the tabs of a browser share one event stream", async ({ context, ui }) => {
  const streams: string[] = [];
  context.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/events") {
      streams.push(r.url());
    }
  });
  const first = await context.newPage();
  await first.goto(ui.server.url);
  await drawn(first, "/q/overview");
  // A second tab gets the generation of the open workspace from the first one.
  const second = await context.newPage();
  await second.goto(ui.server.url);
  await drawn(second, "/q/overview");
  expect(streams).toHaveLength(1);
  // When the first tab closes, the second one reads the stream.
  await first.close();
  await expect.poll(() => streams.length).toBe(2);
});

test("a change outside the page shows without a reload", async ({ page, open, ui }) => {
  const { partial = [] } = await ui.run("element.list", { limit: 1, fields: ["identifier", "title"] });
  const target = partial[0];
  if (target === undefined) {
    throw new Error("The workspace has no element");
  }
  const ref = target.identifier ?? target.shortId;
  await open(`/e/${encodeURIComponent(ref)}`);
  const before = await ui.run("element.get", { ref });
  const changed = `${before.element.title} (changed outside)`;
  await ui.run("element.update", { ref, title: changed, expectedFileSha256: before.fileSha256 });
  try {
    await expect(page.getByRole("heading", { level: 1, name: changed })).toBeVisible();
    // The element the server named as changed lights up once.
    await expect(page.locator("#card.fresh")).toBeAttached();
  } finally {
    const after = await ui.run("element.get", { ref });
    await ui.run("element.update", {
      ref,
      title: before.element.title,
      expectedFileSha256: after.fileSha256,
    });
  }
});

test("a change made in one tab shows in the other tabs, and is read once in its own", async ({
  page,
  open,
  context,
  ui,
}) => {
  const { partial = [] } = await ui.run("element.list", { limit: 1, fields: ["title"] });
  const { shortId = "", title = "" } = partial[0] ?? {};
  await open(`/e/${shortId}`);
  const other = await context.newPage();
  await openIn(other, ui.server.url, `/e/${shortId}`);
  let reads = 0;
  page.on("request", (r) => {
    reads += new URL(r.url()).pathname === "/api/metamodel.get" ? 1 : 0;
  });
  const save = async (text: string): Promise<void> => {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await write(page.getByRole("textbox", { name: "Title", exact: true }), text);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".ehead h1")).toHaveText(text);
    await expect(other.locator(".ehead h1")).toHaveText(text);
  };
  await save(`${title} (changed in a tab)`);
  // The other tab waited longer for its read than the first one would for a second read.
  expect(reads).toBe(1);
  await save(title);
});

test("in the desktop shell on macOS a hairline in the colour of the line beside the rail runs under the title bar, and nowhere else", async ({
  page,
  ui,
}) => {
  const line = async (): Promise<string> =>
    page.evaluate(() => getComputedStyle(document.documentElement, "::before").backgroundColor);
  // The colour of the line between the rail and the list (`--line`), resolved the same way.
  const rail = async (): Promise<string> =>
    page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.background = "var(--line)";
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return colour;
    });
  const frame = async (platform?: string): Promise<string | undefined> => {
    const other = await page.context().newPage();
    if (platform !== undefined) {
      await other.addInitScript((name) => {
        Object.assign(globalThis, { isTauri: true });
        Object.defineProperty(navigator, "platform", { get: () => name });
      }, platform);
    }
    await other.goto(ui.server.url);
    await drawn(other, "/q/overview");
    const value = await other.evaluate(() => document.documentElement.dataset["frame"]);
    await other.close();
    return value;
  };
  // A browser, and the shell on Windows and Linux, which draw their own frame.
  expect(await frame()).toBeUndefined();
  expect(await frame("Win32")).toBeUndefined();
  expect(await frame("Linux x86_64")).toBeUndefined();
  await page.goto(ui.server.url);
  await drawn(page, "/q/overview");
  // The shell's web view on macOS: Tauri's marker and a Mac platform.
  await page.addInitScript(() => {
    Object.assign(globalThis, { isTauri: true });
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
  });
  await page.reload();
  await drawn(page, "/q/overview");
  expect(await page.evaluate(() => document.documentElement.dataset["frame"])).toBe("mac");
  expect(await line()).toBe(await rail());
});
