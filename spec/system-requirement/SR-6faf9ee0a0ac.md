---
id: 6adc6ba7-f2b0-4877-9f7d-6faf9ee0a0ac
type: system-requirement
status: approved
title: "Standardmodell mitliefern"
spec-id: "SR-014"
requirement-type: functional
acceptance-criteria:
  - key: yh7s
    text: "Gegeben ein Ordner, der noch kein Arbeitsbereich ist, wenn darin ein neuer Arbeitsbereich angelegt wird (CLI, API, MCP: `workspace.init`), dann legt das Tool die Arbeitsbereichs-Datei mit diesem Ordner als Haupt-Repository, dem Nachweisort `evidence` (SR-230 AK4) und der festgelegten Version (SR-255 AK1) und das Standardmodell als Metamodell-Dateien an, legt den Ordner des Nachweisorts an, wie SR-230 AK4 es sagt, legt die Skill-Dateien an (SR-229 AK9), auf ausdrückliche Angabe die Datei `.mcp.json` (SR-227 AK8), auf ausdrückliche Angabe den Ordner `reqseq-practices` mit den Arbeitsweisen (SR-270), legt den Ordner des Arbeitsbereichs an, wenn er fehlt, ändert keine vorhandene Datei außer `.gitignore`, in der es die Zeilen für seine temporären Dateien und für `.reqseq/local.yaml` ergänzt oder die es dafür anlegt, und schreibt nichts in Git; ist der Ordner schon ein Arbeitsbereich, lehnt es das ab. Die Eingabe nennt für das Metamodell Repository und Ordner, ohne Angabe den Ordner `metamodel` im Haupt-Repository. Liegt das Metamodell danach im Haupt-Repository und enthält sein Ordner vor dem Anlegen direkt mindestens eine Datei, die das Tool als Metamodell liest (SR-011 AK1), legt das Tool kein Standardmodell an, ändert dort außer `.gitignore` keine Datei, und die Ausgabe sagt, dass es das vorhandene Metamodell nimmt, und nennt die Zahl dieser Dateien; lässt sich dieses Metamodell nicht lesen, bleibt der Arbeitsbereich angelegt, die Ausgabe meldet die Fehler (SR-011 AK3), und der Exit-Code ist derselbe wie ohne diese Fehler. Nennt die Eingabe ein eigenes Repository (SR-018), schreibt das Tool dort nichts."
  - key: ng42
    text: Gegeben das Standardmodell, wenn es geprüft wird, dann enthält es genau die Typen, Properties, Beziehungsarten und Statuswerte, die D-037, D-059, D-060 und D-071 nennen, mit englischen Namen und Schlüsseln.
  - key: bxbx
    text: Gegeben das Standardmodell, wenn es geprüft wird, dann ist jede Bedeutung aus D-059 mindestens einem Schlüssel zugeordnet, eine Bedeutung von Typen und Properties genau einem; ausgenommen sind die Kennung, die Synonyme und die Übersetzung, die das Standardmodell keinem Schlüssel zuordnet, und ein Typ, der eine Bedeutung nur erbt, zählt nicht mit.
verification-method: test
packages:
  - { id: dfdbf57e-059c-49ed-b9b2-21c51e291b3c, version: n2:9a6d5b6b85dc5026, title: Metamodell und Prüfung }
derives-from:
  - { id: 6ad47d8b-773c-4d21-bf35-1b7deeb96561, version: n1:de3fc7e167c1c882, title: Anpassbares Metamodell }
  - { id: 4e9f9a9e-3a7e-4d6b-867c-37db7e1e2253, version: n2:7c57d49e4aa70297, title: Nach dem Herunterladen ohne Vorwissen beginnen }
based-on:
  - { id: 6adc50a6-2c26-4513-8a40-a2afbca60eec, version: n1:213303dcc0ab524e, title: Oberfläche nur auf Englisch }
  - { id: 6adc615b-272a-4377-82e5-9ae991d75bb2, version: n2:400ae9ecbb41c185, title: Statuswerte kommen aus dem Metamodell }
  - { id: 6adc615b-8a00-4ce4-9526-56bd3b72bfc9, version: n2:7c87e88362a6b473, title: Keine feste Reihenfolge }
  - { id: 6adc691e-6394-45b3-a796-31e830aa3392, version: n2:23be7afdfdf891ff, title: Was das Standardmodell enthält }
  - { id: 6adc78d3-0812-43dc-94fe-7af63b9acd96, version: n2:9ffc865728980f91, title: Bedeutungen und Standardmodell vervollständigt }
  - { id: dc1e4965-0c68-474e-9ab6-2233c6ec2ad3, version: n2:fe91fa92628091b5, title: Priorität und Validierungskriterien am Need }
  - { id: 6adda963-e280-4f8a-8c98-2b03ad686936, version: n2:d8ae58bda42b7eb1, title: Thema im Standardmodell }
rationale: Ist der Ordner des Metamodells die Wurzel des Repositorys, zählt dort jede Datei, die das Tool als Metamodell liest, auch die eines anderen Werkzeugs; ein so angelegter Arbeitsbereich meldet dann Fehler im Metamodell.
status-version: n2:e38ad4d61245829c
---

Das Tool muss das Standardmodell mitliefern und es beim Anlegen eines neuen Arbeitsbereichs als Metamodell anlegen, außer der Ordner des Metamodells enthält schon ein Metamodell oder liegt in einem eigenen Repository.
