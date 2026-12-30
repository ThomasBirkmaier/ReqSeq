---
title: Trace a requirement
description: Derive system requirements from a need, follow the trace chain, find the parents of a requirement and see all relations in a matrix.
---

A system requirement traces to the need it meets through a relation stored in its own file. This page relates two requirements to a need, follows the chain down, looks up the parents of one requirement and shows the relations of the whole workspace as a matrix. The relation keeps the version of the need; when the need changes later, ReqSeq marks the relation as outdated, so you know to review the requirement.

## Web UI

1. Create the need with **New element**, then each requirement with **New element**: under **Derives from**, type a word of the need's title and pick it.
2. An element's page lists the elements it relates to, in both directions. Its **Trace graph** tab shows the whole chain of derivations: what the element comes from on the left, what is derived from it on the right. Blocks that touch are linked, and a dashed strip repeats an element for a further direct link. Each requirement shows how many of its acceptance criteria are verified, or the children it waits for; a need the share of its requirements that are verified. A click on a block marks everything its element comes from and leads to, and lists its other relations below. **Copy as Mermaid** copies the chain as a Mermaid flowchart (SR-151).
3. Its **Impact** tab lists the elements a change of it can affect, nearest first.
4. **Trace matrix** in the rail shows the elements of one type, one column per relation kind and direction.

![The trace matrix of the system requirements: each with the need it derives from.](../images/ui-trace-matrix.png)

![The trace graph of a need with 60 % of its requirements verified: beside it each requirement with its verified criteria.](../images/ui-verification-graph.png)

## CLI

The commands start from a new workspace; in yours, use your own short IDs.

```sh
reqseq workspace init . "Weather station"
reqseq element create need "See the wind speed" --text "As a sailor, I want to see the wind speed before I leave the harbour."
```

```text title="Output"
Created Need N-7fe707; 1 file written.
N-7fe707  draft  See the wind speed  [validation: open]
...
```

```sh
reqseq element create system-requirement "Show the wind speed" --text "The station must show the wind speed in knots."
```

```text title="Output"
Created System Requirement SR-c67baa; 1 file written; 3 problems.
SR-c67baa  draft  Show the wind speed  [verification: core open]
...
```

```sh
reqseq element create system-requirement "Warn of gusts" --text "The station must warn when a gust exceeds 25 knots."
```

```text title="Output"
Created System Requirement SR-5e1d0a; 1 file written; 3 problems.
SR-5e1d0a  draft  Warn of gusts  [verification: core open]
...
```

```sh
reqseq relation add SR-c67baa derives-from N-7fe707
reqseq relation add SR-5e1d0a derives-from N-7fe707
reqseq trace chain N-7fe707
```

```text title="Output"
The chain of N-7fe707 has 3 elements; 2 gaps.
N-7fe707  draft  See the wind speed
children:
  1  ...  [gap: no evidence]
  1  ...  [gap: no evidence]
total: 3
No problems.
```

Both requirements are children of the need; the number is their depth below it, and the order of elements at the same depth may differ. A gap says what is missing, here an evidence record that shows the requirement is met.

```sh
reqseq trace related parents --refs SR-5e1d0a
```

```text title="Output"
Found 1 parent of SR-5e1d0a.
elements:
  N-7fe707  draft  See the wind speed
total: 1
```

```sh
reqseq trace matrix
```

```text title="Output"
The traceability matrix has 3 rows and 2 columns.
columns:
  1:  Derives from  (derives-from, out)  2
...
rows:
...
  SR-c67baa  draft  Show the wind speed  [verification: core open]
    1: N-7fe707  2: –  tests: –
...
total: 3
```

The columns are numbered; the count says how many rows have a relation in a column. Below each row, its cells name the elements at the other end by column number, `–` for an empty cell and `[outdated]` for a relation to an older version. `--json` gives each cell in full.

Gaps and shares appear only where the metamodel sets a minimum: a relation kind's `limits` with `min`, for example `{ source-type: system-requirement, target-type: need, min: 1 }` under `derives-from`. Such a column reads `2 of 3 · 66.6 %` (rows that meet the minimum, of the rows it applies to, and their share), and a row below it has `[gap]` after its cell. An empty cell without a minimum is no gap. The standard model sets no minimum.

A relation can also be set in the same call that creates or changes the element, by any reference `relation add` takes, one target or a JSON list per kind:

```sh
reqseq element create system-requirement "Warn of storms" --relations derives-from=N-7fe707
reqseq element update SR-c67baa --remove-relations derives-from=N-7fe707
reqseq element update SR-c67baa --add-relations derives-from='["N-7fe707"]'
```

A requirement that derives from nothing is a gap in the chain: its parent is missing. The chain marks it, and `workspace check` lists every such requirement as a warning `trace.no-parent`, so one command finds them all:

```sh
reqseq element create system-requirement "Log the wind" --text "The station must log the wind speed every minute."
```

```text title="Output"
Created System Requirement SR-62fb87; 1 file written; 3 problems.
SR-62fb87  draft  Log the wind  [verification: core open]
...
warning  trace.no-parent  ...
```

```sh
reqseq trace chain SR-62fb87
```

```text title="Output"
The chain of SR-62fb87 has 1 element; 2 gaps.
SR-62fb87  draft  Log the wind  [gap: no parent]  [gap: no evidence]
total: 1
No problems.
```

```sh
reqseq workspace check
```

```text title="Output"
Checked 5 elements and found 9 warnings and 1 info.
ok: true
...
warning  trace.no-parent  SR-62fb87  System Requirement SR-62fb87 has no parent: no relation with the meaning derivation names one  ...
...
```

Which relation kinds lead to a parent is up to the metamodel: every kind with the meaning `derivation`, in the standard model `derives-from` and `refines`. `based-on` has no meaning, so a decision is no parent; [Extend the metamodel](/how-to/extend-the-metamodel/) shows how a project makes it one.

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/relation.add

{ "source": "SR-c67baa", "kind": "derives-from", "target": "N-7fe707" }
```

```http
POST /v1/commands/trace.chain

{ "ref": "N-7fe707" }
```

```http
POST /v1/commands/trace.related

{ "direction": "parents", "refs": ["SR-5e1d0a"] }
```

```http
POST /v1/commands/trace.matrix

{}
```

```http
POST /v1/commands/workspace.check

{}
```

The answer is the output of the command as JSON, the same as `--json` of the CLI.

## MCP

An agent connected to `reqseq mcp` calls the same commands as tools:

```json
{ "name": "relation_add", "arguments": { "source": "SR-c67baa", "kind": "derives-from", "target": "N-7fe707" } }
```

```json
{ "name": "trace_chain", "arguments": { "ref": "N-7fe707" } }
```

```json
{ "name": "trace_related", "arguments": { "direction": "parents", "refs": ["SR-5e1d0a"] } }
```

```json
{ "name": "trace_matrix", "arguments": {} }
```

```json
{ "name": "workspace_check", "arguments": {} }
```

The reference has every option of [relation.add](/reference/commands/relation-add/), [trace.chain](/reference/commands/trace-chain/), [trace.related](/reference/commands/trace-related/), [trace.matrix](/reference/commands/trace-matrix/) and [workspace.check](/reference/commands/workspace-check/).
