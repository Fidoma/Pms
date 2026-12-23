---
title: "PMS: Reservierungen im Belegungsplan"
description: Zimmerreservierungen mit Kunde und mehreren Aufenthaltspositionen anlegen, bearbeiten und dauerhaft stornieren.
---

# PMS: Reservierungen im Belegungsplan

Im **PMS › Belegungsplan** verwaltest du Aufenthalte zentral. Eine separate
Reservierungsliste gibt es nicht. Jede Reservierung gehört zu einem aktiven Kunden
und enthält eine oder mehrere Zimmerpositionen.

Die **Buchungsquelle** gilt für die gesamte Reservierung. Beim Anlegen ist
**Lokal** vorausgewählt. Du kannst die Quelle auch nachträglich ändern.
Intern steht `source` für Lokal (`NULL`), Booking.com (`1`), Airbnb (`2`) oder
Webmail (`3`). Die technische Importkennung bleibt bei einer Änderung erhalten.

## Reservierung anlegen und bearbeiten

1. Wähle **Neue Reservierung**.
2. Suche den **Kunden** nach Name, Kundennummer oder Ort. In derselben Auswahl kannst
   du bei Bedarf einen neuen Kunden anlegen.
3. Wähle in der ersten Position das **Zimmer** und die Zahl der **Personen**. Für den
   Standardartikel übernimmt das PMS den zum Zimmer und zur Belegung passenden Preis.
   Bei einem anderen Artikel übernimmt es dessen aktuellen Preis aus Haben. Der Preis
   bleibt in der Reservierung frei änderbar und wird auch bei späteren Änderungen an
   Zimmerpreis oder Artikel nicht angepasst.
   Trage anschließend **Anreise** und **Abreise** ein.
   Der Abreisetag zählt nicht als Übernachtung
   und kann deshalb schon der Anreisetag der nächsten Reservierung sein.
4. Ergänze bei Bedarf eine Beschreibung. Mit **Position hinzufügen** kannst du weitere
   Zimmer mit eigenen Aufenthaltszeiträumen und Beschreibungen aufnehmen.
5. Wähle **Anlegen**.

Bei Booking.com-Importen wird der Bestätigungscode als Buchungsnummer gespeichert.
Für Booking.com und Airbnb kannst du die Nummer auch manuell eintragen.
Die Suche im Belegungsplan findet vollständige Nummern und Teilstücke.
Lokale Buchungen und Buchungen ohne externe Nummer erhalten eine fortlaufende PMS-Nummer. Unter **Einstellungen**
kannst du ihr Format ändern. `yyyy` steht für das vierstellige Jahr, `yy` für das
zweistellige Jahr und der abschließende Zahlenblock bestimmt die Zählerbreite. So
erzeugt `yyyy-0001` beispielsweise `2026-0001`, `2026-0002` und so weiter. Bei einem
Format mit Jahr beginnt der Zähler im neuen Jahr wieder bei 1.

Über **Bearbeiten** kannst du Kunde und Positionen ändern. Dasselbe Zimmer darf in
einer Reservierung auch mehrfach im gleichen Zeitraum stehen. Zwischen verschiedenen
aktiven Reservierungen verhindert Haben weiterhin überschneidende Belegungen, auch
bei parallelem Speichern.

## Rechnung aus einer Reservierung erstellen

Wähle bei einer aktiven Reservierung **Rechnung erstellen**. Haben legt einen
Rechnungsentwurf für den Kunden an und öffnet ihn zur Kontrolle. Jede
Reservierungsposition wird zu einer Rechnungsposition. Der Artikel bildet die
Positionsbezeichnung. Zimmer, Personenzahl, Anreise, Abreise und die optionale Beschreibung stehen
im Detailfeld darunter. Die Zahl der Übernachtungen zwischen Anreise und Abreise wird
als Menge übernommen. Der in der Reservierung vereinbarte Preis bleibt der Einzelpreis.
Danach öffnet **Rechnung anzeigen** die verknüpfte Rechnung. Wird der Rechnungsentwurf
gelöscht, kann aus der Reservierung wieder eine neue Rechnung erstellt werden. Mit
**Jetzt festschreiben** wird der Entwurf ohne Zahlung und ohne automatischen
E-Mail-Versand abgeschlossen. Die Rechnung bleibt offen; ihr PDF kann anschließend
angezeigt, gedruckt oder manuell versendet werden. Vor dem Festschreiben fragt das
PMS noch einmal nach, da die Reservierung danach nicht mehr bearbeitet werden kann.

## Dauerhaft stornieren

Wähle **Stornieren** und bestätige Kunde, Zimmer und Anzahl der Positionen im Dialog. Die Reservierung
bleibt unter **Storniert** nachvollziehbar, kann aber nicht wiederhergestellt oder
bearbeitet werden. Ihr Zeitraum steht danach wieder für neue Reservierungen zur
Verfügung.
