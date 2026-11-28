---
id: 83faee50-44fe-45cf-8251-fae1297c33ed
type: system-requirement
status: obsolete
title: Varianten und die Wahl der Ansicht auffindbar machen
spec-id: SR-178
rationale: "In der Bereinigung der offenen Issues aus #500 als Wunsch ins Paket Später übernommen. Bei der Abnahme der Stufe 5 waren die Varianten der eigenen Spec in der App zunächst nicht auffindbar, ebenso die optionalen Argumente eines Befehls."
requirement-type: functional
acceptance-criteria:
  - key: hz7d
    text: Gegeben ein geöffneter Ordner ohne Arbeitsbereich, in dessen Unterordner einer liegt, wenn er geöffnet wird, dann weist das Tool auf diesen Unterordner hin.
  - key: g5g1
    text: Gegeben die Kommandozeile, wenn die Varianten aufgelistet werden sollen, dann geht das mit einem Befehl ohne Auswahl in JSON.
packages:
  - { id: d033b1e9-39d8-4729-a08f-6285812ce348, version: n2:5c0f285dc2db4dc4, title: Varianten }
verification-method: test
derives-from:
  - { id: 6adc531a-5adb-45d3-821a-11352a34c3b9, version: n2:bcef3dc092f1c8e8, title: Requirements einer Variante anzeigen }
---

Das Tool muss die Varianten und die Wahl der Ansicht in der Kommandozeile auffindbar machen, ohne dass man ihre Namen kennt.
