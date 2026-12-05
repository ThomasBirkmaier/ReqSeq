---
title: The HTML export
description: What the pages of an HTML export show, how they look, and how they link elements.
sidebar:
  order: 3
---

The HTML export is a folder of pages for readers without ReqSeq ([Publish the workspace as HTML](/how-to/publish-the-workspace-as-html/)).

## The page of an element

An element's page starts with a list of its type, identifier, short ID, status (without one "–"), its status version as `element.get` gives it when it has one (SR-175 AK11), and packages, the repository when the workspace has more than one, and for a requirement its verification status in the core and in each variant it applies in ("not in the core" when the core does not hold it), for a need its validation status; each row has a copy button. Then come its open hints, as `hint.list` gives them (SR-232 AK4), its text, then each filled Markdown property of its type with one value and no built-in meaning, such as Rationale, under its name, in the order the metamodel names the type's properties, inherited ones first, on a package page before its elements (SR-232 AK10), its acceptance criteria, each with its number, criterion key, its own validity where it has one ("only in" or "not in" and the variants, SR-232 AK11), text (formatted when the metamodel marks the property as Markdown) and verification status in the views where it holds (SR-232 AK11) and a copy button for its reference in test names such as `[SR-036/AK-k7f3]` (none for a criterion without one, SR-205 AK1) and the evidence records that bear that status, each with its test case or method, result, date and views, one execution in several views as one line (SR-232 AK3), every other filled property as `element.get` gives it, and its outgoing relations by relation kind (SR-232 AK1, AK2). A record without criterion stands under each criterion that holds in its view; without criteria, records stand at the requirement (SR-232 AK3). A target links its page or short page, else shows its name without link; a target in a repository that is not on this computer shows `UNKNOWN-<tail>, repository <name>, not accessible` (SR-006 AK1); a target that is missing, that several files share or whose repository the workspace file does not name shows its UUID and the reason.

The [neighbourhood](/concepts/the-html-export-neighbourhood/) of parents, children and incoming links follows (SR-232 AK5, AK6, AK8).

An element with a page in an earlier export and now an invalid status keeps a short page at that address, with its identifier, short ID, title and status and a link to each successor; it is in no list and not in the search (SR-231 AK8, SR-072 AK3).

How the pages look, how they link references and what their footer names: [Look and references in the HTML export](/concepts/the-html-export-look/).
