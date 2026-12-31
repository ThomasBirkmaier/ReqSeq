---
id: c34357dc-2d46-4da1-871d-4dfffdf5bab8
type: system-requirement
status: approved
title: Nennungen ohne Verweis finden
spec-id: SR-272
rationale: Wer beim Schreiben einen Begriff oder ein Requirement nennt, soll den Verweis setzen können, ohne danach zu suchen; ein Agent findet so die Nennungen, die noch keinen Verweis haben. Die Übersetzung zählt nicht, weil ein übersetztes Wort im Text oft einen anderen Begriff meint. In einem Metamodell, das keiner Property die Bedeutung Synonyme oder Kennung zuordnet, wie im Standardmodell, erkennt das Tool nur Kurz-IDs. Die Regel zur Groß- und Kleinschreibung hält im Deutschen Verben von Substantiven getrennt (`laufen`, `Lauf`); für andere Sprachen hilft ein Synonym in der Schreibung des Satzes. Ändert sich die Endung, erkennt das Tool nichts (`Repositories`) oder nur ein kürzeres Wort darin (`Nachweis` in `indirekten Nachweis`). Eine Zeitgrenze gibt es nicht, weil das Schreiben nicht auf das Ergebnis wartet.
requirement-type: functional
acceptance-criteria:
  - key: r5kc
    text: "Gegeben ein Markdown-Text, in dem ein Titel oder Synonym steht, das mindestens einen Buchstaben hat und zu einem Element gehört, dessen Typ eine Property mit der Bedeutung Synonyme hat ([D-059](reqseq:6adc78d3-0812-43dc-94fe-7af63b9acd96?version=n2:9ffc865728980f91)), wenn die Nennungen abgefragt werden (CLI, API, MCP: `element.mentions`), dann nennt das Tool diese Stelle als Nennung des Elements. An jedes durch Leerraum getrennte Wort des Titels oder Synonyms dürfen im Text bis zu zwei Kleinbuchstaben angehängt sein (`Arbeitsbereichs`, `Fassungen`). Groß- und Kleinschreibung gilt wie im Titel oder Synonym; nur der erste Buchstabe darf im Text auch groß sein und bei mehreren Wörtern auch klein (`festgelegte Version`). Zwischen den Wörtern steht nur Leerraum, auch ein Zeilenumbruch innerhalb eines Absatzes."
  - key: pchc
    text: Gegeben ein Markdown-Text, in dem die Kennung oder die Kurz-ID eines Elements genau in ihrer Schreibung steht, wenn die Nennungen abgefragt werden, dann nennt das Tool diese Stelle als Nennung des Elements. Eine Kennung zählt nur, wenn sie auf eine Ziffernfolge endet und nicht nur aus Ziffern besteht; die Kennung `Nachweis` eines Pakets ist keine Nennung.
  - key: v58d
    text: "Gegeben eine Stelle nach AK1 oder AK2, vor oder nach der unmittelbar ein Buchstabe, eine Ziffer, ein Bindestrich oder ein Unterstrich steht, oder eine Stelle nach AK2, auf die unmittelbar ein Punkt und eine Ziffer folgen oder vor der unmittelbar eine Ziffer und ein Punkt stehen, wenn die Nennungen abgefragt werden, dann nennt das Tool sie nicht: `Tool` ist in `Tool-Entwicklung` und `REQ-1` in `REQ-1.2` keine Nennung. Die Markdown-Zeichen für fett, kursiv und durchgestrichen (`*`, `_`, `~`) zählen dabei nicht; es zählt, was im angezeigten Text unmittelbar davor oder dahinter steht: `_Tool_` und `**Tool**` sind Nennungen, `**Tool**-Entwicklung` ist keine."
  - key: fthh
    text: Gegeben eine Stelle nach AK1 oder AK2 in einem Link, einem Bild, einer Adresse, Code, einem Code-Block, einer Formel, rohem HTML, der Definition eines Links oder einer Angabe mit dem Schema `reqseq:`, wenn die Nennungen abgefragt werden, dann nennt das Tool sie nicht. Elemente mit einem Status, den das Metamodell als ungültig kennzeichnet ([D-044](reqseq:6adc6922-e6d1-4d0a-9617-83d65c71cf7f?version=n2:ce205554ccf5d3d5)), zählen nicht.
  - key: dqzr
    text: Gegeben mehrere Titel, Synonyme, Kennungen oder Kurz-IDs passen auf dieselbe oder auf sich überschneidende Stellen, wenn die Nennungen abgefragt werden, dann liest das Tool den Text von links nach rechts, nimmt an jeder Stelle die längste und sucht erst nach deren Ende weiter. Es nennt die Stelle einmal mit allen Elementen, auf die die längste passt, ohne das geprüfte Element selbst und ohne Elemente, die in einem der geprüften Texte schon Ziel eines Verweises sind, gleich ob über UUID, Kurz-ID oder Kennung; bleibt keines, entfällt die Stelle, auch für kürzere Titel, Synonyme oder Kennungen darin.
  - key: s206
    text: Gegeben ein Element, wenn seine Nennungen abgefragt werden, dann prüft das Tool seinen Text und die Properties, die das Metamodell als Markdown kennzeichnet. Gegeben stattdessen übergebene Texte, auch mit dem Element, zu dem sie gehören, dann prüft es nur diese Texte. Mehr als 200 übergebene Texte, übergebene Texte mit zusammen mehr als 262 144 Bytes in UTF-8, ein unbekanntes, mehrdeutiges oder nicht lesbares Element und eine Abfrage ohne Element und ohne Texte lehnt es mit einer Meldung ab, die den Grund und gegebenenfalls die Grenze nennt.
  - key: md90
    text: Gegeben gefundene Nennungen, wenn sie ausgegeben werden, dann stehen sie in Lesereihenfolge, bei einem Element in der Reihenfolge aus SR-174 AK3, bei übergebenen Texten in deren Reihenfolge. Jede nennt ihren Text (Text des Elements, Property und Nummer des Eintrags oder Nummer des übergebenen Texts), Anfang und Ende darin (UTF-16-Codeeinheiten ab 0, das Ende hinter dem letzten Zeichen), die Wörter der Stelle und jedes genannte Element mit seinem Repository und damit, ob es über Titel, Synonym, Kennung oder Kurz-ID gefunden wurde. Ohne Nennung ist die Liste leer.
  - key: bywr
    text: Gegeben ein Metamodell, das keiner Property die Bedeutung Synonyme oder keiner die Bedeutung Kennung zuordnet, wenn die Nennungen abgefragt werden, dann findet das Tool sie über die übrigen Angaben und meldet nichts. Gegeben ein Repository des Arbeitsbereichs fehlt lokal (SR-006 AK2), dann kennzeichnet es die Ausgabe als unvollständig.
packages:
  - { id: e8a95bf4-c96c-4c8a-9fa0-7e9bc0dbd5bd, version: n2:8144976caed4daca, title: Element bearbeiten }
verification-method: test
derives-from:
  - { id: 6adc5a7b-397e-498b-85af-6efe6c74b90a, version: n2:5b067372ec3023a1, title: Beim Schreiben verlinken }
  - { id: 6adc5c63-608a-4196-b8c0-3037e8876029, version: n2:341a607c926aaf31, title: Alles ohne Oberfläche bedienbar }
based-on:
  - { id: 6adc78d3-0812-43dc-94fe-7af63b9acd96, version: n2:9ffc865728980f91, title: Bedeutungen und Standardmodell vervollständigt }
  - { id: 6adc6922-e6d1-4d0a-9617-83d65c71cf7f, version: n2:ce205554ccf5d3d5, title: Statuswerte können ungültig sein }
  - { id: 6adc5c64-fe36-4191-85d8-c57756a89310, version: n2:b68c1780920b121b, title: API und MCP-Server neben Kommandozeile und Web-Oberfläche }
status-version: n2:c65d5ad2bf1a00d1
---

Das [Tool](reqseq:6ad4f973-fdb9-461f-8dc4-b73619ba1dac?version=n2:2427cdd2079ee312) muss in Markdown-Texten die Stellen finden, an denen ein [Element](reqseq:6ad4f967-cd5c-4742-9496-c32698d7e56d?version=n2:5b3b2eb814e1b440) genannt ist, ohne dass ein [Verweis](reqseq:6ad4f972-a0e8-4040-b2cd-d5770806ff3e?version=n2:ce000dffd3804c83) darauf steht: über seine [Kennung](reqseq:78218f4c-28a5-448f-a372-ace52b065061?version=n2:6f7744f2cf9ff6e3), seine [Kurz-ID](reqseq:7448a57d-47ad-4f68-bb09-c00b164ead11?version=n2:23b8b86735a54586) oder, wenn sein [Typ](reqseq:6ad4f971-d4ad-432a-8130-eaaa2255dc93?version=n2:94d028822726b266) eine [Property](reqseq:50b5de45-fe86-4668-86fc-70093ecee7fe?version=n2:cbead3cded3e6152) mit der Bedeutung Synonyme hat, über seinen Titel oder ein Synonym.
