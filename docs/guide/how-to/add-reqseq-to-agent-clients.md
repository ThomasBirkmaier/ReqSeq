---
title: Add ReqSeq to agent clients
description: Let the desktop shell add the entry that starts ReqSeq's MCP server to Claude Desktop, Claude Code and Codex CLI, renew it, and remove it.
---

ReqSeq adds itself to the configuration of Claude Desktop, Claude Code and Codex CLI on this computer, so their AI agent works with ReqSeq without a setup by hand. A client counts as found when its folder exists. The entry, named `reqseq`, starts the MCP server of this ReqSeq without a workspace: Claude Desktop works on the workspace you opened last, Claude Code and Codex CLI on the workspace in the folder where they start or one level below it. Before it changes Claude Desktop's file, ReqSeq writes a backup `claude_desktop_config.json.reqseq-backup` next to it. ReqSeq remembers your decision for each client in its cache folder.

This version adds and removes the entry only in Claude Desktop's file; for Claude Code and Codex CLI it names the command to run instead. For other clients, print the setup: [Connect an AI agent](/how-to/connect-an-ai-agent/).

## Web UI

On the first page after the [desktop shell](/concepts/the-desktop-shell/) starts, the web UI offers each found client that has no entry of this ReqSeq and for which you decided nothing yet, and names the clients it cannot offer with the reason. **Add** adds the entry to the clients you chose and declines the others, **Don't add** declines them all, and **Close** decides nothing, so the next start asks again. A reload asks nothing.

For a client you agreed to, the web UI adds the entry again on every start, without asking, when the entry is missing or its program no longer exists, as after ReqSeq moved. A note names the clients and what ReqSeq did. An entry that starts another program is offered instead. In a browser the web UI offers and adds nothing by itself.

**Clients on this computer**, linked from **Workspaces** and from **AI agents** in **Settings**, shows each client with its entry and your decision. **Add** and **Remove** work on one client and show what ReqSeq did: whether the file changed, the backup, the entry it replaced, and what to do next, such as quitting Claude Desktop and opening it again. **Remove** takes out the entry `reqseq` whatever program it starts.

## CLI

`reqseq tool clients` lists the clients with their entry, your decision and what the desktop shell does with each at its start. `reqseq tool add-to-clients`, `reqseq tool remove-from-clients` and `reqseq tool decline-clients` take `--clients` with `claude-desktop`, `claude-code` or `codex-cli`; declining keeps an entry as it is.

## API

With the [local API](/concepts/cli-api-and-mcp/#api) running, and its token:

```http
POST /v1/commands/tool.addToClients

{ "clients": ["claude-desktop"] }
```

## MCP

```json
{ "name": "tool_clients", "arguments": {} }
```
