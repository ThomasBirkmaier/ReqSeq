---
title: Review changes since the status was set
description: Find the elements whose content changed after their status was set, review them, and set the status again.
---

When you set a status that the metamodel marks neither as the initial status nor as invalid, such as `approved`, ReqSeq writes the element's current version into its file as its status version ([Decide which changes make a new version](/how-to/choose-what-counts-to-the-version/)). Once the element's version differs from it, `workspace check` and `hint list` give the hint `element.changed-since-status` at the element, a warning (SR-175). It names the date of the status version and of the current version, or why one has none, for example because the change is not committed. Only the text and the properties that count to the version matter; a new title, relation or other property gives no hint.

ReqSeq never sets a status itself (D-030), so the hint cannot be confirmed (D-042). It ends when a person sets the status of the element again, the element is superseded, or its content is changed back to its status version. A change of the metamodel that changes which properties count gives the hint too; its text then names the last change of the metamodel.

A status version that is no version, for example one edited by hand, gives the warning `element.status-version-invalid`; setting the status again replaces or removes it.

Elements whose status was set before ReqSeq recorded status versions have none, and get no hint until a person sets their status again. To start, review your approved elements and set their status again.

## Web UI

1. **Changed since its status was set** on the overview lists the elements with this hint, each with its status and the date of its status version. That is the date of the commit that started that version, not the date the status was set.
2. On the element's page, **See what changed** under **To do** shows the old wording against the new one if a baseline holds it, else the date of the change. **Versions** opens to the status version.
3. **Approve again** sets the status the element already has, after a question that names it. ReqSeq records the current version as the status version, and the hint ends.

## CLI

Start from a new workspace; in yours, use your own short IDs.

```sh
reqseq workspace init . "Weather station"
reqseq element create system-requirement "Show the wind speed"
```

```text title="Output"
Created System Requirement SR-c67baa; 1 file written; 3 problems.
...
```

```sh
reqseq element set-status approved --refs SR-c67baa
```

```text title="Output"
Set the status of 1 element to approved; 2 problems.
...
statusVersions:
  recorded:
    - system-requirement/SR-1f2e3dc67baa.md
  removed: []
...
```

A property that counts to the version changes:

```sh
reqseq element update SR-c67baa --set requirement-type=functional
reqseq hint list --kind element.changed-since-status
```

```text title="Output"
Found 1 open hint.
kinds:
  - code: element.changed-since-status
    count: 1
hints:
  SR-c67baa  Show the wind speed  element.changed-since-status  SR-c67baa has changed since its status Approved was set: neither version has a date (Git cannot read the repository)
total: 1
```

This new workspace is no Git repository, so neither version has a date. After the review, set the status again; it records the current version, and the hint ends:

```sh
reqseq element set-status approved --refs SR-c67baa
reqseq hint list --kind element.changed-since-status
```

```text title="Output"
Found 0 open hints.
...
total: 0
```

`hint confirm` refuses the hint with its reason (`hint.not-confirmable`) and confirms the other hints of the same call.

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/hint.list

{ "kind": ["element.changed-since-status"] }
```

```http
POST /v1/commands/element.setStatus

{ "refs": ["SR-c67baa"], "status": "approved" }
```

## MCP

An agent connected to `reqseq mcp` lists the hints with the same tool. Setting the status is a decision of a person, so the agent leaves it to them:

```json
{ "name": "hint_list", "arguments": { "kind": ["element.changed-since-status"] } }
```
