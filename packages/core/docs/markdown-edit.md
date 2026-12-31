# Markdown of the editor (`src/markdown-edit/`)

Part of the [`@reqseq/core` README](../README.md).

The Markdown that the editor of the web UI shows formatted and gives back (ADR-0022, which has the rules). Public as the subpath `@reqseq/core/markdown-edit`. It is no command: the text is saved with `element.update`. The Markdown editor of the web UI uses it (`packages/web/README.md`, Markdown editor). It imports only `model/link-destination.ts`, `model/math-syntax.ts` and `model/reference-query.ts` of core and loads no `node:*` module (`browser.test.ts`).

- `readForEdit(source)` (`read.ts`) gives an `EditText`: the source, its blocks (`blocks.ts`) and its runs. A block is a paragraph, heading, quote or list, or `source` with its Markdown. Each block and item has a number (`from`), which a page gives back with it.
- `writeFromEdit(source, blocks)` (`write.ts`) gives the new text, read again, and for each of its blocks which of the given ones it comes from (`origins`). `source` is the text the numbers belong to.
- `placeAt(edit, offset)` and `offsetAt(edit, place)` (`places.ts`) map a UTF-16 offset to a block and a character in it and back. The runs hold which characters stand where; `align.ts` finds them through escapes, character references, line endings and the prefixes of quotes and lists.

How it works:

- **Reading** (`parse.ts`, `read.ts`): the parser and the formula syntax of the renderer, without the pass of GitHub Flavored Markdown that links addresses after parsing, because its nodes have no position; `pieces.ts` runs that pass on each text. `FIELDS` lists the fields the blocks can hold; any other makes the top-level block source.
- **Normal form** (`pieces.ts`, `normal.ts`): what Markdown can say of a block. `keyOf` is the text two blocks are compared by. Whether a list is loose does not count in a block that holds an empty item or quote, because the blank lines after that decide it when the text is read. `spread` of a list in the syntax tree is not used, since in a quote a blank line after the list sets it too (`read.ts`).
- **Copying** (`write.ts`): a `Unit` is a block or item of the original with its range and the unit it lies in. A changed quote, list or item is put together from its copied and its new parts. The text of a changed top-level block is read again; when it does not say the same, less of it is copied, at last nothing.
- **New text** (`serialize.ts`): each block is written on its own, plainly first; `WAYS` holds the ways with more escapes and with `_` for emphasis, for texts that the plain way changes; the last ones escape every mark at the start of a line. Links and images come from `linkHandlers` (`model/link-destination.ts`), whose destinations have no escape they can do without, so `&repository=` stays as core's scanner reads it.
- **Neighbours** (`apart.ts`): on the top level, a block that would become part of the one before it changes its marker, its indentation or, for indented code, to a fence. Inside a quote or item, `write.ts` takes the indentation off. In a list each item loses its own.

Tests: `round-trip.test.ts` takes a fixed set of blocks (`MARKDOWN_BLOCKS` of the test kit), each changed between two others and every two of them brought together and moved; `spec.test.ts` has all texts of `spec/`; `references.test.ts` saves a changed paragraph with an outdated reference through `element.update`.
