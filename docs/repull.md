# Booking.com über Repull

Die Integration ist standardmäßig aus. Sie verarbeitet ein Booking.com-Hotel je PMS-Installation und bis zu fünf aktive PMS-Zimmer. Die REST-Aufrufe lesen Verbindungen, Hotel und Reservierungen. Es gibt keinen Rückkanal für Preise, Verfügbarkeiten, Änderungen oder Stornos. Eine Direktbuchung im PMS sperrt damit **kein** Zimmer auf Booking.com.

## Einrichtung über die Serverumgebung

Die Verbindung und die Zuordnung der Booking.com-Kategorien zu Listings erfolgen in Repull Connect. Die PMS-Einstellungen zeigen nur den Status und **Jetzt synchronisieren**. Jeder mit Zugriff auf das PMS kann den Abgleich starten. Den Zugriff auf das PMS auf berechtigte Personen beschränken.

| Variable | Bedeutung |
| --- | --- |
| `REPULL_MODE` | `off` (Standard), `live` oder `sandbox` |
| `REPULL_API_KEY` | API-Schlüssel des Repull-Workspace |
| `REPULL_HOTEL_ID` | Numerische Booking.com-Hotel-ID für den Livebetrieb |
| `REPULL_ROOM_MAPPING` | JSON mit PMS-Zimmernummern als Schlüsseln und Repull-Listing-IDs als Zeichenketten, z. B. `'{"101":"42","102":"42"}'` |
| `REPULL_WEBHOOK_SECRET` | Optionaler Signaturschlüssel für automatische Updates |

Nach Änderungen den App-Container neu erstellen. Beim Öffnen der Einstellungen prüft das PMS die Verbindung und die Zuordnung. Der manuelle Live-Abgleich prüft alle Kategorien und Zimmerzahlen, speichert die aufgelösten Zimmer-IDs als Arbeitskopie und verarbeitet laufende und zukünftige Aufenthalte mit Abreise nach heute (Berlin). Ohne Webhook ist nur der manuelle Abruf aktiv. Die Übertragung an Haben muss für neue Gastkontakte eingerichtet sein.

Im Sandbox-Modus öffnet die Statusprüfung den Demo-Workspace. Der Abruf nutzt `platform=booking&limit=5` ohne Folgeseiten. Die Zuordnung muss zum Demo-Workspace passen. **Jetzt synchronisieren** übernimmt diese Buchungen einschließlich Stornos in echte PMS-Zimmer und legt gegebenenfalls Haben-Kontakte an. Fremdwährungen werden ohne EUR-Preis abgewiesen. Die Sandbox hat einen eigenen externen Buchungsschlüssel.

## Automatische Updates

Den Tarif und die Anbieterrechte bei Repull vor der Freigabe prüfen. Statusprüfung, Abgleich und Webhook-Verarbeitung verbrauchen API-Aufrufe.

Über einen separaten öffentlichen HTTPS-Host ausschließlich den Webhook freigeben. Bei Repull ein [Workspace-Webhook-Abonnement](https://repull.dev/docs/manage-webhooks) über `POST /v1/webhooks` mit Bearer-Key einrichten. Kein Booking.com-spezifisches Abonnement verwenden.

```json
{
  "url": "https://hooks.example.org/api/webhooks/repull",
  "events": ["reservation.created", "reservation.updated", "reservation.cancelled"]
}
```

Den einmalig zurückgegebenen Wert `signing_secret` als `REPULL_WEBHOOK_SECRET` setzen und den Container neu erstellen. Über `POST /v1/webhooks/{id}/ping` die Zustellung testen und **Jetzt synchronisieren** ausführen. Erst nach gültigem Ping und geprüfter Zuordnung werden Webhook-Buchungen verarbeitet. Nach Änderungen an Schlüsseln, Hotel oder Zuordnung beide Schritte wiederholen. Zum Abschalten das Abonnement bei Repull pausieren und `REPULL_MODE=off` setzen.

## HTTPS-Beispiel für Caddy

Separater Host mit DNS und TLS, internes App-Ziel anpassen. Andere öffentliche Weiterleitungen auf die PMS-App ausschließen.

```caddyfile
hooks.example.org {
    @repull {
        method POST
        path /api/webhooks/repull
    }
    handle @repull {
        request_body {
            max_size 1MB
        }
        reverse_proxy pms-app:3000
    }
    handle {
        respond 404
    }
}
```

Keine Request-Bodies, Signaturen, Tokens oder Connect-URLs protokollieren. [Signaturprüfung](https://repull.dev/docs/verify-webhook-signatures) erfolgt am unveränderten Body mit HMAC-SHA256 und fünf Minuten Zeittoleranz. Serveruhr synchronisieren. Ein unsignierter POST bei vollständiger Konfiguration muss 401 liefern, andere Pfade am öffentlichen Host 404.

## Betrieb und Konflikte

- Der Server speichert die stabile Event-ID, Hotel, Art, Repull-Reservierungs-ID, Versuche, Fehler, Versionszeitpunkt und gegebenenfalls Kontakt-ID in PostgreSQL. Die HTTP-Bestätigung bedeutet dauerhafte Annahme. Der Server startet sofort die Verarbeitung und prüft während des Betriebs alle 15 Sekunden lokal auf fällige Aufträge. Keine periodischen Repull-Abfragen. Bei vorübergehenden Fehlern bis zu acht Versuche mit wachsendem Abstand, danach manuell erneut prüfen.
- Der jeweils aktuelle Stand kommt aus `reservations.get`. Ältere Versionen überschreiben keine neueren. Der vorhandene Schlüssel aus `booking:<Hotel-ID>` und Repull-ID schützt vor Dubletten. Die Booking.com-Bestätigungsnummer wird als Buchungsnummer gespeichert. Gast, Gesamtpreis, Währung und Wünsche stehen in der Positionsbeschreibung. Der Gast wird als Haben-Kontakt angelegt. Bei nicht glatt teilbarem Nachtpreis wird der genaue EUR-Gesamtpreis als eine Pauschale übernommen.
- PostgreSQL verhindert Überschneidungen. Bei Kategorien prüft das PMS zuerst das bisherige Zimmer, dann weitere zugeordnete Zimmer. Ohne freie Zuordnung, bei fehlenden Daten, Fremdwährung oder Änderungen mit bereits verknüpfter Rechnung erscheint ein Fehler. Der Belegungsplan zeigt beim Laden die Anzahl, die Einstellungen zeigen den jüngsten offenen Fehler. Zuordnung und Belegung prüfen, dann **Jetzt synchronisieren** wählen. Bei bereits abgereisten Gästen das Auftragsprotokoll separat prüfen. Offene Konflikte reservieren kein zusätzliches Zimmer. Rechnungen und Zahlungen separat prüfen. [Stornos nur innerhalb Repulls](https://repull.dev/docs/webhooks/reservation-cancelled) lassen die lokale Buchung bis zur Kanalbestätigung bestehen.
- Keine vollständigen Webhook-Payloads im Auftragsprotokoll. Zugang, Backups, Aufbewahrung und Löschung der Buchungs- und Kontaktinformationen sowie Auftragsverarbeitung mit Repull und Haben betrieblich regeln. Das Ereignisprotokoll hat keine automatische Löschfrist. Beim Bereinigen Dublettenschutz und letzten Versionsstand erhalten.

## Dateien und Prüfung

- `package.json`, `bun.lock` – SDK und PGlite für Tests. `.env.example`, `compose.yml` – Servervariablen.
- `src/server/schema.ts`, `drizzle/0014_repull.sql`, `drizzle/meta/0014_snapshot.json`, `drizzle/meta/_journal.json` – Konfiguration und Auftragsprotokoll.
- `src/server/repull/adapter.ts`, `admin.ts`, `webhook.ts`, `sync.ts` – SDK, Verwaltung, Empfang und Verarbeitung. `src/server.ts` – Wiederholungen. `src/server/pms/reservations.ts` – typisierter Belegungskonflikt.
- `src/routes/api/webhooks/repull.ts`, `src/routeTree.gen.ts`, `src/server/functions/repull.ts` – Endpunkt, Router und Serverfunktionen für Status und Abgleich.
- `src/components/pms/PmsSettingsForm.tsx`, `src/components/pms/RepullSettings.tsx`, `src/routes/index.tsx` – Einstellungen und Fehlerhinweis.
- `src/server/repull/repull.test.ts` – simulierte Zustellungen, SDK mit gemocktem HTTP, Haben-Fixtures und PostgreSQL-Migrationen in PGlite. Die Einzelverbindung im Test ersetzt die äußere Worker-Sperre. Parallelbetrieb und echte Providerzustellung vor Freigabe in einer Testumgebung prüfen. `docs/repull.md` – diese Anleitung.

Tests mit `bun run test` und `bun run typecheck` in einer Testkonfiguration ausführen. Für die bestehende Testsuite lokale Dummy-Werte für DATABASE_URL, HABEN_API_URL, HABEN_WEB_URL und HABEN_API_TOKEN verwenden. Keine Produktivschlüssel erforderlich.
