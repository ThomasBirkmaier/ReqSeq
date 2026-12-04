---
title: Manage a product variant
description: Set up a variant on the shared core, replace or exclude core requirements for it, and see its view, its difference to the core and the core changes it has to follow.
---

A variant is an element of the type Variant, beside the core. A requirement without the property Validity belongs to the core and applies in every variant; one with Validity applies only in the variants it names. A variant changes the core in two ways:

- Replace: a requirement with the variant in its Validity and the relation Replaces to a core requirement takes that requirement's place in the variant. The relation stores the core requirement's version.
- Exclude: `variant.exclude` writes the core requirement into the variant's file, under Excludes; the core requirement's file stays as it is. Only core requirements can be excluded.

When a requirement applies in every variant and only single acceptance criteria differ, the criteria carry their own validity instead of a copy of the requirement (D-020): `only-in` with a list of variants (the criterion holds in their views, not in the core) or `not-in` (it holds in the core and in every other variant), never both. `element update` sets it per criterion, by number without its text, for example `--set-items 'acceptance-criteria={"2": {"only-in": ["VAR-f23826"]}}' --expected-file-sha256 <fileSha256>` with the `fileSha256` that `element get` gives (SR-166), and `null` removes it; it stays when the text changes (SR-261). In a view only the criteria that hold there count; the status names the others as not applying.

`workspace check` reports a criterion validity in another form, or one a write would refuse, as an error; until it is fixed the criterion holds wherever the requirement holds. It warns about a criterion that holds in none of the views its requirement is in, and names, as an info, the views where none of the requirement's criteria holds (SR-261). Each variant a criterion names counts like an entry of the validity: `trace affected` of the variant lists the requirement, an outdated entry is a hint that `hint confirm` settles, and a superseded variant gives `variant.superseded-in-validity`; the entry is no relation of the requirement anywhere else (SR-261).

The view of a variant holds the core requirements it neither excludes nor replaces, plus its own; needs, packages and other types without Validity are in every view. When a replaced core requirement changes, the replacing requirement gets the hint `variant.core-changed`. When a core requirement the variant takes over changes after the variant's newest baseline, or comes into its view, the variant gets `variant.core-changed-since-baseline` or `variant.core-new-since-baseline`; only a new baseline of the variant settles those.

## Web UI

1. Create the variant and its own requirement with **New element**, types Variant and System requirement. In the requirement's form, choose the variant under **Validity**, and the core requirement under **Replaces** for a replacement.
2. The variant's page under **Variants** in the rail lists what it adds, replaces and leaves out of the core. **Exclude a core requirement** takes the ID of a core requirement it does not need and writes the exclusion into the file of the variant.
3. **View** at the top of the rail shows the core or a variant in every list and count.
4. **Check before a baseline** in the view of the variant creates a baseline of the variant; commit the files first.

## CLI

In your workspace, use your own short IDs.

```sh
reqseq workspace init . "Weather station"
reqseq element create system-requirement "Show the wind speed"
reqseq element create system-requirement "Show the temperature"
```

```text title="Output"
Created System Requirement SR-a3e1d0; 1 file written; 3 problems.
SR-a3e1d0  draft  Show the temperature  [verification: core open]
...
```

```sh
reqseq element create variant "Mountain station"
reqseq element create variant "Coastal station"
```

```text title="Output"
Created Variant VAR-f23826; 1 file written.
VAR-f23826  draft  Coastal station
...
```

```sh
reqseq element list --where-type system-requirement --where-type variant --sort title
```

```text title="Output"
Listed 4 elements.
elements:
  VAR-f23826  draft  Coastal station
  VAR-5c7b92  draft  Mountain station
  SR-a3e1d0  draft  Show the temperature
  SR-c67baa  draft  Show the wind speed
total: 4
```

The coastal station shows the wind in Beaufort instead, and the mountain station has no thermometer:

```sh
reqseq element create system-requirement "Show the wind speed in Beaufort" --set 'validity=["VAR-f23826"]' --relations replaces=SR-c67baa
reqseq variant exclude VAR-5c7b92 --refs SR-a3e1d0
```

```text title="Output"
Variant VAR-5c7b92 excludes SR-a3e1d0; 1 file written.
files:
  variant/VAR-cf5b215c7b92.md
No problems.
```

`--view` (a variant, or `core`) restricts a list, search, chain, coverage or export to that view:

```sh
reqseq element list --view VAR-f23826 --where-type system-requirement --sort title
```

```text title="Output"
Listed 2 elements.
elements:
  SR-a3e1d0  draft  Show the temperature
  SR-6d2406  draft  Show the wind speed in Beaufort
total: 2
```

```sh
reqseq variant diff VAR-f23826
```

```text title="Output"
Variant VAR-f23826 adds 0 requirements, replaces 1 and excludes 0.
added: none
replaced:
  - core: SR-c67baa  Show the wind speed
    replacement: SR-6d2406  Show the wind speed in Beaufort
excluded: none
```

`element get` of a core requirement names the replacing and excluding variants under `replacedBy` and `excludedBy`. A change to the content of the core requirement, not only its title, gives the hint:

```sh
reqseq element update SR-c67baa --set requirement-type=functional
reqseq hint list --variant VAR-f23826 --kind variant.core-changed
```

```text title="Output"
Found 1 open hint.
kinds:
  - code: variant.core-changed
    count: 1
hints:
  SR-6d2406  Show the wind speed in Beaufort → SR-c67baa  Show the wind speed  variant.core-changed  Core requirement System Requirement SR-c67baa, which System Requirement SR-6d2406 replaces, has changed since ...
total: 1
```

After adapting the replacement, confirm the hint, with the number you reviewed:

```sh
reqseq hint confirm --ref SR-6d2406 --kind variant.core-changed --expected 1
reqseq variant exclude VAR-5c7b92 --refs SR-a3e1d0 --undo
```

The second takes the exclusion back. After a commit, `reqseq baseline create "Coastal 1" --view VAR-f23826` writes a baseline of the variant. Later, `reqseq hint list --ref VAR-f23826` lists each core requirement that changed since then, with both versions, or is new in the view.

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/element.create

{ "type": "system-requirement", "title": "Show the wind speed in Beaufort", "properties": { "validity": ["VAR-f23826"] }, "relations": { "replaces": "SR-c67baa" } }
```

```http
POST /v1/commands/variant.exclude

{ "variant": "VAR-5c7b92", "refs": ["SR-a3e1d0"] }
```

```http
POST /v1/commands/element.list

{ "selection": { "view": "VAR-f23826" } }
```

```http
POST /v1/commands/variant.diff

{ "variant": "VAR-f23826" }
```

```http
POST /v1/commands/hint.list

{ "variant": "VAR-f23826" }
```

```http
POST /v1/commands/hint.confirm

{ "ref": "SR-6d2406", "kind": ["variant.core-changed"], "expected": 1 }
```

After a commit of the files:

```http
POST /v1/commands/baseline.create

{ "name": "Coastal 1", "selection": { "view": "VAR-f23826" } }
```

`"undo": true` in `variant.exclude` takes an exclusion back.

## MCP

An agent connected to `reqseq mcp` calls the same commands as tools:

```json
{ "name": "element_create", "arguments": { "type": "system-requirement", "title": "Show the wind speed in Beaufort", "properties": { "validity": ["VAR-f23826"] }, "relations": { "replaces": "SR-c67baa" } } }
```

```json
{ "name": "variant_exclude", "arguments": { "variant": "VAR-5c7b92", "refs": ["SR-a3e1d0"] } }
```

```json
{ "name": "element_list", "arguments": { "selection": { "view": "VAR-f23826" } } }
```

```json
{ "name": "variant_diff", "arguments": { "variant": "VAR-f23826" } }
```

```json
{ "name": "hint_list", "arguments": { "variant": "VAR-f23826" } }
```

```json
{ "name": "hint_confirm", "arguments": { "ref": "SR-6d2406", "kind": ["variant.core-changed"], "expected": 1 } }
```

The agent commits the files with Git first:

```json
{ "name": "baseline_create", "arguments": { "name": "Coastal 1", "selection": { "view": "VAR-f23826" } } }
```

The reference has every option of [variant.exclude](/reference/commands/variant-exclude/), [variant.diff](/reference/commands/variant-diff/), [hint.list](/reference/commands/hint-list/), [hint.confirm](/reference/commands/hint-confirm/) and [baseline.create](/reference/commands/baseline-create/).
