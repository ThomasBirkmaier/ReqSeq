---
title: Take a baseline
description: Freeze the versions of a selection of elements in a baseline, such as the elements of a package, and see what changed since.
---

A baseline is a named state that no longer changes: a file in the baseline folder (`baselines` in the main repository unless the workspace file names another) with its name, date, the commit of each repository involved and the version of each selected element. The selection is a package, a variant, a filter or IDs; here a package: elements you declare to belong together for any reason, such as all requirements of a use case. Without a selection, the baseline holds every element of the workspace, whatever variant it applies to; while a repository of the workspace is not on this machine, it holds the elements of the others, and the output says it is incomplete. When and why is up to you ([what to check first](/how-to/prepare-a-baseline/)).

ReqSeq never commits the file. Commit before the baseline, because ReqSeq refuses one while the files of the selection, their images, the metamodel or the workspace file are uncommitted, and after it. A second baseline with the same name is refused.

## Web UI

1. Create the package with **New element**, type Package.
2. Open each requirement, click **Edit**, choose the package under **Package**, and save.
3. The package's list under **Packages** in the rail shows its elements.
4. Commit the files.
5. Open **Check before a baseline** in the rail, choose the package under **Elements**, type the name and click **Create baseline**. Commit the new file.
6. Later, **Changes since** in the rail, named after the baseline, shows what changed since it; **Compare with baseline** chooses another baseline.

## CLI

In your workspace, use your own short IDs.

```sh
reqseq workspace init . "Weather station"
reqseq element create package "Wind measurement"
```

```text title="Output"
Created Package PKG-65ba20; 1 file written.
PKG-65ba20  draft  Wind measurement
...
```

A requirement names its packages in the property `packages`, a list of every package it belongs to:

```sh
reqseq element create system-requirement "Show the wind speed" --set 'packages=["PKG-65ba20"]'
reqseq element list --package PKG-65ba20
```

```text title="Output"
Listed 1 element.
elements:
  SR-c67baa  draft  Show the wind speed
total: 1
```

`data export` gives the current state of the package:

```sh
reqseq data export --package PKG-65ba20
```

```text title="Output"
Exported 1 element of workspace Weather station.
reqseq-data: 6
...
selection:
  package: PKG-65ba20
...
elements:
  SR-c67baa  draft  Show the wind speed  [verification: core open]
```

A baseline needs committed files, so in your repository, after a commit:

1. `reqseq baseline create "Review 1" --package PKG-65ba20` writes `Review-1.yaml` in the baseline folder; `reqseq baseline create "Review 1"` without `--package` takes the whole workspace. With uncommitted files it refuses with `baseline.uncommitted-changes`. Commit the new file.
2. `reqseq baseline list` lists them with date and element count.
3. `reqseq baseline get "Review 1"` lists each element with its state, its version in the baseline and, when it differs, the current one; `--with-evidence` adds the verification and validation status at the baseline (see the warning above), counting each acceptance criterion in the views its validity in the baseline's version names; `criteriaUnknown` marks a version Git does not have, whose criteria then count in every view the requirement applies in.
4. `reqseq baseline compare "Review 1" SR-c67baa` gives the old and new text, criteria (with their validity, `validityChanged` when it changed) and properties and the relations added and removed (`difference`), the commits (`to` `null` while uncommitted) and a command like `git -C . diff <from> <to> -- system-requirement/SR-…md`. `baseline get` does not mark a relation change as `changed`; `difference` shows it.
5. `reqseq data export --baseline "Review 1"` gives the elements the baseline lists, as they are now.

Two baselines are two files, so `git diff --no-index baselines/Review-1.yaml baselines/Review-2.yaml` shows which elements and versions differ.

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token; `set` writes the whole list, so list every package the element belongs to:

```http
POST /v1/commands/element.update

{ "ref": "SR-c67baa", "set": { "packages": ["PKG-65ba20"] } }
```

```http
POST /v1/commands/baseline.create

{ "name": "Review 1", "selection": { "package": "PKG-65ba20" } }
```

```http
POST /v1/commands/baseline.list

{}
```

```http
POST /v1/commands/baseline.get

{ "baseline": "Review 1", "withEvidence": true }
```

```http
POST /v1/commands/baseline.compare

{ "baseline": "Review 1", "ref": "SR-c67baa" }
```

```http
POST /v1/commands/data.export

{ "selection": { "package": "PKG-65ba20" } }
```

The answer is the JSON of the CLI's `--json`. Commits and the Git command of `baseline.compare` are yours to run.

## MCP

An agent connected to `reqseq mcp` calls the same commands as tools:

```json
{ "name": "element_update", "arguments": { "ref": "SR-c67baa", "set": { "packages": ["PKG-65ba20"] } } }
```

```json
{ "name": "baseline_create", "arguments": { "name": "Review 1", "selection": { "package": "PKG-65ba20" } } }
```

```json
{ "name": "baseline_list", "arguments": {} }
```

```json
{ "name": "baseline_get", "arguments": { "baseline": "Review 1", "withEvidence": true } }
```

```json
{ "name": "baseline_compare", "arguments": { "baseline": "Review 1", "ref": "SR-c67baa" } }
```

```json
{ "name": "data_export", "arguments": { "selection": { "package": "PKG-65ba20" } } }
```

The agent commits with Git and runs the command of `baseline_compare` in its shell.

The reference has every option of [baseline.create](/reference/commands/baseline-create/), [baseline.list](/reference/commands/baseline-list/), [baseline.get](/reference/commands/baseline-get/), [baseline.compare](/reference/commands/baseline-compare/) and [data.export](/reference/commands/data-export/).
