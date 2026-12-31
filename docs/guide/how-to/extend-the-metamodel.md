---
title: Extend the metamodel
description: Add an element type, a relation kind and a readable identifier of your own next to the standard model.
---

The metamodel says which element types, properties, relation kinds and statuses a workspace has. `workspace init` writes the standard model to `metamodel/standard-model.yaml`. If a `*.yaml` file lies directly in that folder already, not hidden, it keeps that metamodel instead: the output counts its files and lists its problems under `existingMetamodel`, without changing the exit code. ReqSeq reads every `*.yaml` file directly in that folder, in name order, and merges them; subfolders and hidden files are not read, and a `*.yml` file only gives a warning. So you extend the model with a file of your own next to it, and keep the standard model as it is. `reqseq metamodel get` lists the files it read. The fields are on the [metamodel format](/reference/formats/metamodel/) page. [Decide which changes make a new version](/how-to/choose-what-counts-to-the-version/), [Set how many relations and list entries an element must or may have](/how-to/limit-relations-and-list-entries/) and [Add a type with synonyms](/how-to/find-mentions-without-a-reference/#add-a-type-with-synonyms) cover more.

The `reqseq metamodel` commands change only the files holding the definitions they change; a new one goes into the first file by name with its list (`standard-model.yaml` with the standard model alone).

This page adds the type `component`, a property `component-id` with the meaning `identifier`, so a component can be named by a readable ID such as `C-ANEMO`, and the relation kind `allocated-to` from a system requirement to a component. A key must be new: a key used twice, also by a property and a relation kind, makes the workspace read-only until it is fixed. Your own file cannot give a type of the standard model a new property: add the key to that type's `properties` in `standard-model.yaml`.

## Web UI

Not possible in the web UI: the metamodel is a file you edit in a text editor. The web UI reads the change when you save it: **Settings** shows it, and **Problems** lists what does not fit the new model. Then create a component with **New element** and relate it on the same page.

## CLI

The commands start from a new workspace; in yours, use your own short IDs.

```sh
reqseq workspace init . "Weather station"
```

Write the file `metamodel/components.yaml`:

```yaml title="metamodel/components.yaml"
reqseq-metamodel: 1
types:
  - key: component
    name: Component
    description: "A part of the system that requirements are allocated to."
    prefix: C
    properties: [title, component-id]
    required: [title]
properties:
  - key: component-id
    name: Component ID
    kind: text
    meaning: identifier
relations:
  - key: allocated-to
    name: Allocated to
    inverse-name: Allocates
    source-types: [system-requirement]
    target-types: [component]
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

```sh
reqseq element create component "Anemometer" --input '{"properties":{"component-id":"C-ANEMO"}}'
reqseq element create system-requirement "Show the wind speed" --text "The station must show the wind speed in knots."
```

```text title="Output"
Created System Requirement SR-c67baa; 1 file written; 3 problems.
SR-c67baa  draft  Show the wind speed  [verification: core open]
...
```

The identifier names the component in every command that takes an element:

```sh
reqseq relation add SR-c67baa allocated-to C-ANEMO
reqseq element get SR-c67baa
```

```text title="Output"
...
  relations:
    - -> allocated-to  C-f9ecfb (C-ANEMO)  Anemometer
...
```

### Numbered identifiers

If your identifiers are numbered, such as `C-1`, `--next-identifier` gives a new element the identifier after the highest of its type with the same identifier prefix, the part before the digits at its end. `C-ANEMO` ends in no digit and does not count, so the first one names its prefix with `--identifier-prefix` and starts at 1:

```sh
reqseq element create component "Wind vane" --next-identifier --identifier-prefix C-
reqseq element create component "Rain gauge" --next-identifier
```

```text title="Output"
Created Component C-2; 1 file written.
C-b93b4a (C-2)  draft  Rain gauge
...
```

`--dry-run` shows the identifier a create would give now, with every check, and writes nothing:

```sh
reqseq element create component "Sun sensor" --next-identifier --dry-run
```

```text title="Output"
Dry run: would create Component C-3; 1 file to write; no file written.
...
```

ReqSeq sees only the elements on this machine: an identifier in a branch or another copy can come out twice, and `workspace check` warns.

### Decisions as parents

The trace chain follows every relation kind with the meaning `derivation`. In the standard model `based-on` has none, so a requirement based on a decision has no parent: the chain marks it `[gap: no parent]` and `workspace check` reports it (`trace.no-parent`). If your project wants decisions as parents, give a relation kind the meaning `derivation`: either `based-on` itself, with `meaning: derivation` added to its entry in `standard-model.yaml`, or a kind of your own in your file:

```yaml title="metamodel/origins.yaml"
reqseq-metamodel: 1
relations:
  - key: decided-by
    name: Decided by
    inverse-name: Decides
    source-types: [system-requirement]
    target-types: [decision]
    meaning: derivation
```

A requirement with `decided-by` then has the decision as its parent in `trace chain`, and `workspace check` no longer reports it.

## API

Write the file as above. With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/metamodel.get

{}
```

```http
POST /v1/commands/element.create

{ "type": "component", "title": "Anemometer", "properties": { "component-id": "C-ANEMO" } }
```

```http
POST /v1/commands/relation.add

{ "source": "SR-c67baa", "kind": "allocated-to", "target": "C-ANEMO" }
```

## MCP

Write the file as above. An agent connected to `reqseq mcp` then calls the same commands as tools:

```json
{ "name": "metamodel_get", "arguments": {} }
```

```json
{ "name": "element_create", "arguments": { "type": "component", "title": "Anemometer", "properties": { "component-id": "C-ANEMO" } } }
```

```json
{ "name": "relation_add", "arguments": { "source": "SR-c67baa", "kind": "allocated-to", "target": "C-ANEMO" } }
```

The reference has every option of [metamodel.get](/reference/commands/metamodel-get/), [element.create](/reference/commands/element-create/) and [relation.add](/reference/commands/relation-add/).
