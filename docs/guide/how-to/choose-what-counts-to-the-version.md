---
title: Decide which changes make a new version
description: Mark the properties whose change gives an element a new version, so that its evidence and the relations to it become outdated.
---

Set `content: true` on every property whose change must give the element a new version, so that its evidence and the relations pointing to it become outdated. The version is computed from the text, the embedded images and the properties marked this way only. A property without `content: true`, such as the definition of a glossary term or an internal note in a type of your own, changes no version when its value changes, and two elements with the same text and the same marked values have the same version. The element text always counts. A marked property counts only on the types that list it in `properties`: a value under another type changes no version. In the standard model, acceptance criteria, requirement type, validity and the validation criteria of a need count; the others do not, for example title, status, package, rationale, explanation, priority, emergent, verification method, topic, statement and the origin properties of an import (source, source identifier, import date, delivery, import version). The statement is the supplier's statement on an imported requirement (exported with `reqif export --statements`), not the requirement itself: write the requirement into the text. `workspace check` warns about a requirement with a statement but no text (`element.statement-without-text`).

The status version is no property and never counts. When you set a status that the metamodel marks neither as the initial status nor as invalid, such as `approved`, ReqSeq writes the element's current version into its file as its status version (`status-version`); `element get` shows it as `statusVersion`. Setting the same status again writes the current version when it differs; any other status and superseding remove it. A later change of the version gives a hint ([Review changes since the status was set](/how-to/review-changes-since-the-status-was-set/)).

For a type of your own, set it in your metamodel file next to the standard model ([Extend the metamodel](/how-to/extend-the-metamodel/)):

```yaml
reqseq-metamodel: 1
types:
  - key: glossary-term
    name: Glossary Term
    prefix: G
    properties: [title, definition]
    required: [title, definition]
properties:
  - key: definition
    name: Definition
    kind: text
    content: true
```

The criterion key of an acceptance criterion does not count, so giving the criteria keys, or changing them, keeps the version (SR-091 AK6, D-027). Its text counts, and so does its own validity: a change of `only-in` or `not-in` gives another version, while the order of its variants, a variant named twice and their stored titles and versions do not count (SR-091 AK7, SR-261).

`reqseq metamodel get` shows `content: true` or `content: false` for every property.

All repositories of a workspace are read with the workspace's metamodel; a repository that is also a workspace of its own must use the same metamodel, or its elements get other versions. `workspace check` warns when they differ (`workspace.metamodel-mismatch`).

## Web UI

Not possible in the web UI: the metamodel is a file you edit in a text editor. **Settings** shows the metamodel of the workspace, read only.

## CLI

The commands start from a new workspace; in yours, use your own short IDs.

```sh
reqseq workspace init . "Weather station"
```

With the file above as `metamodel/glossary.yaml`:

```yaml title="metamodel/glossary.yaml"
reqseq-metamodel: 1
types:
  - key: glossary-term
    name: Glossary Term
    prefix: G
    properties: [title, definition]
    required: [title, definition]
properties:
  - key: definition
    name: Definition
    kind: text
    content: true
```

```sh
reqseq workspace check
```

```text title="Output"
Checked 0 elements and found no problem.
ok: true
checkedElements: 0
No problems.
```

`reqseq metamodel get` then lists `definition` with `content: true`.

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/metamodel.get

{}
```

## MCP

```json
{ "name": "metamodel_get", "arguments": {} }
```

The reference has every option of [metamodel.get](/reference/commands/metamodel-get/), and the [metamodel format](/reference/formats/metamodel/) every field.
