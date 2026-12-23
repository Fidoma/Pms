# Zimmerverfügbarkeit für HotelHomepage

Der eingehende Adapter in `src/server/channel-manager/homepage.ts` prüft die Berechtigung und Anfrageparameter, ruft die freien Tarife ab und erstellt das Angebot pro Belegung. Die Datenbankabfrage in `src/server/pms/availability.ts` verwendet dieselbe Belegungsregel wie der Booking.com-Abgleich. Das PMS sendet bei der Suche keine Ereignisse an andere Kanäle.

Die interne Route `GET /api/v1/availability` verlangt das gemeinsame serverseitige `PMS_INTEGRATION_TOKEN` als Bearer-Token. Ohne konfiguriertes Token bleibt sie gesperrt. Die Homepage greift ausschließlich vom Server darauf zu. Das PMS im privaten Netzwerk betreiben und außerhalb der lokalen Entwicklung TLS verwenden.

Die Abfrage erwartet `arrival` und `departure` als ISO-Kalendertage, `guests` pro Zimmer und `quantity` pro Kategorie. Erlaubt sind eine bis 30 Nächte ab heute in Berlin sowie ein bis drei Gäste und ein bis drei Zimmer.

Die Antwort enthält je verfügbarer Kapazität ein Objekt mit `capacity` und `nightly`. Die drei Einträge stehen für eine, zwei und drei Personen je Zimmer. Jeder Betrag ist die Summe der günstigsten angefragten Zimmer dieser Kapazität für eine Nacht in Eurocent. Ein fehlender Tarif oder zu wenig Bestand ergibt null. Der Endpunkt liefert keine Zimmernummern, Gästedaten oder Reservierungskennungen.

Aktive Zimmer mit positivem Tarif sind grundsätzlich sichtbar. Archivierte Zimmer und Zimmer mit sich überschneidenden bestätigten, nicht stornierten Positionen entfallen. Abreise und darauffolgende Anreise am selben Tag sind zulässig. Die Abfrage blockiert keine Zimmer. Eine verbindliche Reservierung muss die Verfügbarkeit erneut transaktional prüfen.

## Verbindlich buchen

Der Homepage-Adapter nimmt die Bestätigung über `POST /api/v1/homepage-bookings` mit demselben serverseitigen Bearer-Token entgegen. „Buchen“ zeigt zunächst die Auswahl. Erst „Buchung bestätigen“ löst den Schreibzugriff aus.

Die Anfrage enthält eine zufällige UUID als `requestId`, die Reisedaten, die Anzahl pro Kategorie, eine Liste aus Kapazität, Belegung und angezeigtem Positionspreis in Cent sowie die Kontaktdaten. Der Server ermittelt die verfügbaren Zimmer und ihre Belegungspreise erneut. Bei abweichendem Preis oder fehlender Verfügbarkeit folgt HTTP 409. Es werden keine vom Gast vorgegebenen Zimmerkennungen oder Preise gespeichert.

Alle Zimmerpositionen und die PMS-Buchungsnummer werden in einer Transaktion gespeichert. Die Herkunft steht in `externalSource` als `homepage`. Die UUID und ein Fingerabdruck der Eingabe bilden die externe Referenz. Identische Wiederholungen einer bestätigten Reservierung liefern dieselbe Nummer. Bei unklarem Status nur die ursprüngliche Anfrage wiederholen. Die Antwort enthält `number` und `totalCents`. Der bestehende Channel Manager berücksichtigt diese Belegung beim nächsten Abgleich für zugeordnete Zimmer.

Der Adapter übernimmt einen aktiven Haben-Kontakt bei eindeutiger Übereinstimmung von E-Mail-Adresse, Name und vollständiger Anschrift in der geladenen Kontaktliste. Andernfalls legt er einen Kontakt an. Die Haben-API ist ein separater Dienst. Bei einem späteren Abbruch der PMS-Transaktion kann der dort angelegte Kontakt bestehen bleiben. Die Homepage bestätigt die Reservierung sofort nach dem Speichern. Der Mailversand und eine freiwillige PayPal-Zahlung erfolgen danach.

## Einrichtung von Bestätigungsmail und PayPal

Die additive Migration `drizzle/0016_homepage_orders.sql` mit `bun run db:migrate` einspielen. Sie erstellt `pms_homepage_orders` mit genau einem Eintrag je neuer Direktbuchung. Frühere Buchungen lösen keinen nachträglichen Versand aus. Die Variablen aus `.env.example` im PMS setzen und den App-Container mit der aktualisierten Umgebung neu erstellen. Zugangsdaten nicht einchecken.

### E-Mail

- `MAIL_HOST`, `MAIL_USERNAME`, `MAIL_PASSWORD` und `MAIL_PORT` konfigurieren. Port 587 nutzt STARTTLS, Port 465 direktes TLS. Die Zertifikatsprüfung bleibt eingeschaltet.
- `MAIL_FROM` ist die autorisierte Hoteladresse. Ohne diese Angabe wird der SMTP-Benutzer verwendet, sofern er eine E-Mail-Adresse ist.
- Bei vollständiger Konfiguration speichert die Buchungstransaktion den Versandauftrag. Alle zehn Sekunden prüft der PMS-Server fällige Aufträge. Bei Fehlern folgen bis zu fünf Wiederholungen mit zunehmenden Abständen. Bei Erfolg, endgültigem Fehlschlag, Storno oder einem Auftragsalter über 24 Stunden verwirft der Worker Empfänger und Nachrichtentext aus der Warteschlange.
- Fehlende SMTP-Konfiguration oder Versandfehler ändern die Reservierung nicht. In der Reservierungsübersicht steht der Versandstatus. „Versendet“ bedeutet, dass der SMTP-Server die Nachricht angenommen hat.

### Freiwillige Onlinezahlung

- `PAYPAL_CLIENT_ID` und `PAYPAL_CLIENT_SECRET` der REST-App hinterlegen. `PAYPAL_MODE` explizit auf `sandbox` oder `live` setzen. `HOTEL_PUBLIC_URL` muss der exakten öffentlichen Origin der Homepage entsprechen, einschließlich eines etwaigen Ports. Live erfordert HTTPS. Nur für lokale Sandbox-Tests ist HTTP auf localhost oder 127.0.0.1 möglich.
- Ohne diese Angaben bleibt Zahlung im Hotel der Standard. Es wird kein PayPal-Auftrag bei der Zimmerbuchung angelegt. Erst eine aktive Auswahl startet über `POST /api/v1/homepage-paypal` einen Auftrag für den gespeicherten EUR-Gesamtbetrag. Für das Angebot gilt ein Zeitfenster von drei Stunden. Stornierte, geänderte oder bereits mit einer Rechnung verknüpfte Aufenthalte werden für neue Zahlungsversuche gesperrt.
- Der Server prüft Referenz, Betrag, Währung und PayPal-Status. Nach der Freigabe und Rückkehr im selben Tab erfolgt der Einzug. Bei unklarer Antwort prüft der Server sieben Tage lang alle fünf Minuten den Auftragsstatus ohne erneuten Einzug. Die Reservierungsdetails zeigen bestätigte Zahlung, offene Prüfung oder Testzahlung. Sandbox-Einzüge gelten nicht als echte Einnahmen.
- Die Onlinezahlung wird an der Reservierung vermerkt. Vor einer Kassierung im Hotel den Betrag abgleichen. Eine spätere Haben-Rechnung wird nicht automatisch ausgeglichen. Rückerstattungen, spätere Zahlungsänderungen und Stornos nach Zahlung müssen mit PayPal und der Buchhaltung abgeglichen werden.
