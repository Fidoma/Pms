---
title: "PMS: Terminalzahlungen"
description: Lokale Historie und Statusprüfung der vom PMS gestarteten Terminalzahlungen.
---

# PMS: Terminalzahlungen

Die Seite **Terminalzahlungen** ist unter `/terminalzahlungen` erreichbar. Sie liest
ausschließlich aus der PMS-Tabelle `pms_terminal_payment_attempts`. Haben bleibt ein
externes Rechnungsmodul und stellt für diese Historie weder Daten noch Endpunkte bereit.
Der Rechnungsstatus im PMS richtet sich ausschließlich nach Habens `listStatus`;
Habens `paid` und `open` werden unverändert als bezahlter und offener Betrag angezeigt.
`paymentMethod: bereits_bezahlt` und `paidVia` sind kein Ersatz für eine Zahlungszuordnung
und ändern den angezeigten Rechnungsstatus nicht.

Beim Start einer Zahlung speichert PMS vor dem Gateway-Aufruf Zahlungs-ID,
Rechnungs-ID, Buchungsreferenz, Kunde und Bruttobetrag des Rechnungsentwurfs. Antworten
und spätere Statusänderungen des ZVT-Gateways aktualisieren denselben lokalen Datensatz. Dadurch bleiben auch
abgebrochene, fehlgeschlagene und ungeklärte Vorgänge nachvollziehbar.

Die Historie bietet Suche nach Rechnungsnummer, Kunde oder Zahlungs-ID,
Status- und Zeitraumfilter, Seitennavigation, Kennzahlen und eine Detailansicht.
Simulatorerfolge bleiben in der PMS-Historie als nicht produktiv gekennzeichnet. Für den
vollständigen Testablauf schließen sie den Rechnungsentwurf jedoch ebenfalls ab und werden
in Haben sichtbar als `Kartenterminal (ZVT-Simulator)` vermerkt.

Nach einer real erfolgreichen Terminalzahlung setzt PMS einen Rechnungsentwurf über die
Haben-API auf `bereits_bezahlt`, hinterlegt `Kartenterminal (ZVT)` und das Zahlungsdatum
und schreibt den Entwurf anschließend ohne E-Mail-Versand fest. Die von Haben vergebene
Rechnungsnummer wird in die lokale Zahlungshistorie übernommen. Beim produktiven Terminal
beginnt der Zahlungsweg mit `Kartenterminal (ZVT)`, beim Simulator eindeutig mit
`Kartenterminal (ZVT-Simulator)`. Liefert das Terminal eine Quittungsnummer, ergänzt PMS
sie als `Bon-ID`; andernfalls wird die eindeutige `Transaktions-ID` aus der ZVT-Antwort
verwendet. Die interne PMS-Zahlungs-ID wird nicht als Terminalreferenz ausgegeben.

## Prüfung der Kundenanschrift

Vor dem Zahlungsstart liest PMS die zum Rechnungsentwurf gehörende Kundenanschrift über
die Haben-API. Straße, PLZ, Ort und zweistelliger Ländercode müssen vorhanden sein. Bei
fehlenden Angaben bleibt die Zahlung gesperrt und die Rechnungsansicht bietet den
PMS-Dialog **Kundenanschrift ergänzen** an. Das Speichern aktualisiert den zugehörigen
Rechnungskunden im Hintergrund über die API; Haben muss dafür nicht geöffnet werden.

Dieselbe Prüfung läuft serverseitig unmittelbar vor Terminal- oder Barzahlung erneut. Ein
manipulierter oder veralteter Browser kann die Sperre deshalb nicht umgehen und es wird
keine Zahlung abgeschlossen, solange die Anschrift unvollständig ist.

## Status erneut prüfen

**Status erneut prüfen** liest ausschließlich `GET /zahlungen/{zahlungsId}` beim
ZVT-Gateway und aktualisiert danach den vorhandenen PMS-Datensatz. Die Aktion startet
niemals eine zweite Zahlung. Ein nicht erreichbares Gateway oder uneindeutiges Ergebnis
bleibt als `unknown` gespeichert und sperrt weiterhin einen erneuten Zahlungsstart.
War die Kartenzahlung bereits erfolgreich, aber Haben vorübergehend nicht erreichbar,
wiederholt die Statusprüfung nur die Zuordnung und das Festschreiben in Haben – nicht die
Kartenzahlung.

## Abgrenzung zu Haben

PMS verwaltet Kartenterminal- und Barzahlungen über einen gemeinsamen Zahlungsdialog:
Kartenzahlungen laufen weiterhin über ZVT;
bei Barzahlung verlangt PMS den vollständigen Rechnungsbetrag, setzt den Zahlungsweg in
Haben auf `bar` und schreibt den Entwurf ohne E-Mail-Versand fest. Teilzahlungen werden
nicht angeboten, weil Habens Modell `bereits_bezahlt` nur die vollständig bezahlte
Rechnung abbildet. Überweisungen werden weiterhin ausschließlich in Haben verwaltet.
Auch bereits festgeschriebene Rechnungen werden nicht nachträglich im PMS bezahlt, weil
Haben dafür keinen Zahlungsendpunkt bereitstellt.
Rechnungsdaten und das Original-PDF bleiben Eigentum des unveränderten Haben-Moduls; PMS
greift nur über dessen API darauf zu.
