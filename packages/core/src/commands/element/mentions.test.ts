// element.mentions (SR-272) on fixtures/SR-272/mentions: glossary terms a1 "Arbeitsbereich", a2 "Festgelegte
// Version", a3 "Version" (synonym "Stand"), a4 "Lauf", a5 "Tool" ("C++", "Programm"), a6 "Fassung" (obsolete,
// an invalid status), a7 "Nachweis" ("Beleg", "verifiziert"), a8 "Dokument" ("Beleg"), a9 "123"; requirements
// b1 REQ-1, b2 REQ-2 "Pakete laden", b3 with the identifier 456; the package c1 with the identifier Nachweis.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import type { FixtureOptions, FixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandOutput } from "../../catalog.js";
import { CommandError } from "../../catalog.js";
import { invoke } from "../../runtime/invoke.js";
import { Workspace } from "../../runtime/workspace.js";

/** What invoke gives: the output with its answer. */
type Output = CommandOutput<"element.mentions"> & { readonly answer: string };

const ID = "27227200-0000-4000-8000-0000000000";
const METAMODEL = "metamodel/model.yaml";

interface Opened {
  readonly fixture: FixtureWorkspace;
  readonly workspace: Workspace;
}

const open = async (options: FixtureOptions = {}): Promise<Opened> => {
  const fixture = await createFixtureWorkspace({ fixture: "SR-272/mentions", ...options });
  onTestFinished(() => fixture.cleanup());
  const workspace = new Workspace(fixture.root);
  onTestFinished(() => workspace.close());
  return { fixture, workspace };
};

const metamodelWith = async (...changes: readonly (readonly [string, string])[]): Promise<string> => {
  const { fixture } = await open();
  let text = await fs.readFile(fixture.path(METAMODEL), "utf8");
  for (const [from, to] of changes) {
    expect(text).toContain(from);
    text = text.replace(from, to);
  }
  return text;
};

const term = (tail: string, title: string, more: readonly string[] = []): Record<string, string> => ({
  [`terms/GT-0000000000${tail}.md`]: [
    "---",
    `id: ${ID}${tail}`,
    "type: glossary-term",
    "status: draft",
    `title: ${JSON.stringify(title)}`,
    ...more,
    "---",
    "",
  ].join("\n"),
});

const requirement = (
  tail: string,
  identifier: string,
  more: readonly string[] = [],
): Record<string, string> => ({
  [`requirements/SR-0000000000${tail}.md`]: [
    "---",
    `id: ${ID}${tail}`,
    "type: system-requirement",
    "status: draft",
    "title: Neu",
    `identifier: ${JSON.stringify(identifier)}`,
    ...more,
    "---",
    "",
  ].join("\n"),
});

const mentions = async ({ workspace }: Opened, input: Record<string, unknown>): Promise<Output> =>
  (await invoke("element.mentions", input, { workspace })) as Output;

const by = (elements: Output["mentions"][number]["elements"]): string =>
  elements.map(({ id, foundBy }) => `${id.slice(-2)} ${foundBy.join("+")}`).join(", ");

/** The mentions of one text as `words = elements`, each element as the end of its UUID and what it was found by. */
const inText = async (opened: Opened, text: string): Promise<string[]> =>
  (await mentions(opened, { texts: [text] })).mentions.map((m) => `${m.words} = ${by(m.elements)}`);

const refusal = async (opened: Opened, input: Record<string, unknown>): Promise<CommandError> => {
  const error = await mentions(opened, input).then(
    () => undefined,
    (e: unknown) => e,
  );
  if (error instanceof CommandError) {
    return error;
  }
  throw new Error(`expected a refusal, got ${String(error)}`);
};

describe("element.mentions (SR-272)", () => {
  it("[SR-272/AK-r5kc] finds a title or synonym with up to two appended letters per word, by its case rule", async () => {
    const opened = await open({
      files: {
        ...term("d1", "Foo (kurz) Bar"),
        ...term("d2", "3D-Modell"),
        ...term("d4", "3 Phasen"),
        ...term("d5", "3 dinge"),
        // Its type has no property with the meaning synonyms.
        ...requirement("d3", "X"),
      },
    });
    const found: readonly (readonly [string, readonly string[]])[] = [
      ["Der Arbeitsbereich ist offen.", ["Arbeitsbereich = a1 title"]],
      ["des Arbeitsbereichs", ["Arbeitsbereichs = a1 title"]],
      ["die Läufe, das Laufen, Laufend", ["Laufen = a4 title"]],
      ["VERIFIZIERT, Verifiziertes, verifiziert", ["Verifiziertes = a7 synonym", "verifiziert = a7 synonym"]],
      ["laufen, arbeitsbereich", []],
      ["ARBEITSBEREICH ArbeitsbereichS", []],
      ["einer festgelegten Version", ["festgelegten Version = a2 title"]],
      ["Festgelegtes Versionen", ["Festgelegtes Versionen = a2 title"]],
      ["festgelegte version, Festgelegte  Version", ["Festgelegte Version = a2 title"]],
      ["festgelegte\nVersion", ["festgelegte Version = a2 title"]],
      ["> festgelegte\n> Version", ["festgelegte Version = a2 title"]],
      ["festgelegte  \nVersion", ["festgelegte Version = a2 title"]],
      ["festgelegte\n\nVersion", ["Version = a3 title"]],
      ["festgelegte, Version", ["Version = a3 title"]],
      ["C++, C++s, C++sxy, C++ er", ["C++ = a5 synonym", "C++s = a5 synonym", "C++ = a5 synonym"]],
      ["foos (kurz)en Bars", ["foos (kurz)en Bars = d1 title"]],
      ["Foo (kurze) Bar, Foo (kurz)x5 Bar", []],
      ["ein 3d-Modell, 3D-Modells", ["3D-Modells = d2 title"]],
      [
        "3er Phasen, 3 phasen, 3 Dingen",
        ["3er Phasen = d4 title", "3 phasen = d4 title", "3 Dingen = d5 title"],
      ],
      ["3D dinge, 3D Phasen, 3erx Phasen", []],
      // The title of a9 has no letter.
      ["123 Neu", []],
      ["Pakete laden", []],
    ];
    for (const [text, expected] of found) {
      expect([text, await inText(opened, text)]).toEqual([text, expected]);
    }
  });

  it("[SR-272/AK-pchc] finds an identifier that ends in digits and a short ID, each exactly as written", async () => {
    const opened = await open({
      files: {
        ...requirement("e1", "ECU/REQ.A 12"),
        ...requirement("e2", "12-34"),
        ...requirement("e3", "Rev2b"),
      },
    });
    const found: readonly (readonly [string, readonly string[]])[] = [
      ["Siehe REQ-1.", ["REQ-1 = b1 identifier"]],
      ["req-1, Req-1, REQ-1s", []],
      ["SR-0000b2", ["SR-0000b2 = b2 shortId"]],
      ["sr-0000b2, SR-0000B2, GT-0000b2, SR-00000000b2, SR-ffffff", []],
      ["ECU/REQ.A 12", ["ECU/REQ.A 12 = e1 identifier"]],
      ["ECU/REQ.A  12, ECU/REQ.A\n12", []],
      ["12-34", ["12-34 = e2 identifier"]],
      // Only digits, no digit at the end, and the identifier of c1, a word, which is the title of a7.
      ["456 Rev2b", []],
      ["Nachweis", ["Nachweis = a7 title"]],
    ];
    for (const [text, expected] of found) {
      expect([text, await inText(opened, text)]).toEqual([text, expected]);
    }
  });

  it("[SR-272/AK-v58d] finds nothing right beside a letter, digit, hyphen or underscore, nor in a number with points", async () => {
    const opened = await open();
    const none = [
      "Tool-Entwicklung",
      "Entwicklungs-Tool",
      "Toolbox MeinTool Tool2 2Tool Tool_x x_Tool",
      "éTool Too\u0301l Tool\u2010Box Tool\u2011Box 𝔸Tool Tool𝔸",
      "C++x5 xC++ -C++",
      "REQ-1.2 1.REQ-1 SR-0000b2.1 3.SR-0000b2",
      // The marks of emphasis are no characters of the text (question #3055).
      "**Tool**-Entwicklung",
      "Entwicklungs-*Tool*",
      "Tool*box*",
    ];
    for (const text of none) {
      expect([text, await inText(opened, text)]).toEqual([text, []]);
    }
    const found = [
      "(Tool)",
      "Tool.",
      "Tool, Lauf",
      "Tool/Box",
      "_Tool_",
      "**Tool**",
      "~~Tool~~",
      "1. Tool",
      "Tool.2",
      "REQ-1.",
      "REQ-1.x",
      "REQ-1. 2",
      "a.REQ-1",
    ];
    for (const text of found) {
      expect([text, (await inText(opened, text)).length]).toEqual([text, text === "Tool, Lauf" ? 2 : 1]);
    }
    // No place goes over a mark, so the shorter one in it counts.
    expect(await inText(opened, "**festgelegte** Version")).toEqual(["Version = a3 title"]);
  });

  it("[SR-272/AK-fthh] leaves out links, images, addresses, code, formulas, HTML, definitions and reqseq: references", async () => {
    const opened = await open();
    const none = [
      "[Tool](https://example.org)",
      "[ein Tool][ref]\n\n[ref]: https://example.org/Tool",
      "[Tool]\n\n[Tool]: https://example.org",
      "![Tool](Tool.png)",
      "<https://example.org/Tool>",
      "https://example.org/Tool",
      "www.example.org/Tool",
      "ftp://example.org/Tool",
      "Tool@example.org",
      "`Tool`",
      "```\nTool\n```",
      "    Tool",
      "$Tool$",
      "$$\nTool\n$$",
      "<div>\nTool\n</div>",
      '<a title="Tool">',
      "<!-- Tool -->",
      "[x]: https://example.org 'Tool'",
      "reqseq:REQ-1",
      "(reqseq:REQ-1?repository=Tool)",
      "Text[^Tool]\n\n[^Tool]: Fuß",
    ];
    for (const text of none) {
      expect([text, await inText(opened, text)]).toEqual([text, []]);
    }
    const found: readonly (readonly [string, number])[] = [
      ["<b>Tool</b>", 1],
      ["# Tool\n\nTool\n===\n\n- Tool\n\n| Tool | x |\n| --- | --- |\n| Tool | `Tool` |", 5],
      ["[^1]\n\n[^1]: Tool", 1],
      ["- [x] Tool", 1],
      ["(reqseq:x) Tool", 1],
      ["[Tool", 1],
    ];
    for (const [text, count] of found) {
      expect([text, (await inText(opened, text)).length]).toEqual([text, count]);
    }
    // The mark of an alert is no text; anywhere else it is.
    const alert = await open({ files: term("d1", "Note") });
    expect(await inText(alert, "> [!Note]\n> Note")).toEqual(["Note = d1 title"]);
    expect(await inText(alert, "> [!Note] x")).toEqual(["Note = d1 title"]);
    expect(await inText(alert, "> x\n>\n> [!Note]")).toEqual(["Note = d1 title"]);
    expect(await inText(alert, "> - [!Note]")).toEqual(["Note = d1 title"]);
    // An invalid status (a6), also by short ID.
    expect(await inText(opened, "Fassung GT-0000a6")).toEqual([]);
  });

  it("[SR-272/AK-dqzr] takes the longest place from left to right, once with every element, without itself and what is linked", async () => {
    const opened = await open({
      files: {
        ...term("d1", "Version 2"),
        ...term("d2", "Laufen"),
        ...term("d3", "REQ-2", ["synonyms: [REQ-2]"]),
      },
    });
    expect(await inText(opened, "Festgelegte Version 2, Version 2, Beleg, Laufen")).toEqual([
      "Festgelegte Version = a2 title",
      "Version 2 = d1 title",
      "Beleg = a7 synonym, a8 synonym",
      "Laufen = a4 title, d2 title",
    ]);
    // The longer one does not fit, so the shorter one counts.
    expect(await inText(opened, "festgelegte Version-Nummer, Version 2-a")).toEqual(["Version = a3 title"]);
    expect(await inText(opened, "REQ-2")).toEqual(["REQ-2 = b2 identifier, d3 title+synonym"]);
    expect(
      (await mentions(opened, { ref: "REQ-2", texts: ["REQ-2 REQ-1 SR-0000b2"] })).mentions.map((m) =>
        by(m.elements),
      ),
    ).toEqual(["d3 title+synonym", "b1 identifier"]);
    // Linked in another checked text, by UUID, short ID or identifier: nothing shorter in the place either.
    for (const target of [`${ID}a2`, "GT-0000a2", "gt-0000a2"]) {
      const { mentions: left } = await mentions(opened, {
        texts: ["festgelegte Version, Version", `[x](reqseq:${target}?version=n2:0000000000000000)`],
      });
      expect(left.map((m) => [m.words, m.start])).toEqual([["Version", 21]]);
    }
    expect(await inText(opened, "REQ-1, REQ-2 [x](reqseq:req-1)")).toEqual([
      "REQ-2 = b2 identifier, d3 title+synonym",
    ]);
    expect(await inText(opened, "Beleg [x](reqseq:GT-0000a7) [y](reqseq:nichts)")).toEqual([
      "Beleg = a8 synonym",
    ]);
    // Two files with one UUID have one short ID.
    const copied = await open({
      files: { "requirements/copy.md": Object.values(requirement("b2", "REQ-2")).join("") },
    });
    expect(await inText(copied, "SR-0000b2")).toEqual(["SR-0000b2 = b2 shortId, b2 shortId"]);
    // An identifier two elements have is a reference to both.
    const twice = await open({ files: requirement("e1", "REQ-2") });
    expect(await inText(twice, "REQ-2")).toEqual(["REQ-2 = b2 identifier, e1 identifier"]);
    expect(await inText(twice, "REQ-2 [x](reqseq:REQ-2)")).toEqual([]);
  });

  it("[SR-272/AK-s206] checks the text and Markdown properties of an element, or only the given texts, and refuses what it cannot check", async () => {
    const opened = await open();
    const { mentions: own } = await mentions(opened, { ref: "REQ-1" });
    expect(own.map(({ field, words }) => [field, words])).toContainEqual(["properties", "Lauf"]);
    expect((await mentions(opened, { ref: "REQ-1", texts: ["Lauf"] })).mentions.map((m) => m.field)).toEqual([
      "texts",
    ]);
    expect((await mentions(opened, { ref: "REQ-1", texts: ["Lauf REQ-1"] })).mentions).toHaveLength(1);

    const many = Array.from({ length: 200 }, () => "Lauf");
    expect((await mentions(opened, { texts: many })).mentions).toHaveLength(200);
    const tooMany = await refusal(opened, { texts: [...many, ""] });
    expect([tooMany.code, tooMany.message]).toEqual([
      "input.invalid",
      expect.stringContaining("at most 200 items"),
    ]);
    // "ü" has two bytes: 262,144 bytes are taken, one more is refused.
    const large = "ü".repeat(131_072);
    expect((await mentions(opened, { texts: [large] })).mentions).toEqual([]);
    const tooLarge = await refusal(opened, { texts: [large, "a"] });
    expect([tooLarge.code, tooLarge.message]).toEqual([
      "input.invalid",
      expect.stringContaining("262145 bytes in UTF-8 together, more than the limit of 262144"),
    ]);
    // The limits do not hold for the element's own texts.
    await opened.fixture.write(
      "requirements/SR-0000000000b2.md",
      Object.values(requirement("b2", "REQ-2", [`notes: "Lauf ${"ü ".repeat(131_072)}"`])).join(""),
    );
    expect((await mentions(opened, { ref: "REQ-2" })).mentions).toHaveLength(1);

    expect((await refusal(opened, {})).message).toContain("give ref");
    expect((await refusal(opened, { texts: ["x"], file: "a.md" })).message).toContain("need ref");
    expect((await refusal(opened, { texts: ["x"], repository: "system" })).message).toContain("need ref");
    for (const texts of [undefined, ["Lauf"]]) {
      const given = texts === undefined ? {} : { texts };
      expect((await refusal(opened, { ref: "REQ-9", ...given })).code).toBe("ref.unknown");
      const copied = await open({
        files: { "requirements/copy.md": Object.values(requirement("b2", "REQ-2")).join("") },
      });
      expect((await refusal(copied, { ref: "REQ-2", ...given })).code).toBe("ref.ambiguous");
      expect(
        (await mentions(copied, { ref: "REQ-2", file: "requirements/copy.md", ...given })).mentions,
      ).toHaveLength(texts === undefined ? 0 : 1);
      const faulty = await open();
      await mentions(faulty, { ref: "REQ-2" });
      await faulty.fixture.write("requirements/SR-0000000000b2.md", "---\nid: [\n---\n");
      expect((await refusal(faulty, { ref: "REQ-2", ...given })).code).toBe("file.faulty");
    }
  });

  it("[SR-272/AK-md90] gives the mentions in reading order with place, positions, words, elements and what they were found by", async () => {
    const opened = await open();
    const place = (m: Output["mentions"][number]): unknown[] => [
      m.field,
      ...(m.field === "properties" ? [m.property, m.propertyName, m.entry] : []),
      m.start,
      m.end,
      m.words,
      by(m.elements),
    ];
    // The file names remark, notes and criteria in this order; the type has criteria before notes, and no remark.
    // a5 is linked in the text, so "Tool" in the remark is none; REQ-1 is the element itself.
    expect((await mentions(opened, { ref: "REQ-1" })).mentions.map(place)).toEqual([
      ["text", 70, 84, "Arbeitsbereich", "a1 title"],
      ["properties", "criteria", "Acceptance Criteria", 1, 4, 18, "Arbeitsbereich", "a1 title"],
      ["properties", "criteria", "Acceptance Criteria", 2, 4, 8, "Lauf", "a4 title"],
      ["properties", "criteria", "Acceptance Criteria", 2, 32, 37, "REQ-2", "b2 identifier"],
      ["properties", "notes", "Notes", undefined, 5, 12, "Version", "a3 title"],
      ["properties", "remark", "Remark", undefined, 0, 4, "Lauf", "a4 title"],
    ]);
    const { element } = (await invoke("element.get", { ref: "REQ-1" }, { workspace: opened.workspace })) as {
      element: { text: string };
    };
    expect(element.text.slice(70, 84)).toBe("Arbeitsbereich");

    expect((await mentions(opened, { texts: ["", "Lauf und REQ-2"] })).mentions).toEqual([
      {
        field: "texts",
        number: 2,
        start: 0,
        end: 4,
        words: "Lauf",
        elements: [
          {
            id: `${ID}a4`,
            repository: "system",
            shortId: "GT-0000a4",
            type: "glossary-term",
            title: "Lauf",
            foundBy: ["title"],
          },
        ],
      },
      expect.objectContaining({
        number: 2,
        start: 9,
        end: 14,
        elements: [
          expect.objectContaining({
            identifier: "REQ-2",
            type: "system-requirement",
            foundBy: ["identifier"],
          }),
        ],
      }),
    ]);

    const texts = [
      "😀 Tool",
      "a\r\nb\tTool",
      "\uFEFFTool",
      "&amp; \\* Tool",
      "x\r\n\r\n> - 1\r\n>   Tool",
      "|a|\n|-|\n|\\| Tool|",
      "C\\+\\+",
      "C&#43;+",
      "festgelegte\r\n   Version",
    ];
    const { mentions: found } = await mentions(opened, { texts });
    expect(
      found.map((m) => String(texts[m.field === "texts" ? m.number - 1 : -1]).slice(m.start, m.end)),
    ).toEqual([
      "Tool",
      "Tool",
      "Tool",
      "Tool",
      "Tool",
      "Tool",
      "C\\+\\+",
      "C&#43;+",
      "festgelegte\r\n   Version",
    ]);
    expect(found.slice(-3).map((m) => m.words)).toEqual(["C++", "C++", "festgelegte Version"]);
    expect((await mentions(opened, { texts: ["nichts"] })).mentions).toEqual([]);
  });

  it("[SR-272/AK-bywr] finds what the metamodel allows without a problem, and marks the result without a repository as incomplete", async () => {
    const text = "Tool, Beleg, REQ-1, SR-0000b2";
    const without = async (...changes: readonly (readonly [string, string])[]): Promise<string[]> => {
      const opened = await open({ files: { [METAMODEL]: await metamodelWith(...changes) } });
      const output = await mentions(opened, { texts: [text] });
      expect(Object.keys(output).sort()).toEqual(["answer", "incomplete", "mentions"]);
      expect(output.incomplete).toBe(false);
      return output.mentions.map((m) => m.words);
    };
    expect(await without([", meaning: synonyms", ""])).toEqual(["REQ-1", "SR-0000b2"]);
    expect(await without([", meaning: identifier", ""])).toEqual(["Tool", "Beleg", "SR-0000b2"]);
    // Synonyms of another kind are none; the titles of the type count still.
    expect(await without(["name: Synonyms, kind: text", "name: Synonyms, kind: number"])).toEqual([
      "Tool",
      "REQ-1",
      "SR-0000b2",
    ]);
    // Without the meaning title there is no title to find or to show.
    expect(await without([", meaning: title", ""])).toEqual(["Beleg", "REQ-1", "SR-0000b2"]);

    const missing = await open({
      files: {
        "reqseq-workspace.yaml": [
          "reqseq-workspace: 1",
          "name: Specification tool",
          "repositories:",
          '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }',
          '  - { name: other, url: "git@git.example.com:ws/other.git" }',
          "metamodel: { repository: system, path: metamodel }",
          "",
        ].join("\n"),
      },
    });
    const output = await mentions(missing, { texts: [text] });
    expect([output.incomplete, output.mentions.length]).toEqual([true, 4]);
    expect(output.answer).toBe(
      "Found 4 mentions without a reference; incomplete, as a repository is not available.",
    );
  });

  it("[SR-013/AK-bh0d] reports nothing when no property has the meaning identifier or synonyms, and still finds short IDs", async () => {
    const model = await metamodelWith([", meaning: synonyms", ""], [", meaning: identifier", ""]);
    const opened = await open({ files: { [METAMODEL]: model } });
    expect(await mentions(opened, { texts: ["Tool, REQ-1, SR-0000b2"] })).toEqual({
      answer: "Found 1 mention without a reference.",
      mentions: [expect.objectContaining({ words: "SR-0000b2" })],
      incomplete: false,
    });
  });

  it("reads a Markdown synonym by its visible words, and the names again after a save", async () => {
    const model = await metamodelWith([
      "kind: text, many: true, meaning: synonyms",
      "kind: text, many: true, markdown: true, meaning: synonyms",
    ]);
    const opened = await open({
      files: { [METAMODEL]: model, ...term("d1", "Eins", ['synonyms: ["**Zwei** drei\\\\_vier", "---"]']) },
    });
    expect(await inText(opened, "Zwei drei_vier")).toEqual(["Zwei drei_vier = d1 synonym"]);
    const { element, fileSha256 } = (await invoke(
      "element.get",
      { ref: "GT-0000d1" },
      { workspace: opened.workspace },
    )) as { element: { title: string }; fileSha256: string };
    expect(element.title).toBe("Eins");
    await invoke(
      "element.update",
      { ref: "GT-0000d1", title: "Neun", expectedFileSha256: fileSha256 },
      { workspace: opened.workspace },
    );
    expect(await inText(opened, "Eins Neun")).toEqual(["Neun = d1 title"]);
  });

  it("checks the Markdown properties of an element whose type the metamodel does not know", async () => {
    const opened = await open({
      files: {
        "requirements/other.md": `---\nid: ${ID}f1\ntype: other\ntitle: Neu\nnotes: Lauf\n---\n\nTool\n`,
      },
    });
    const { mentions: found } = await mentions(opened, { ref: `${ID}f1` });
    expect(found.map(({ field, words }) => [field, words])).toEqual([
      ["text", "Tool"],
      ["properties", "Lauf"],
    ]);
  });

  it("stops between two texts when the caller goes away", async () => {
    const opened = await open();
    const caller = new AbortController();
    const running = invoke(
      "element.mentions",
      { texts: Array.from({ length: 200 }, () => "Tool ".repeat(200)) },
      { workspace: opened.workspace, signal: caller.signal },
    );
    setTimeout(() => {
      caller.abort();
    }, 5);
    await expect(running).rejects.toMatchObject({ code: "internal", details: { aborted: true } });
  });

  it("reads a long text without white space in about linear time", async () => {
    const opened = await open();
    const started = performance.now();
    expect(await inText(opened, "a/".repeat(32_768))).toEqual([]);
    expect(await inText(opened, "Tool/".repeat(8_192))).toHaveLength(8_192);
    // Trying every end for every start took 39 s for 8 KB; a wide bound for a slow machine.
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});
