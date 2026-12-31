---
title: The web UI
description: How to start the web UI with reqseq ui, and what its overview, lists, element pages and review pages show.
sidebar:
  order: 1
---

The web UI shows a workspace in your browser. It runs the same commands as the CLI, the API and MCP and shows their results; it never writes to Git.

## Start it

In a workspace folder, or with `--workspace <folder>`, run `reqseq ui`. It prints its address and opens it in your browser; `--no-open` only prints it, and `--port` chooses the port ([Servers](/reference/commands/servers/)). It runs until Ctrl-C. Only your computer reaches it, and only with the token in the address, which is new on every start. Without a workspace found or named, it starts on the workspaces page. The [desktop shell](/concepts/the-desktop-shell/) shows the same pages in a window of its own.

A change to the files reaches every open page without a reload.

## The rail

At the top, **View**, in a workspace with variants, chooses whether lists and counts show the core or one variant; **Search** finds (below), and **+** creates an element. The sections below fold on a click:

- **Inbox:** the overview and its queues, such as the drafts to decide or the links to review.
- **Lists:** all elements, each type, saved filters and perspectives.
- **Packages:** the elements of each; folded at first.
- **Variants:** each compared with the core, in a workspace with variants; folded at first.
- **Review:** the changes since a baseline, the check before a baseline, the trace matrix and the problems.

At the foot: **Workspaces**, **Settings**, **Export** and **Import** (ReqIF).

Workspaces open on the overview: queues, how much is verified, where something is open, changes since the newest baseline. Without requirements: first steps.

![The overview: the rail, the drafts to decide, and how many system requirements are verified.](../images/ui-overview.png)

## Find

Ctrl+K (⌘K on macOS) finds a list or an element by name, short ID or title words; Enter opens the marked hit, or searches for the words.

![The search over the overview, with "wind" typed: a need, a system requirement and the search for the word.](../images/ui-search.png)

Buttons narrow and group a list; its column heads sort it. **Save as filter** and **Save as perspective** keep it for the rail ([Find and filter elements](/how-to/find-and-filter-elements/)).

## An element

An element's page shows its text, properties and acceptance criteria (**Copy** and **Copy all** copy them with any test name reference), its verification status, and related elements in both directions. The arrows walk the list it was opened from. Its tabs show its **Evidence** per acceptance criterion, its **Trace graph** and its **Impact**: the elements a change can affect.

## Write

**Edit** lets you change texts, values and relations where you read them; **Save** in the bar below writes what changed. **New element** opens the same page empty, with **Create**: the bar says which ID the element gets and what is still missing. `@` or `[[` links another element, and words that name one are underlined at their first place. An image you add is copied next to the element file ([Write the text of an element](/how-to/write-the-text-of-an-element/)). Neither changes a status.

## Decide

Only people set a status. An element's page has **Approve**, **Set status** and **Supersede**. A queue shows each element beside its list; after **Approve** the next one follows. **Changes since** (with the baseline's name) lists what changed since a baseline, word by word, with the same buttons; there you also decide on several and change a property of many. Each writes after a confirmation that names what is written ([Review and approve a requirement](/how-to/review-and-approve-a-requirement/)). **Check before a baseline** shows what ReqSeq reports, and creates one.

## Settings

**Settings** holds **Workspace**, **AI agents**, **Metamodel**, **Appearance** and **About ReqSeq**. With no or an older version pinned, **Pin ReqSeq** asks, then pins the running one (SR-255 AK2, AK3).
