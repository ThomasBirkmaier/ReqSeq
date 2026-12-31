---
name: following-practices
description: "Keeps the ways of working of a practices workspace in reqseq-practices/. Use before every act in the Git repository, such as writing or changing code or adding a dependency, when the Git repository has a folder reqseq-practices/ with a reqseq-workspace.yaml."
metadata:
  generator: "ReqSeq"
  reqseq-version: "0.22.0"
  reqseq-checksum: "sha256:2ca009a9524d25a95a60d4bbf26a03629f8b00453c98a19c47dc91af45ea7d47"
---

# Following practices

The folder `reqseq-practices/` is a ReqSeq workspace with the rules this project keeps for its work. Run ReqSeq with `--workspace reqseq-practices`, in the pinned ReqSeq version under `reqseq-version` in `reqseq-practices/reqseq-workspace.yaml`, where it pins one.

A moment is an act of the agent that changes the Git repository; every rule derives from the moments it applies at.

1. Find the moment that matches what you are about to do: `reqseq element list --workspace reqseq-practices --where-type moment`.
2. Read the rules of that moment: `reqseq trace related children --refs <moment> --workspace reqseq-practices`, then `reqseq element get <rule> --workspace reqseq-practices` for each. A topic rule says what must hold; the tool rules below it are this project's means for it.
3. Keep every rule in what you change; its acceptance criteria say how a reader sees that it holds.

If no moment matches what you are about to do, or its moment has no rule, no practice applies to it. If the folder `reqseq-practices/` is missing, this skill does not apply; do not create the folder on your own. If a call fails, tell a person and go on by the rules of the project.

The rules of the project itself (CLAUDE.md, README, its process for requirements, tests and changes) take precedence; the practices add to them and never replace a step of the project. The practices take precedence over the ReqSeq agent guide only for the numbered rules in its section "Writing requirements": where a practice covers the same point as one of these rules, the practice holds; what no practice covers stays as the agent guide says. In everything else the practices do not take precedence over the agent guide: even for a practice, do not rewrite existing requirements without asking.

Taking the practices into a repository is a change of its own: it sets up every tool rule and fixes or justifies each finding, so that every later change only keeps that state.
