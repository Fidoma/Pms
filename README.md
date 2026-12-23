# Fidoma PMS

Eigenständiges Property-Management-System für Zimmer, Reservierungen, Housekeeping,
Belegungsplan und Tourismusstatistik. Das PMS hat eine eigene Datenbank und läuft
ohne Anmeldung. Es greift ausschließlich über die versionierte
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
Summen und Zahlungsstand an. Ein Entwurf kann im PMS ohne Zahlung und ohne
automatischen Versand festgeschrieben werden. Original-PDF, Versand, Storno und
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

Das PMS ist danach unter <http://localhost:3300> erreichbar. Alle Personen mit Netzwerkzugriff können das PMS inklusive Rechnungen und Zahlungsfunktionen bedienen. Nur in einem vertrauenswürdigen Netz betreiben. Für rein lokalen Zugriff PMS_BIND_ADDRESS=127.0.0.1 setzen. Für externen Zugriff einen geschützten Reverse Proxy einsetzen. Der Reservierungsimport prüft bei gesetztem PMS_INTEGRATION_TOKEN den Bearer-Token. HABEN_API_TOKEN bleibt erforderlich.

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
`http://<IP-DES-RECHNERS>:3300` erreichbar.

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
- `drizzle`: Migrationen ausschließlich der PMS-Datenbank
- `scripts/import-from-haben.ts`: einmalige Übernahme aus der bisherigen Datenbank

Das PMS liest oder schreibt niemals direkt in der Haben-Datenbank. Die einzige
Ausnahme ist das ausdrücklich gestartete, einmalige Importscript.

## Buchungskanäle

[Einrichtung und Datenfluss des lokalen Channel Managers](docs/channel-manager.md)

[Homepage-Adapter für die Zimmerverfügbarkeit](docs/zimmerverfuegbarkeit.md)

[Bestätigungsmails und optionale PayPal-Zahlung einrichten](docs/zimmerverfuegbarkeit.md#einrichtung-von-bestätigungsmail-und-paypal)
