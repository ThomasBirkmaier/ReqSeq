---
title: ReqSeq
description: User documentation of ReqSeq, a local, Git-based requirements tool.
---

Requirements engineering for agents and people: describe a need in plain words, and your agent breaks it down into system requirements, acceptance criteria and tests, which ReqSeq traces through to the evidence record of each test run.

For spec-driven development, your agent works through ReqSeq's CLI or MCP server: every command reports what your elements still lack under your metamodel, such as a parent need or an acceptance criterion, and every relation and evidence record keeps the version it was made against.

The CLI, API and MCP run the same commands with the same result, and the web UI in your browser runs them too, so you can also work by hand; only people approve, and ReqSeq never writes to Git or opens a network connection.

![The chain ReqSeq keeps: your agent writes the need and the system requirement into ReqSeq and the code and tests into your repository; the test results come back as JUnit XML and become evidence against the version of the requirement.](./images/chain-light.svg)
![The chain ReqSeq keeps: your agent writes the need and the system requirement into ReqSeq and the code and tests into your repository; the test results come back as JUnit XML and become evidence against the version of the requirement.](./images/chain-dark.svg)

![Four ways in with the same commands and the same result: the web UI, the reqseq command line, the MCP server and the local API. ReqSeq keeps the spec as Markdown files in your Git repository.](./images/ways-light.svg)
![Four ways in with the same commands and the same result: the web UI, the reqseq command line, the MCP server and the local API. ReqSeq keeps the spec as Markdown files in your Git repository.](./images/ways-dark.svg)

![The web UI on ReqSeq's own specification: a requirement found with Ctrl+K, a list narrowed, sorted and grouped, and the trace graph of a need.](./images/ui-tour.gif)

[CLI, API and MCP](/concepts/cli-api-and-mcp/) explains the three ways in besides the web UI; [Install ReqSeq](/how-to/install-reqseq/) says how to start it.

## Practices for your agent

The skill file `following-practices` from `workspace init` has your agent keep the rules in `reqseq-practices/` when it changes the repository. `--practices` writes those ReqSeq ships for requirements; the [practices shelf](https://thomasbirkmaier.github.io/ReqSeq-practices/) offers more.

## What it does

- **Plain files.** Each need, use case, system requirement, decision, variant and package is one Markdown file with its properties in the frontmatter, in folders you keep in Git. ReqSeq reads Git but never writes to it, and it never deletes an element: it supersedes it.
- **Your metamodel.** Types, properties, relation kinds and statuses belong to the workspace; a new workspace starts with the standard model. Statuses are changed only by people; the verification status and the validation status, in contrast, ReqSeq computes from the evidence records.
- **Traceability.** A relation keeps the version of its target, so a changed target shows the relation as outdated. Trace chains, related and affected elements, a traceability matrix and a graph.
- **Evidence and coverage.** Verification and validation records, and JUnit XML results of tests that name the requirement they test; coverage, verification degree and the requirements without a passed test.
- **Variants, baselines and exchange.** Variants that exclude or replace requirements of the core, baselines to compare against, ReqIF import and export, and data export.

## Where to read on

New to ReqSeq? [Get started](/start/get-started/) takes you from an empty folder to a first traced requirement. The [command reference](/reference/commands/) shows every command with its input, its output and its call on the command line, in the API and in MCP. [The web UI](/concepts/the-web-ui/) explains how to start it and what its pages show.

The source code, the releases and the issues are on [GitHub](https://github.com/ThomasBirkmaier/ReqSeq).
