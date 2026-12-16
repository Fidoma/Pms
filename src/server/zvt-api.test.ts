import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTerminalPaymentStatus, startTerminalPayment, terminalHealth, type ZvtConfig } from "./zvt-api.ts";

describe("ZVTAPI-Client", () => {
  let server: Server;
  let baseUrl: string;
  let config: ZvtConfig;
  const requests: Array<{ method: string; path: string; apiKey: string | undefined; body: unknown }> = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
        requests.push({ method: request.method!, path: request.url!, apiKey: request.headers["x-api-key"] as string | undefined, body });
        response.setHeader("Content-Type", "application/json");
        if (request.url === "/health/ready") return response.end(JSON.stringify({ status: "ErreichbarNichtRegistriert", betriebsart: "simulator" }));
        if (request.url === "/zahlungen") {
          response.statusCode = 202;
          return response.end(JSON.stringify({ status: "Gestartet", referenz: body.zahlungsId }));
        }
        return response.end(JSON.stringify({ erfolg: true, status: "Successful", transaktionsId: "TX-42" }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Testserver ohne Port");
    baseUrl = `http://127.0.0.1:${address.port}`;
    config = { url: baseUrl, token: "test-api-key", gatewayTimeoutMs: 1_000, statusTimeoutMs: 1_000 };
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it("prüft das Gateway und kennzeichnet den Simulator", async () => {
    await expect(terminalHealth(config)).resolves.toMatchObject({ available: true, simulated: true });
  });

  it("sendet Eurobetrag, Rechnungsreferenz und idempotente Zahlungs-ID", async () => {
    await expect(startTerminalPayment({ id: "00000000-0000-4000-8000-000000000042", amount: 12_34, reference: "RE-42" }, config)).resolves.toMatchObject({
      status: "sending",
    });
    expect(requests.at(-1)).toEqual({
      method: "POST",
      path: "/zahlungen",
      apiKey: "test-api-key",
      body: { betrag: 12.34, referenz: "RE-42", zahlungsId: "00000000-0000-4000-8000-000000000042", bonDrucken: false },
    });
  });

  it("liest den bestätigten Status mit Transaktionsreferenz", async () => {
    await expect(getTerminalPaymentStatus("00000000-0000-4000-8000-000000000042", config)).resolves.toMatchObject({
      status: "successful",
      reference: "TX-42",
    });
  });
});
