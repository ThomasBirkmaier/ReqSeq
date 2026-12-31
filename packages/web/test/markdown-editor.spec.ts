// The Markdown editor (ADR-0022) as a person uses it: with the keyboard, the mouse and the clipboard, in the three
// browsers. What Markdown comes out is asked of the component. A composition can only be sent to Chromium; a real IME
// and a real screen reader need a person.
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { PagesWindow } from "./markdown-editor/fixtures.js";
import { expect, paste, press, test } from "./markdown-editor/fixtures.js";

const REFERENCE = "reqseq:11111111-1111-4111-8111-111111111111?version=n2:01cc119fda42fa03&repository=lib";
const TABLE = "| a | b |\n| --- | --- |\n| 1 | 2 |";

const field = (page: Page, name = "Text"): Locator => page.getByRole("textbox", { name, exact: true });
const bar = (page: Page): Locator => page.getByRole("toolbar", { name: "Format" });

/** What the first editor says of itself. */
const steps = (page: Page): Promise<{ undo: number; redo: number; changes: number; keys: string[] }> =>
  page.evaluate(() => {
    const { pages } = window as unknown as PagesWindow;
    const [editor] = pages.editors();
    return { undo: editor?.undoSteps ?? -1, redo: editor?.redoSteps ?? -1, ...pages.seen };
  });
const showMarkdown = (page: Page, on: boolean): Promise<void> =>
  page.evaluate((shown) => {
    (window as unknown as PagesWindow).pages.editors()[0]?.showMarkdown(shown);
  }, on);
const focus = (page: Page, at: "start" | "end"): Promise<void> =>
  page.evaluate((where) => {
    (window as unknown as PagesWindow).pages.editors()[0]?.focus(where);
  }, at);
const undo = (page: Page, does: "undo" | "redo"): Promise<void> =>
  page.evaluate((what) => {
    (window as unknown as PagesWindow).pages.editors()[0]?.[what]();
  }, does);

/** Marks `words` with a double click or, for several, by the mouse. */
const mark = async (page: Page, words: string): Promise<void> => {
  const box = await field(page).evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = node.nodeValue?.indexOf(text) ?? -1;
      if (at !== -1) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + text.length);
        const { left, right, top, height } = range.getBoundingClientRect();
        return { left, right, y: top + height / 2 };
      }
    }
    throw new Error(`no ${text}`);
  }, words);
  await page.mouse.move(box.left + 0.5, box.y);
  await page.mouse.down();
  await page.mouse.move((box.left + box.right) / 2, box.y);
  await page.mouse.move(box.right - 0.5, box.y);
  await page.mouse.up();
};

test("the component is loaded when a page asks for it", async ({ page, show }) => {
  const loaded = (): Promise<string[]> =>
    page.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => name));
  expect((await loaded()).filter((name) => /\/editor-[^/]*\.(?:js|css)$/u.test(name))).toEqual([]);
  await show({ markdown: "a" });
  expect((await loaded()).filter((name) => /\/editor-[^/]*\.(?:js|css)$/u.test(name))).toHaveLength(2);
});

test("a formatted text stands as on the page that shows it", async ({ page, show }) => {
  const markdown = [
    "Ein **fetter**, *kursiver* und ~~alter~~ Satz mit `code`, einem [Link](https://example.com) und\neinem Umbruch.  \nNeue Zeile.",
    "## Überschrift",
    "- eins\n- zwei\n  1. zwei eins\n  2. zwei zwei\n- drei",
    "- a\n\n- b\n\n  c",
    "> Ein Zitat\n>\n> mit zwei Absätzen",
    "Das Ende",
  ].join("\n\n");
  const boxes = (): Promise<unknown[]> =>
    page.locator(".prose").evaluate((root) =>
      [...root.querySelectorAll("p, li, h2, blockquote, strong, em, del, code, a")]
        // A paragraph alone in a tight item is only in the editor.
        .filter((each) => !(each.tagName === "P" && each.parentElement?.tagName === "LI"))
        .map((each) => {
          const { x, y, width, height } = each.getBoundingClientRect();
          const { color, fontSize, fontWeight, fontStyle, textDecorationLine } = getComputedStyle(each);
          const at = [x, y, width, height].map((value) => Math.round(value * 2) / 2);
          return [each.tagName, at, color, fontSize, fontWeight, fontStyle, textDecorationLine].join(" ");
        }),
    );
  await page.evaluate((text) => (window as unknown as PagesWindow).pages.showRead(text), markdown);
  const read = await boxes();
  await show({ markdown });
  expect(read.length).toBeGreaterThan(15);
  expect(await boxes()).toEqual(read);
});

test("what looks like Markdown gets its format while it is typed", async ({ page, show, markdown }) => {
  const cases: readonly (readonly [string, string])[] = [
    ["Das ist **fett** und *kursiv* und `x*y*z`.", "Das ist **fett** und *kursiv* und `x*y*z`."],
    ["~~alt~~ _neu_ __da__!", "~~alt~~ *neu* **da**!"],
    ["siehe [hier](https://e.com/a) nach", "siehe [hier](https://e.com/a) nach"],
    ["_my_var und __init__x", "\\_my\\_var und \\_\\_init\\_\\_x"],
    ["[x](https://e.com/_a_) (_neu_)", "[x](https://e.com/_a_) (*neu*)"],
    ["2*3*4 a_b_c", "2\\*3\\*4 a\\_b\\_c"],
    ["## Titel", "## Titel"],
    ["> Zitat", "> Zitat"],
  ];
  for (const [typed, written] of cases) {
    await show({});
    await field(page).focus();
    await page.keyboard.type(typed);
    // Core sets an escape only where a sign could mean something.
    expect((await markdown()).replaceAll(/\\(?=[*_])/gu, ""), typed).toBe(
      written.replaceAll(/\\(?=[*_])/gu, ""),
    );
  }
  await show({});
  await field(page).focus();
  await page.keyboard.type("_a_");
  await press(page, "Enter");
  await page.keyboard.type("> Zitat");
  await expect(field(page).locator("em")).toHaveText("a");
  await expect(field(page).locator("blockquote")).toHaveText("Zitat");
});

test("Backspace gives back what was typed before it got its format", async ({ page, show, markdown }) => {
  await show({});
  await field(page).focus();
  await page.keyboard.type("- ");
  await expect(field(page).locator("ul > li")).toHaveCount(1);
  await press(page, "Backspace");
  await expect(field(page).locator("ul")).toHaveCount(0);
  await expect(field(page)).toHaveText("- ");
  await page.keyboard.type("a");
  expect(await markdown()).toBe("\\- a");
});

test("lists: items, levels and the way out", async ({ page, show, markdown }) => {
  await show({});
  await field(page).focus();
  await page.keyboard.type("1. eins");
  await press(page, "Enter");
  await page.keyboard.type("zwei");
  await press(page, "Enter");
  await page.keyboard.type("darunter");
  await press(page, "Mod+]");
  expect(await markdown()).toBe("1. eins\n2. zwei\n   1. darunter");
  await press(page, "Enter");
  // The empty item goes up level by level.
  await press(page, "Enter");
  await page.keyboard.type("drei");
  expect(await markdown()).toBe("1. eins\n2. zwei\n   1. darunter\n3. drei");
  await press(page, "Enter");
  await press(page, "Enter");
  await page.keyboard.type("Absatz");
  expect(await markdown()).toBe("1. eins\n2. zwei\n   1. darunter\n3. drei\n\nAbsatz");
  await show({ markdown: "- a\n- b" });
  await focus(page, "end");
  await press(page, "Home");
  await press(page, "Backspace");
  expect(await markdown()).toBe("- a\n\nb");
});

test("lists keep their kind when items are indented or lists meet", async ({ page, show, markdown }) => {
  await show({ markdown: "1. a\n2. b\n   - c\n3. d" });
  await field(page).getByText("c", { exact: true }).click();
  await press(page, "Home");
  await press(page, "Shift+ArrowDown");
  await press(page, "Shift+End");
  await press(page, "Mod+]");
  expect(await markdown()).toBe("1. a\n   1. b\n      - c\n   2. d");
  await show({ markdown: "- a\n\n1. b\n2. c" });
  await focus(page, "start");
  await press(page, "End");
  await press(page, "Delete");
  expect(await markdown()).toBe("- a\n\nb\n\n1. c");
  await press(page, "Delete");
  expect(await markdown()).toBe("- a\n- b\n\n1. c");
  await show({ markdown: "- a\n\nb\n\n1. c" });
  await field(page).getByText("b", { exact: true }).click();
  await press(page, "Home");
  await press(page, "Backspace");
  await page.keyboard.type("x");
  expect(await markdown()).toBe("- a\n- xb\n\n1. c");
});

test("Backspace at its start makes a heading a paragraph, also in the first block", async ({
  page,
  show,
  markdown,
}) => {
  await show({ markdown: "## a\n\n## b" });
  for (const at of ["start", "end"] as const) {
    await focus(page, at);
    await press(page, "Home");
    await press(page, "Backspace");
  }
  expect(await markdown()).toBe("a\n\nb");
});

test("the keys of the levels never reach the browser", async ({ page, show }) => {
  await show({ markdown: "a" });
  await page.evaluate(() => {
    Object.assign(window, { left: [] });
    window.addEventListener("keydown", ({ key, defaultPrevented }) => {
      if (key === "[" || key === "]") {
        (window as unknown as { left: boolean[] }).left.push(defaultPrevented);
      }
    });
  });
  await focus(page, "start");
  await press(page, "Mod+[");
  await press(page, "Mod+]");
  expect(await page.evaluate(() => (window as unknown as { left: boolean[] }).left)).toEqual([true, true]);
});

test("a paragraph is split and joined, and the blocks beside it keep their lines", async ({
  page,
  show,
  markdown,
}) => {
  await show({ markdown: "_vor_\n\neins zwei\n\n* nach\n" });
  await field(page).getByText("eins zwei").click();
  await press(page, "Home");
  for (let i = 0; i < 5; i++) {
    await press(page, "ArrowRight");
  }
  await press(page, "Enter");
  expect(await markdown()).toBe("_vor_\n\neins\n\nzwei\n\n* nach\n");
  await press(page, "Backspace");
  expect(await markdown()).toBe("_vor_\n\neins zwei\n\n* nach\n");
  await press(page, "Shift+Enter");
  expect(await markdown()).toBe("_vor_\n\neins\\\nzwei\n\n* nach\n");
});

test("the keys set formats, and there is no underline", async ({ page, show, markdown }) => {
  for (const [key, written] of [
    ["b", "a **Wort** b"],
    ["i", "a *Wort* b"],
    ["e", "a `Wort` b"],
    ["Shift+x", "a ~~Wort~~ b"],
    ["u", "a Wort b"],
  ] as const) {
    await show({ markdown: "a Wort b" });
    await mark(page, "Wort");
    await press(page, `Mod+${key}`);
    expect(await markdown()).toBe(written);
  }
  await expect(field(page).locator("u")).toHaveCount(0);
});

test("undo and redo go step by step, back to the text as it was", async ({ page, show, markdown }) => {
  await show({ markdown: "_a_ \n" });
  await focus(page, "end");
  await page.keyboard.type(" b");
  expect(await markdown()).toBe("*a b*\n");
  expect(await steps(page)).toMatchObject({ undo: 1, redo: 0 });
  await press(page, "Mod+z");
  expect(await markdown()).toBe("_a_ \n");
  expect(await steps(page)).toMatchObject({ undo: 0, redo: 1 });
  // Nothing is left to undo, and the browser has no undo of its own here.
  await press(page, "Mod+z");
  expect(await markdown()).toBe("_a_ \n");
  await press(page, "Mod+Shift+z");
  expect(await markdown()).toBe("*a b*\n");
  const { changes } = await steps(page);
  await undo(page, "undo");
  expect(await steps(page)).toMatchObject({ undo: 0, redo: 1, changes: changes + 1 });
  await undo(page, "redo");
  expect(await markdown()).toBe("*a b*\n");
});

test("the bar at marked text sets formats and shows them", async ({ page, show, markdown }) => {
  await show({ markdown: "Hier steht ein Wort im Satz." });
  await expect(bar(page)).toBeHidden();
  await mark(page, "Wort");
  await expect(bar(page)).toBeVisible();
  const bold = bar(page).getByRole("button", { name: "Bold" });
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expect(field(page)).toBeFocused();
  await expect(bar(page).getByRole("button")).toHaveText(["B", "I", "‹›", "Link"]);
  await bar(page).getByRole("button", { name: "Italic" }).click();
  expect(await markdown()).toBe("Hier steht ein **_Wort_** im Satz.");
  await press(page, "Escape");
  await expect(bar(page)).toBeHidden();
  await press(page, "ArrowRight");
  await expect(bar(page)).toBeHidden();
});

test("the bar works without a mouse", async ({ page, show, markdown }) => {
  await show({ markdown: "Wort" }, { name: "Next" });
  await focus(page, "start");
  await press(page, "Shift+End");
  await expect(bar(page)).toBeVisible();
  await press(page, "Alt+F10");
  await expect(bar(page).getByRole("button", { name: "Bold" })).toBeFocused();
  await press(page, "ArrowRight");
  await press(page, "Enter");
  expect(await markdown()).toBe("*Wort*");
  await press(page, "Escape");
  await expect(field(page)).toBeFocused();
});

test("a link is set, changed and taken away in the bar", async ({ page, show, markdown }) => {
  await show({ markdown: "Hier steht ein Wort im Satz." });
  await mark(page, "Wort");
  await bar(page).getByRole("button", { name: "Link" }).click();
  const address = page.getByRole("textbox", { name: "Address of the link" });
  await expect(address).toBeFocused();
  await page.keyboard.type("https://e.com/a_b");
  await press(page, "Enter");
  expect(await markdown()).toBe("Hier steht ein [Wort](https://e.com/a_b) im Satz.");
  await expect(field(page)).toBeFocused();
  // What is typed behind a link is not part of it. The key opens the link the cursor is at.
  await page.keyboard.type("e");
  expect(await markdown()).toBe("Hier steht ein [Wort](https://e.com/a_b)e im Satz.");
  await press(page, "ArrowLeft");
  await press(page, "ArrowLeft");
  await press(page, "Mod+k");
  await expect(address).toHaveValue("https://e.com/a_b");
  await press(page, "Escape");
  await expect(field(page)).toBeFocused();
  await press(page, "Mod+k");
  await page.getByRole("button", { name: "Remove link" }).click();
  expect(await markdown()).toBe("Hier steht ein Worte im Satz.");
});

test("a link is changed as a whole, and on the words that are marked", async ({ page, show, markdown }) => {
  const address = page.getByRole("textbox", { name: "Address of the link" });
  await show({ markdown: "[foo **bar**\nbaz](https://old) Ende" });
  await focus(page, "start");
  await press(page, "ArrowRight");
  await press(page, "Mod+k");
  await expect(address).toHaveValue("https://old");
  await page.keyboard.type("https://new");
  await press(page, "Enter");
  expect(await markdown()).toBe("[foo **bar**\nbaz](https://new) Ende");
  // The field for one link is not the one for the next.
  await show({ markdown: "[A](https://a) Wort" });
  await focus(page, "start");
  await press(page, "Mod+k");
  await expect(address).toHaveValue("https://a");
  await field(page).getByText("Wort").click();
  await expect(address).toBeHidden();
  await mark(page, "Wort");
  await press(page, "Mod+k");
  await expect(address).toHaveValue("");
  await expect(address).toBeFocused();
  await page.keyboard.type("https://b");
  // Safari gives a button no focus, and the field loses it.
  await page.evaluate(() => {
    document.addEventListener("mousedown", ({ defaultPrevented }) => {
      if (!defaultPrevented) {
        (document.activeElement as HTMLElement).blur();
      }
    });
  });
  await page.getByRole("button", { name: "Apply" }).click();
  expect(await markdown()).toBe("[A](https://a) [Wort](https://b)");
  // A selection that reaches into the next block ends with its words.
  await show({ markdown: "foo\n\nbar" });
  await focus(page, "start");
  await press(page, "Shift+End");
  await press(page, "Shift+ArrowRight");
  await press(page, "Mod+k");
  await page.keyboard.type("https://c");
  await press(page, "Enter");
  await page.keyboard.type("!");
  expect(await markdown()).toBe("[foo](https://c)!\n\nbar");
});

test("the bar stays in the window when more is marked than it shows", async ({ page, show }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await show({ markdown: Array.from({ length: 60 }, (_, i) => `Absatz ${String(i)}`).join("\n\n") });
  await field(page).getByText("Absatz 30").click();
  await press(page, "Mod+a");
  await expect(bar(page)).toBeInViewport({ ratio: 1 });
});

test("no address in the text is a live link, and an image comes only from the page", async ({
  page,
  show,
}) => {
  await show({
    markdown:
      "[a](javascript:alert(1)) [b](https://e.com) ![da](found.png) ![weg](lost.png) ![fern](remote.png)",
  });
  const image = field(page).locator("img[src]");
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute("src", /^blob:/u);
  await expect(image).toHaveAttribute("alt", "da");
  await expect(field(page)).toContainText("![weg](lost.png) ![fern](remote.png)");
  await expect(field(page).getByRole("link")).toHaveCount(2);
  await expect(field(page).locator("[href]")).toHaveCount(0);
  await field(page).getByRole("link", { name: "b" }).click();
  expect(page.context().pages()).toHaveLength(1);
});

test("Tab goes on to the next field and back, from a list, a source block and marked text", async ({
  page,
  show,
  markdown,
}) => {
  for (const text of ["- a\n- b", TABLE, "Wort"]) {
    await show({ markdown: text }, { name: "Next", isLine: true, markdown: "x" });
    await focus(page, "end");
    await press(page, "Tab");
    await expect(field(page, "Next")).toBeFocused();
    await press(page, "Shift+Tab");
    await expect(field(page)).toBeFocused();
    expect(await markdown()).toBe(text);
  }
  await press(page, "Mod+a");
  await expect(bar(page)).toBeVisible();
  // The bar is one stop on the way.
  await press(page, "Tab");
  await press(page, "Tab");
  await expect(field(page, "Next")).toBeFocused();
  await expect(bar(page)).toBeHidden();
});

test("a source block is written as typed, and the text goes on before and after it", async ({
  page,
  show,
  markdown,
}) => {
  await show({ markdown: TABLE });
  await focus(page, "end");
  await press(page, "Enter");
  await page.keyboard.type("| **3** | 4 |");
  expect(await markdown()).toBe(`${TABLE}\n| **3** | 4 |`);
  await press(page, "ArrowDown");
  await page.keyboard.type("nach");
  await focus(page, "start");
  await press(page, "ArrowUp");
  await page.keyboard.type("vor");
  expect(await markdown()).toBe(`vor\n\n${TABLE}\n| **3** | 4 |\n\nnach`);
  // Backspace behind the block marks it, and does not write into it.
  await focus(page, "end");
  await press(page, "Home");
  await press(page, "Backspace");
  expect(await markdown()).toBe(`vor\n\n${TABLE}\n| **3** | 4 |\n\nnach`);
  await press(page, "Backspace");
  expect(await markdown()).toBe("vor\n\nnach");
});

test("an arrow key goes through the lines a long source block has on the screen", async ({
  page,
  show,
  markdown,
}) => {
  const long = `$x$ ${"Wort ".repeat(60)}Ende`;
  await show({ markdown: long });
  await focus(page, "start");
  await press(page, "ArrowDown");
  expect(await steps(page)).toMatchObject({ undo: 0, changes: 0 });
  await focus(page, "end");
  await press(page, "ArrowDown");
  await page.keyboard.type("a");
  expect(await markdown()).toBe(`${long}\n\na`);
});

test("the whole Markdown stays Markdown, whatever is pressed", async ({ page, show, markdown }) => {
  await show({ markdown: "a" });
  await focus(page, "end");
  await showMarkdown(page, true);
  await press(page, "Mod+Enter");
  await field(page)
    .locator("pre")
    .click({ modifiers: ["ControlOrMeta"], position: { x: 3, y: 5 } });
  await focus(page, "end");
  await page.keyboard.type(" **b** x");
  expect(await markdown()).toBe("a **b** x");
  await expect(field(page).locator("pre")).toHaveCount(1);
});

test("Show Markdown keeps the cursor at its text where the place has none", async ({
  page,
  show,
  markdown,
}) => {
  await show({ markdown: "intro\n\n- eins\n- zwei" });
  await focus(page, "start");
  await showMarkdown(page, true);
  await focus(page, "end");
  await press(page, "Home");
  // Also waits until the editor has heard of the cursor.
  expect(await markdown()).toBe("intro\n\n- eins\n- zwei");
  await showMarkdown(page, false);
  await page.keyboard.type("X");
  expect(await markdown()).toBe("intro\n\n- eins\n- Xzwei");
  await show({ markdown: "eins\n\nzwei" });
  await focus(page, "end");
  await press(page, "Enter");
  await showMarkdown(page, true);
  await page.keyboard.type("X");
  expect(await markdown()).toBe("eins\n\nzweiX");
});

test("a change in the Markdown leaves the line endings of the other lines", async ({
  page,
  show,
  markdown,
}) => {
  await show({ markdown: "a\r\nb\nc\n" });
  await focus(page, "start");
  await showMarkdown(page, true);
  await page.keyboard.type("x");
  expect(await markdown()).toBe("xa\r\nb\nc\n");
  await showMarkdown(page, false);
  expect(await markdown()).toBe("xa\r\nb\nc\n");
});

test("the number of steps only grows with new steps", async ({ page, show }) => {
  await show({ markdown: "a" });
  const counts = await page.evaluate(() => {
    const [editor] = (window as unknown as PagesWindow).pages.editors();
    return Array.from({ length: 130 }, (_, i) => {
      editor?.showMarkdown(i % 2 === 0);
      return editor?.undoSteps;
    });
  });
  expect(counts).toEqual(Array.from({ length: 130 }, (_, i) => i + 1));
});

test("Show Markdown and back keeps the text, the cursor, the original and undo", async ({
  page,
  show,
  markdown,
}) => {
  await show({ markdown: "_a_ eins\n\n* zwei\n" });
  await focus(page, "end");
  await page.keyboard.type("!");
  await showMarkdown(page, true);
  await expect(field(page)).toHaveText("_a_ eins\n\n* zwei!\n");
  expect(await markdown()).toBe("_a_ eins\n\n* zwei!\n");
  await showMarkdown(page, false);
  // The cursor is where it was, and the original still stands for what comes back to it.
  await press(page, "Backspace");
  expect(await markdown()).toBe("_a_ eins\n\n* zwei\n");
  await showMarkdown(page, true);
  await page.keyboard.type(" __b__");
  expect(await markdown()).toBe("_a_ eins\n\n* zwei __b__\n");
  await showMarkdown(page, false);
  await expect(field(page).locator("strong")).toHaveText("b");
  expect(await markdown()).toBe("_a_ eins\n\n* zwei __b__\n");
  while ((await steps(page)).undo > 0) {
    await undo(page, "undo");
  }
  expect(await markdown()).toBe("_a_ eins\n\n* zwei\n");
  await expect(field(page).locator("ul")).toHaveCount(1);
});

test("the whole Markdown can be deleted and written anew", async ({ page, show, markdown }) => {
  await show({ markdown: "a\r\n\r\nb" });
  await focus(page, "start");
  await showMarkdown(page, true);
  await press(page, "Mod+a");
  await press(page, "Backspace");
  await press(page, "Backspace");
  await page.keyboard.type("# c");
  await press(page, "Enter");
  await page.keyboard.type("*d*");
  expect(await markdown()).toBe("# c\r\n*d*");
  await showMarkdown(page, false);
  await expect(field(page).locator("h1")).toHaveText("c");
  await expect(field(page).locator("em")).toHaveText("d");
});

test("a reference keeps its version and repository in a changed block, and when it is moved", async ({
  page,
  show,
  markdown,
}) => {
  await show({ markdown: `Siehe [SR-1](${REFERENCE}) da` }, { name: "Next" });
  await focus(page, "end");
  await page.keyboard.type("nach");
  expect(await markdown()).toBe(`Siehe [SR-1](${REFERENCE}) danach`);
  await press(page, "Mod+a");
  await press(page, "ControlOrMeta+x");
  await field(page, "Next").focus();
  await press(page, "ControlOrMeta+v");
  expect(await markdown(0)).toBe("");
  expect(await markdown(1)).toBe(`Siehe [SR-1](${REFERENCE}) danach`);
});

test("cut and pasted blocks keep their source", async ({ page, show, markdown }) => {
  await show({ markdown: `_a_\n\n- b\n\n${TABLE}\n\nc [d](file:///srv/d.pdf)` });
  await focus(page, "start");
  await press(page, "Mod+a");
  await press(page, "ControlOrMeta+x");
  await press(page, "ControlOrMeta+v");
  expect(await markdown()).toBe(`_a_\n\n- b\n\n${TABLE}\n\nc [d](file:///srv/d.pdf)`);
});

test("copied text keeps line breaks and the words of an image", async ({ page, show }) => {
  await show({ markdown: "eins\\\nzwei ![da](found.png)" });
  await focus(page, "start");
  await press(page, "Mod+a");
  const copied = await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    const event = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    document.activeElement?.dispatchEvent(event);
    return clipboardData.getData("text/plain");
  });
  expect(copied).toBe("eins\nzwei da");
});

test("pasting keeps only the known formats", async ({ page, show, markdown }) => {
  const cases: readonly (readonly [string, string, string])[] = [
    [
      "a web page",
      `<h2 style="color:red">Titel</h2><p class="x">Ein <b>fetter</b>, <i>kursiver</i>, <u>unterstrichener</u> <font color="red">roter</font> <a href="https://e.com/a" onclick="x()">Link</a><br>und <s>alt</s> <code>c</code></p><ol><li>eins<ul><li>innen</li></ul></li></ol><blockquote>Zitat</blockquote>`,
      "## Titel\n\nEin **fetter**, *kursiver*, unterstrichener roter [Link](https://e.com/a)\\\nund ~~alt~~ `c`\n\n1. eins\n   - innen\n\n> Zitat",
    ],
    [
      "what would run or load",
      `<p>a<script>window.ran=1</script><img src="x" onerror="window.ran=1" alt="Bild"><img src="http://192.0.2.10/i.png"><a href="javascript:window.ran=1">b</a> <a href="/lokal">c</a><svg onload="window.ran=1"></svg></p><iframe src="http://192.0.2.10/"></iframe><style>@import "http://192.0.2.10/s.css"</style>`,
      "aBildb c",
    ],
    [
      "what claims to come from an editor like this one",
      `<b data-pm-slice='0 0 ["quote",null,"heading",{"level":"1 x","from":{}}]'>a</b>`,
      "",
    ],
    [
      "Word",
      `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoListParagraph{margin:0} .fett{font-weight:bold}</style></head><body><p class="MsoNormal">Vor <span class="fett">dick</span><o:p></o:p></p><p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><!--[if !supportLists]--><span style="mso-list:Ignore">·<span>&nbsp;&nbsp; </span></span><!--[endif]-->eins</p><p class="MsoListParagraph" style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">1.<span>&nbsp; </span></span>innen</p><p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·</span>zwei</p><table><tr><td><p>x</p></td><td><p>y</p></td></tr><tr><td>1</td><td>2</td></tr></table></body></html>`,
      "Vor **dick**\n\n- eins\n  1. innen\n- zwei\n\nx y\n\n1 2",
    ],
    [
      "Word, with a list of the other kind right after a list, and a level that is none",
      `<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·</span>a</p><p style="mso-list:l1 level1 lfo2"><span style="mso-list:Ignore">1.</span>b</p><p style="mso-list:l0 level0 lfo1">c</p>`,
      "- a\n\n1. b\n\nc",
    ],
    [
      "bold headings",
      `<style>h3{font-weight:bold}</style><h2 style="font-weight:700">Titel <span style="font-weight:bold">eins</span></h2><h3>zwei <strong>drei</strong></h3>`,
      "## Titel eins\n\n### zwei **drei**",
    ],
    [
      "addresses that hide their scheme",
      `<p><a data-address=" java&#9;script:x">a</a> <a href="&#1;data:x">b</a> <a href=" https://e.com/&#10;a">c</a></p>`,
      "a b [c](https://e.com/a)",
    ],
    [
      "Google Docs",
      `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700;font-style:normal">fett</span><span style="font-weight:400"> normal </span><span style="font-style:italic">schräg</span></p></b>`,
      "**fett** normal *schräg*",
    ],
  ];
  for (const [name, html, written] of cases) {
    await show({});
    await field(page).focus();
    await paste(page, { "text/html": html, "text/plain": "nicht das" });
    expect(await markdown(), name).toBe(written);
  }
  expect(await page.evaluate(() => "ran" in window)).toBe(false);
  await show({});
  await field(page).focus();
  await paste(page, { "text/plain": "eins *zwei*\r\ndrei <b>x</b>" });
  await expect(field(page).locator("p")).toHaveText(["eins *zwei*", "drei <b>x</b>"]);
  // An image from the clipboard is for the page, which writes it as a file; what is marked stays.
  for (const html of ["", '<meta charset="utf-8"><img src="http://192.0.2.10/i.png" alt="Bild">']) {
    await show({ markdown: "a" });
    await focus(page, "start");
    await press(page, "Shift+End");
    const isTaken = await page.evaluate((beside) => {
      const clipboardData = new DataTransfer();
      if (beside !== "") {
        clipboardData.setData("text/html", beside);
      }
      clipboardData.items.add(new File(["x"], "x.png", { type: "image/png" }));
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: clipboardData });
      return document.activeElement?.dispatchEvent(event) === false;
    }, html);
    expect(isTaken).toBe(true);
    expect(await markdown()).toBe("a");
  }
});

test("into Markdown and into a line, only the characters are pasted", async ({ page, show, markdown }) => {
  await show({ markdown: "```\nx\n```" }, { name: "Title", isLine: true, markdown: "T" });
  await focus(page, "start");
  await press(page, "End");
  await paste(page, { "text/html": "<b>y</b>\nz", "text/plain": "y\r\nz" });
  expect(await markdown()).toBe("```y\nz\nx\n```");
  await field(page, "Title").click();
  await press(page, "End");
  await paste(page, { "text/html": "<p>a</p><p><b>b</b></p>", "text/plain": " a\r\nb" });
  expect(await markdown(1)).toBe("T a b");
});

test("a line of text has no formats, and Enter ends nothing", async ({ page, show, markdown }) => {
  await show({ isLine: true, name: "Title", markdown: "a_b_c" });
  await expect(field(page, "Title")).toHaveAttribute("aria-multiline", "false");
  await focus(page, "end");
  await page.keyboard.type(" *x* - 1.");
  await press(page, "Enter");
  await press(page, "Mod+a");
  await press(page, "Mod+b");
  await expect(bar(page)).toHaveCount(0);
  expect(await markdown()).toBe("a_b_c *x* - 1.");
  await press(page, "Mod+z");
  expect(await markdown()).toBe("a_b_c");
  // Untouched, also a line ending stays.
  await show({ isLine: true, name: "Title", markdown: "a\nb" });
  expect(await markdown()).toBe("a\nb");
});

test("the page takes the keys it asks for before the editor", async ({ page, show, markdown }) => {
  await show({ markdown: "a", taken: ["Enter", "Mod-z"] });
  await focus(page, "end");
  await page.keyboard.type("b");
  await press(page, "Enter");
  await press(page, "Mod+z");
  expect((await steps(page)).keys).toEqual(["Enter", "Mod-z"]);
  expect(await markdown()).toBe("ab");
});

/** Does `act` with the first editor. */
const act = (
  page: Page,
  name: "cutAfterCursor" | "append" | "insert" | "rename",
  text = "",
): Promise<unknown> =>
  page.evaluate(
    ([what, given]) => {
      const [editor] = (window as unknown as PagesWindow).pages.editors();
      return what === "cutAfterCursor" ? editor?.cutAfterCursor() : editor?.[what](given);
    },
    [name, text] as const,
  );
const isAtStart = (page: Page): Promise<boolean | undefined> =>
  page.evaluate(() => (window as unknown as PagesWindow).pages.editors()[0]?.isAtStart);

test("a page splits a text at the cursor and joins it again, each a step of undo", async ({
  page,
  show,
  markdown,
}) => {
  const both = `One [ref](${REFERENCE}) *two* three\n\n- four`;
  await show({ markdown: both });
  await focus(page, "start");
  expect(await isAtStart(page)).toBe(true);
  for (let left = "One ".length; left > 0; left--) {
    await press(page, "ArrowRight");
  }
  await markdown();
  expect(await isAtStart(page)).toBe(false);
  const rest = await act(page, "cutAfterCursor");
  expect(rest).toBe(`[ref](${REFERENCE}) *two* three\n\n- four`);
  expect(await markdown()).toBe("One");
  await act(page, "append", String(rest));
  expect(await markdown()).toBe(both);
  // The cursor stands at the seam.
  await page.keyboard.type("x ");
  expect(await markdown()).toBe(both.replace("One ", "One x "));
  await undo(page, "undo");
  expect(await markdown()).toBe(both);
  await undo(page, "undo");
  expect(await markdown()).toBe("One");
  await undo(page, "undo");
  expect(await markdown()).toBe(both);
  // A list has no two halves, and neither has the whole Markdown.
  await focus(page, "end");
  expect(await act(page, "cutAfterCursor")).toBeUndefined();
  await showMarkdown(page, true);
  expect(await act(page, "cutAfterCursor")).toBeUndefined();
  expect(await isAtStart(page)).toBe(false);
});

test("a cut before an indented block keeps the block", async ({ page, show, markdown }) => {
  await show({ markdown: "Given the file:\n\n    a: 1\n    b: 2" });
  await focus(page, "start");
  await press(page, "End");
  await markdown();
  expect(await act(page, "cutAfterCursor")).toBe("    a: 1\n    b: 2");
  expect(await markdown()).toBe("Given the file:");
});

test("a page puts Markdown at the cursor and gives the field another name", async ({
  page,
  show,
  markdown,
}) => {
  await show({ markdown: "ab" });
  await focus(page, "start");
  await press(page, "ArrowRight");
  await markdown();
  await act(page, "insert", "![dot](found.png)");
  expect(await markdown()).toBe("a![dot](found.png)b");
  await showMarkdown(page, true);
  await focus(page, "end");
  await act(page, "insert", "**c**");
  expect(await markdown()).toBe("a![dot](found.png)b**c**");
  await act(page, "rename", "Criterion 2");
  await expect(field(page, "Criterion 2")).toBeVisible();
});

test("a plain text keeps its line breaks and characters, and splits", async ({ page, show, markdown }) => {
  await show({ markdown: "*a*", isPlain: true });
  await focus(page, "end");
  await press(page, "Enter");
  await page.keyboard.type("- b");
  expect(await markdown()).toBe("*a*\n- b");
  await expect(field(page).locator("li, em")).toHaveCount(0);
  await act(page, "append", "c");
  expect(await markdown()).toBe("*a*\n- b c");
  await page.evaluate(() => {
    const editor = (window as unknown as PagesWindow).pages.editors()[0];
    const { left, top } = editor?.element.getBoundingClientRect() ?? { left: 0, top: 0 };
    editor?.focus({ x: left + 1, y: top + 8 });
  });
  expect(await act(page, "cutAfterCursor")).toBe("*a*\n- b c");
  expect(await markdown()).toBe("");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every part has a name and enough contrast, ${colorScheme}, also in a narrow window`, async ({
    page,
    show,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 390, height: 700 });
    await show({
      markdown: `Hier steht ein [Wort](https://e.com) im **Satz**, der lang genug ist.\n\n- a\n\n${TABLE}`,
    });
    const violations = async (): Promise<unknown[]> =>
      (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations;
    await mark(page, "Satz");
    await expect(bar(page)).toBeVisible();
    expect(await violations()).toEqual([]);
    await press(page, "Mod+k");
    await expect(page.getByRole("textbox", { name: "Address of the link" })).toBeVisible();
    expect(await violations()).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
}

test("typing aids wait for the end of a composition, which is one step of undo", async ({
  page,
  show,
  markdown,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only Chromium takes a composition from a test");
  await show({ markdown: "" });
  await field(page).focus();
  const client = await page.context().newCDPSession(page);
  for (const text of ["*", "*n", "*ni", "*ni*"]) {
    await client.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
    await expect(field(page)).toHaveText(text);
    await expect(field(page).locator("em")).toHaveCount(0);
  }
  await client.send("Input.insertText", { text: "*日本*" });
  await expect(field(page).locator("em")).toHaveText("日本");
  expect(await markdown()).toBe("*日本*");
  // The composition is one step, and its format belongs to it or is the next one.
  expect((await steps(page)).undo).toBeLessThanOrEqual(2);
  while ((await steps(page)).undo > 0) {
    await undo(page, "undo");
  }
  expect(await markdown()).toBe("");
});
