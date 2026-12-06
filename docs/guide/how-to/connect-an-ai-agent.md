---
title: Connect an AI agent
description: Print the ready-made setup that lets an AI agent's client start the MCP server of ReqSeq for a workspace.
---

An agent's client starts the MCP server (`reqseq mcp`) for a workspace. **Connect AI agent** prints what to enter in the client, with the absolute paths of this ReqSeq and of the workspace. It creates and changes no file and opens no connection.

| Client | Value | Setup |
|---|---|---|
| Claude Code | `claude-code` | a terminal command |
| VS Code | `vscode` | a terminal command |
| Codex CLI | `codex-cli` | a terminal command |
| Claude Desktop | `claude-desktop` | a JSON block and its file |
| Cursor | `cursor` | a JSON block and its file |
| Other | `other` | a JSON block in the common `mcpServers` form |

Run Claude Code's command where you start it. For every client but Claude Desktop, the output also names `tool guide --skill --write` with the same absolute paths: it writes the skill files `managing-requirements` and `following-practices`, and overwrites one that ReqSeq did not write, or that changed since, only with `--replace`. On Windows each command is for PowerShell. Add a JSON block under `mcpServers` of the file, keeping the other entries, and restart the client.

The setup holds until ReqSeq moves; then print it again. The server is named `reqseq`, so a second workspace in the same client needs another name.

From a release, the setup starts the launcher `bin/reqseq` on Linux and `ReqSeq.app/Contents/Resources/bin/reqseq` on macOS. On Windows, where a client cannot start `reqseq.cmd` without a shell, and from the CLI tarball on every system, it starts Node with the command line's `bin.js`.

A path with `&`, `^`, `%`, `<`, `>`, `|` or `!` cannot pass VS Code's command on Windows; choose `other` and add its block by hand.

## Claude Desktop bundle

On Windows, and on a Mac with Apple silicon only, download `ReqSeq-<version>-win-x64.mcpb` or `ReqSeq-<version>-mac-arm64.mcpb` of your installed version and open it in Claude Desktop; no Node.js needed. First remove an entry `reqseq` added to its configuration by hand. The server takes the workspace last recorded as opened, usually by the web UI, and keeps it until Claude Desktop restarts the server; without one, open or create one first. After an update, install the new version's bundle.

## An entry for .mcp.json

For Claude Code, the output also gives an entry for `.mcp.json`, for a Git repository checked out where `reqseq` is on the PATH, such as in a cloud container. The file belongs in the folder the output names, the Git root of the workspace folder or, without Git, the workspace folder. The entry starts `reqseq mcp --workspace` with the workspace path relative to it, for macOS and Linux and for Windows (`cmd /c reqseq`), the latter not when that path holds a space or one of `&^%<>|!"(),;=\`.

It assumes Claude Code starts in that folder and finds `reqseq` on the PATH; otherwise use the command. It replaces a server named `reqseq` in the file and keeps the others; a second workspace in the same Git repository needs another name.

## Web UI

Open **Settings** in the rail. Under **AI agents**, choose the program and click **Show setup**: the page shows what to do, the configuration file if any, the command or JSON block, which **Copy** puts on the clipboard, and how to go on. For Claude Code it also shows the `.mcp.json` entries.

The card also says whether an agent is connected through the MCP server, and since when.

Without an open workspace, [open or create one](/how-to/open-a-workspace/) first. **Create a workspace** writes the skill files too, unless you clear **Write the skill files for AI agents**.

## CLI

Without `--client`, the command lists the clients:

```sh
reqseq workspace init . "Weather station"
reqseq workspace connect-agent
```

With a client, it prints the setup for this machine:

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

A connected agent can print the setup for another client:

```json
{ "name": "workspace_connectAgent", "arguments": { "client": "codex-cli" } }
```
