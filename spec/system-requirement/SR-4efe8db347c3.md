---
id: 0f0ecb23-fff4-4e34-8b1a-4efe8db347c3
type: system-requirement
status: approved
title: Große Bestände unter macOS flüssig bearbeiten
spec-id: SR-262
rationale: "Ersetzt SR-082 in der Variante macOS mit denselben Zeitgrenzen auf dem Referenzrechner der Variante (D-087). Referenzrechner: Mac mit Apple M1 Pro, 16 GB Speicher, SSD; er gilt für alle Akzeptanzkriterien. Die 200 ms gelten nicht für das erste Abfragen eines Elements nach dem Start; dieses hat eine eigene Grenze von 1 Sekunde. Eine Zeitgrenze gilt nur, wo ein AK sie nennt; andere Messungen mit 50.000 Elementen sind Vergleichswerte. Übliche Arbeitsbereiche haben 100 bis 1.000 Elemente. AK1 und AK2 messen den Start eines Prozesses bis zur ersten Seite der Liste aller Elemente mit ihrer Zahl (#750). Für das Berechnen von Nachweisstatus, Abdeckung und Nachweisgrad über den ganzen Bestand und für den Export der Daten gibt es keine eigene Grenze; sie werden gemessen und aufgezeichnet (#274)."
requirement-type: performance
acceptance-criteria:
  - key: zdyw
    text: Gegeben ein Arbeitsbereich mit 50.000 Elementen und 200.000 Beziehungen auf einem Mac mit Apple M1 Pro, 16 GB Speicher und SSD und vorhandenem Zwischenspeicher, wenn ein neuer Prozess der API startet (`reqseq serve api`) und die erste Seite der Liste aller Elemente mit der Zahl aller Elemente abgefragt wird (`element.list`), dann liegt die Antwort höchstens 3 Sekunden nach dem Start des Prozesses vor.
  - key: zj9r
    text: Gegeben derselbe Arbeitsbereich ohne Zwischenspeicher, wenn ein neuer Prozess der API startet und dieselbe Abfrage gestellt wird, dann liegt die Antwort höchstens 30 Sekunden nach dem Start des Prozesses vor.
  - key: yfg7
    text: Gegeben der Arbeitsbereich aus AK1, in dem seit dem Start bereits ein Element abgefragt wurde, wenn ein Element abgefragt wird (`element.get`), dann liefert das Tool es nach höchstens 200 ms.
  - key: dq5d
    text: Gegeben der Arbeitsbereich aus AK1, wenn eine Liste der Elemente gefiltert, sortiert, gruppiert oder als Baum gezeigt oder eine Kette berechnet wird, auch als Nachbarschaft, Graph oder Matrix und für verwandte oder betroffene Elemente, dann liefert das Tool die erste Seite des Ergebnisses nach höchstens 500 ms; für einen Filter auf Nachweis- oder Validierungsstatus, eine Sortierung nach dem Nachweisstatus und eine Sortierung nach dem Zeitpunkt der Fassung gilt das jeweils, sobald sie seit dem Start einmal angewendet wurden.
  - key: m5kz
    text: Gegeben der Arbeitsbereich aus AK1, wenn nach dem Start das erste Element abgefragt wird, dann liefert das Tool es nach höchstens 1 Sekunde.
validity:
  - { id: eb05fd98-7ec2-4f49-9374-2397642c0d8b, version: n2:34468e04ea4b01f4, title: macOS }
packages:
  - { id: d3daa1a2-adb1-4941-8c51-1fc9cb0bfb1d, version: n2:3cd7fefae7f4386e, title: Betrieb und Sicherheit }
verification-method: test
replaces:
  - { id: 6adc6d97-8ac2-4012-a447-9aec69e4e30a, version: n2:05df2df07e002308, title: Große Bestände flüssig bearbeiten }
derives-from:
  - { id: 6ad4f636-daf5-4ccf-86d9-ddb4a7ec1b28, version: n2:08c84139eecaa85c, title: Große Datenmengen }
based-on:
  - { id: 77269670-bd74-48e3-bcba-9ca38c1b5229, version: n2:05d914221984e04b, title: Zeitgrenzen in der Variante macOS }
status-version: n2:98c7f5c755cb0b33
---

Das [Tool](reqseq:6ad4f973-fdb9-461f-8dc4-b73619ba1dac?version=n2:2427cdd2079ee312) muss unter macOS [Arbeitsbereiche](reqseq:6adc68be-cdfe-4197-a3a9-4c86ffa232a7?version=n2:1fbe0ef1dbe8ddc1) mit 50.000 [Elementen](reqseq:6ad4f967-cd5c-4742-9496-c32698d7e56d?version=n2:5b3b2eb814e1b440) ohne spürbare Wartezeit bearbeiten lassen.
