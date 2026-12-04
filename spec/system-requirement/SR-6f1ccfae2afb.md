---
id: 1249bb62-b83e-4084-ab6f-6f1ccfae2afb
type: system-requirement
status: approved
title: Große Bestände unter Windows flüssig bearbeiten
spec-id: SR-258
rationale: "Ersetzt SR-082 in der Variante Windows mit den 1,5-fachen Zeitgrenzen (D-086). Referenzrechner: 4 Kerne, 16 GB Speicher, SSD. Die 300 ms gelten nicht für das erste Abfragen eines Elements nach dem Start; dieses hat eine eigene Grenze von 1,5 Sekunden. Eine Zeitgrenze gilt nur, wo ein AK sie nennt; andere Messungen mit 50.000 Elementen sind Vergleichswerte. Übliche Arbeitsbereiche haben 100 bis 1.000 Elemente. AK1 und AK2 messen den Start eines Prozesses bis zur ersten Seite der Liste aller Elemente mit ihrer Zahl (#750). Für das Berechnen von Nachweisstatus, Abdeckung und Nachweisgrad über den ganzen Bestand und für den Export der Daten gibt es keine eigene Grenze; sie werden gemessen und aufgezeichnet (#274)."
requirement-type: performance
acceptance-criteria:
  - key: r99q
    text: Gegeben ein Arbeitsbereich mit 50.000 Elementen und 200.000 Beziehungen und vorhandenem Zwischenspeicher, wenn ein neuer Prozess der API startet (`reqseq serve api`) und die erste Seite der Liste aller Elemente mit der Zahl aller Elemente abgefragt wird (`element.list`), dann liegt die Antwort höchstens 4,5 Sekunden nach dem Start des Prozesses vor.
  - key: k63c
    text: Gegeben derselbe Arbeitsbereich ohne Zwischenspeicher, wenn ein neuer Prozess der API startet und dieselbe Abfrage gestellt wird, dann liegt die Antwort höchstens 45 Sekunden nach dem Start des Prozesses vor.
  - key: gzkk
    text: Gegeben der Arbeitsbereich aus AK1, in dem seit dem Start bereits ein Element abgefragt wurde, wenn ein Element abgefragt wird (`element.get`), dann liefert das Tool es nach höchstens 300 ms.
  - key: jg42
    text: Gegeben der Arbeitsbereich aus AK1, wenn eine Liste der Elemente gefiltert, sortiert, gruppiert oder als Baum gezeigt oder eine Kette berechnet wird, auch als Nachbarschaft, Graph oder Matrix und für verwandte oder betroffene Elemente, dann liefert das Tool die erste Seite des Ergebnisses nach höchstens 750 ms; für einen Filter auf Nachweis- oder Validierungsstatus, eine Sortierung nach dem Nachweisstatus und eine Sortierung nach dem Zeitpunkt der Fassung gilt das jeweils, sobald sie seit dem Start einmal angewendet wurden.
  - key: zyr7
    text: Gegeben der Arbeitsbereich aus AK1, wenn nach dem Start das erste Element abgefragt wird, dann liefert das Tool es nach höchstens 1,5 Sekunden.
validity:
  - { id: cd696c2d-2472-4299-8faa-2688cd15c366, version: n2:aeb8e7b2f96a97a2, title: Windows }
packages:
  - { id: d3daa1a2-adb1-4941-8c51-1fc9cb0bfb1d, version: n2:3cd7fefae7f4386e, title: Betrieb und Sicherheit }
verification-method: test
replaces:
  - { id: 6adc6d97-8ac2-4012-a447-9aec69e4e30a, version: n2:05df2df07e002308, title: Große Bestände flüssig bearbeiten }
derives-from:
  - { id: 6ad4f636-daf5-4ccf-86d9-ddb4a7ec1b28, version: n2:08c84139eecaa85c, title: Große Datenmengen }
based-on:
  - { id: 1474fbd8-4e46-44ce-9fcc-f2c7375666ee, version: n2:64285bf72a7bbd5f, title: Zeitgrenzen in der Variante Windows }
---

Das [Tool](reqseq:6ad4f973-fdb9-461f-8dc4-b73619ba1dac?version=n2:2427cdd2079ee312) muss unter Windows [Arbeitsbereiche](reqseq:6adc68be-cdfe-4197-a3a9-4c86ffa232a7?version=n2:1fbe0ef1dbe8ddc1) mit 50.000 [Elementen](reqseq:6ad4f967-cd5c-4742-9496-c32698d7e56d?version=n2:5b3b2eb814e1b440) ohne spürbare Wartezeit bearbeiten lassen.
