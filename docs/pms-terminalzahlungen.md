---
title: "PMS: Terminalzahlungen"
description: Lokale Historie und Statusprüfung der vom PMS gestarteten Terminalzahlungen.
---

# PMS: Terminalzahlungen

Die Seite **Terminalzahlungen** ist unter `/terminalzahlungen` erreichbar. Sie liest
ausschließlich aus der PMS-Tabelle `pms_terminal_payment_attempts`. Haben bleibt ein
externes Rechnungsmodul und stellt für diese Historie weder Daten noch Endpunkte bereit.

Beim Start einer Zahlung speichert PMS vor dem Gateway-Aufruf Zahlungs-ID,
Rechnungs-ID, Rechnungsnummer, Kunde und Betrag. Antworten und spätere Statusänderungen
des ZVT-Gateways aktualisieren denselben lokalen Datensatz. Dadurch bleiben auch
abgebrochene, fehlgeschlagene und ungeklärte Vorgänge nachvollziehbar.

Die Historie bietet Suche nach Rechnungsnummer, Kunde oder Zahlungs-ID,
Status- und Zeitraumfilter, Seitennavigation, Kennzahlen und eine Detailansicht.
Simulatorerfolge sind als nicht produktiv gekennzeichnet und zählen nicht als
erfolgreiche Zahlungen.

## Status erneut prüfen

**Status erneut prüfen** liest ausschließlich `GET /zahlungen/{zahlungsId}` beim
ZVT-Gateway und aktualisiert danach den vorhandenen PMS-Datensatz. Die Aktion startet
niemals eine zweite Zahlung. Ein nicht erreichbares Gateway oder uneindeutiges Ergebnis
bleibt als `unknown` gespeichert und sperrt weiterhin einen erneuten Zahlungsstart.

## Abgrenzung zu Haben

PMS erzeugt aus der Historie keine Buchung oder Zahlungszuordnung in Haben. Der
Zahlungsabgleich der externen Rechnung bleibt unabhängig davon in Haben. Der Link
**Rechnung anzeigen** wird lediglich aus der bekannten Rechnungs-ID und der öffentlichen
Haben-Adresse gebildet.
