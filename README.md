# Fidoma PMS

Eigenständiges Property-Management-System für Zimmer, Reservierungen, Housekeeping,
Belegungsplan und Tourismusstatistik. Das PMS hat eine eigene Datenbank und kann mit
oder ohne Anmeldung betrieben werden. Es greift ausschließlich über die versionierte
REST-API auf Haben zu.

Die Anzahl einer Reservierungsposition wird zunächst aus Anreise und Abreise berechnet
und kann für Pauschalen vor dem Erstellen des Rechnungsentwurfs geändert werden.
Ein Zahlenfeld am Preis ermöglicht die schnelle, genaue Eingabe auf Touch-Geräten.
Zimmer besitzen beliebig viele Belegungspreise; die höchste Personenzahl bestimmt
automatisch die maximale Belegung. Bei der Reservierung schlägt das PMS den Preis für
die gewählte Personenzahl vor und speichert den tatsächlich vereinbarten Preis
dauerhaft an der Reservierungsposition.

## Verbindung zu Haben

In Haben unter **Einstellungen → KI-Assistenten und API** ein eigenes Token für das
PMS anlegen. Benötigt werden diese Rechte:

- `kontakte:lesen` und `kontakte:schreiben`
- `artikel:lesen`
- `rechnungen:lesen` und `rechnungen:entwuerfe`

Rechnungen werden mit `externalSource = pms` und der Reservierungs-ID als
`externalId` angelegt. Wiederholte Anfragen erzeugen dadurch keine zweite Rechnung.
Änderungen an einer Reservierung aktualisieren den verknüpften Rechnungsentwurf.
Nach dem Festschreiben der Rechnung kann die Reservierung nicht mehr geändert werden;
dafür ist eine Korrektur oder ein Storno in Haben nötig.
Entwurf und festgeschriebene Rechnung zeigt PMS aus den API-Daten mit Positionen,
Summen und Zahlungsstand an. Festschreiben, Original-PDF, Versand, Storno und
Zahlungsabgleich bleiben in Haben.

## Kartenterminal

Das PMS spricht das Terminal nicht aus dem Browser an, sondern serverseitig über ein
ZVTAPI-Gateway. Benötigt werden `ZVT_GATEWAY_URL` und `ZVT_GATEWAY_TOKEN`. Das PMS
speichert Zahlungsversuch und Terminalstatus ausschließlich in seiner eigenen
Datenbank; Haben bleibt unverändert und wird nicht beschrieben. Bei einem
Verbindungsabbruch bleibt der Vorgang ungeklärt und muss über **Zahlungsstatus prüfen**
fortgesetzt werden; eine zweite Zahlung wird bis dahin gesperrt.

## Start mit Docker

```sh
cp .env.example .env
docker compose up --build
```

Das PMS ist danach unter <http://localhost:3300> erreichbar. Für den lokalen Betrieb
ohne Anmeldung bleibt `AUTH_ENABLED=false`. Die Oberfläche, Server-Funktionen und der
Reservierungsimport unter `/api/v1/reservation-imports` sind dann ohne PMS-Zugangsdaten
erreichbar. Deshalb sollte der Port nur im vertrauenswürdigen Heimnetz freigegeben und
nicht direkt ins Internet veröffentlicht werden. `HABEN_API_TOKEN` bleibt erforderlich,
weil damit das PMS auf die separat geschützte Haben-API zugreift.

Mit `AUTH_ENABLED=true` wird die bisherige Anmeldung aktiviert. Dann müssen
`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `PMS_SETUP_CODE` und
`PMS_INTEGRATION_TOKEN` gesetzt sein. Ein Geheimnis kann beispielsweise mit
`openssl rand -base64 32` erzeugt werden. Beim ersten Aufruf wird mit
`PMS_SETUP_CODE` das unabhängige PMS-Konto angelegt; der Reservierungsimport erwartet
`PMS_INTEGRATION_TOKEN` als Bearer-Token.

Bei aktivierter Authentifizierung kann alternativ ein zentraler OpenID-Connect-Anbieter
die Anmeldung übernehmen. Mit `OIDC_ONLY=true` sowie Discovery-URL, Client-ID und Client-Geheimnis aus
`.env.example` sind lokale Anmeldung und Einrichtung deaktiviert. Das PMS kennt
keine Rollen: Jedes beim Anbieter zugelassene Konto hat vollständigen PMS-Zugriff.
Der Callback lautet
`http://localhost:3300/api/auth/oauth2/callback/pocket-id`.

Für den Zugriff im lokalen Netzwerk wird `PMS_BIND_ADDRESS=0.0.0.0` gesetzt. Dann ist
die App über `http://<IP-DES-RECHNERS>:3300` erreichbar. Diese Netzwerkadresse sollte
auch als `BETTER_AUTH_URL` und in `BETTER_AUTH_TRUSTED_ORIGINS` eingetragen werden,
damit Anmeldung und App dieselbe Adresse verwenden. Zusätzliche Adressen können
kommasepariert ergänzt werden.

Beim lokalen Docker-Betrieb verbindet sich PMS über das interne
`haben-preview_default`-Netz mit der laufenden Haben-Vorschau. PMS→Haben verwendet
damit Docker-DNS und nicht `localhost` oder eine Host-Portweiterleitung. Ein
abweichendes gemeinsames Docker-Netz wird mit `HABEN_DOCKER_NETWORK` angegeben. Für
eine extern betriebene Haben-Instanz wird stattdessen deren HTTPS-Adresse in
`HABEN_API_URL` eingetragen und `HABEN_API_HOST` entfernt. Die Ports sollten nur im
vertrauenswürdigen Heimnetz freigegeben und nicht direkt ins Internet veröffentlicht
werden.

## AI-Rezeption

Chat, Sprache und KI-Reservierungswerkzeuge werden unabhängig vom PMS im
Nachbarprojekt `/home/arianit/workspace/AIReception` weiterentwickelt. Das PMS
benötigt deshalb weder einen OpenAI-Schlüssel noch KI-spezifische Konfiguration.

## Entwicklung

Voraussetzung ist Bun in der Version aus `packageManager`.

```sh
bun install
bun run db:migrate
bun run dev
```

Alternativ startet der Docker-Entwicklungsmodus PMS mit Vite-Hot-Reload, derselben
Datenbank und denselben internen Netzen wie die lokale Installation:

```sh
docker compose -f compose.yml -f compose.dev.yml up -d
```

Der Quellcode wird in den Container eingebunden. Änderungen an TypeScript, React und
CSS erscheinen deshalb ohne Image-Neubau direkt im Browser. Mit
`PMS_BIND_ADDRESS=0.0.0.0` ist der Dev-Server im LAN unter
`http://<IP-DES-RECHNERS>:3300` erreichbar. `BETTER_AUTH_URL` und
`BETTER_AUTH_TRUSTED_ORIGINS` müssen diese LAN-Adresse enthalten.

Zurück zum Produktionscontainer:

```sh
docker compose up -d --build app
```

Änderungen an Abhängigkeiten installieren sich beim nächsten Dev-Start automatisch.
Datenbankmigrationen und Änderungen an Umgebungsvariablen erfordern weiterhin einen
Neustart des Dev-Containers.

Prüfungen:

```sh
bun run typecheck
bun run test
bun run build
```

## Vorhandene PMS-Daten übernehmen

Zuerst die neue Datenbank migrieren. Danach zeigt `HABEN_DATABASE_URL` einmalig auf
die bisherige Haben-Datenbank:

```sh
export DATABASE_URL=postgres://pms:pms@localhost:5544/pms
export HABEN_DATABASE_URL=postgres://haben:haben@localhost:5432/haben
bun run db:migrate
bun run import:haben
```

Der Import übernimmt nur Tabellen mit dem Präfix `pms_`. Kontakte, Artikel und
Rechnungen bleiben in Haben; ihre IDs werden als externe Referenzen erhalten.

## Architektur

- `src/server/pms`: Fachlogik und eigene PMS-Tabellen
- `src/server/haben-api.ts`: einzige fachliche Verbindung zu Haben
- `src/server/auth.ts`: optional aktivierbare unabhängige Anmeldung
- `drizzle`: Migrationen ausschließlich der PMS-Datenbank
- `scripts/import-from-haben.ts`: einmalige Übernahme aus der bisherigen Datenbank

Das PMS liest oder schreibt niemals direkt in der Haben-Datenbank. Die einzige
Ausnahme ist das ausdrücklich gestartete, einmalige Importscript.
