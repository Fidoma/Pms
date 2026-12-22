# Booking.com über Repull

Die Integration ist standardmäßig aus. Sie verarbeitet ein Booking.com-Hotel je PMS-Installation und bis zu fünf aktive PMS-Zimmer. Die REST-Aufrufe lesen Verbindungen, Hotel und Reservierungen. Nur ein ausdrücklicher Klick startet eine Connect-Sitzung. Es gibt keinen Rückkanal für Preise, Verfügbarkeiten, Änderungen oder Stornos. Eine Direktbuchung im PMS sperrt damit **kein** Zimmer auf Booking.com.

## Booking.com aus der Sandbox übernehmen

Mit REPULL_API_KEY in den PMS-Einstellungen unter Integrationen → Channel Manager →
Repull unter **Sandbox · Testbuchungen** auf **Buchungen abrufen** klicken. Die [Sandbox](https://repull.dev/docs/agents)
wird beim ersten Abruf geöffnet. Jeder Abruf verwendet genau eine Reservierungsseite
mit `platform=booking&limit=5`. Repull liefert die spätesten Anreisen zuerst.
Die fünf zuletzt erstellten Reservierungen sind damit nicht garantiert.

Zimmer je Buchung auswählen und bei Fremdwährung den EUR-Gesamtpreis eintragen.
Der Originalbetrag bleibt in der Beschreibung. Stornos einzeln auswählen.
**Auswahl ins PMS übernehmen** prüft die fünf Datensätze erneut und verarbeitet
die Auswahl als reguläre Reservierungen mit echter Belegung und Haben-Kontakten.
Der Workspace ist Bestandteil des externen Schlüssels, damit IDs nicht mit
anderen Hotelverbindungen kollidieren. Abweichende Versionen erfordern einen
neuen Abruf. Ergebnisse und Konflikte erscheinen direkt an der Buchung.
Der produktive Abgleich und Webhooks bleiben unabhängig und ohne Fünferlimit.

## Vor dem Verbinden

Nach [Repull Pricing](https://repull.dev/pricing) am 22.12.2026 enthält Free drei Listings und 1.000 Aufrufe monatlich, danach 1 USD pro 1.000 Aufrufe. Fünf einzelne Listings sind nicht inklusive. Mehrere Zimmer können in einer Kategorie zusammengefasst sein. Die tatsächlich abgerechneten Listings vor der Freigabe bei Repull prüfen. Das PMS bucht keinen Tarif, setzt aber auch keine Kostenobergrenze. Ein Webhook kostet normalerweise einen Detailabruf, ein Abgleich einen Listenabruf je 50 Einträge plus einen Detailabruf je eindeutiger Reservierung. Wiederholungen und Verbindungsprüfungen zählen zusätzlich.

Das [TypeScript-SDK](https://github.com/ivannikolovbg/repull-sdk) 0.2.107 bietet für `connect.booking.create` keinen Read-only-Scope. Die offizielle Verbindung kann den bisherigen Connectivity Provider ersetzen und Repull umfassende Rechte einräumen. Vorher Auswirkungen und Tarif prüfen. Bei zwingend nur lesenden **Anbieterrechten** diesen Ablauf nicht aktivieren. Unterstützt wird `booking`, kein Extranet-Login. Referenz: [Channel Manager](https://github.com/ivannikolovbg/repull-channel-manager).

## Einrichtung

1. Datenbank sichern, `bun install --frozen-lockfile`, `bun run db:migrate` und `bun run build` ausführen. Beim Containerstart laufen die Migrationen automatisch. Das PMS benötigt die bestehende Haben-Anbindung für Kundenkontakte.
2. Im geschützten Server-Environment `REPULL_ADMIN_TOKEN` als eigenen zufälligen Verwaltungsschlüssel mit mindestens 32 Zeichen und `PMS_PUBLIC_URL` als Rückkehradresse setzen. Den Verwaltungsschlüssel nur über HTTPS oder localhost eingeben. Anschließend `REPULL_API_KEY` aus dem Repull-Workspace und `REPULL_HOTEL_ID` als numerische Booking.com-Hotel-ID hinterlegen. Keine Browser- oder Vite-Variablen verwenden. Server nach Änderungen neu starten bzw. App-Container neu erstellen.
3. Im Belegungsplan **Einstellungen → Integrationen → Channel Manager → Repull** öffnen. Unter **Booking.com · Produktivbetrieb** mit dem Verwaltungsschlüssel die Verwaltung öffnen. Bei bestehender Verbindung direkt **Verbindung prüfen**. Meldet Repull eine fehlende Zuordnung, über **Zimmer in Repull Connect zuordnen** die Booking.com-Zimmer mit den passenden Listings verbinden und anschließend erneut prüfen. Den persönlichen Connect-Link vertraulich behandeln. Nur bei fehlender Verbindung nach Prüfung der Anbieterrechte **Neue Verbindung einrichten** wählen. Der Server prüft `connect.list()` auf den aktiven Hotelaccount und liest nach der Zuordnung `hotels.get("booking:<Hotel-ID>")`. Die Rückleitung allein erteilt keine Freigabe.
4. Über einen separaten öffentlichen HTTPS-Host ausschließlich den Webhook freigeben. Bei Repull ein [Workspace-Webhook-Abonnement](https://repull.dev/docs/manage-webhooks) über `POST /v1/webhooks` mit Bearer-Key einrichten. Kein Booking.com-spezifisches Abonnement verwenden.

```json
{
  "url": "https://hooks.example.org/api/webhooks/repull",
  "events": ["reservation.created", "reservation.updated", "reservation.cancelled"]
}
```

5. Den einmalig zurückgegebenen Wert `signing_secret` als `REPULL_WEBHOOK_SECRET` serverseitig setzen und App neu starten. Über `POST /v1/webhooks/{id}/ping` die Zustellung testen. In der Repull-Antwort den tatsächlichen Zustellstatus prüfen. Im PMS **Status aktualisieren** und **Webhook geprüft** kontrollieren. Bei geänderten Schlüsseln ist eine erneute Prüfung und Freigabe erforderlich.
6. **Verbindung prüfen**, jedes angebotene Zimmer genau einer Kategorie zuordnen und die Anzahl mit Booking.com vergleichen. Nur austauschbare Zimmer mit passenden Belegungspreisen in dieselbe Kategorie aufnehmen. Erst nach dieser Kontrolle **Zuordnung speichern und aktivieren**. Zum Erstimport **Reservierungen abgleichen**, danach **Status aktualisieren**. Der Abgleich erfasst noch laufende und zukünftige Aufenthalte mit Abreise nach heute (Berlin). Für einen dauerhaften Stopp auch das Abonnement bei Repull pausieren. Deaktivieren im PMS stoppt neue Verarbeitung, bereits laufende Arbeit kann abschließen. Während der Pause antwortet der Endpunkt für relevante Reservierungen mit 503. Nach der Pause erneut abgleichen.

## HTTPS-Beispiel für Caddy

Separater Host mit DNS und TLS, internes App-Ziel anpassen. Andere öffentliche Weiterleitungen auf die PMS-App ausschließen. Die Anmeldung und die Connect-Rückkehr können intern bleiben.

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
        reverse_proxy pms-app:3300
    }
    handle {
        respond 404
    }
}
```

Keine Request-Bodies, Signaturen, Tokens oder Connect-URLs protokollieren. [Signaturprüfung](https://repull.dev/docs/verify-webhook-signatures) erfolgt am unveränderten Body mit HMAC-SHA256 und fünf Minuten Zeittoleranz. Serveruhr synchronisieren. Ein unsignierter POST bei vollständiger Konfiguration muss 401 liefern, andere Pfade am öffentlichen Host 404.

## Betrieb und Konflikte

- Der Server speichert die stabile Event-ID, Hotel, Art, Repull-Reservierungs-ID, Versuche, Fehler, Versionszeitpunkt und gegebenenfalls Kontakt-ID in PostgreSQL. Die HTTP-Bestätigung bedeutet dauerhafte Annahme. Der Server startet sofort die Verarbeitung und prüft während des Betriebs alle 15 Sekunden lokal auf fällige Aufträge. Keine periodischen Repull-Abfragen. Bei vorübergehenden Fehlern bis zu acht Versuche mit wachsendem Abstand, danach manuell erneut prüfen.
- Der jeweils aktuelle Stand kommt aus `reservations.get`. Ältere Versionen überschreiben keine neueren. Der vorhandene Schlüssel aus `booking:<Hotel-ID>` und Repull-ID schützt vor Dubletten. Booking.com-Bestätigungsnummer, Gast, Gesamtpreis, Währung und Wünsche stehen in der Positionsbeschreibung. Der Gast wird als Haben-Kontakt angelegt. Bei nicht glatt teilbarem Nachtpreis wird der genaue EUR-Gesamtpreis als eine Pauschale übernommen.
- PostgreSQL verhindert Überschneidungen. Bei Kategorien prüft das PMS zuerst das bisherige Zimmer, dann weitere zugeordnete Zimmer. Ohne freie Zuordnung, bei fehlenden Daten, Fremdwährung oder Änderungen mit bereits verknüpfter Rechnung erscheint ein Fehler. Der Belegungsplan zeigt beim Laden die Anzahl, die Einstellungen zeigen die letzten 50 offenen Fehler. Anhand der Repull-ID Buchung und Zimmer prüfen, Zuordnung oder Belegung korrigieren, **Nach Klärung erneut prüfen**. Offene Konflikte reservieren kein zusätzliches Zimmer. Rechnungen und Zahlungen separat prüfen. [Stornos nur innerhalb Repulls](https://repull.dev/docs/webhooks/reservation-cancelled) lassen die lokale Buchung bis zur Kanalbestätigung bestehen.
- Keine vollständigen Webhook-Payloads im Auftragsprotokoll. Zugang, Backups, Aufbewahrung und Löschung der Buchungs- und Kontaktinformationen sowie Auftragsverarbeitung mit Repull und Haben betrieblich regeln. Das Ereignisprotokoll hat keine automatische Löschfrist. Beim Bereinigen Dublettenschutz und letzten Versionsstand erhalten.

## Dateien und Prüfung

- `package.json`, `bun.lock` – SDK und PGlite für Tests. `.env.example`, `compose.yml` – Servervariablen.
- `src/server/schema.ts`, `drizzle/0014_repull.sql`, `drizzle/meta/0014_snapshot.json`, `drizzle/meta/_journal.json` – Konfiguration und Auftragsprotokoll.
- `src/server/repull/adapter.ts`, `admin.ts`, `webhook.ts`, `sync.ts` – SDK, Verwaltung, Empfang und Verarbeitung. `src/server.ts` – Wiederholungen. `src/server/pms/reservations.ts` – typisierter Belegungskonflikt.
- `src/routes/api/webhooks/repull.ts`, `src/routeTree.gen.ts`, `src/server/functions/repull.ts` – Endpunkt, Router und geschützte Serverfunktionen.
- `src/components/pms/PmsSettingsForm.tsx`, `src/components/pms/RepullSettings.tsx`, `src/routes/index.tsx` – Einstellungen und Fehlerhinweis.
- `src/server/repull/repull.test.ts` – simulierte Zustellungen, SDK mit gemocktem HTTP, Haben-Fixtures und PostgreSQL-Migrationen in PGlite. Die Einzelverbindung im Test ersetzt die äußere Worker-Sperre. Parallelbetrieb und echte Providerzustellung vor Freigabe in einer Testumgebung prüfen. `docs/repull.md` – diese Anleitung.

Tests mit `bun run test` und `bun run typecheck` in einer Testkonfiguration ausführen. Für die bestehende Testsuite lokale Dummy-Werte für DATABASE_URL, HABEN_API_URL, HABEN_WEB_URL und HABEN_API_TOKEN verwenden. Keine Produktivschlüssel erforderlich.
