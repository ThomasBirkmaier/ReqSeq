---
name: following-practices
description: "Keeps the ways of working of a practices workspace in reqseq-practices/. Use before every act in the Git repository, such as writing or changing code or adding a dependency, when the Git repository has a folder reqseq-practices/ with a reqseq-workspace.yaml."
metadata:
  generator: "ReqSeq"
  reqseq-version: "0.19.0"
  reqseq-checksum: "sha256:930c0f219523ad348a9b4f067d0abef200d4446840a2bbd4793d6084831ff011"
---

# Following practices

The folder `reqseq-practices/` is a ReqSeq workspace with the rules this project keeps for its work. Run ReqSeq with `--workspace reqseq-practices`, in the pinned ReqSeq version under `reqseq-version` in `reqseq-practices/reqseq-workspace.yaml`, where it pins one.

A moment is an act of the agent that changes the Git repository; every rule derives from the moments it applies at.

1. Find the moment that matches what you are about to do: `reqseq element list --workspace reqseq-practices --where-type moment`.
2. Read the rules of that moment: `reqseq trace related children --refs <moment> --workspace reqseq-practices`, then `reqseq element get <rule> --workspace reqseq-practices` for each. A topic rule says what must hold; the tool rules below it are this project's means for it.
3. Keep every rule in what you change; its acceptance criteria say how a reader sees that it holds.

If no moment matches what you are about to do, or its moment has no rule, no practice applies to it. If the folder `reqseq-practices/` is missing, this skill does not apply; do not create the folder on your own. If a call fails, tell a person and go on by the rules of the project.

The rules of the project itself (CLAUDE.md, README, its process for requirements, tests and changes) take precedence; the practices add to them, never replace a step of the project, and do not take precedence over the ReqSeq agent guide. Taking the practices into a repository is a change of its own: it sets up every tool rule and fixes or justifies each finding, so that every later change only keeps that state.
