---
title: Connect an AI agent
description: Print the ready-made setup that lets an AI agent's client start the MCP server of ReqSeq for a workspace.
---

An agent works with ReqSeq through its client, which starts the MCP server (`reqseq mcp`) for a workspace. **Connect AI agent** prints what to enter in the client, with the absolute paths of the ReqSeq that runs it and of the workspace. It creates and changes no file and opens no connection.

| Client | Value | Setup |
|---|---|---|
| Claude Code | `claude-code` | a command for the terminal |
| VS Code | `vscode` | a command for the terminal |
| Codex CLI | `codex-cli` | a command for the terminal |
| Claude Desktop | `claude-desktop` | a JSON block and the file on this system it belongs in |
| Cursor | `cursor` | a JSON block and the file on this system it belongs in |
| Other | `other` | a JSON block in the common `mcpServers` form |

Run Claude Code's command in the folder where you start Claude Code. For every client but Claude Desktop, the output also names a terminal command with the same absolute paths, `tool guide --skill --write` for the workspace, which writes the skill files `managing-requirements` and `following-practices`. On Windows each command is for PowerShell. A file there that ReqSeq did not write, or that was changed since, is overwritten only with `--replace`. Add a JSON block under `mcpServers` of the file, keeping the other entries, and restart the client.

The setup holds as long as ReqSeq stays where it is: after a move, print it again. The server is named `reqseq`, so a second workspace in the same client needs another name.

From a downloaded release, the setup starts the launcher `bin/reqseq` on Linux and `ReqSeq.app/Contents/Resources/bin/reqseq` on macOS. On Windows, where a client cannot start `reqseq.cmd` without a shell, it names Node.

From the CLI tarball (`npm install -g`), it starts Node with the command line's `bin.js` on every system.

A path with `&`, `^`, `%`, `<`, `>`, `|` or `!` cannot pass VS Code's command on Windows; choose `other` and add its block by hand.

## Claude Desktop bundle

On macOS and Windows, download `ReqSeq-<version>.mcpb` of your installed version from its release and open it in Claude Desktop; first remove an entry `reqseq` you added to its configuration by hand. The server takes the workspace last opened in the web UI and keeps it until Claude Desktop restarts the server; without one, open or create a workspace first. After an update, install the new version's bundle.

## An entry for .mcp.json

For Claude Code, the output also gives an entry for `.mcp.json`, for a Git repository checked out where `reqseq` is on the PATH, such as a cloud container that installs ReqSeq after the checkout. The file belongs in the Git root of the workspace folder (without Git, the workspace folder), which the output names. The entry starts `reqseq mcp --workspace` with the workspace path relative to that folder, for macOS and Linux and for Windows (`cmd /c reqseq`). The Windows form is left out when that path holds a space or one of `&^%<>|!"(),;=\`.

It assumes Claude Code starts in that folder. Without `reqseq` on the PATH its server does not start; use the command there. It replaces a server named `reqseq` in the file and keeps the others; a second workspace in the same Git repository needs another name.

## Web UI

Open **Settings** in the rail. Under **AI agents**, choose the program and click **Show setup**: the page shows what to do, the configuration file if any, the command or JSON block, and how to go on. **Copy** puts the block on the clipboard. For Claude Code it also shows the `.mcp.json` entries.

The card also says whether an agent is connected through the MCP server now, and since when.

Without an open workspace, open or create one first ([Open or create a workspace](/how-to/open-a-workspace/)). **Create a workspace** writes the skill files too, unless you clear **Write the skill files for AI agents**.

## CLI

Without `--client`, the command lists the clients:

```sh
reqseq workspace init . "Weather station"
reqseq workspace connect-agent
```

With a client, it prints the setup with the paths of this machine:

```sh
reqseq workspace connect-agent --client claude-code
```

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/workspace.connectAgent

{ "client": "cursor" }
```

## MCP

An agent that is connected already can print the setup for another client:

```json
{ "name": "workspace_connectAgent", "arguments": { "client": "codex-cli" } }
```
