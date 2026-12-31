// The round trip of core's tests (ADR-0022, Tests) through the Markdown editor: what a person does not touch comes back
// byte for byte, and an edit in the browser writes what core writes for the same edit.
import path from "node:path";
import type { Page } from "@playwright/test";
import type { EditBlock, FormattedBlock, Piece } from "@reqseq/core/markdown-edit";
import { readForEdit, writeFromEdit } from "@reqseq/core/markdown-edit";
import { MARKDOWN_BLOCKS } from "@reqseq/testkit";
import type { PagesWindow } from "./markdown-editor/fixtures.js";
import { expect, test } from "./markdown-editor/fixtures.js";
import { runOn } from "./start-ui.js";

const SAMPLES = Object.values(MARKDOWN_BLOCKS).map(({ markdown }) => markdown);
const document = (...blocks: readonly string[]): string => `\n${blocks.join("\n\n")}\n`;

/** Every Markdown text of the specification. */
const specTexts = async (): Promise<string[]> => {
  const { elements } = await runOn(path.join(import.meta.dirname, "../../../spec"))("data.export");
  return elements.flatMap(({ text, properties }) => [
    ...(text === undefined ? [] : [text]),
    ...["rationale", "explanation", "acceptance-criteria"]
      .flatMap((name) => properties[name] ?? [])
      .map((each) => (typeof each === "string" ? each : (each as { readonly text: string }).text)),
  ]);
};

type Edit = "first" | "last" | "marked";

interface Case {
  readonly markdown: string;
  readonly block: number;
  readonly at: Edit;
}

/** The Markdown of each case after ` neu` was typed where the cursor is, or the marked text deleted. */
const written = async (page: Page, cases: readonly Case[]): Promise<string[]> => {
  const found: string[] = [];
  await page.evaluate(() => (window as unknown as PagesWindow).pages.show({}));
  for (const each of cases) {
    await page.evaluate(
      ({ markdown, block, at }) => (window as unknown as PagesWindow).pages.enter(markdown, block, at),
      each,
    );
    if (each.at === "marked") {
      await page.keyboard.press("Backspace");
    } else {
      await page.keyboard.type(" neu");
    }
    found.push(
      await page.evaluate(() => (window as unknown as PagesWindow).pages.editors()[0]?.markdown ?? ""),
    );
  }
  return found;
};

const NEW: Piece = { kind: "text", text: " neu", marks: [], link: null };

/** `block` after ` neu` was typed at the end of its first or last text, or that text was deleted. */
const edited = <Block extends EditBlock>(block: Block, at: Edit): Block => {
  const inside = <Each>(all: readonly Each[], change: (one: Each) => Each): Each[] =>
    all.map((one, i) => (i === (at === "last" ? all.length - 1 : 0) ? change(one) : one));
  switch (block.type) {
    case "source":
      return { ...block, text: at === "marked" ? "" : `${block.text} neu` };
    case "quote":
      return { ...block, blocks: inside(block.blocks, (child) => edited(child, at)) };
    case "list":
      return {
        ...block,
        items: inside(block.items, (item) => ({
          ...item,
          blocks: inside(item.blocks, (child: FormattedBlock) => edited(child, at)),
        })),
      };
    case "paragraph":
    case "heading": {
      // Text typed at the end of a mark goes on in it; a link ends there.
      const { marks = [] } = block.pieces.at(-1) ?? {};
      return { ...block, pieces: at === "marked" ? [] : [...block.pieces, { ...NEW, marks }] };
    }
  }
};

test("untouched, every text stays byte for byte, also when its Markdown was shown", async ({ page }) => {
  const samples = SAMPLES.flatMap((sample) => [sample, document("vorher _x_", sample, "nachher _x_")]);
  const texts = [
    ...samples,
    ...samples.map((sample) => sample.replaceAll("\n", "\r\n")),
    ...["", "\n", "a\r\nb\nc\n"],
    ...(await specTexts()),
  ];
  expect(texts.length).toBeGreaterThan(1000);
  const found = await page.evaluate((all) => (window as unknown as PagesWindow).pages.roundTrips(all), texts);
  texts.forEach((text, i) => {
    expect(found[i]).toEqual([text, text, text]);
  });
});

test("typing in a block writes what core writes, and leaves every other line", async ({ page }) => {
  const cases = SAMPLES.flatMap((sample) => {
    const markdown = document("vorher _x_", sample, "nachher _x_");
    return [
      { markdown, block: 0, at: "last" },
      { markdown, block: 1, at: "first" },
      { markdown, block: 1, at: "last" },
      { markdown: markdown.replaceAll("\n", "\r\n"), block: 2, at: "last" },
    ] as const;
  });
  const found = await written(page, cases);
  cases.forEach(({ markdown, block, at }, i) => {
    const blocks = readForEdit(markdown).blocks.map((each, place) =>
      place === block ? edited(each, at) : each,
    );
    expect(found[i], `${markdown}: ${String(block)}, ${at}`).toBe(
      writeFromEdit(markdown, blocks).edit.source,
    );
  });
});

test("two blocks that come together write what core writes for them", async ({ page }) => {
  // Core tests every two; here one block of each kind follows, since the kind decides what becomes of the pair.
  const following = ["paragraph", "quote", "tight list", "ordered list", "indented code"].map(
    (name) => MARKDOWN_BLOCKS[name]?.markdown ?? "",
  );
  const cases = SAMPLES.flatMap((before) =>
    following.map((after) => ({
      markdown: document(before, "weg", after),
      block: 1,
      at: "marked" as const,
    })),
  );
  const found = await written(page, cases);
  cases.forEach(({ markdown }, i) => {
    const blocks = readForEdit(markdown).blocks.filter((_block, place) => place !== 1);
    expect(found[i], markdown).toBe(writeFromEdit(markdown, blocks).edit.source);
  });
});
