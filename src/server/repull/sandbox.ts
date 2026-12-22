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

export async function sandboxPreview() {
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
    const listings = (await api.listings.list({ limit: 50 })).data.map(l => ({
      id: String(l.id), name: l.name || l.publicName || String(l.id),
    }));
    const reservations = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (;;) {
      const page = await api.reservations.list({ limit: 50, cursor });
      for (const r of page.data) reservations.push({
        id: String(r.id), listing: String(r.listingId), channel: r.platform || r.source || r.account?.provider || "–",
        arrival: r.checkIn, departure: r.checkOut, status: r.status,
        guests: r.occupancy?.total ?? null, price: r.totalPrice ?? r.financials?.totalPrice ?? null,
        currency: r.currency ?? r.financials?.currency ?? "",
      });
      if (!page.pagination.hasMore) break;
      cursor = page.pagination.nextCursor ?? undefined;
      if (!cursor || seen.has(cursor) || seen.size >= 19) throw new UserError("Unvollständige Sandbox-Paginierung.");
      seen.add(cursor);
    }
    return { listings, reservations: reservations.sort((a, b) => a.arrival.localeCompare(b.arrival)) };
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError("Sandbox konnte nicht geladen werden. Repull-Schlüssel und Zugriff prüfen.");
  }
}
