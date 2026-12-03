---
id: a35a4278-ec29-4441-86c0-9ff8cfc6d36e
type: topic-rule
status: draft
title: Least rights for automated runs
rationale: A flaw in a run with broad rights gives whoever triggers the run write access to the repository or its secrets.
requirement-type: constraint
acceptance-criteria:
  - key: yhgg
    text: Every automated run names the rights it holds on the repository.
  - key: czyd
    text: A run holds a write right or a secret only in the part of the run that uses it.
packages:
  - { id: 027f121d-5eb9-495a-aacc-75a4f745b06b, version: n2:aeebf90f19512d13, title: Automation security }
verification-method: inspection
explanation: An agent writes a workflow that only runs the tests. It gets read access and nothing more, so a mistake in it cannot change the repository or leak a key.
derives-from:
  - { id: 6647783b-ac22-4d46-a20c-17f713fe9439, version: n2:3ac60cfe190f9e6b, repository: moments }
---

Every automated run holds only the rights its job needs.
