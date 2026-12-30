// The safe rendering of texts in the HTML export (SR-235 AK4, AK5): what runs, loads or links outside
// the export is shown as text and reported; the writer keeps only its allowlist.
import { describe, expect, it } from "vitest";
import type { ImageLink } from "../model/index.js";
import type { ImageOutcome, TextContext } from "./markdown.js";
import { escapeHtml, madeToHast, mermaidRisk, renderMarkdown, writeHast } from "./markdown.js";
import { MAX_STATEMENTS } from "./render-options.js";
import { expectSafe } from "./safe-html.test-helper.js";

const context = (
  image: (link: ImageLink) => ImageOutcome = () => ({ src: "../images/x-0.png" }),
): TextContext => ({
  elementFile: "requirements/SR-1.md",
  ignored: () => false,
  image: (link) => Promise.resolve(image(link)),
  reference: () => ({ text: true }),
});

const render = async (text: string, ctx = context()) => {
  const rendered = await renderMarkdown(text, ctx);
  expectSafe(rendered.html);
  return rendered;
};

describe("renderMarkdown (SR-235 AK4, AK5)", () => {
  it("[SR-235/AK-f3tk] shows raw HTML, other link schemes, network and data images and risky Mermaid as text and reports each", async () => {
    const text = [
      'Intro <img src=x onerror="alert(1)"> and <script>alert(2)</script>.',
      "",
      '<div onclick="alert(3)">block</div>',
      "",
      "[run](javascript:alert(4)) [file](file:///etc/passwd) <vbscript:x> [ok](https://example.org) [mail](mailto:a@b.c)",
      "",
      "![net](https://example.org/x.png) ![data](data:image/png;base64,AAAA) ![up](../../../etc/x.png) ![drive](C:/pics/x.png)",
      "",
      "[ref]: javascript:alert(5)",
      "[go][ref]",
      "",
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      '  click A "https://example.org"',
      "```",
    ].join("\n");
    const { html, findings } = await render(text);
    expect(html).toContain(
      "Intro &lt;img src=x onerror=&quot;alert(1)&quot;&gt; and &lt;script&gt;alert(2)&lt;/script&gt;.",
    );
    expect(html).toContain("&lt;div onclick=&quot;alert(3)&quot;&gt;block&lt;/div&gt;");
    expect(html).toContain("[run](javascript:alert(4)) [file](file:///etc/passwd) &lt;vbscript:x&gt;");
    expect(html).toContain('<a href="https://example.org" rel="noopener noreferrer">ok</a>');
    expect(html).toContain('<a href="mailto:a@b.c" rel="noopener noreferrer">mail</a>');
    expect(html).toContain(
      "![net](https://example.org/x.png) ![data](data:image/png;base64,AAAA) ![up](../../../etc/x.png) ![drive](C:/pics/x.png)",
    );
    expect(html).toContain("[go][ref]");
    // A risky diagram stays code without its language, so the page script never draws it.
    expect(html).toContain("<pre><code>flowchart LR");
    expect(findings.map((f) => [f.line, f.message])).toEqual([
      [1, "raw HTML is shown as text"],
      [1, "raw HTML is shown as text"],
      [1, "raw HTML is shown as text"],
      [3, "raw HTML is shown as text"],
      [5, "a link with the scheme javascript is shown as text"],
      [5, "a link with the scheme file is shown as text"],
      [5, "a link with the scheme vbscript is shown as text"],
      [7, "an image with an address in the network is shown as text"],
      [7, "an image with a data: address is shown as text"],
      [7, "an image with a path outside the element's repository is shown as text"],
      [7, "an image with a path outside the element's repository is shown as text"],
      [10, "a link with the scheme javascript is shown as text"],
      [12, "a Mermaid diagram with a click action is shown as text"],
    ]);
    expect(new Set(findings.map((f) => f.code))).toEqual(new Set(["html.unsafe-content"]));
  });

  it("[SR-235/AK-t7cw] keeps an image that is not copied and a link to another file of the repository as text without a link", async () => {
    const { html, findings } = await render(
      "![missing](img/gone.png) and [spec](../docs/spec.pdf) and [anchor](#top) and [ref](reqseq:3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c)",
      context(() => ({ code: "html.image-not-copied", reason: "is not in the repository" })),
    );
    expect(html).toBe("<p>![missing](img/gone.png) and spec and anchor and ref</p>");
    expect(findings).toEqual([
      {
        code: "html.image-not-copied",
        message: "the image img/gone.png is not in the repository; it is shown as text",
        line: 1,
      },
    ]);
  });

  it("[SR-231/AK-ycws] copies an image whose path in angle brackets holds a space, like the same path with %20", async () => {
    const links: ImageLink[] = [];
    const { html, findings } = await render(
      "![one](<pics/a b.png>) ![two](pics/a%20b.png) ![three][pic]\n\n[pic]: <pics/a b.png>",
      context((link) => {
        links.push(link);
        return { src: "../images/x-0.png" };
      }),
    );
    expect(links.map((link) => link.path)).toEqual(["pics/a b.png", "pics/a b.png", "pics/a b.png"]);
    expect(html).toBe(
      ["one", "two", "three"]
        .map((alt) => `<img src="../images/x-0.png" alt="${alt}">`)
        .join(" ")
        .replace(/^.*$/u, "<p>$&</p>"),
    );
    expect(findings).toEqual([]);
  });

  it("[SR-235/AK-f3tk] shows an image with a space in a network, data or file address, or with a control character, as text", async () => {
    const text =
      "![net](<https://example.org/a b.png>) ![data](<data:image/svg+xml,<svg x>>) ![file](<file:///etc/a b.png>) ![share](<//server/a b.png>) ![up](<../../a b.png>) ![tab](<pics/a&Tab;b.png>)";
    const { html, findings } = await render(text.replace("<svg x>", "a b"));
    expect(html).not.toContain("<img");
    expect(findings.map((f) => f.message)).toEqual([
      "an image with an address in the network is shown as text",
      "an image with a data: address is shown as text",
      "an image with an address in the network is shown as text",
      "an image with a path outside the element's repository is shown as text",
      "an image with a path outside the element's repository is shown as text",
      "an image with a control character in its path is shown as text",
    ]);
  });

  it("shows a copied image by its copy, once per file, and resolves link and image references", async () => {
    const seen: string[] = [];
    const { html } = await render(
      "![a](img/a.png) [![b][pic]](https://example.org)\n\n[pic]: img/a.png\n\n[site][s]\n\n[s]: https://example.org/s",
      context((link) => {
        seen.push(link.path);
        return { src: "../images/x-0.png" };
      }),
    );
    expect(html).toBe(
      '<p><img src="../images/x-0.png" alt="a"> <a href="https://example.org" rel="noopener noreferrer"><img src="../images/x-0.png" alt="b"></a></p>\n<p><a href="https://example.org/s" rel="noopener noreferrer">site</a></p>',
    );
    expect(seen).toEqual(["img/a.png", "img/a.png"]);
  });

  it("writes GFM tables, task lists, footnotes and strikethrough within the allowlist", async () => {
    const { html, findings } = await render(
      "| a | b |\n|:-|-:|\n| 1 | 2 |\n\n- [x] done\n- [ ] open\n\n3. three\n\n~~gone~~ note[^1]\n\n[^1]: The note.\n\n---\n\nline  \nbreak",
    );
    expect(findings).toEqual([]);
    expect(html).toContain('<th align="left">a</th>');
    expect(html).toContain('<td align="right">2</td>');
    expect(html).toContain('<input type="checkbox" disabled checked> done');
    expect(html).toContain('<input type="checkbox" disabled> open');
    expect(html).toContain('<ol start="3">');
    expect(html).toContain("<del>gone</del>");
    expect(html).toContain(
      '<a id="user-content-fnref-1" data-footnote-ref aria-describedby="footnote-label" href="#user-content-fn-1">1</a>',
    );
    expect(html).toContain('<section class="footnotes" data-footnotes>');
    expect(html).toContain('aria-label="Back to reference 1"');
    expect(html).toContain("<hr>");
    expect(html).toContain("<br>");
  });

  it("shows a text nested too deeply for the Markdown libraries as written", async () => {
    const deep = `${"> ".repeat(20000)}x <b>`;
    const { html, findings } = await render(deep);
    expect(findings.map((f) => f.message)).toEqual([
      "the text is nested too deeply to be checked; it is shown as written",
    ]);
    expect(html.startsWith("<pre>&gt; &gt; ")).toBe(true);
    expect(html.endsWith("x &lt;b&gt;</pre>")).toBe(true);
  });

  // What Mermaid 11.17.2 takes: each line loads or links something when it is drawn, except where the comment says so.
  it.each([
    // An image node of a flowchart, its key also with escapes, as an anchor or over two lines (refused by Mermaid today).
    ["an image", 'flowchart TD\n  A@{ img: "//server/x.png" }'],
    ["an image", 'flowchart TD\n  A@{ "im\\u0067": "//server/x.png" }'],
    ["an image", 'flowchart TD\n  A@{ "\\x69mg": "//server/x.png" }'],
    ["an image", 'flowchart TD\n  A@{ "\\U00000069mg": "//server/x.png" }'],
    ["an image", 'flowchart TD\n  A@{ "im\\\n   g": "//server/x.png" }'],
    ["an image", 'flowchart TD\n  A@{ label: &a img, *a : "//server/x.png" }'],
    // The icon of a participant.
    ["an image", 'sequenceDiagram\n  participant A\n  properties A: {"icon": "//server/x.png"}'],
    ["an image", 'sequenceDiagram properties A: {"ic\\u006fn": "//server/x.png"}'],
    // Styles.
    ["a style that loads a file", "stateDiagram-v2\n  A --> B\n  classDef c mask-image:url(//server/x.png)"],
    ["a style that loads a file", "stateDiagram-v2\n  A --> B\n  classDef c mask-image:URL(//server/x.png)"],
    [
      "a style that loads a file",
      'stateDiagram-v2\n  A\n  classDef c mask-image:image-set("//server/x.png" 1x)',
    ],
    [
      "a style that loads a file",
      'stateDiagram-v2\n  A\n  classDef c mask-image:-webkit-image-set("//server/x.png" 1x)',
    ],
    ["a style that loads a file", "block-beta\n  A\n  style A mask-image:u\\72l(//server/x.png)"],
    ["a style that loads a file", "block-beta\n  A\n  style A mask-image:u\\rl(//server/x.png)"],
    ["a style that loads a file", "block-beta\n  A\n  style A mask-image:\\75 \\72 \\6c (//server/x.png)"],
    [
      "a style that loads a file",
      'C4Context\n  Person(a, "A")\n  UpdateElementStyle(a, $bgColor="url(//server/x.svg#a)")',
    ],
    // A click action that does not start a line.
    ["a click action", 'graph TD; A-->B; click A "https://example.org"'],
    ["a click action", 'graph TD; A-->B; click\n  A href "https://example.org"'],
    ["a click action", "graph TD; A-->B; click A call f()"],
    ["a click action", 'graph TD; A-->B; click A f "tip"'],
    ["a click action", "graph TD; A-->B; click A f"],
    ["a click action", 'flowchart TD\n  subgraph S\n  A\n  end click A "https://example.org"'],
    ["a click action", 'stateDiagram-v2\n  A --> B click A "https://example.org" "tip"'],
    ["a click action", "sequenceDiagram; participant A; link A: D @ https://example.org"],
    ["a click action", 'sequenceDiagram links A: {"D": "https://example.org"}'],
    ["a click action", "sequenceDiagram\n  loop x\n  A->>A: y\n  end link A: D @ https://example.org"],
    ["a click action", 'graph TD; A-->B; click A\n"https://example.org"'],
    ["a click action", 'graph TD; A-->B; click A href"https://example.org"'],
    ["a click action", "graph TD; A-->B; click A\ncall f()"],
    ["a click action", "%% a comment\n\nsequenceDiagram\n  accDescr { x } links A: {}"],
    // Statements that follow others on their line, a missing space, a name with a brace, a lone carriage return.
    ["a click action", 'stateDiagram-v2\n  [*] --> A\n  A:::c click A href "https://example.org"'],
    ["a click action", 'stateDiagram-v2\n  A --> B:::c click A href "https://example.org"'],
    ["a click action", 'flowchart TD\n  A-->B\n  accDescr { x } click A href "https://example.org"'],
    [
      "a click action",
      'gantt\n  section s\n  t :a, 2024-01-01, 1d\n  inclusiveEndDates click a href "https://example.org"',
    ],
    ["a click action", 'sequenceDiagram\n  participant A; links!A: {"D": "https://example.org"}'],
    ["details from the page", "%% a comment\rsequenceDiagram\r  participant A\r  details A: overview"],
    ["details from the page", "sequenceDiagram\n  participant A}\n  details A}: overview"],
    // Names of classes with spaces, and comments within a statement.
    ["a click action", 'classDiagram\n  class A~K, V~\n  click A~K, V~ href "https://example.org"'],
    ["a click action", 'classDiagram\n  class `C d`\n  link `C d`"https://example.org"'],
    ["a click action", 'classDiagram\n  class A\n  link A %% x\n  "https://example.org"'],
    ["a click action", 'flowchart TD\n  A-->B\n  click A\n  %% x\n  href "https://example.org"'],
    // Harmless, but a rule that let them through would let a statement through.
    ["a click action", "flowchart TD\n  subgraph click here\n  A\n  end"],
    ["a click action", 'stateDiagram-v2\n  A --> B : click on "Save"'],
    ["a click action", "sequenceDiagram\n  A->>B: The front end links the account: yes"],
    // A `;` within a style, which Mermaid drops.
    ["a style that loads a file", "block-beta\n  A\n  style A mask-image:ur;l(//server/x.png)"],
    [
      "a style that loads a file",
      'stateDiagram-v2\n  A\n  classDef c mask-image:image-se;t("//server/x.png" 1x)',
    ],
    // JSON from an element of the page.
    ["details from the page", "sequenceDiagram\n  participant A\n  details A: overview"],
    ["details from the page", "sequenceDiagram; participant A; details A: overview"],
    // An HTML label by its escapes, and tags a browser drops, which join a key.
    ["an HTML label", 'sequenceDiagram\n  properties A: {"ic<?>on": "//server/x.png"}'],
    // Not a stereotype: an attribute, an element that loads or runs, a nested form, another diagram.
    ["an HTML label", "classDiagram\n  class A\n  <<img src=//server/x.png>> A"],
    ["an HTML label", "classDiagram\n  class A\n  <<img>> A"],
    ["an HTML label", "classDiagram\n  class A\n  << Style >> A"],
    ["an HTML label", "classDiagram\n  class A\n  <<a<<b>>>> A"],
    ["an HTML label", "classDiagram\n  class A\n  <<<b>>> A"],
    ["an HTML label", "classDiagram\n  class A\n  <<b/>> A"],
    ["an HTML label", "classDiagram\n  class A\n  <<b>> A\n  A : <<c>>i<img src=x>"],
    ["an HTML label", "stateDiagram-v2\n  A : <<<b>>img src=x>"],
    ["an HTML label", "flowchart TD\n  A[<<b>>]"],
    ["an HTML label", 'classDiagram\n  class A["<<b>>x"]'],
    ["an HTML label", 'classDiagram\n  class A["x\n<<b>>\ny"]'],
    ["an HTML label", "classDiagram\n  class A {\n    <<b>>x\n  }"],
    ["an HTML label", "classDiagram\n  class A <<b>>"],
    ["an HTML label", "stateDiagram-v2\n  A : <<b>>bold"],
    ["an HTML label", "stateDiagram-v2\n  note right of A\n  <<b>> x\n  end note"],
    ["an HTML label", 'sequenceDiagram\n  properties A: {"ic</1>on": "//server/x.png"}'],
    ["an HTML label", 'flowchart TD\n  A@{ label: "\\u003cimg src=x\\u003e" }'],
  ])("[SR-235/AK-f3tk] finds %s in a Mermaid diagram: %j", (risk, source) => {
    expect(mermaidRisk(source)).toBe(risk);
  });

  it.each([
    "flowchart TD\n  A[Click here]\n  A --> B",
    "flowchart TD\n  A[Click here to save]",
    'flowchart TD\n  A["Users; click here"] --> B["click the button"]',
    "flowchart TD\n  A[Users; click here now] --> B",
    'flowchart TD\n  A["say #quot;click me now#quot;; or not"]',
    "flowchart TD\n  A -->|click| B\n  B -- click here --> C",
    "stateDiagram-v2\n  A --> B : click the button",
    'classDiagram\n  class A["Click here"]\n  A --> B : link\n  B : +link()\n  B : +callback(x)',
    'flowchart TD\n  A["note; link to: x"]',
    'flowchart TD\n  A["one\\ntwo (old)"] --> B["C:\\url (x)"]',
    'flowchart TD\n  A["getUrl(x) and resolve_url(x)"]',
    'flowchart TD\n  A@{ shape: rect, label: "imgs", icon: "fa:user" }',
    'flowchart TD\n  A["img"] --> B["properties of an icon"]',
    'flowchart TD\n  A@{ label: "\\U0011ffff" }',
    "stateDiagram-v2\n  A\n  classDef c content:\\110000 x",
    'sequenceDiagram\n  User->>App: click the "Save" button',
    "sequenceDiagram\n  A->>B: The front end links the account",
    "sequenceDiagram\n  A->>B: show all details",
    "stateDiagram-v2\n  state f <<fork>>\n  state c <<choice>>\n  [*] --> f",
    "classDiagram\n  class A {\n    <<interface>>\n  }\n  class B\n  <<abstract>> B\n  class C\n  <<value_2>> C",
    "sequenceDiagram\n  A->>B: the link of B\n  B->>A: all properties",
    "mindmap\n  root\n    properties\n    ::icon(fa fa-book)",
  ])("draws a harmless Mermaid diagram: %j", (source) => {
    expect(mermaidRisk(source)).toBeUndefined();
  });

  it("checks a Mermaid diagram in linear time, and none over the size limit", async () => {
    const start = performance.now();
    for (const part of [
      " ",
      "\n",
      "details ",
      "links A ",
      "<<a ",
      "click",
      "click a ",
      "link`",
      "link a~",
      "%% ",
      '"',
      "\\7",
    ]) {
      const source = `sequenceDiagram\ndetails${part.repeat(Math.floor(49_900 / part.length))}`;
      mermaidRisk(source);
      mermaidRisk(source.replace("sequenceDiagram", "classDiagram"));
    }
    expect(performance.now() - start).toBeLessThan(1000);
    const large = await render(
      `\`\`\`mermaid\nflowchart TD\n  click A f\n%%${" ".repeat(50_000)}x\n\`\`\`\n`,
    );
    expect(large.findings).toEqual([]);
    expect(large.html).toContain("Diagram too large");
  });

  it("names the risk of a Mermaid diagram", () => {
    expect(mermaidRisk("flowchart LR\n  A --> B")).toBeUndefined();
    expect(mermaidRisk('classDiagram\n  callback A "f"')).toBe("a click action");
    expect(mermaidRisk('flowchart LR\n  A["<img src=x onerror=f()>"]')).toBe("an HTML label");
    expect(mermaidRisk('flowchart LR\n  A["#lt;b#gt;"]')).toBe("an HTML label");
    expect(mermaidRisk("%%{init: {'securityLevel':'loose'}}%%\nflowchart LR")).toBe("its own configuration");
    expect(mermaidRisk("---\nconfig:\n  htmlLabels: true\n---\nflowchart LR")).toBe("its own configuration");
    expect(escapeHtml('<a href="x">&')).toBe("&lt;a href=&quot;x&quot;&gt;&amp;");
  });

  it("shows a link whose address holds a space or a control character as text", async () => {
    const { html, findings } = await render("[x](<java script:alert(1)>)");
    expect(html).toBe("<p>[x](&lt;java script:alert(1)&gt;)</p>");
    expect(findings.map((f) => f.message)).toEqual([
      "a link with a space or control character is shown as text",
    ]);
  });

  it("writes no element outside its list, no comment and no raw node, and keeps their text", () => {
    expect(
      writeHast(
        {
          type: "root",
          children: [
            {
              type: "element",
              tagName: "script",
              properties: {},
              children: [{ type: "text", value: "alert(1)" }],
            },
            { type: "comment", value: "c" },
            { type: "raw", value: "<b>raw</b>" },
            {
              type: "element",
              tagName: "a",
              properties: { href: "javascript:x", onClick: "y" },
              children: [{ type: "text", value: "x" }],
            },
            {
              type: "element",
              tagName: "img",
              properties: { src: "https://e.org/x.png", alt: "a" },
              children: [],
            },
            { type: "element", tagName: "input", properties: { type: "text" }, children: [] },
            { type: "element", tagName: "td", properties: { align: "middle" }, children: [] },
            { type: "element", tagName: "a", properties: {}, children: [] },
          ],
        },
        new Set(),
      ),
    ).toBe("alert(1)<a>x</a><img><input><td></td><a></a>");
  });

  it("passes on an error other than a too deeply nested text, keeps code blocks and unresolved references", async () => {
    await expect(
      renderMarkdown("![a](x.png)", { ...context(), image: () => Promise.reject(new Error("read failed")) }),
    ).rejects.toThrow("read failed");
    await expect(
      renderMarkdown("![a](x.png)", {
        ...context(),
        image: () => Promise.reject(new RangeError("Invalid array length")),
      }),
    ).rejects.toThrow("Invalid array length");
    const { html, findings } = await render(
      "```\nplain\n```\n\n```js\nx\n```\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n[go][nowhere] ![x][nothing]",
    );
    expect(findings).toEqual([]);
    expect(html).toContain("<pre><code>plain\n</code></pre>");
    expect(html).toContain(
      '<pre class="rq-diagram" data-rq-diagram><code class="language-mermaid">flowchart LR',
    );
    expect(html).toContain("<p>[go][nowhere] ![x][nothing]</p>");
  });

  it("shows a reference to no element as its text, a block formula error under its source and a too large diagram as its error", async () => {
    const big = `flowchart LR\n%% ${"x".repeat(50_001)}`;
    const { html, findings, formulas, diagrams } = await render(
      `[x](reqseq:D-031)\n\n$$\n\\frac{1\n$$\n\n\`\`\`mermaid\n${big}\n\`\`\``,
    );
    expect(html).toContain("<p>x</p>");
    expect(html).toContain('<pre><code>\\frac{1</code></pre><div class="rq-render-error">');
    expect(html).toContain("Diagram too large: ");
    const many = await render(`\`\`\`mermaid\nflowchart LR\n${"A --> B;".repeat(MAX_STATEMENTS)}\n\`\`\``);
    expect(many.html).toContain(`statements, at most ${String(MAX_STATEMENTS)}.`);
    expect([formulas, diagrams]).toEqual([false, false]);
    expect(findings.map((f) => f.code)).toEqual(["html.formula-error"]);
  });

  it("keeps a quote that is no callout, and a callout of only its marker or with more on its first line", async () => {
    const quote = async (text: string) => (await render(text)).html;
    expect(await quote("> - item")).toBe("<blockquote>\n<ul>\n<li>item</li>\n</ul>\n</blockquote>");
    expect(await quote("> **[!NOTE]**")).toContain("<blockquote>");
    expect(await quote("> [!NOTE]")).toMatch(
      /^<aside aria-label="Note" class="starlight-aside starlight-aside--note">/u,
    );
    // Only a first line that is the marker alone: more on its line keeps the quote; a hard break after it goes.
    expect(await quote("> [!NOTE] **bold** text")).toMatch(/^<blockquote>/u);
    const broken = await quote("> [!NOTE]  \n> after a hard break");
    expect(broken).toContain('<div class="starlight-aside__content"><p>after a hard break</p>');
    expect(broken).not.toContain("<br>");
    const mixed = await quote("> [!TIP]\n> **b** c");
    expect(mixed).toContain("starlight-aside--tip");
    expect(mixed).toContain("<strong>b</strong> c");
  });

  it("keeps a whole long formula line, and the formulas of an image's alt text as written", async () => {
    // A line longer than the arguments a call takes (a TeX comment, which KaTeX sets quickly).
    const long = await renderMarkdown(`# Head\n\n$$\n%${"x".repeat(150_000)}\n$$\n\nend`, context());
    expect(long.findings).toEqual([]);
    expect(long.formulas).toBe(true);
    expect(long.html).toMatch(/^<h1>Head<\/h1>\n<div class="rq-formula">/u);
    expect(long.html).toContain("<p>end</p>");
    const { html } = await renderMarkdown(
      "![cost $a$ and *$b$*](img.png) [link $c$](https://example.org)",
      context(),
    );
    expect(html).toContain('alt="cost $a$ and $b$"');
    expect(html).toContain(
      '<a href="https://example.org" rel="noopener noreferrer">link <span class="katex">',
    );
  });

  it("passes no node of an unknown type to the tree", () => {
    const handle = madeToHast(
      { raw: new WeakSet(), asides: new WeakMap() },
      { raw: new WeakSet(), elements: new WeakMap() },
    );
    expect(handle({} as never, { type: "rqRaw", value: "<b>" })).toBeUndefined();
    expect(handle({} as never, { type: "rqAside" })).toBeUndefined();
    expect(handle({} as never, { type: "other" })).toBeUndefined();
  });
});
