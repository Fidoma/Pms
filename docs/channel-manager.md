# Buchungskanäle im PMS

## Homepage

Der [Homepage-Adapter](zimmerverfuegbarkeit.md) beantwortet eingehende Verfügbarkeitsanfragen direkt aus dem PMS-Bestand. Er benötigt weder die Booking.com-Zimmerzuordnung noch einen laufenden Abruf beim externen Channel Manager. Beide Kanäle werten dieselben bestätigten, nicht stornierten Positionen aus. Die Homepage berücksichtigt auch importierte Booking.com-Aufenthalte. Beim Rückmelden an Booking.com bleiben die eigenen Buchungen dieses Hotels ausgenommen.

## Booking.com über den lokalen Channel Manager

Die PMS-Einstellungen zeigen **Booking.com · Channel Manager** und **Jetzt synchronisieren**. Die Kommunikation für Booking.com erfolgt ausschließlich vom PMS-Server zum separaten Channel Manager. Beide Container benötigen das gemeinsame Docker-Netz `pms-services`. In der Entwicklung verwenden wir `compose.yml` und `compose.dev.yml`. Auf dem Produktivserver muss der PMS-Container ebenfalls mit diesem Netzwerk verbunden sein.

| PMS-Variable | Wert |
| --- | --- |
| `CHANNEL_MANAGER_URL` | `http://channel-manager:3030/api/pms` im gemeinsamen Docker-Netz |
| `CHANNEL_MANAGER_TOKEN` | Zufälliges gemeinsames Geheimnis mit mindestens 32 Zeichen, z. B. aus `openssl rand -hex 32` |

Das Token auf beiden Seiten setzen und die Container neu erstellen. Es gehört weder in Browser-Variablen noch in die URL. Den Zugriff auf beide Anwendungen und das Docker-Netz einschränken. Das PMS hat keine eigene Benutzeranmeldung.

## Datenfluss

Der Channel Manager verwaltet den Anbieterzugang, die externe Hotel-ID und die Zimmerkategorie. Die aktuelle Installation unterstützt eine Booking.com-Kategorie. Unter **Einstellungen → Zimmer für Booking.com** genau so viele aktive Zimmer auswählen, wie das Listing Einheiten hat, und speichern. Die Zahl der an einem bestimmten Tag freien Zimmer ändert diese Vorgabe nicht. Das PMS speichert die internen Zimmer-IDs. Nur diese Zimmer zählen für neue Buchungszuweisungen und den Belegungsabgleich. Bestehende Reservierungen bleiben unverändert. Bei fehlenden oder archivierten Zimmern die Zuordnung aktualisieren.

Der Server sendet authentifizierte POST-Anfragen an die interne Schnittstelle. Beim Öffnen der Einstellungen prüft er die Verbindung. Beim manuellen Abgleich liest der Manager alle Seiten der noch laufenden und zukünftigen Buchungen. Die Verarbeitung erfolgt in Gruppen von bis zu 30 Aufträgen. Der PMS-Server fragt alle 30 Sekunden lokal nach neuen Ereignissen und verarbeitet fällige Aufträge. Im Leerlauf erfolgt dafür kein Anbieterabruf. Bei Verbindungsfehlern bleiben bereits gespeicherte Aufträge erhalten.

Der Manager nimmt signierte Webhooks an und hält Reservierungsereignisse bis zur Empfangsbestätigung vor. Das PMS bestätigt erst nach der Speicherung. Eine wiederholte Zustellung derselben Ereignis-ID erzeugt keinen zweiten Auftrag. Für jede Buchung liefert der Manager den aktuellen Stand. Die Schlüssel aus Hotel-ID und externer Reservierungs-ID, die Buchungsnummern und die bisherigen Datenbanktabellen bleiben erhalten. Es ist keine Neuübernahme bestehender Buchungen nötig.

Das PMS übernimmt EUR-Preise und Gäste, legt bei Bedarf Haben-Kontakte an und sucht ein freies Zimmer. Bei Belegungskonflikten, Fremdwährungen oder bereits verknüpften Rechnungen den angezeigten Fehler klären und erneut synchronisieren.

## Verfügbarkeit

Das PMS sendet die Zahl lokal belegter Zimmer je Nacht, ohne Namen oder Kontaktdaten. Abreise- und stornierte Nächte zählen nicht. Bereits aus demselben Booking.com-Hotel importierte Buchungen werden nicht noch einmal abgezogen. Frühere Sandbox-Importe belegen weiterhin echte PMS-Zimmer. Vor einer automatischen Veröffentlichung die Daten prüfen.

Der Manager zeigt die Belegung im Kalender und prüft manuell eingegebene Verkaufszahlen. Automatische Anbieteränderungen sind im Entwicklungsbetrieb deaktiviert. Konfiguration, Webhook und Freigabe sind in LOCAL.md im separaten Channel-Manager-Projekt dokumentiert. Ausschließlich dessen Webhook darf später öffentlich weitergeleitet werden. Der frühere Webhook im PMS existiert nicht mehr.
