---
title: "PMS: Belegungsplan"
description: >-
  Zimmer und Reservierungen im grafischen Belegungsplan überblicken und neue
  Aufenthalte direkt aus einem freien Zeitraum anlegen.
---

# PMS: Belegungsplan

Der Belegungsplan zeigt die Zimmer zeilenweise und die Kalendertage als Spalten.
Jeder Balken steht für eine Reservierungsposition. Eine Reservierung mit mehreren
Zimmern erscheint deshalb in mehreren Zeilen.

Er ist die zentrale PMS-Arbeitsoberfläche. Über die Toolbar legst du Reservierungen
und Zimmer an, suchst nach Gast oder Reservierungskennung und öffnest die
PMS-Einstellungen. Der Button **Hotelstatistik** öffnet die betriebswirtschaftliche
Gesamtsicht; daneben bleibt die amtliche Tourismusstatistik erreichbar.

## Belegungen lesen

Der linke Rand eines Balkens zeigt den Reservierungsstatus:

- Grün: bestätigt
- Rot: storniert

Der schmale Streifen oben zeigt den Abrechnungsstand. Grün bedeutet bezahlt, Grau
bedeutet nicht berechnet, Entwurf oder offen. Im Balken stehen der Kundenname sowie
Reservierungs- und Abrechnungsstatus. Weitere Angaben zeigt der Hinweis beim
Darüberfahren.

Wochenenden sind im Raster abgesetzt. Der heutige Tag ist im Kopf mit einem roten
Punkt hervorgehoben. Der Plan startet einige Tage vor heute und lässt sich
horizontal sowie vertikal scrollen.

## Reservierung öffnen

Ein Klick auf einen Balken öffnet die zugehörige Reservierung in einem Slide-over.
Dort siehst du Gast, Status, Zimmer, Aufenthaltsdaten, Nächte, Betrag und
Rechnungsverknüpfung. Aktive Reservierungen lassen sich direkt bearbeiten,
stornieren oder in eine Rechnung übernehmen. Stornierte Reservierungen bleiben im
Plan nachvollziehbar, können aber nicht bearbeitet werden.

Unter dem Raster steht dieselbe Belegung zusätzlich als Liste. Sie ist besonders
auf kleinen Bildschirmen und für die Tastaturbedienung gedacht.

## Reservierung anlegen

Ziehe im Raster über einen freien Zeitraum in der Zeile des gewünschten Zimmers.
Das Formular übernimmt Zimmer, Anreise und Abreise. Ergänze anschließend Kunde,
Artikel und Preis.

Der Button **+ Reservierung** öffnet dasselbe Formular ohne Vorbelegung. Diese
Variante steht immer zur Verfügung, auch ohne Maus oder grafische Zeitraumsauswahl.

## PMS-Einstellungen

Über das Zahnrad in der Toolbar wählst du einen **Standardartikel** aus dem aktiven
Artikelkatalog. Haben trägt diesen Artikel und seinen aktuellen Preis automatisch
in jede Position einer neuen Reservierung ein, auch wenn du weitere Positionen
hinzufügst. Die Auswahl bleibt vor dem Speichern der Reservierung änderbar.

Die Einstellung wirkt nur auf neue Reservierungen. Bestehende Reservierungen
behalten ihren vereinbarten Artikel und Preis; spätere Preisänderungen im
Artikelkatalog verändern sie ebenfalls nicht. Mit **Kein Standardartikel** schaltest
du die Vorbelegung wieder aus.

## Zimmer verwalten

**+ Zimmer** öffnet das vorhandene Zimmerformular als Dialog. Ein Klick auf eine
Zimmerbezeichnung im Plan oder im Zimmerstatus öffnet die Zimmerdetails im
Slide-over. Die Zimmerakte zeigt für den gewählten Zeitraum Umsatz, Übernachtungen,
Auslastung und Stornierungen sowie ADR, RevPAR, Umsatzentwicklung, umsatzstärkste
Kunden und die letzten Reservierungen. Ein Klick auf eine Reservierung öffnet deren
vorhandenen Slide-over. Zimmerstamm und Housekeeping-Status lassen sich weiterhin
direkt dort bearbeiten; die Archivierung steht unter **Weitere Aktionen**.

Als Zimmerumsatz zählen ausschließlich Nettobeträge festgeschriebener Rechnungen,
deren Positionen noch eindeutig den Reservierungspositionen entsprechen.
Festgeschriebene Stornos und Korrekturen werden mit ihrem negativen Betrag
berücksichtigt. Entwürfe oder nachträglich strukturell abweichende Rechnungen
erzeugen keine geschätzten Zimmerumsätze. Die Umsatzentwicklung verteilt einen
eindeutig zugeordneten Betrag centgenau auf die Übernachtungen. Bereits vergangene
und künftig geplante Nächte werden getrennt ausgewiesen.

Unterhalb des Plans zeigt der **Zimmerstatus** links saubere Zimmer und rechts
Zimmer, die zu reinigen sind. Ein Klick verschiebt das Zimmer direkt in die jeweils
andere Gruppe. Beim Laden des Belegungsplans werden Zimmer mit einer nicht
stornierten Abreise am heutigen Tag automatisch als zu reinigen markiert. Wird ein
solches Zimmer noch am Abreisetag als sauber markiert, setzt ein erneutes Laden des
Belegungsplans den Status wieder auf zu reinigen.

## Hotelstatistik

Die Hotelstatistik bündelt die Kennzahlen aller aktiven Zimmer im gewählten
Zeitraum. Sie zeigt den eindeutig zugeordneten Netto-Hotelumsatz, belegte und
verfügbare Zimmernächte, Auslastung und Stornierungen sowie ADR, RevPAR und die
durchschnittliche Aufenthaltsdauer. Umsatzentwicklung, umsatzstärkste Zimmer und
Top-Kunden helfen beim Vergleich, ohne den Belegungsplan zu verlassen.

Mehrzimmerreservierungen zählen je Zimmernacht, eine stornierte Reservierung aber
nur einmal. Archivierte Zimmer fließen nicht in die aktuelle Hotelkapazität ein.
Für den Umsatz gelten dieselben Regeln wie in der Zimmerakte: Entwürfe und nicht
eindeutig zuordenbare Rechnungen werden nicht geschätzt.

Der Belegungsplan ändert Reservierungen nicht per Drag-and-drop. Zimmer und Zeitraum
werden weiterhin im Reservierungsformular bearbeitet, wo Haben auch eine mögliche
Doppelbelegung prüft.
