---
id: 3d5793a1-a4d5-493c-892b-c1b1dded5eca
type: decision
status: accepted
title: Nachweisstatus je Akzeptanzkriterium
spec-id: D-072
based-on:
  - { id: 6adc58f5-a349-4870-af2f-971ec1cee679, version: n2:7ad54b00f062ca52, title: Ein offenes Format für Nachweis-Datensätze }
---

Ein Requirement gilt erst als nachgewiesen, wenn für jedes seiner in der Sicht geltenden Akzeptanzkriterien ([D-020](reqseq:6adc5316-641d-4817-964e-8803a78ac710?version=n2:f4fd463e92f19776)) der neueste Datensatz zur aktuellen Fassung bestanden ist. Fehlt für ein Akzeptanzkriterium ein solcher Datensatz, ist das Requirement nicht nachgewiesen; ob es offen, veraltet oder nicht bestanden ist, legt [SR-031](reqseq:6adc6c43-5d42-4c01-8c55-f332cc90a529?version=n2:14b8cf5df1f03bde) fest (der Vorrang folgt dem gebauten Verhalten), und das Tool zeigt, wie viele seiner Akzeptanzkriterien schon nachgewiesen sind.

Jedes Akzeptanzkriterium hat einen Kriterienschlüssel: kurz, in der Element-Datei gespeichert, eindeutig im Requirement und unverändert, auch wenn Akzeptanzkriterien eingefügt, verschoben oder entfernt werden. Angezeigt wird es mit seiner Nummer, der Position in der Liste, gezählt ab 1 (AK1, AK2 …), sodass die Nummern lückenlos sind. Ein Datensatz kann ein oder mehrere Akzeptanzkriterien über ihre Kriterienschlüssel nennen. Die Kriterienschlüssel der aktuellen Fassung stehen in der Element-Datei, die einer älteren Fassung im neuesten Commit, in dem das Requirement diese Fassung hat. Ein Datensatz, der ein Akzeptanzkriterium über seine Nummer nennt, gilt weiter, wie er abgelegt wurde ([D-076](reqseq:e4ccf89c-0e6f-4cd4-8632-c1c8d8e2f80c?version=n2:af355f34c41afbd7)); die Nummer ist die Position in der Fassung, die er nennt. Welche Property eines Requirements die Akzeptanzkriterien enthält, legt das Metamodell über eine fest eingebaute Bedeutung fest. Ein Datensatz, der kein Akzeptanzkriterium nennt, gilt für alle Akzeptanzkriterien, etwa ein Prüfprotokoll über das ganze Requirement. In einer Sicht gilt er für die dort geltenden; gilt dort keines, zählt das Requirement wie eines ohne Akzeptanzkriterien. Ausgaben zeigen weiter alle Akzeptanzkriterien mit ihren Nummern und kennzeichnen die, die in der Sicht nicht gelten. Bei automatischen Tests nennt der Testname den Kriterienschlüssel, und die Kommandozeile übernimmt ihn beim Ergänzen.

Nachweise altern nicht mit der Zeit. Ein Datensatz gilt, bis sich die Fassung des Requirements ändert.

Grund: Ein Requirement darf nicht als nachgewiesen erscheinen, solange eines seiner Akzeptanzkriterien nie geprüft wurde. Ein Test nennt sein Akzeptanzkriterium über den Kriterienschlüssel, weil eine Nummer nach dem Einfügen oder Verschieben still auf ein anderes Akzeptanzkriterium zeigen würde; feste Nummern mit Lücken würden Nutzer für einen Fehler halten.
