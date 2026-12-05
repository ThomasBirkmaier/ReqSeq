---
id: 5496fb70-2008-4e3a-861f-f7eac225c6f3
type: system-requirement
status: approved
title: Akzeptanzkriterien mit Kriterienschlüssel und Nummer ausgeben
spec-id: SR-205
rationale: "Tests nennen einzelne Akzeptanzkriterien. Eine Nummer würde nach dem Einfügen oder Verschieben still auf ein anderes Akzeptanzkriterium zeigen, und feste Nummern mit Lücken würden Nutzer für einen Fehler halten. Deshalb trägt jedes Akzeptanzkriterium einen festen Kriterienschlüssel, und angezeigt wird die Position.\n\nAK5: Der Datenexport nennt die Sichten nur bei Requirements, bei denen ein Akzeptanzkriterium eine Gültigkeit trägt, damit er bei großen Beständen (N-036) nicht für jedes Akzeptanzkriterium jedes Requirements die Sichten aufführt (#2782)."
requirement-type: interface
acceptance-criteria:
  - key: npsp
    text: Gegeben ein Requirement mit Akzeptanzkriterien, wenn es abgefragt wird (Kommandozeile, API, MCP), dann liefert das Tool zu jedem Akzeptanzkriterium Kriterienschlüssel, Nummer, Text und den Bezug für einen Testnamen, etwa `[SR-036/AK-k7f3]`, mit der Kennung des Requirements oder, ohne Kennung, seiner Kurz-ID. Ein Akzeptanzkriterium ohne Kriterienschlüssel oder mit einem Kriterienschlüssel, den ein anderes Akzeptanzkriterium des Requirements auch trägt, hat keinen Bezug; die Meldung aus SR-204 AK7 nennt die Abhilfe. Lässt sich die Kennung aus einem Testnamen nicht zurücklesen (sie enthält `/`, `[` oder `]`, ist leer oder ist bei zwei Typen von Elementen vergeben), steht im Bezug statt ihrer die Kurz-ID. Die Kurz-ID bleibt auch, wenn sie der Kennung eines anderen Elements gleicht; der Bezug wird dann als mehrdeutig aufgelöst (`ref.ambiguous`).
  - key: m2vv
    text: Gegeben eine Ausgabe nennt ein Akzeptanzkriterium, etwa im Nachweisstatus, in den Datensätzen, in einer Baseline oder im Datenexport, wenn sie erzeugt wird, dann nennt sie Kriterienschlüssel, Nummer und Text; die Nummer ist die Position in der Fassung, deren Akzeptanzkriterien gezählt werden, ein Kriterienschlüssel, den diese Fassung nicht hat, erscheint ohne Nummer mit dem Text aus der Fassung, die der Datensatz nennt, und ein Akzeptanzkriterium, das ein Datensatz über seine Nummer nennt und das in der genannten Fassung keinen Kriterienschlüssel hat, erscheint mit dieser Nummer und dem Text aus dieser Fassung, ohne Kriterienschlüssel.
  - key: wyyz
    text: Gegeben Akzeptanzkriterien wurden eingefügt, verschoben oder entfernt, wenn sie angezeigt werden, dann sind ihre Nummern lückenlos von 1 an.
  - key: ndnj
    text: Gegeben ein Bezug mit Kriterienschlüssel, etwa `[SR-036/AK-k7f3]` aus einem fehlgeschlagenen Test, wenn er aufgelöst wird (Kommandozeile, API, MCP), dann nennt das Tool Requirement, Nummer und Text des Akzeptanzkriteriums.
  - key: wwx0
    text: Gegeben ein Akzeptanzkriterium trägt eine Gültigkeit, wenn eine Ausgabe es nennt (AK1, AK2), dann nennt sie auch seine Gültigkeit. Der Datenexport (`data.export`) nennt zu jedem Akzeptanzkriterium eines Requirements, von dessen Akzeptanzkriterien mindestens eines eine Gültigkeit trägt, die Sichten, in denen es gilt, wie `element.get` (SR-261 AK2); eine Gültigkeit, zu der die Prüfung einen Fehler nach SR-261 AK4 meldet, zählt für diese Bedingung nicht. Bei jedem anderen Requirement nennt er keine Sichten je Akzeptanzkriterium; dort gilt jedes Akzeptanzkriterium in den Sichten, in denen das Requirement steht (D-020, SR-261 AK4). Der Nachweisstatus kennzeichnet ein Akzeptanzkriterium nach SR-031 AK16; Suche und ReqIF-Export kennzeichnen nicht. Die Nummern bleiben in jeder Ausgabe die des Requirements (AK3).
packages:
  - { id: ed14d465-fd3f-4188-992b-3ff7af8595af, version: n2:42294a7722f821a6, title: Nachweis und Abdeckung }
verification-method: test
derives-from:
  - { id: 6ad49bf3-78bf-4ed8-9311-04142d2988ac, version: n2:3c28eb663e715c27, title: Nachweisstatus aus anderen Werkzeugen }
  - { id: 6ad39e3f-89cc-42d3-9499-8cfa89caf73c, version: n2:b6a8d4281d1101b3, title: Wenig Aufwand für Werkzeuganbindung }
based-on:
  - { id: 3d5793a1-a4d5-493c-892b-c1b1dded5eca, version: n2:535cf4fa5aa0c34e, title: Nachweisstatus je Akzeptanzkriterium }
---

Das Tool muss zu jedem Akzeptanzkriterium Kriterienschlüssel, Nummer und Text ausgeben und einen Bezug für Testnamen liefern, der auf das Akzeptanzkriterium zeigt, auch wenn sich seine Nummer ändert.
