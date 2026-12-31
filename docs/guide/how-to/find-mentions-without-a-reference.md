---
title: Find mentions without a reference
description: Find the places where a text names an element without a reference to it, and link them.
---

A text often names a term or a requirement without a reference to it. `element.mentions` lists these places for one element, or for texts you give it, and writes nothing. It finds an element by (SR-272):

- its **identifier**, when it ends in digits and is more than digits, such as `REQ-12`, or its **short ID**, both exactly as written;
- its **title** or a **synonym**, when its type has the property with the meaning `synonyms` (below). In the text, each word may have one or two more lower-case letters at its end: `Anemometers` names `Anemometer`. The case must be the same; only the first letter may also be upper case and, with several words, lower case. A synonym helps where the ending of a word changes.

It leaves out what stands in a link, an image, an address, a `reqseq:` reference, code, a formula or raw HTML, elements with an invalid status, and elements the text already refers to. Where several names overlap, the longest one counts.

## Add a type with synonyms

Titles and synonyms count only for a type that has the property with the meaning `synonyms`. The standard model has no such property, so there only identifiers and short IDs are found. Add a file with such a type next to it:

```sh
reqseq workspace init . "Weather station"
```

```yaml title="metamodel/terms.yaml"
reqseq-metamodel: 1
types:
  - key: term
    name: Term
    prefix: T
    properties: [title, synonyms]
    required: [title]
properties:
  - key: synonyms
    name: Synonyms
    kind: text
    many: true
    meaning: synonyms
```

A type that inherits the property counts as well. A search for a synonym then also finds the other names of the term (SR-220).

## Web UI

On the page of an element, click **Edit**. The first place that names an element is underlined with dots, and the bar below names the places without a link. Click one to see what it names and to link it, or use **Link all**. A place that names several elements lets you choose. Nothing is written before **Save**. [Write the text of an element](/how-to/write-the-text-of-an-element/) has the rest.

## CLI

The commands start in the workspace above; in yours, use your own short IDs.

```sh
reqseq element create term "Anemometer" --input '{"properties":{"synonyms":["wind gauge"]}}'
```

```text title="Output"
Created Term T-4b81d0; 1 file written.
T-4b81d0  draft  Anemometer
...
```

```sh
reqseq element create system-requirement "Show the wind speed" --text "The station must show the wind speed of its wind gauges."
```

```text title="Output"
Created System Requirement SR-c67baa; 1 file written; 3 problems.
...
```

```sh
reqseq element mentions --ref SR-c67baa
```

```text title="Output"
Found 1 mention without a reference.
mentions:
  text at 44–55: wind gauges
    T-4b81d0  Anemometer  [synonym]
```

The numbers are the start and the end of the place in the text, counted in UTF-16 code units from 0, the end behind the last character. To link the place, make it the label of a reference, in the file of the element or with `element update`. `--texts` checks a text before it is saved:

```sh
reqseq element mentions --ref SR-c67baa --texts "The station must show the wind speed of its [wind gauges](reqseq:T-4b81d0)."
```

```text title="Output"
Found 0 mentions without a reference.
mentions: none
```

The label of a reference stands on one line, so join the words of a place that goes over a line break. With `--ref`, a text given with `--texts` counts as a text of this element, so its own names are left out.

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/element.mentions

{ "ref": "SR-c67baa" }
```

```http
POST /v1/commands/element.mentions

{ "texts": ["Clean the anemometer.", "The wind gauge is new."] }
```

## MCP

An agent connected to `reqseq mcp` calls the same command as a tool, and links the places with `element_update`:

```json
{ "name": "element_mentions", "arguments": { "ref": "SR-c67baa" } }
```

The reference has every option of [element.mentions](/reference/commands/element-mentions/).
