import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let server: Server;
let received: { accept: string | undefined; authorization: string | undefined; method: string | undefined; path: string | undefined; body: Record<string, unknown> } | undefined;

beforeAll(async () => {
  process.env.DATABASE_URL = "postgres://pms:pms@localhost:5544/pms";
  process.env.BETTER_AUTH_SECRET = "01234567890123456789012345678901";
  process.env.BETTER_AUTH_URL = "http://localhost:3300";
  process.env.PMS_SETUP_CODE = "12345678";
  process.env.HABEN_API_TOKEN = "hb_test_token";
  process.env.HABEN_WEB_URL = "http://localhost:3200";
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      received = {
        accept: request.headers.accept,
        authorization: request.headers.authorization,
        method: request.method,
        path: request.url,
        body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
      };
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", status: "draft", listStatus: "entwurf", number: null, net: 1000, url: "http://haben/rechnungen/1", correctsId: null, lines: [] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Testserver konnte nicht gestartet werden.");
  process.env.HABEN_API_URL = `http://127.0.0.1:${address.port}/api/v1`;
});

afterAll(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

describe("Haben-Anbindung", () => {
  it("meldet eine nicht erreichbare Haben-API verständlich", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { listHabenContacts } = await import("./haben-api.ts");
      await expect(listHabenContacts()).rejects.toThrow("Haben ist derzeit nicht erreichbar. Bitte starte Haben und versuche es erneut.");
      expect(errorLog).toHaveBeenCalledWith("Haben-API ist nicht erreichbar", expect.any(TypeError));
    } finally {
      fetchMock.mockRestore();
      errorLog.mockRestore();
    }
  });

  it("legt einen idempotenten Rechnungsentwurf zur Reservierung an", async () => {
    const { createHabenInvoice } = await import("./haben-api.ts");
    await createHabenInvoice({
      contactId: "00000000-0000-4000-8000-000000000002",
      reservationId: "00000000-0000-4000-8000-000000000003",
      serviceFrom: "2027-01-10",
      serviceTo: "2027-01-12",
      lines: [{ description: "Übernachtung", detail: "Zimmer 101", itemNumber: "LOGIS", quantity: 2000, unit: "Tag", unitPrice: 11900, taxRate: 1900 }],
    });
    expect(received?.authorization).toBe("Bearer hb_test_token");
    expect(received?.body).toMatchObject({
      externalSource: "pms",
      externalId: "00000000-0000-4000-8000-000000000003",
      priceMode: "brutto",
      lines: [{ quantity: 2000 }],
    });
    expect(received?.body).not.toHaveProperty("sellerOrderReference");
  });

  it("liest die Rechnung für die PMS-Ansicht und verwendet die öffentliche Haben-Adresse", async () => {
    const { getHabenInvoice } = await import("./haben-api.ts");
    const invoice = await getHabenInvoice("00000000-0000-4000-8000-000000000001");
    expect(received).toMatchObject({
      method: "GET",
      path: "/api/v1/rechnungen/00000000-0000-4000-8000-000000000001",
    });
    expect(invoice.url).toBe("http://localhost:3200/rechnungen/00000000-0000-4000-8000-000000000001");
  });

  it("aktualisiert den vorhandenen Rechnungsentwurf ohne seine externe Referenz zu ändern", async () => {
    const { updateHabenInvoice } = await import("./haben-api.ts");
    await updateHabenInvoice("00000000-0000-4000-8000-000000000001", {
      contactId: "00000000-0000-4000-8000-000000000002",
      reservationId: "00000000-0000-4000-8000-000000000003",
      serviceFrom: "2027-01-10",
      serviceTo: "2027-01-12",
      lines: [{ description: "Übernachtung", detail: "Zimmer 101", itemNumber: "LOGIS", quantity: 1500, unit: "Tag", unitPrice: 11900, taxRate: 1900 }],
    });
    expect(received).toMatchObject({
      method: "PATCH",
      path: "/api/v1/rechnungen/00000000-0000-4000-8000-000000000001",
      body: { contactId: "00000000-0000-4000-8000-000000000002", priceMode: "brutto", lines: [{ quantity: 1500 }] },
    });
    expect(received?.body).not.toHaveProperty("externalSource");
    expect(received?.body).not.toHaveProperty("externalId");
  });

  it("aktualisiert eine Kundenanschrift aus dem PMS über die Haben-API", async () => {
    const { updateHabenContactAddress } = await import("./haben-api.ts");
    await updateHabenContactAddress("00000000-0000-4000-8000-000000000002", {
      name: "Musterkunde",
      email: "kunde@example.de",
      strasse: "Musterstraße 1",
      plz: "12345",
      ort: "Musterstadt",
      land: "DE",
    });
    expect(received).toMatchObject({
      method: "PATCH",
      path: "/api/v1/kontakte/00000000-0000-4000-8000-000000000002",
      body: { name: "Musterkunde", email: "kunde@example.de", strasse: "Musterstraße 1", plz: "12345", ort: "Musterstadt", land: "DE" },
    });
  });

  it("schreibt einen Rechnungsentwurf ohne automatischen E-Mail-Versand fest", async () => {
    const { finalizeHabenInvoice } = await import("./haben-api.ts");
    await finalizeHabenInvoice("00000000-0000-4000-8000-000000000001");
    expect(received).toMatchObject({
      method: "POST",
      path: "/api/v1/rechnungen/00000000-0000-4000-8000-000000000001/festschreiben",
      body: { senden: false },
    });
  });

  it("markiert eine Terminalzahlung vor dem Festschreiben als bereits bezahlt", async () => {
    const { markHabenInvoicePaid } = await import("./haben-api.ts");
    await markHabenInvoicePaid("00000000-0000-4000-8000-000000000001", "2026-12-18", "Kartenterminal (ZVT)");
    expect(received).toMatchObject({
      method: "PATCH",
      path: "/api/v1/rechnungen/00000000-0000-4000-8000-000000000001",
      body: { paymentMethod: "bereits_bezahlt", paidVia: "Kartenterminal (ZVT)", paidOn: "2026-12-18" },
    });
  });

  it("kennzeichnet eine erfolgreiche Simulatorzahlung sichtbar in Haben", async () => {
    const { markHabenInvoicePaid } = await import("./haben-api.ts");
    await markHabenInvoicePaid(
      "00000000-0000-4000-8000-000000000001",
      "2026-12-18",
      "Kartenterminal (ZVT-Simulator)",
    );
    expect(received?.body).toMatchObject({
      paymentMethod: "bereits_bezahlt",
      paidVia: "Kartenterminal (ZVT-Simulator)",
      paidOn: "2026-12-18",
    });
  });

  it("kennzeichnet eine Barzahlung mit dem von Haben erwarteten Zahlungsweg", async () => {
    const { markHabenInvoicePaid } = await import("./haben-api.ts");
    await markHabenInvoicePaid("00000000-0000-4000-8000-000000000001", "2026-12-18", "bar");
    expect(received?.body).toMatchObject({ paymentMethod: "bereits_bezahlt", paidVia: "bar", paidOn: "2026-12-18" });
  });

  it("lädt das Original-PDF mit dem Haben-Token serverseitig", async () => {
    const { getHabenInvoicePdf } = await import("./haben-api.ts");
    await getHabenInvoicePdf("00000000-0000-4000-8000-000000000001");
    expect(received).toMatchObject({
      accept: "application/pdf",
      authorization: "Bearer hb_test_token",
      method: "GET",
      path: "/api/v1/rechnungen/00000000-0000-4000-8000-000000000001/pdf",
    });
  });
});
