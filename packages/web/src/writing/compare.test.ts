import { describe, expect, it } from "vitest";
import { wordDiff } from "@reqseq/core/markdown";
import type { Part } from "../marked-words.js";
import { comparedItems, inWords, readableParts } from "./compare.js";
import type { OwnItem } from "./values.js";

const own = (at: number | undefined, text?: string, isGone = false): OwnItem => ({ at, text, isGone });

describe("the entries side by side", () => {
  const file = [{ text: "one" }, { text: "two" }, { text: "three" }];
  it("have the numbers of the page, and those that go away none", () => {
    const items = [own(0), own(undefined, "new"), own(undefined, " "), own(1, undefined, true), own(2, "3")];
    expect(comparedItems(file, items, false)).toEqual([
      { number: 1, was: undefined, at: 0, before: "one", after: "one" },
      { number: 2, was: undefined, at: undefined, before: undefined, after: "new" },
      { number: undefined, was: undefined, at: 1, before: "two", after: undefined },
      { number: 3, was: undefined, at: 2, before: "three", after: "3" },
    ]);
  });
  it("name the old number only when something was moved", () => {
    expect(comparedItems(file, [own(1), own(0), own(2)], true).map(({ was }) => was)).toEqual([
      2,
      1,
      undefined,
    ]);
  });
  it("say where an entry applied and where it applies now, only when that changed", () => {
    const only = { "only-in": ["v1"] };
    const items: OwnItem[] = [
      { ...own(0), validity: only },
      { ...own(1), validity: only },
      { ...own(undefined, "new"), validity: only },
      own(undefined, "more"),
    ];
    const at = [{ text: "one" }, { text: "two", validity: only }];
    expect(comparedItems(at, items, false).map(({ applies }) => applies)).toEqual([
      { before: undefined, after: only },
      undefined,
      { before: undefined, after: only },
      undefined,
    ]);
  });
});

/** Core's difference in runs, as `wordParts` gives them on a page. */
const compare = (before: string, after: string): Part[] =>
  [...wordDiff(before, after).matchAll(/<(del|ins)>(.*?)<\/\1>|[^<]+/gsu)].map(([all, tag, text]) => ({
    kind: tag === "del" || tag === "ins" ? tag : "same",
    text: text ?? all,
  }));
const NAMES: Readonly<Record<string, string>> = { a: "A-1", b: "B-1" };
const name = (target: string): string => NAMES[/reqseq:(\w)/u.exec(target)?.[1] ?? ""] ?? target;
const marked = (before: string, after: string): string =>
  readableParts(before, after, compare, name)
    .map(({ kind, text }) => (kind === "same" ? text : `<${kind}>${text.trimEnd()}</${kind}> `))
    .join("");

describe("references in the difference", () => {
  it("show as their words where they stay, else with their target", () => {
    expect(
      marked("The [tool](reqseq:a?version=1) is", "The [tool](reqseq:a?version=1) shows [it](reqseq:b)"),
    ).toBe("The tool <del>is</del> <ins>shows [it](B-1)</ins> ");
    expect(marked("a [tool](reqseq:b)", "a [machine](reqseq:b)")).toBe(
      "a <del>[tool](B-1)</del> <ins>[machine](B-1)</ins> ",
    );
    expect(marked("It is [so](reqseq:b).", "It is [so](reqseq:b)!")).toBe(
      "It is <del>so.</del> <ins>so!</ins> ",
    );
    expect(inWords("The [tool](reqseq:b), [here](https://x.y)")).toBe("The tool, [here](https://x.y)");
  });
  it("are marked where one of several goes away, also beside another change", () => {
    expect(
      marked("The [tool](reqseq:a) and [tool](reqseq:a) run.", "The [tool](reqseq:a) and tool run now."),
    ).toBe("The tool and <del>[tool](A-1) run.</del> <ins>tool run now.</ins> ");
  });
  it("show their version where only that differs, also beside another change", () => {
    expect(marked("[x](reqseq:a?version=1) runs", "[x](reqseq:a?version=2) runs now")).toBe(
      "<del>[x](A-1, version 1)</del> <ins>[x](A-1, version 2)</ins> runs <ins>now</ins> ",
    );
  });
});
