---
id: a3ade336-f18c-4ca2-9956-ad8e3ec042d1
type: system-requirement
status: approved
title: Gültigkeit von Akzeptanzkriterien führen
spec-id: SR-261
rationale: "Beispielbestand für die Kriterien: Varianten A, B, C. R1 ohne Gültigkeit mit AK1 ohne Gültigkeit, AK2 ‚gilt nur in A‘, AK3 ‚gilt nicht in B‘. R2 mit Gültigkeit [A, B] mit AK1 ‚gilt nicht in A‘. R3 im Kern, für C ausgeschlossen, mit AK1 ‚gilt nur in C‘. Eine leere Liste bedeutet hier, anders als bei der Gültigkeit des Requirements (SR-040), nicht ‚für alle‘, sondern wird abgelehnt (AK7).\n\nAK6: Die Warnung richtet sich nach den Sichten, die das Tool mit den lokal vorhandenen Repositories berechnen kann (#2793)."
requirement-type: functional
acceptance-criteria:
  - key: gjxq
    text: "Gegeben ein Requirement, wenn ein Akzeptanzkriterium mit einer Gültigkeit angelegt oder geändert wird (CLI, API, MCP: `element.create`, `element.update`, die Varianten per UUID, Kurz-ID oder Kennung wie bei der Gültigkeit), dann steht sie in der Element-Datei bei seinem Kriterienschlüssel unter `only-in` oder `not-in`, je Variante ein Eintrag wie bei der Gültigkeit (ID, Fassung, Titel), und `element.get` liefert jedes Akzeptanzkriterium mit seiner Gültigkeit. `element.bulkUpdate` setzt keine Gültigkeit."
  - key: j5mf
    text: "Gegeben der Beispielbestand, wenn R1, R2 und R3 abgefragt werden (CLI, API, MCP: `element.get`), dann nennt die Ausgabe zu jedem Akzeptanzkriterium die Sichten, in denen es nach D-020 gilt: R1 AK1 Kern, A, B, C; R1 AK2 A; R1 AK3 Kern, A, C; R2 AK1 B; R3 AK1 keine."
  - key: kg2g
    text: "Gegeben ein Akzeptanzkriterium mit Gültigkeit, wenn sein Text über seine Nummer geändert wird oder die Akzeptanzkriterien als Ganzes neu gesetzt werden (CLI, API, MCP: `element.update`, `element.bulkUpdate`; auch beim wiederholten Import) und sein Eintrag in der Eingabe weder `only-in` noch `not-in` nennt, dann steht die Gültigkeit danach unverändert in der Datei, solange der Eintrag den Kriterienschlüssel behält (SR-204 AK4, AK6) oder mit ihm übergeben wird (SR-204 AK5)."
  - key: sz9x
    text: "Gegeben in einer Element-Datei steht an einem Akzeptanzkriterium, auch einem ohne Kriterienschlüssel, eine Gültigkeit, die ein Schreibbefehl ablehnen würde (AK7), oder eine Gültigkeit in einer anderen Form als einer Liste von Einträgen mit ID unter genau einem der Schlüssel `only-in` und `not-in`, wenn der Arbeitsbereich geprüft wird (CLI, API, MCP: `workspace.check`), dann meldet das Tool einen Fehler an der Datei und dem Akzeptanzkriterium; ein Eintrag auf eine Variante, die es nicht gibt, ist ein fehlendes Ziel (SR-089 AK1), einer auf eine Variante in einem lokal fehlenden Repository ist nicht zugänglich und kein Fehler (SR-006 AK2, SR-089 AK2). Bis ein Fehler behoben ist, gilt das Akzeptanzkriterium überall, wo das Requirement gilt."
  - key: f11z
    text: "Gegeben ein Akzeptanzkriterium nennt in seiner Gültigkeit eine Variante, wenn Hinweise und betroffene Elemente berechnet werden (CLI, API, MCP: `hint.list`, `trace.affected`), dann gilt jeder Eintrag wie ein Eintrag der Gültigkeit des Requirements: `trace.affected` der Variante nennt das Requirement, ein veralteter Eintrag ergibt einen Hinweis, der sich bestätigen lässt (SR-025, SR-027), und eine Variante mit ungültigem Status ergibt den Hinweis aus SR-040 AK3. In allen anderen Ausgaben ist der Eintrag keine Beziehung des Requirements: Er steht nur am Akzeptanzkriterium (SR-205 AK5), nicht unter den Beziehungen und nicht in der Gültigkeit des Requirements."
  - key: s8q1
    text: "Gegeben ein Akzeptanzkriterium mit eigener Gültigkeit (`only-in` oder `not-in`) gilt in keiner Sicht, oder in einer Sicht, in der das Requirement steht, gilt keines seiner Akzeptanzkriterien, wenn der Arbeitsbereich geprüft wird (CLI, API, MCP: `workspace.check`; die Warnung auch `hint.list`), dann meldet das Tool im ersten Fall eine Warnung am Akzeptanzkriterium und im zweiten einen Befund mit dem Schweregrad Info am Requirement, der die Sichten nennt; für R3 im Beispielbestand die Warnung an AK1 und den Befund Info mit Kern, A und B, für R2 den Befund Info mit A. An einem Akzeptanzkriterium ohne eigene Gültigkeit meldet das Tool diese Warnung nicht, auch wenn sein Requirement in keiner Sicht steht; eine Gültigkeit, zu der das Tool einen Fehler nach AK4 meldet, zählt hier nicht als eigene Gültigkeit. Eine Variante, deren Eintrag nicht zugänglich ist (AK4), zählt als Sicht, in der das Akzeptanzkriterium gilt. Eine Variante, die in der Gültigkeit des Requirements steht und deren Repository nicht zugänglich ist (SR-006 AK2, SR-089 AK2), zählt dagegen nicht als Sicht, in der das Akzeptanzkriterium gilt, und der Befund Info nennt sie nicht; der vorige Satz geht vor: An einem Akzeptanzkriterium mit einem eigenen Eintrag, der nicht zugänglich ist, meldet das Tool die Warnung nicht. Nennt die Gültigkeit des Requirements nur solche Varianten, meldet das Tool die Warnung an jedem seiner anderen Akzeptanzkriterien mit eigener Gültigkeit und keinen Befund Info. Schreibbefehle speichern beide Fälle (Warnung und Befund Info). Die beschränkte Prüfung (SR-092) meldet die Warnung nur an geänderten Requirements und den Befund Info nicht."
  - key: jxh2
    text: "Gegeben eine Eingabe nennt für ein Akzeptanzkriterium `only-in` und `not-in` zugleich mit je einer Liste, eine leere Liste, einen Eintrag, der nicht genau eine vorhandene Variante nennt, oder eine Gültigkeit an einem Element, dessen Typ keine Property mit der Bedeutung Gültigkeit hat, wenn sie gespeichert werden soll (CLI, API, MCP: `element.create`, `element.update`), dann lehnt das Tool die Änderung ab, nennt den Grund und schreibt nichts (D-012). Ein schon gespeicherter Eintrag, dessen Variante in einem lokal fehlenden Repository liegt, bleibt bei einer anderen Änderung unverändert in der Datei (SR-006 AK3)."
  - key: bwhk
    text: "Gegeben ein Akzeptanzkriterium, wenn die Eingabe für dieses Akzeptanzkriterium `only-in` oder `not-in` mit einer Liste von Varianten nennt (CLI, API, MCP: `element.update`), auch ohne seinen Text, dann steht danach genau diese Gültigkeit in der Datei, auch wenn die bisherige die andere Art hatte; nennt die Eingabe `only-in` oder `not-in` ohne Wert und keine von beiden mit einer Liste, steht danach keine Gültigkeit in der Datei. Der Text bleibt in beiden Fällen unverändert."
packages:
  - { id: d033b1e9-39d8-4729-a08f-6285812ce348, version: n2:5c0f285dc2db4dc4, title: Varianten }
verification-method: test
derives-from:
  - { id: 6ad3a38f-4289-49af-8017-ed7811529bd5, version: n2:3c72d6948f3eb69f, title: Gemeinsamer Kern für Varianten }
  - { id: 6ad3a38f-ca49-40fe-9971-436e8b6bfe44, version: n2:f0c8aa33b337c067, title: Nachweis pro Variante bei Wiederverwendung }
based-on:
  - { id: 6adc5316-641d-4817-964e-8803a78ac710, version: n2:f4fd463e92f19776, title: Varianten über eine Gültigkeitsliste }
  - { id: 3d5793a1-a4d5-493c-892b-c1b1dded5eca, version: n2:535cf4fa5aa0c34e, title: Nachweisstatus je Akzeptanzkriterium }
  - { id: 6adc58f6-3aa2-4478-b345-670b5cbb1127, version: n2:9f6c50792e895116, title: Normalform der Fassung }
  - { id: 6ad4ffaa-f5ad-494e-97eb-a4c77c54dccc, version: n2:288b56c4b4c59de3, title: Fest eingebaute Bedeutungen des Metamodells }
---

Das [Tool](reqseq:6ad4f973-fdb9-461f-8dc4-b73619ba1dac?version=n2:2427cdd2079ee312) muss an jedem [Akzeptanzkriterium](reqseq:2c92a335-814e-402b-8920-2e820980a759?version=n2:d6021084b58e74e7) eines [Requirements](reqseq:6ad4f959-bab5-4e7c-8079-12d856845358?version=n2:27ba0c3d70955ade) eine eigene [Gültigkeit](reqseq:6adc52ea-51e2-4e4f-8583-885837c736b0?version=n2:70e4bffacd9b5320) führen, die festlegt, in welchen [Sichten](reqseq:e0f42809-0588-4cf0-9788-4395d6b62dbc?version=n2:d1ca94509a1d1e07) das Akzeptanzkriterium gilt.
