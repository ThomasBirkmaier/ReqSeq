---
title: Write the text of an element
description: Write an element's text in the web UI or a text editor - references to other elements and images - and what each does to the file and the version.
---

The text of an element is Markdown (CommonMark with the GitHub extensions) in its file, below the properties. The web UI shows it formatted, also while you write on the element's page, and as plain Markdown in the form with all fields. ReqSeq writes nothing but plain Markdown, so the file reads the same in any editor and on the Git server. The text counts to the version of the element: a relation to it is marked outdated when the text changes.

## Web UI

1. Open the element and click **Edit**, or double-click a text. Write its texts and acceptance criteria in place. Mark words to format them; **Show Markdown** shows the Markdown.
2. In an acceptance criterion, Enter splits it, and Backspace at its start joins it to the one before; the first part keeps the criterion key. **⋯** moves or removes it.
3. Paste or drop an image file. ReqSeq at once copies it into a folder next to the element file, named like that file without its extension, and writes a relative Markdown link. The image counts to the version too. An image from the network is never loaded.
4. Type `@` or `[[` and a term, a number or words of a title to link another element; Enter takes the one marked in the list. Where the texts first name an element, the words are underlined with dots: Tab links it right after you typed it, a click offers it later. **Link all** links these places, except those that name several elements ([Find mentions without a reference](/how-to/find-mentions-without-a-reference/)).
5. The bar says what **Save** does; **Show changes** marks the changes. **Discard** drops them, not a copied image. If the file changed outside, **Save** asks first.

The reference keeps the version of its target, so it is marked outdated when the target changes. A target in another repository is linked by its short ID, so that no title leaves its repository.

The form with all fields (**Edit**, then **All fields**) has the Markdown: there, `[[` or **Link element** opens the list, **Preview** shows the text formatted, and **Save** writes the form.

![The text of a requirement in the web UI with two square brackets and "wind" typed below it: the list offers the need "See the wind speed" to link.](../images/ui-edit.png)

## CLI

The CLI has no editor: change the file in any text editor, or set the whole text with `--text`. A reference is a Markdown link whose destination is `reqseq:` and a short ID; ReqSeq writes it with the UUID and the version of the target.

```sh
reqseq workspace init . "Weather station"
reqseq element create need "See the wind speed"
```

```text title="Output"
Created Need N-7fe707; 1 file written.
N-7fe707  draft  See the wind speed  [validation: open]
...
```

```sh
reqseq element create system-requirement "Show the wind speed" --text "The station must show the wind speed, as [the need](reqseq:N-7fe707) asks."
```

```text title="Output"
Created System Requirement SR-c67baa; 1 file written; 3 problems.
SR-c67baa  draft  Show the wind speed  [verification: core open]
...
```

```sh
reqseq element get SR-c67baa
```

```text title="Output"
SR-c67baa is of type System Requirement with status draft; 3 problems.
SR-c67baa  draft  Show the wind speed  [verification: core open]
...
  text: |
    The station must show the wind speed, as [the need](reqseq:...) asks.
...
```

`reqseq:N-7fe707` without the Markdown link is no reference, nor is a reference-style link (`[the need][n]` with `[n]: reqseq:N-7fe707`); `workspace check` warns about both (`relation.not-a-link`, `relation.reference-style`).

[Find mentions without a reference](/how-to/find-mentions-without-a-reference/) lists the places where a text names an element by its identifier, short ID, title or synonym and has no reference to it.

For an image, `reqseq element add-attachment SR-c67baa --source-path layout.png` copies the file next to the element and prints the Markdown to put into the text.

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token, the text is set as a whole. A change of the text needs the `fileSha256` of the element as you read it, so it cannot overwrite a change saved in the meantime; `element.get` gives it:

```http
POST /v1/commands/element.get

{ "ref": "SR-c67baa" }
```

```http
POST /v1/commands/element.update

{ "ref": "SR-c67baa", "text": "The station must show the wind speed, as [the need](reqseq:N-7fe707) asks.", "expectedFileSha256": "<fileSha256 of the answer>" }
```

An image goes in with `element.addAttachment`, from a file or as base64 `content` with a `name`.

## MCP

An agent connected to `reqseq mcp` calls the same commands as tools:

```json
{ "name": "element_get", "arguments": { "ref": "SR-c67baa" } }
```

The new text goes in with the `fileSha256` of that answer:

```json
{ "name": "element_update", "arguments": { "ref": "SR-c67baa", "text": "The station must show the wind speed.", "expectedFileSha256": "<fileSha256 of the answer>" } }
```

```json
{ "name": "element_addAttachment", "arguments": { "ref": "SR-c67baa", "sourcePath": "layout.png" } }
```

The reference has every option of [element.update](/reference/commands/element-update/) and [element.addAttachment](/reference/commands/element-add-attachment/).
