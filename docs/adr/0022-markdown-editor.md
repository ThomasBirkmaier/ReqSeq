# ADR-0022: Editor of the web UI: ProseMirror for the page, Markdown in core

Status: Accepted · Based on: D-015, D-027, D-074, D-083 · SRs: SR-005, SR-021, SR-066, SR-080, SR-102, SR-248 · Changes: ADR-0007, ADR-0020

## Context

An element is to be written on the page that shows it (#3038): formatted, without its Markdown source, by people who do not program too (D-083). The file stays plain Markdown (D-074), and its version is a hash over its content (D-027), so rewriting text nobody touched makes relations and evidence outdated without a reason. The obsolete D-061 rejected formatted editors for exactly that.

Candidates on 2026-12-30. Sizes are local bundles, minified with every export, so upper bounds; the pages' script has 602 kB (185 kB gzip) today.

| | License | Size (gzip) | Undo | IME | Accessibility |
| --- | --- | --- | --- | --- | --- |
| ProseMirror (nine `prosemirror-*` packages and three small ones) | MIT | 225 kB (69) | Own history; covers changes made by code | Handled in `prosemirror-view`, with fixes for Chrome and Safari in 2026 | Text is DOM; the page sets role and name |
| Browser's own editing (`contenteditable`) | none | 0, plus a document model of our own | The browser's; does not cover changes made by code | The browser's, until the page corrects the DOM | The same |
| CodeMirror 6 with live preview, as in the former Electron app (ADR-0010) | MIT | 558 kB (186) | Own history | Handled by the library | The same |
| Lexical 0.54 with rich text, lists, links and history | MIT | 428 kB (132) | Own history | Handled by the library | The same |

A trial in Chromium 159 compared the first two: in ProseMirror a composition sent through the browser's debugging protocol became one text that one undo removed, and undo took back a change made by code; in `contenteditable` that change stayed. With role and name set, both show as a named text box with their links and paragraphs. Firefox, WebKit, a real IME and a real screen reader were not tried.

## Decision

1. **ProseMirror is the editor,** without `prosemirror-markdown`. It holds formatted text in a document model whose schema admits only what core can write, and changes made by code are part of its undo.
2. **Core reads and writes the Markdown,** in a pure, browser-safe module, the subpath `@reqseq/core/markdown-edit`. It is no catalog command: editor state is display (ADR-0002 rule 3), and the text is saved with `element.update`. The page maps core's blocks to the ProseMirror document and back and holds no Markdown rule.
3. **Untouched blocks are copied, not written again.** This answers the reason of D-061, and saving changes only lines whose content changed (SR-102). The rules follow.
4. **The editor shows no foreign content.** It builds its DOM from the document, not from HTML, so the link and image rules of ADR-0020 (SR-248 AK5) hold in it by its own rendering, also for pasted content: no address becomes a live link in the text, and an image is shown from `element.readImage` or as its text.

### Blocks

Core reads a text with its existing parser and formula syntax into blocks, each with its range in the source. The source of a block or item starts at the beginning of its line, so its indentation belongs to it and not to the text between two blocks. The text before the first and after the last block is kept.

- **Formatted blocks:** paragraph; heading (level); quote; list (ordered or not, loose or tight) with its items. Inside them: text with the marks strong, emphasis, strikethrough, code and link (destination); image (destination, alternative text); hard break; soft break, which the editor shows as a space, as the page does.
- **Source blocks:** everything else, shown as source in place. That is tables, code, formulas, diagrams, alerts, HTML, thematic breaks, definitions, footnotes and reference links. A top-level block is source as a whole when anything inside it is.
- **The full syntax tree decides,** not the editor's blocks: a node type, a set field or a nesting that the lists above do not name, such as a link title, a task checkbox, a list that does not start at 1, a link around an image or a link without text, makes its block source. So nothing is lost that the editor has no field for.
- A paragraph with an inline formula or inline HTML is source for now. The model leaves room for an inline source piece, which would keep the text around it formatted.
- A block nested too deeply opens as source; the rest of the text stays formatted.

### What keeps its source

The unit is a block or a list item. Core compares it with the original and copies its source when the content is equal, also after typing and undoing. In a changed quote or item that stays in its place with a marker of the same width, the same rules hold for the blocks inside; otherwise it is written as a whole. The block names its original by an index, which is only a hint: it may be missing, wrong or used twice after a paste or split, and the content decides.

Next to a change:

1. **Separators.** The text between two blocks is kept when both are unchanged and were neighbours in this order. Otherwise it is one blank line. Between two items of a list, or two blocks of a quote or item, that were neighbours in this order it is kept also beside one changed in its place; between other items it is what the list being loose or tight asks for. The separators that are kept decide whether a list is loose; after a join it is loose when one of the two was.
2. **Containers.** Source is copied only in the same container at the same depth, because its lines carry the container's prefix. Elsewhere the block is written new. An item of an ordered list whose number changes gets a new marker; its blocks are copied while the marker keeps its width.
3. **Neighbours that would merge.** When a change brings two formatted lists of one kind together, they become one list, as the reader sees them; items with another marker or indentation than the first list's are written new. Any other two blocks stay separate: the later one changes its marker (a list), becomes a fenced block (indented code), or, where its indentation would put it into the last item of a list before it, loses that indentation on each of its lines, in a list each item its own; nothing else in it changes.
4. **Definitions.** A definition or an unclosed source block that is changed, moved or deleted can change how other blocks read. Their bytes stay, as when a person edits the file, and the blocks core returns show the new reading.

### Writing

- **Writing always gives a text.** It never refuses what somebody typed. The result is read again; a difference from the normal form below is a bug that the tests must find, not a message at "Save".
- **Normal form,** applied before writing and comparing:
  - an empty paragraph is dropped;
  - a hard break at the edge of a block is dropped, and one in a heading or in the text of a `reqseq:` link is a space;
  - a quote whose first line is the mark of an alert, such as `[!NOTE]`, is an alert, and so source;
  - white space at the edges of a block is dropped, and at the edges of a mark it moves out of the mark;
  - neighbouring pieces with the same marks are joined;
  - a web or mail address in text that GitHub Flavored Markdown links is a link;
  - `$` is escaped where it would start a formula.
- **A source block** is written as typed and compared by its characters, whatever they now read as.
- **Destinations** of links and images, old and new, are written without an escape wherever they read back the same without one, in `<…>` only where needed. The serializer would write `&repository=` as `\&repository=`; core's reference scanner reads destinations as written, so the version before it would be invalid and the next save would set the current one, which confirms an outdated reference silently (SR-021, SR-066). A `reqseq:` link is always written as `[text](destination)` on one line, never as `<…>`, because the scanner finds no other form; it must find the same references in the text written as in the blocks. The scanner is `model/markdown-links.ts` with `reference-query.ts` and `uuid.ts`, which import nothing.
- **New text** uses `-` for lists (in an existing list its marker), `*` for emphasis, `**` for strong, and the line ending of the original.

### Positions and the original

- Core maps an offset in the source (UTF-16) to a block and a character in it, and back, for the mentions of SR-272. Writing returns the text and its blocks read again, with their ranges and the block each came from, so positions in the new text map too.
- When the source was edited in "Show Markdown", it is the new original; otherwise the original stays.

### Tests

- **In core, without an editor:** every Markdown text of `spec/`, and a fixed set of blocks in pairs and triples with one block changed, moved, joined, split or deleted. A block that opens as source or is written as a whole without a reason named here fails the test (#3052).
- **The component** runs the same cases in Chromium, Firefox and WebKit (#3042).

## Consequences

- An edit changes the lines of the blocks it touches. Inside such a block, characters may be escaped or marked differently (`_a_` becomes `*a*`) where they were not; a trial that wrote all of `spec/` anew did so in 20 of 2,247 blocks, with the same meaning.
- A list or quote that holds code or a table is source as a whole.
- The new block `markdown-edit` stands directly above `model`. `math-syntax.ts` moves from `html-export` to `model`, where `query` can use it too (#3040). The block table and its test change with the module.
- The editor packages come with the component: pinned exactly, at least two weeks old, recorded in ADR-0015. `prosemirror-view` releases often and has one npm publisher, so an upgrade needs the browser tests green.
- The page loads the editor only on "Edit".
- A real IME and a real screen reader need a check by a person, also in the engines of the desktop shell (ADR-0021). If ProseMirror fails there, the page's mapping is replaced and core's module stays.
- `element.update` compares stored references per property. A reference moved from one property to another counts as new and gets the current version, also on the page that is written in place; whether it should keep its version is open (#3053).

## Rejected

- **CodeMirror with live preview:** the strongest alternative. It never rewrites the document, needs no writer, and positions in the source need no mapping. But the source shows on the line with the cursor, and D-083 names the editor-like UI as what made the start hard for people who do not program.
- **The browser's own editing:** the document model, undo for changes made by code and the differences between browsers would be ours to build.
- **Lexical:** nearly twice the size of ProseMirror, and still 0.x with a release about every month.
- **Tiptap and Milkdown:** layers over ProseMirror that core's own reading and writing leaves without use.
- **EditContext:** only Chromium has it.
- **`prosemirror-markdown`:** it brings `markdown-it`, a second parser (ADR-0020), and keeps no source.
- **Copying unchanged runs inside a changed paragraph:** escapes depend on their neighbours, so it is the riskiest part for a small gain.
- **Refusing to save when the text reads back differently:** ordinary typing, such as an empty paragraph or a web address, would be refused.
