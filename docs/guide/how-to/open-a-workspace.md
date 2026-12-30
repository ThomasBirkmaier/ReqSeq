---
title: Open or create a workspace
description: Open a workspace in the web UI, from the command line, the API and MCP, switch to one you opened before, or create a new one.
---

A workspace is a folder with a `reqseq-workspace.yaml`, often the folder `spec/` of a Git repository. The web UI shows one workspace at a time; the command line, the API and the MCP server each work in the workspace they find or are given.

## Web UI

`reqseq ui --workspace <folder>` starts the web UI with that workspace. Without one, it starts on the workspaces page, which **Workspaces** in the rail opens later:

- **Recently opened** lists the workspaces you opened by their names, the open one first, then the most recent; a click opens one. **Remove** takes one off the list, except the open one, and **Remove not found** takes off all whose `reqseq-workspace.yaml` is missing; their folders stay as they are.
- **Open another folder** takes the full path of the folder that holds `reqseq-workspace.yaml`; `~` stands for your home folder.
- **Create a workspace** takes the full path of a new folder, or of one without a workspace yet, and a name. **More options** holds what has a default, such as the repository and folder of the metamodel, whose metamodel it takes if there is one. **Create and open** creates the folder when it is missing, writes the workspace and opens it, then shows what it wrote. **Write .mcp.json for Claude Code** works as `--mcp-json` (below), but only inside the new workspace: in a subfolder of a Git repository the page shows why it wrote none, and the entry.

The chosen workspace replaces the open one in every tab.

The [desktop shell](/concepts/the-desktop-shell/) starts without a workspace, whatever its arguments: open one in its window, where a button next to the path also opens the folder dialog of your system.

## CLI

A command works in the workspace of the current folder: the nearest folder upwards with a `reqseq-workspace.yaml`, so any folder inside `spec/` will do. `--workspace <folder>` names the workspace folder itself, from anywhere. `workspace init` creates one, here in a new folder `spec`:

```sh
reqseq workspace init spec "Weather station"
reqseq workspace status --workspace spec
```

```text title="Output"
Workspace Weather station has 1 repository, 1 available.
name: Weather station
...
No problems.
```

With `--mcp-json`, `workspace init` also writes `.mcp.json`, the entry that starts the MCP server in Claude Code ([Connect an AI agent](/how-to/connect-an-ai-agent/)), for the operating system it runs on and only when nothing is at its path; the output gives the entry for the other operating systems and says when no folder of the PATH holds `reqseq`. Where it writes no file, a warning says why.

Without a workspace, a command that needs one exits with code 2 and [workspace.not-found](/reference/problem-codes/#error-workspace-not-found); one level above a workspace, the message names it. Otherwise, and after `workspace init`, the lines under `next:` name the next calls; API and MCP return them as `next`.

`workspace recent` lists the recent workspaces with their names, and `workspace mark-opened` puts the workspace it runs on first. `workspace forget` takes workspaces off the list: `--roots` with the path `workspace recent` shows, `--missing` all whose `reqseq-workspace.yaml` is missing:

```sh
reqseq workspace recent
reqseq workspace forget --missing
```

## API

The API serves one workspace: the one `reqseq serve api` finds from the current folder, or the one of `--workspace`, such as `reqseq serve api --workspace spec`. For another workspace, start the API there; no command switches it.

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/workspace.recent

{}
```

`workspace.init` creates a workspace. Its path is absolute or relative to the folder the server serves; in a folder without a workspace, `reqseq serve api` starts and serves that folder:

```http
POST /v1/commands/workspace.init

{ "path": "spec", "name": "Weather station" }
```

## MCP

An MCP client starts `reqseq mcp` with `--workspace` and the absolute path of the workspace in its configuration, as [Connect an AI agent](/how-to/connect-an-ai-agent/) shows. Instead, `--search`, `--search-from-env <name>` or `--recent` let it find the workspace itself (SR-266; `reqseq mcp --help` says how). With `--recent`, `workspace_switch` takes another entry without a restart (SR-271).

```json
{ "name": "workspace_recent", "arguments": {} }
```

```json
{ "name": "workspace_init", "arguments": { "path": "/path/to/weather/spec", "name": "Weather station" } }
```

The path works as in the API.

The reference has the details of [workspace.init](/reference/commands/workspace-init/), [workspace.status](/reference/commands/workspace-status/), [workspace.recent](/reference/commands/workspace-recent/), [workspace.markOpened](/reference/commands/workspace-mark-opened/) and [workspace.forget](/reference/commands/workspace-forget/).
