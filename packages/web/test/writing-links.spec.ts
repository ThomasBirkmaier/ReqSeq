// Links to terms and requirements while an element is written on its page: the words core finds, the search at the
// cursor, the link of marked words, and "Link all". Each test has a small workspace of its own (fixtures/SR-272).
import fs from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { CDPSession, Locator, Page } from "@playwright/test";
import type { CommandTypes } from "@reqseq/core";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { expect, open, test as base } from "./fixtures.js";
import type { Run } from "./start-ui.js";
import { runOn, startUi } from "./start-ui.js";

const id = (end: string): string => `27227200-0000-4000-8000-0000000000${end}`;
/** The terms and requirements of the fixture, by what the texts call them. */
const [WORKSPACE, RUN, TOOL, PROOF, DOCUMENT, OTHER] = ["a1", "a4", "a5", "a7", "a8", "b2"].map(id) as [
  string,
  string,
  string,
  string,
  string,
  string,
];

interface Written {
  readonly run: Run;
  readonly root: string;
  /** Opens the page of a requirement with these texts and begins to write; gives its ID. */
  begin(texts: {
    readonly text?: string;
    readonly criteria?: readonly string[];
    readonly notes?: string;
  }): Promise<string>;
  /** Opens the page of an element there is and begins to write. */
  write(ref: string): Promise<void>;
  /** The texts of the requirement as its file has them, each reference without its version. */
  saved(ref: string): Promise<{ text: string; criteria: string[] }>;
}

const test = base.extend<{ written: Written }>({
  written: async ({ page }, use) => {
    const workspace = await createFixtureWorkspace({ fixture: "SR-272/mentions" });
    const root = workspace.root;
    const run = runOn(root);
    let server: Awaited<ReturnType<typeof startUi>> | undefined;
    const write = async (ref: string): Promise<void> => {
      // Only now, so that the page hears of no change it already shows.
      server = await startUi(root);
      await open(page, server.url, `/e/${ref}`);
      await button(page, "Edit").click();
      await expect(field(page, "Text")).toBeFocused();
    };
    await use({
      write,
      run,
      root,
      begin: async ({ text = "", criteria = ["One."], notes }) => {
        const { element } = await run("element.create", {
          type: "system-requirement",
          title: "Written",
          text,
          properties: {
            identifier: "REQ-9",
            criteria: [...criteria],
            ...(notes === undefined ? {} : { notes }),
          },
        });
        await write("REQ-9");
        return element.id;
      },
      saved: async (ref) => {
        const { element } = await run("element.get", { ref });
        const plain = (text: string): string => text.replaceAll(/\?version=[^)&]*/gu, "").trim();
        return {
          text: plain(element.text ?? ""),
          criteria: (element.properties["criteria"] as (string | { text: string })[]).map((each) =>
            plain(typeof each === "string" ? each : each.text),
          ),
        };
      },
    });
    await server?.close();
    await workspace.cleanup();
  },
});

const field = (page: Page, name: string): Locator => page.getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });
const underlined = (page: Page): Locator => page.locator(".me-mention");
const links = (page: Page): Locator => page.locator(".me a");
const options = (page: Page): Locator => page.getByRole("option");
const offer = (page: Page): Locator => page.locator(".me-offer");
const unlinked = (page: Page): Locator => page.locator(".wr-mentions");
const live = (page: Page): Locator => page.locator("#live");
/** Something that waits until it is released. */
const hold = (): { readonly release: () => void; readonly isHeld: Promise<void> } => {
  let release = (): void => undefined;
  const isHeld = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, isHeld };
};
/** Two frames later the editor has heard of what the browser did. */
const settled = (page: Page): Promise<unknown> =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
const press = async (page: Page, key: string): Promise<void> => {
  await settled(page);
  await page.keyboard.press(key);
};
const save = async (page: Page): Promise<void> => {
  await button(page, "Save").click();
  await expect(page.locator(".wr-bar")).toHaveCount(0);
};
/** Marks words of the text, also over a link in them, and opens the field for their link. */
const openLink = async (page: Page, words: string): Promise<void> => {
  await field(page, "Text").focus();
  await field(page, "Text").evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Node[] = [];
    while (walker.nextNode() !== null) {
      nodes.push(walker.currentNode);
    }
    const from = nodes
      .map((node) => node.textContent)
      .join("")
      .indexOf(wanted);
    const placeOf = (offset: number): [Node, number] => {
      let left = offset;
      for (const node of nodes) {
        const { length } = node.textContent ?? "";
        if (left <= length) {
          return [node, left];
        }
        left -= length;
      }
      return [root, 0];
    };
    getSelection()?.setBaseAndExtent(...placeOf(from), ...placeOf(from + wanted.length));
  }, words);
  await press(page, "ControlOrMeta+k");
  await expect(page.getByRole("combobox")).toBeFocused();
};
const atEnd = async (page: Page, name: string): Promise<void> => {
  await field(page, name).focus();
  await press(page, "ControlOrMeta+End");
};

test("words that name an element are underlined at their first place, and nothing moves", async ({
  page,
  written,
}) => {
  await written.begin({
    text: "Der Arbeitsbereich und das Tool. Noch ein Arbeitsbereich.",
    criteria: ["Ein Lauf im Arbeitsbereich.", "Siehe REQ-2 und REQ-9."],
    notes: "Das Programm zeigt den Lauf.",
  });
  // The notes stand before the criteria on the page, so the first place of the run is there.
  await expect(underlined(page)).toHaveText(["Arbeitsbereich", "Tool", "Lauf", "REQ-2"]);
  await expect(unlinked(page)).toHaveText("Not linked yet: Arbeitsbereich, Tool, Lauf and 1 more.Link all 4");
  await expect(page.locator(".me-pop:visible")).toHaveCount(0);
  const heights = (): Promise<number[]> =>
    page.locator(".me").evaluateAll((all) => all.map((each) => each.getBoundingClientRect().height));
  const before = await heights();
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = ".me-mention { text-decoration: none }";
    document.head.append(style);
  });
  expect(await heights()).toEqual(before);
});

test("Tab links the word that was just typed, which stays as it is written; else it leaves the field", async ({
  page,
  written,
}) => {
  const ref = await written.begin({ text: "Das gilt für", criteria: ["Eins."] });
  await atEnd(page, "Text");
  await page.keyboard.type(" alle Arbeitsbereiche");
  await expect(offer(page)).toHaveText("Link to ArbeitsbereichTab");
  await expect(live(page)).toHaveText("Tab links “Arbeitsbereiche” to Arbeitsbereich, Glossary term.");
  await press(page, "Tab");
  await expect(links(page)).toHaveText("Arbeitsbereiche");
  await expect(offer(page)).toBeHidden();
  await expect(field(page, "Text")).toBeFocused();
  await page.keyboard.type(" hier.");
  await expect(field(page, "Text")).toHaveText("Das gilt für alle Arbeitsbereiche hier.");
  await expect(links(page)).toHaveText("Arbeitsbereiche");
  // Linked once, the term is not offered again.
  await page.keyboard.type(" Arbeitsbereich");
  await expect(unlinked(page)).toBeHidden();
  await page.waitForTimeout(400);
  await expect(offer(page)).toBeHidden();
  await press(page, "Tab");
  await expect(field(page, "Text")).not.toBeFocused();
  // What was typed since is one step, and the link another.
  await press(page, "ControlOrMeta+z");
  await expect(links(page)).toHaveCount(1);
  await press(page, "ControlOrMeta+z");
  await expect(links(page)).toHaveCount(0);
  await expect(field(page, "Text")).toHaveText("Das gilt für alle Arbeitsbereiche");
  await press(page, "ControlOrMeta+y");
  await save(page);
  expect((await written.saved(ref)).text).toBe(`Das gilt für alle [Arbeitsbereiche](reqseq:${WORKSPACE})`);
});

test("Escape closes the offer, and Tab then leaves the field; a place the cursor only passes offers nothing", async ({
  page,
  written,
}) => {
  await written.begin({ text: "Tool", criteria: ["Eins."] });
  await expect(underlined(page)).toHaveText("Tool");
  await press(page, "ControlOrMeta+End");
  await page.waitForTimeout(200);
  await expect(offer(page)).toBeHidden();
  await page.keyboard.type(" Lauf");
  await expect(offer(page)).toBeVisible();
  await press(page, "Escape");
  await expect(offer(page)).toBeHidden();
  await page.waitForTimeout(400);
  await expect(offer(page)).toBeHidden();
  await press(page, "Tab");
  await expect(field(page, "Text")).not.toBeFocused();
  await expect(links(page)).toHaveCount(0);
  // Shift+Tab always goes back.
  await atEnd(page, "Text");
  await page.keyboard.type(" REQ-2");
  await expect(offer(page)).toHaveText("Link to Pakete ladenTab");
  await press(page, "Shift+Tab");
  await expect(field(page, "Title")).toBeFocused();
  await expect(offer(page)).toBeHidden();
});

test("a click on an underlined word says what it names and links it", async ({ page, written }) => {
  await written.begin({ text: "Der Lauf mit REQ-2." });
  await underlined(page).last().click();
  const card = page.locator(".me-card");
  await expect(card).toContainText("Pakete laden");
  await expect(card).toContainText("REQ-2 System requirement");
  await card.getByRole("button", { name: "Link" }).click();
  await expect(links(page)).toHaveText("REQ-2");
  await expect(card).toBeHidden();
  await expect(field(page, "Text")).toBeFocused();
  await expect(unlinked(page)).toContainText("Link it");
});

test("@ and [[ find an element at the cursor by its number, its title or an ending", async ({
  page,
  written,
}) => {
  const ref = await written.begin({ text: "Siehe" });
  await atEnd(page, "Text");
  await page.keyboard.type(" @");
  await expect(page.locator(".me-list")).toHaveText("Type a term, an ID or words of a title");
  await page.keyboard.type("2");
  await expect(options(page)).toHaveText("REQ-2Pakete laden");
  await expect(field(page, "Text")).toHaveAttribute("aria-activedescendant", /.+/u);
  await press(page, "Enter");
  await expect(page.locator(".me-list")).toBeHidden();
  await expect(field(page, "Text")).not.toHaveAttribute("aria-activedescendant", /.*/u);
  await page.keyboard.type(", [[arbeitsbereichs");
  await expect(options(page).first()).toHaveText("Arbeitsbereich");
  await press(page, "Tab");
  await page.keyboard.type(" und @pak");
  await expect(options(page)).toHaveText("REQ-2Pakete laden");
  await press(page, "Escape");
  await press(page, "ControlOrMeta+z");
  await expect(field(page, "Text")).toHaveText("Siehe REQ-2, Arbeitsbereichs");
  await page.keyboard.type(" @beleg");
  await expect(options(page).nth(1)).toBeVisible();
  await press(page, "ArrowDown");
  await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await press(page, "ArrowUp");
  await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
  const chosen = (await options(page).first().textContent()) ?? "";
  await options(page).first().click();
  await expect(field(page, "Text")).toBeFocused();
  await page.keyboard.type(".");
  await expect(links(page)).toHaveText(["REQ-2", "Arbeitsbereichs", chosen]);
  await save(page);
  const { text } = await written.saved(ref);
  expect(text).toContain(`Siehe [REQ-2](reqseq:${OTHER}), [Arbeitsbereichs](reqseq:${WORKSPACE})`);
  expect([PROOF, DOCUMENT].some((each) => text.endsWith(`[${chosen}](reqseq:${each}).`))).toBe(true);
});

test("an answer to an older query is dropped", async ({ page, written }) => {
  await written.begin({ text: "Siehe" });
  const { release, isHeld } = hold();
  await page.route(/element\.search$/u, async (route) => {
    const { query } = route.request().postDataJSON() as { query: string };
    if (query !== "2") {
      await isHeld;
    }
    await route.continue();
  });
  await atEnd(page, "Text");
  await page.keyboard.type(" @Too");
  await page.waitForTimeout(200);
  for (let i = 0; i < 3; i++) {
    await press(page, "Backspace");
  }
  await page.keyboard.type("2");
  await expect(options(page)).toHaveText("REQ-2Pakete laden");
  release();
  await page.waitForTimeout(300);
  await expect(options(page)).toHaveText("REQ-2Pakete laden");
});

test("while the list has no answer, Enter and Tab do what they do in any text, and nothing is linked later", async ({
  page,
  written,
}) => {
  await written.begin({ text: "Ask" });
  await atEnd(page, "Text");
  await page.keyboard.type(" @max", { delay: 30 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Next line", { delay: 30 });
  const lines = field(page, "Text").locator("p");
  await expect(lines).toHaveText(["Ask @max", "Next line"]);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Ask @max please.", { delay: 30 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("End", { delay: 30 });
  await expect(lines).toHaveText(["Ask @max", "Next line", "Ask @max please.", "End"]);
  const { release, isHeld } = hold();
  await page.route(/element\.search$/u, async (route) => {
    await isHeld;
    await route.continue();
  });
  await page.keyboard.type(" @Lauf");
  await page.waitForTimeout(200);
  await page.keyboard.press("Tab");
  await expect(field(page, "Text")).not.toBeFocused();
  release();
  await page.waitForTimeout(300);
  await expect(links(page)).toHaveCount(0);
  await expect(page.locator(".me-list:visible")).toHaveCount(0);
});

test("while a list is shown, Enter and Tab wait for the answer to all letters", async ({ page, written }) => {
  const ref = await written.begin({ text: "Ask" });
  let held = hold();
  await page.route(/element\.search$/u, async (route) => {
    const { query } = route.request().postDataJSON() as { query: string };
    if (query.length > 2) {
      await held.isHeld;
    }
    await route.continue();
  });
  const lines = field(page, "Text").locator("p");
  /** Types what is shown a list for, then the rest and a key that finds no answer yet. */
  const type = async (first: string, rest: string, key: string): Promise<void> => {
    await page.keyboard.type(` @${first}`);
    await expect(options(page).first()).toBeVisible();
    // The later one of the two requests of a search.
    const asked = page.waitForRequest((request) => {
      const { query, selection } = (request.postDataJSON() ?? {}) as { query?: string; selection?: unknown };
      return query === first + rest && selection !== undefined;
    });
    await page.keyboard.type(rest);
    await press(page, key);
    await asked;
    await settled(page);
  };
  const release = (): void => {
    held.release();
    held = hold();
  };
  await atEnd(page, "Text");
  await type("Ar", "beitsbereich", "Enter");
  // Once more, by somebody who sees nothing happen.
  await page.keyboard.press("Enter");
  await expect(links(page)).toHaveCount(0);
  await expect(lines).toHaveCount(1);
  release();
  await expect(links(page)).toHaveText(["Arbeitsbereich"]);
  await type("La", "uf", "Tab");
  release();
  await expect(links(page)).toHaveText(["Arbeitsbereich", "Lauf"]);
  await expect(field(page, "Text")).toBeFocused();
  // Nothing is found: the key does what it does in any text.
  await type("La", "xyz", "Enter");
  await expect(lines).toHaveCount(1);
  release();
  await expect(lines).toHaveCount(2);
  // Somebody writes on.
  await type("La", "uf", "Enter");
  await page.keyboard.type("Next");
  await expect(lines).toHaveText([/@Laxyz$/u, /@Lauf$/u, "Next"]);
  release();
  // Escape and a click end the waiting.
  await type("La", "uf", "Enter");
  await press(page, "Escape");
  release();
  await type("La", "uf", "Enter");
  await lines.first().click();
  release();
  await page.waitForTimeout(300);
  await expect(links(page)).toHaveCount(2);
  await expect(lines).toHaveText([/@Laxyz$/u, /@Lauf$/u, "Next @Lauf @Lauf"]);
  await atEnd(page, "Text");
  await type("La", "xyz", "Tab");
  await expect(field(page, "Text")).toBeFocused();
  release();
  await expect(field(page, "Text")).not.toBeFocused();
  const reached = await page.evaluate(() => document.activeElement?.outerHTML);
  await field(page, "Text").focus();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.outerHTML)).toBe(reached);
  await expect(lines).toHaveCount(3);
  await save(page);
  expect((await written.saved(ref)).text).toContain(
    `[Arbeitsbereich](reqseq:${WORKSPACE}) [Lauf](reqseq:${RUN})`,
  );
});

test("what the arrow keys chose is linked, when the answer to all letters has it too", async ({
  page,
  written,
}) => {
  await addTerm(written, "d1", "Laufzeit");
  const ref = await written.begin({ text: "Ask" });
  await atEnd(page, "Text");
  await page.keyboard.type(" @Lau");
  await expect(options(page).nth(1)).toContainText("Laufzeit");
  await press(page, "ArrowDown");
  // The list is that of the letters before: the page asks only after a pause.
  await page.keyboard.type("f");
  await page.keyboard.press("Enter");
  await expect(links(page)).toHaveText(["Laufzeit"]);
  await save(page);
  expect((await written.saved(ref)).text).toBe(`Ask [Laufzeit](reqseq:${id("d1")})`);
});

test("the end of a sentence stays out of the link, and a list closes when the cursor moves", async ({
  page,
  written,
}) => {
  const ref = await written.begin({ text: "Ask" });
  await atEnd(page, "Text");
  await page.keyboard.type(" @Tool.");
  await expect(options(page).first()).toBeVisible();
  await press(page, "Enter");
  await page.keyboard.type(" (@Läufe)");
  await press(page, "Escape");
  await page.keyboard.type(" (@Lauf)");
  await expect(options(page).first()).toBeVisible();
  await press(page, "Tab");
  await page.keyboard.type(" @Lauf");
  await expect(options(page).first()).toBeVisible();
  await press(page, "ArrowLeft");
  await expect(options(page)).toHaveCount(0);
  await save(page);
  expect((await written.saved(ref)).text).toBe(
    `Ask [Tool](reqseq:${TOOL}). (@Läufe) ([Lauf](reqseq:${RUN})) @Lauf`,
  );
});

test("Escape leaves what was typed, and an address or a sentence is no search", async ({ page, written }) => {
  await written.begin({ text: "Siehe" });
  const list = page.locator(".me-list");
  await atEnd(page, "Text");
  await page.keyboard.type(" @Lau");
  await expect(options(page)).toHaveText("Lauf");
  await press(page, "Escape");
  await expect(list).toBeHidden();
  await expect(button(page, "Save")).toBeVisible();
  await page.keyboard.type("f");
  await page.waitForTimeout(300);
  await expect(list).toBeHidden();
  await expect(field(page, "Text")).toHaveText("Siehe @Lauf");
  await page.keyboard.type(" an a.b@Lauf.de");
  await page.waitForTimeout(300);
  await expect(list).toBeHidden();
  // With nothing found, the sentence goes on, and Enter ends the paragraph.
  await page.keyboard.type(" @xyz");
  await expect(list).toHaveText("Nothing found");
  await page.keyboard.type(" geht");
  await expect(list).toBeHidden();
  await press(page, "Enter");
  await page.keyboard.type("[[xyz");
  await expect(list).toHaveText("Nothing found");
  await press(page, "Enter");
  await expect(list).toBeHidden();
  await expect(field(page, "Text").locator("p")).toHaveCount(3);
  // An @ that stands there already opens nothing, and neither does one in code.
  await press(page, "ArrowUp");
  await press(page, "End");
  await page.keyboard.type("a");
  await page.waitForTimeout(300);
  await expect(list).toBeHidden();
  await press(page, "ControlOrMeta+End");
  await page.keyboard.type("`x`");
  await press(page, "ArrowLeft");
  await page.keyboard.type("@Lauf");
  await page.waitForTimeout(300);
  await expect(list).toBeHidden();
});

test("words that fit several elements give a choice, and are never linked by themselves", async ({
  page,
  written,
}) => {
  const ref = await written.begin({ text: "Ein Beleg im Tool.", criteria: ["Noch ein Beleg."] });
  await expect(unlinked(page)).toHaveText("Not linked yet: Beleg, Tool.Link 1 of 2");
  await button(page, "Link 1 of 2").click();
  await expect(links(page)).toHaveText("Tool");
  await expect(unlinked(page)).toHaveText("Not linked yet: Beleg.");
  await atEnd(page, "Text");
  await page.keyboard.type(" Der Beleg");
  await expect(offer(page)).toHaveText("Link to one of 2 elementsTab");
  await press(page, "Tab");
  await expect(options(page)).toHaveText(["NachweisGlossary term", "DokumentGlossary term"]);
  await press(page, "ArrowDown");
  await press(page, "Enter");
  await expect(links(page)).toHaveText(["Tool", "Beleg"]);
  // The choice is made for the other places with this word too.
  await expect(unlinked(page)).toBeHidden();
  await expect(underlined(page)).toHaveCount(0);
  await press(page, "ControlOrMeta+z");
  await expect(unlinked(page)).toHaveText("Not linked yet: Beleg.");
  await press(page, "ControlOrMeta+y");
  await save(page);
  expect((await written.saved(ref)).text).toBe(
    `Ein Beleg im [Tool](reqseq:${TOOL}). Der [Beleg](reqseq:${DOCUMENT})`,
  );
});

test("a word with several meanings of which one was linked before is not linked to the other", async ({
  page,
  written,
}) => {
  await written.begin({
    text: `Ein [Nachweis](reqseq:${PROOF}) im Tool. Der Beleg.`,
    criteria: ["Der Beleg."],
  });
  await expect(unlinked(page)).toHaveText("Not linked yet: Tool.Link it");
  await button(page, "Link it").click();
  await expect(links(page)).toHaveText(["Nachweis", "Tool"]);
  await expect(unlinked(page)).toBeHidden();
  // With the link gone, there is a choice again.
  await field(page, "Text").focus();
  await press(page, "ControlOrMeta+a");
  await press(page, "Delete");
  await expect(unlinked(page)).toHaveText("Not linked yet: Beleg.");
});

test("Link all is one step over all fields, writes nothing before Save, and the bar says what saving does", async ({
  page,
  written,
}) => {
  const ref = await written.begin({
    text: "Der Arbeitsbereich.",
    criteria: ["Ein Lauf.", "Das Programm mit REQ-2."],
  });
  const before = await written.saved(ref);
  await expect(unlinked(page)).toContainText("and 1 more");
  // With the keys: the button goes away, and the focus goes on to the one that saves.
  await button(page, "Link all 4").focus();
  await page.keyboard.press("Enter");
  await expect(links(page)).toHaveText(["Arbeitsbereich", "Lauf", "Programm", "REQ-2"]);
  await expect(button(page, "Save")).toBeFocused();
  await expect(live(page)).toHaveText("4 links set. Undo takes them back.");
  await expect(unlinked(page)).toBeHidden();
  await expect(page.locator(".wr-bar [role=status]")).toHaveText(
    "Evidence, status and other elements stay as they are.",
  );
  expect(await written.saved(ref)).toEqual(before);
  await button(page, "Undo").click();
  await expect(links(page)).toHaveCount(0);
  await expect(button(page, "Undo")).toBeHidden();
  await expect(unlinked(page)).toContainText("Link all 4");
  // With the mouse the focus stays in the text, and the page where it is.
  await field(page, "Criterion 1").click();
  await button(page, "Link all 4").click();
  await expect(field(page, "Criterion 1")).toBeFocused();
  await save(page);
  expect(await written.saved(ref)).toEqual({
    text: `Der [Arbeitsbereich](reqseq:${WORKSPACE}).`,
    criteria: [`Ein [Lauf](reqseq:${RUN}).`, `Das [Programm](reqseq:${TOOL}) mit [REQ-2](reqseq:${OTHER}).`],
  });
});

test("Link all waits for the places of the text as it is, and an answer to an older text is dropped", async ({
  page,
  written,
}) => {
  await written.begin({ text: "Ein Lauf." });
  await expect(underlined(page)).toHaveText("Lauf");
  const { release, isHeld } = hold();
  await page.route(/element\.mentions$/u, async (route) => {
    await isHeld;
    await route.continue();
  });
  // The word is longer now, but the page has not heard of it yet.
  await field(page, "Text").click();
  await press(page, "ControlOrMeta+End");
  await press(page, "ArrowLeft");
  await page.keyboard.type("bahn im Tool");
  await expect(underlined(page)).toHaveText("Lauf");
  await button(page, "Link it").click();
  await page.waitForTimeout(300);
  await page.keyboard.type("s");
  await expect(links(page)).toHaveCount(0);
  release();
  await expect(links(page)).toHaveText("Tools");
  await expect(field(page, "Text")).toHaveText("Ein Laufbahn im Tools.");
  await expect(underlined(page)).toHaveCount(0);
});

test("a place is linked wherever the command finds it, and a link that is there stays", async ({
  page,
  written,
}) => {
  const text = [
    "# Der Lauf",
    "",
    "Ein **Arbeitsbereich** mit `Tool`, [REQ-2](https://example.com) und einer Festgelegten",
    "Version.",
    "",
    "| Name | Stand |",
    "| --- | --- |",
    "| Programm | a |",
    "",
    "- eins",
    "  - ein \\* Nachweis",
  ].join("\n");
  const ref = await written.begin({ text });
  await expect(button(page, "Link all 6")).toBeVisible();
  await expect(underlined(page)).toHaveText([
    "Lauf",
    "Arbeitsbereich",
    "Festgelegten",
    " ",
    "Version",
    "Stand",
    "Programm",
    "Nachweis",
  ]);
  await button(page, "Link all 6").click();
  await save(page);
  expect((await written.saved(ref)).text).toBe(
    [
      `# Der [Lauf](reqseq:${RUN})`,
      "",
      `Ein **[Arbeitsbereich](reqseq:${WORKSPACE})** mit \`Tool\`, [REQ-2](https://example.com) und einer [Festgelegten Version](reqseq:${id("a2")}).`,
      "",
      `| Name | [Stand](reqseq:${id("a3")}) |`,
      "| --- | --- |",
      `| [Programm](reqseq:${TOOL}) | a |`,
      "",
      "- eins",
      `  - ein \\* [Nachweis](reqseq:${PROOF})`,
    ].join("\n"),
  );
});

test("what the page does not show counts too: a term linked there is not offered", async ({
  page,
  written,
}) => {
  const ref = await written.begin({ text: "Der Lauf im Tool." });
  await button(page, "Done").click();
  const { element } = await written.run("element.get", { ref });
  const file = path.join(written.root, element.file);
  const lines = await fs.readFile(file, "utf8");
  await fs.writeFile(file, lines.replace("title: ", `remark: "[Lauf](reqseq:${RUN}), Tool"\ntitle: `));
  await button(page, "Edit").click();
  await expect(underlined(page)).toHaveText(["Tool"]);
});

test("the link of marked words searches for them, and takes an address", async ({ page, written }) => {
  const ref = await written.begin({ text: "Der Arbeitsbereichs hier dort" });
  const input = page.getByRole("combobox");
  const mark = (word: string): Promise<void> => openLink(page, word);
  await mark("Arbeitsbereichs");
  await expect(input).toHaveValue("Arbeitsbereichs");
  await expect(options(page)).toHaveText("Arbeitsbereich");
  await expect(input).toHaveAttribute("aria-expanded", "true");
  await press(page, "Enter");
  await expect(field(page, "Text")).toBeFocused();
  await expect(links(page)).toHaveText("Arbeitsbereichs");
  await mark("hier");
  await expect(input).toHaveValue("hier");
  await expect(page.locator(".me-bar:visible")).toContainText("Nothing found");
  // Words that lead nowhere become no address.
  await press(page, "Enter");
  await expect(input).toBeFocused();
  await input.fill("REQ-2");
  await options(page).click();
  await expect(links(page)).toHaveText(["Arbeitsbereichs", "hier"]);
  await mark("dort");
  await input.fill("https://example.com");
  await expect(options(page)).toHaveCount(0);
  await press(page, "Enter");
  await expect(links(page)).toHaveCount(3);
  // A link that is there shows its address, and Enter leaves it as it is: there is nothing to undo.
  await press(page, "ControlOrMeta+k");
  await expect(input).toHaveValue("https://example.com");
  await press(page, "Enter");
  await expect(field(page, "Text")).toBeFocused();
  await press(page, "ControlOrMeta+z");
  await expect(links(page)).toHaveCount(2);
  await press(page, "ControlOrMeta+y");
  // One to an element does not show its reference; it takes another element.
  await mark("hier");
  await expect(input).toHaveValue("");
  await press(page, "Enter");
  await expect(links(page)).toHaveCount(3);
  await save(page);
  expect((await written.saved(ref)).text).toBe(
    `Der [Arbeitsbereichs](reqseq:${WORKSPACE}) [hier](reqseq:${OTHER}) [dort](https://example.com)`,
  );
});

test("with the keys, the link of the word at the cursor offers what it names", async ({ page, written }) => {
  await written.begin({ text: "Beleg" });
  await expect(underlined(page)).toHaveText("Beleg");
  await press(page, "ControlOrMeta+k");
  await expect(options(page)).toHaveText(["NachweisGlossary term", "DokumentGlossary term"]);
  await press(page, "Enter");
  await expect(links(page)).toHaveText("Beleg");
});

/** Writes a term into the workspace before its page is opened. */
const addTerm = async (
  { root }: Written,
  end: string,
  title: string,
  synonyms: readonly string[] = [],
  type = "glossary-term",
): Promise<void> => {
  const head = { id: id(end), type, status: "draft", title, synonyms };
  const lines = Object.entries(head).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  await fs.writeFile(path.join(root, "terms", `GT-0000000000${end}.md`), `---\n${lines.join("\n")}\n---\n`);
};

test("marked words that look like an address are searched for, and become none by themselves", async ({
  page,
  written,
}) => {
  await addTerm(written, "d1", "Import/Export");
  const ref = await written.begin({ text: "Der Import/Export, Note: x und 1.2" });
  const input = page.getByRole("combobox");
  await openLink(page, "Import/Export");
  await expect(options(page)).toHaveText("Import/Export");
  await press(page, "Enter");
  for (const words of ["Note: x", "1.2"]) {
    await openLink(page, words);
    await expect(input).toHaveValue(words);
    await page.waitForTimeout(400);
    await press(page, "Enter");
    await expect(input).toBeFocused();
    await press(page, "Escape");
  }
  await expect(links(page)).toHaveCount(1);
  // What a person writes there can be a file too.
  await openLink(page, "1.2");
  await input.fill("notes.md");
  await expect(page.locator(".me-bar:visible")).toContainText("Nothing found");
  await press(page, "Enter");
  await save(page);
  expect((await written.saved(ref)).text).toBe(
    `Der [Import/Export](reqseq:${id("d1")}), Note: x und [1.2](notes.md)`,
  );
});

test("Enter links to the element that is marked, also with two types of terms, and like ones are told apart", async ({
  page,
  written,
}) => {
  const model = path.join(written.root, "metamodel", "model.yaml");
  const type =
    "  - key: abbreviation\n    name: Abbreviation\n    prefix: AB\n    properties: [title, synonyms]\n";
  await fs.writeFile(
    model,
    (await fs.readFile(model, "utf8")).replace(
      "  - key: system-requirement",
      `${type}  - key: system-requirement`,
    ),
  );
  await addTerm(written, "d1", "Zeppelin A");
  await addTerm(written, "d2", "Zeppelin B", [], "abbreviation");
  await addTerm(written, "d3", "Zeppelin C");
  await addTerm(written, "d4", "Halle");
  await addTerm(written, "d5", "Halle");
  await written.begin({ text: "Ask" });
  await atEnd(page, "Text");
  await page.keyboard.type(" @zepp");
  await expect(options(page)).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    if (i > 0) {
      await page.keyboard.type(" @zepp");
      await expect(options(page)).toHaveCount(3);
    }
    for (let step = 0; step < i; step++) {
      await press(page, "ArrowDown");
    }
    const marked = (await page.locator("[role=option][aria-selected=true] .me-what").textContent()) ?? "";
    await press(page, "Enter");
    await expect(links(page).nth(i)).toHaveText(marked);
  }
  await page.keyboard.type(" Halle");
  await expect(offer(page)).toHaveText("Link to one of 2 elementsTab");
  await press(page, "Tab");
  await expect(options(page)).toHaveText(["HalleGlossary term GT-0000d4", "HalleGlossary term GT-0000d5"]);
});

test("a word that can mean the element that is written is not linked to another one", async ({
  page,
  written,
}) => {
  const { fileSha256 } = await written.run("element.get", { ref: PROOF });
  await written.run("element.update", {
    ref: PROOF,
    expectedFileSha256: fileSha256,
    text: "Ein Beleg im Tool.",
  });
  await written.write(PROOF);
  await expect(unlinked(page)).toHaveText("Not linked yet: Tool.Link it");
  await expect(underlined(page)).toHaveText("Tool");
});

test("words with signs of Markdown in them keep all their meanings", async ({ page, written }) => {
  await addTerm(written, "d1", "a_b*c*d");
  await addTerm(written, "d2", "Zug", ["a_b*c*d"]);
  await written.begin({ text: `Ein [Zug](reqseq:${id("d2")}) mit a\\_b\\*c\\*d im Tool.` });
  await expect(unlinked(page)).toHaveText("Not linked yet: Tool.Link it");
});

test("a link goes over more words", async ({ page, written }) => {
  const ref = await written.begin({
    text: `[foo](https://a.example) bar und [Tool](reqseq:${TOOL}) runs`,
  });
  await openLink(page, "foo bar");
  await press(page, "Enter");
  await openLink(page, "Tool runs");
  await press(page, "Enter");
  await expect(links(page)).toHaveText(["foo bar", "Tool runs"]);
  await save(page);
  expect((await written.saved(ref)).text).toBe(
    `[foo bar](https://a.example) und [Tool runs](reqseq:${TOOL})`,
  );
});

test("a word in a table gets an address", async ({ page, written }) => {
  const ref = await written.begin({ text: "| Beleg |\n| --- |\n| b |" });
  const input = page.getByRole("combobox");
  await underlined(page).click();
  await press(page, "Escape");
  await press(page, "ControlOrMeta+k");
  await input.fill("https://example.com/a b(c)");
  await press(page, "Enter");
  await save(page);
  expect((await written.saved(ref)).text).toBe(
    ["| [Beleg](https://example.com/a%20b%28c%29) |", "| --- |", "| b |"].join("\n"),
  );
});

test("a place over a hard line break is left as it is, and a bracket in a table is escaped", async ({
  page,
  written,
}) => {
  await addTerm(written, "d1", "Liste A]");
  const ref = await written.begin({ text: "Festgelegte  \nVersion im Tool\n\n| Liste A] |\n| --- |\n| b |" });
  await button(page, "Link all 2").click();
  await save(page);
  expect((await written.saved(ref)).text).toBe(
    `Festgelegte\\\nVersion im [Tool](reqseq:${TOOL})\n\n| [Liste A\\]](reqseq:${id("d1")}) |\n| --- |\n| b |`,
  );
});

test("the page asks what the text names once a person pauses, and what words mean only once", async ({
  page,
  written,
}) => {
  await written.begin({ text: "Ein Lauf im Tool." });
  await expect(underlined(page)).toHaveCount(2);
  const asked: string[][] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("element.mentions")) {
      asked.push((request.postDataJSON() as { texts: string[] }).texts);
    }
  });
  await atEnd(page, "Text");
  await page.keyboard.type(" Das wird ohne Pause geschrieben", { delay: 60 });
  expect(asked).toEqual([]);
  await expect.poll(() => asked.length).toBe(1);
  await page.waitForTimeout(400);
  expect(asked).toHaveLength(1);
});

/** Changes another element or the title of `ref` while its page is written. */
async function outside({ run }: Written, ref: string, change: object): Promise<void> {
  const { fileSha256 } = await run("element.get", { ref });
  await run("element.update", { ref, expectedFileSha256: fileSha256, ...change });
}

test("a file that changes outside leaves what is open and typed, and the focus where it is", async ({
  page,
  written,
}) => {
  const ref = await written.begin({ text: "Siehe Tool" });
  await atEnd(page, "Text");
  await page.keyboard.type(" @Lau");
  await expect(options(page)).toHaveText("Lauf");
  await outside(written, ref, { title: "Another title" });
  await expect(page.locator(".wr-bar [role=status]")).toContainText("The file changed outside.");
  await expect(field(page, "Text")).toBeFocused();
  await expect(options(page)).toHaveText("Lauf");
  const answer = page.waitForResponse(/element\.search$/u);
  await page.keyboard.type("f");
  await answer;
  await page.waitForTimeout(200);
  await press(page, "Enter");
  await expect(links(page)).toHaveText("Lauf");

  await press(page, "ControlOrMeta+a");
  await press(page, "ControlOrMeta+k");
  const input = page.getByRole("combobox");
  await input.fill("https://exam");
  await outside(written, ref, { title: "A third title" });
  await expect(field(page, "Title")).toHaveText("A third title");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("https://exam");
  await press(page, "Escape");
  await expect(field(page, "Text")).toBeFocused();
  await expect(field(page, "Text")).toHaveText("Siehe Tool Lauf");
});

test("the field for a link gives the focus to the text when its words are new in the file", async ({
  page,
  written,
}) => {
  const ref = await written.begin({ text: "Siehe hier" });
  await openLink(page, "hier");
  await page.getByRole("combobox").fill("https://exam");
  await outside(written, ref, { text: "Neu. Siehe hier" });
  await expect(field(page, "Text")).toHaveText("Neu. Siehe hier");
  await expect(field(page, "Text")).toBeFocused();
});

test("a term that changes outside is recognised by its new title", async ({ page, written }) => {
  await written.begin({ text: "Der Lauf auf dem Pfad." });
  await expect(underlined(page)).toHaveText("Lauf");
  await outside(written, RUN, { title: "Pfad" });
  await expect(underlined(page)).toHaveText("Pfad", { timeout: 20_000 });
  await expect(field(page, "Text")).toBeFocused();
});

/** Writes with an input method, which marks a word until it is done with it. */
const compose = (client: CDPSession, text: string): Promise<unknown> =>
  client.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });

test("recognition waits until an input method is done with a word", async ({ page, written }) => {
  await written.begin({ text: "Ein Tool und ein" });
  await expect(underlined(page)).toHaveText("Tool");
  await atEnd(page, "Text");
  const client = await page.context().newCDPSession(page);
  await page.keyboard.type(" ");
  await compose(client, "La");
  await compose(client, "Lauf");
  await page.waitForTimeout(500);
  await expect(underlined(page)).toHaveText("Tool");
  await expect(offer(page)).toBeHidden();
  await client.send("Input.insertText", { text: "Lauf" });
  await expect(offer(page)).toHaveText("Link to LaufTab");
  await expect(underlined(page)).toHaveText(["Tool", "Lauf"]);
  await press(page, "Tab");
  await expect(links(page)).toHaveText("Lauf");
  await expect(field(page, "Text")).toHaveText("Ein Tool und ein Lauf");
});

test("Show Markdown and Show changes hide the offers, and both come back", async ({ page, written }) => {
  await written.begin({ text: "Der Lauf im Tool." });
  await expect(underlined(page)).toHaveCount(2);
  await button(page, "Show Markdown").click();
  await expect(underlined(page)).toHaveCount(0);
  await expect(unlinked(page)).toBeHidden();
  await button(page, "Show formatted").click();
  await expect(underlined(page)).toHaveCount(2);
  await button(page, "Link all 2").click();
  await button(page, "Show 1 change").click();
  await expect(unlinked(page)).toBeHidden();
  await expect(page.locator(".wr-diff ins")).toHaveText(["[Lauf](“Lauf”)", "[Tool](“Tool”)."]);
});

test("in a narrow window and in the dark the list stays in the window, and all of it is accessible", async ({
  page,
  written,
}) => {
  await page.setViewportSize({ width: 380, height: 700 });
  await page.emulateMedia({ colorScheme: "dark" });
  await written.begin({
    text: "Der Arbeitsbereich.",
    criteria: ["Ein Lauf im Tool mit REQ-2", "Der Beleg am Ende einer Zeile"],
  });
  await atEnd(page, "Criterion 2");
  await page.keyboard.type(" @p");
  await page.waitForTimeout(300);
  await expect(page.locator(".me-list")).toHaveText("Type a term, an ID or words of a title");
  await page.keyboard.type("a");
  await expect(options(page).first()).toBeVisible();
  const { x, y, width, height } = (await page.locator(".me-list").boundingBox()) ?? {
    x: -1,
    y: -1,
    width: 0,
    height: 0,
  };
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(380);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(y + height).toBeLessThanOrEqual(700);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(380);
  const check = async (): Promise<void> => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  };
  await check();
  await press(page, "Escape");
  await page.keyboard.type(" Lauf");
  await expect(offer(page)).toBeVisible();
  await check();
  await press(page, "ControlOrMeta+k");
  await expect(page.getByRole("combobox")).toBeFocused();
  await expect(options(page)).toHaveCount(1);
  await check();
});

test("a property that is written for the first time is recognised, and no menu stands beside a panel", async ({
  page,
  written,
}) => {
  await written.begin({ text: "Ein Lauf." });
  await button(page, "Notes").click();
  await expect(field(page, "Notes")).toBeFocused();
  await page.keyboard.type("Das Tool");
  await expect(offer(page)).toHaveText("Link to ToolTab");
  await expect(underlined(page)).toHaveText(["Lauf", "Tool"]);
  const panel = page.locator(".page-bg .pop:visible");
  await button(page, "More for criterion 1").click();
  await expect(panel).toHaveCount(1);
  await expect(offer(page)).toBeHidden();
  await field(page, "Notes").click();
  await press(page, "ControlOrMeta+End");
  await expect(panel).toHaveCount(0);
  await page.keyboard.type(" @Lauf");
  await expect(options(page)).toHaveText("Lauf");
  await button(page, "More for criterion 1").click();
  await expect(panel).toHaveCount(1);
  await expect(options(page)).toHaveCount(0);
});

type Create = Partial<CommandTypes["element.create"]["input"]>;

/** Writes a requirement of the repository `system` in a workspace whose needs lie in another one, and have synonyms. */
async function across(
  page: Page,
  input: Pick<Create, "text">,
  act: (run: Run, saved: () => Promise<string>) => Promise<void>,
): Promise<void> {
  const workspace = await createFixtureWorkspace({ fixture: "SR-005/cross-repository" });
  const root = workspace.path("system");
  // The need gets a name a text can hold: the metamodel gives needs synonyms.
  const metamodel = path.join(root, "metamodel");
  for (const name of await fs.readdir(metamodel)) {
    const file = path.join(metamodel, name);
    const text = await fs.readFile(file, "utf8");
    await fs.writeFile(
      file,
      text
        .replace(/(prefix: N\n(?:.*\n)*?\s+)title,/u, "$1title, synonyms,")
        .replace(
          /\nproperties:\n/u,
          "\nproperties:\n  - { key: synonyms, name: Synonyms, kind: text, many: true, meaning: synonyms }\n",
        ),
    );
  }
  const run = runOn(root);
  const calm = await run("element.create", { type: "need", title: "Calm air", repository: "platform" });
  const own = await run("element.create", { type: "need", title: "Own need", repository: "system" });
  const { element } = await run("element.create", {
    type: "system-requirement",
    title: "Show the wind",
    repository: "system",
    ...input,
  });
  const server = await startUi(root);
  try {
    await open(page, server.url, `/e/${element.shortId}`);
    await button(page, "Edit").click();
    await act(run, async () => {
      await save(page);
      const { text = "" } = (await run("element.get", { ref: element.id })).element;
      return text
        .replaceAll(calm.element.shortId, "N-calm")
        .replaceAll(own.element.shortId, "N-own")
        .replaceAll(/reqseq:[^)?]*/gu, "reqseq:…")
        .replaceAll(/&version=[^)]*|\?version=[^)]*/gu, "")
        .trim();
    });
  } finally {
    await server.close();
    await workspace.cleanup();
  }
}

test("[SR-005/AK-spnq] a term of another repository keeps the words of the text, and its short ID follows as the link", async ({
  page,
}) => {
  await across(page, { text: "When Gusts stand out, warn." }, async (_run, saved) => {
    await button(page, "Link it").click();
    await expect(field(page, "Text")).toHaveText("When Gusts stand out N-9c0d1e, warn.");
    await atEnd(page, "Text");
    await page.keyboard.type(" @Gusts");
    await expect(options(page).first()).toContainText("Gusts stand out");
    await press(page, "Enter");
    const link = "[N-9c0d1e](reqseq:…?repository=platform)";
    expect(await saved()).toBe(`When Gusts stand out ${link}, warn. ${link}`);
  });
});

test("the short ID of another repository goes with its link", async ({ page }) => {
  const link = "[N-9c0d1e](reqseq:4c1d9e7a-8b2f-4a3c-9d5e-6f7a8b9c0d1e?repository=platform)";
  await across(page, { text: `When Gusts stand out ${link}, warn ${link}.` }, async (_run, saved) => {
    const pick = async (query: string): Promise<void> => {
      await press(page, "ControlOrMeta+k");
      await page.getByRole("combobox").fill(query);
      await expect(options(page).first()).toContainText(query);
      await press(page, "Enter");
    };
    await links(page).first().click();
    await pick("Calm air");
    await links(page).last().click();
    await pick("Own need");
    expect(await saved()).toBe(
      "When Gusts stand out [N-calm](reqseq:…?repository=platform), warn [Own need](reqseq:…).",
    );
  });
});
