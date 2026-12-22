import { Repull } from "@repull/sdk";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { sdk } from "./adapter.ts";

const demo = z.object({
  data: z.object({
    workspaceId: z.string().regex(/^\d+$/),
    isDemo: z.literal(true),
    readOnly: z.literal(true).optional(),
  }),
});

export async function sandboxBatch() {
  const client = sdk();
  try {
    // Repull returns the existing sandbox on subsequent POSTs.
    const { data } = demo.parse(await client.request("POST", "/v1/sandbox"));
    const api = new Repull({
      apiKey: process.env.REPULL_API_KEY,
      workspaceId: data.workspaceId,
      maxRetries: 0,
      fetch: async (url, init) => {
        if (init?.method !== "GET" || new Headers(init.headers).get("X-Workspace-Id") !== data.workspaceId)
          throw new UserError("Sandbox-Anfrage ohne sicheren Demo-Kontext blockiert.");
        const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(12000) });
        if (response.ok && (response.headers.get("X-Repull-Demo") !== "true" || (await response.clone().json()).isDemo !== true))
          throw new UserError("Repull hat die Demodaten nicht bestätigt. Vorschau abgebrochen.");
        return response;
      },
    });
    const page = await api.reservations.list({ platform: "booking", limit: 5 });
    const rows = page.data.slice(0, 5).filter(r => (r.platform ?? r.source ?? r.account?.provider) === "booking");
    return { workspace: data.workspaceId, rows };
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError("Sandbox konnte nicht geladen werden. Repull-Schlüssel und Zugriff prüfen.");
  }
}

export async function sandboxPreview() {
  const { workspace, rows } = await sandboxBatch();
  return { workspace, reservations: rows.map(r => ({
    id: String(r.id), listing: r.listingName || String(r.listingId), version: r.updatedAt,
    arrival: r.checkIn, departure: r.checkOut, status: r.status,
    guests: r.occupancy?.total ?? Number(typeof r.guestDetails === "number" ? r.guestDetails : r.guestDetails?.numberOfGuests ?? 0),
    price: r.totalPrice ?? r.financials?.totalPrice ?? null, currency: r.currency ?? r.financials?.currency ?? "",
  })) };
}
