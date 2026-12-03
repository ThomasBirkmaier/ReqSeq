---
id: a32401d8-de95-4e9e-bc05-3ed631a0ce7f
type: topic-rule
status: draft
title: Findings fail the check
rationale: A warning that does not fail is ignored, and the next agent copies the pattern.
requirement-type: constraint
acceptance-criteria:
  - key: gm7s
    text: Every static check counts a warning as an error.
packages:
  - { id: 871727ca-c728-48c1-9229-c9886e545b9b, version: n2:cfa77ff93951f25b, title: Code quality }
verification-method: inspection
derives-from:
  - { id: 6647783b-ac22-4d46-a20c-17f713fe9439, version: n2:3ac60cfe190f9e6b, repository: moments }
explanation: When a check finds a problem, the check fails and the change cannot go on. Warnings do not pile up unread.
---

Every finding of a static check makes the check fail.
