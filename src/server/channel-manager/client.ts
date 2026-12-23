import { z } from "zod";
import { UserError } from "../errors.ts";

const url = process.env.CHANNEL_MANAGER_URL?.trim();
const token = process.env.CHANNEL_MANAGER_TOKEN;
export const configured = Boolean(url && token && token.length >= 32);
const id = z.string().regex(/^[\w.-]{1,128}$/);
const numeric = z.string().regex(/^\d+$/);
const event = z.object({
  eventId: z.uuid(),
  remoteId: id,
  kind: z.enum(["reservation.created", "reservation.updated", "reservation.cancelled", "internal-cancel"]),
});
const feed = z.object({
  hotel: numeric,
  listing: numeric,
  units: z.number().int().positive(),
  name: z.string().min(1),
  events: z.array(event).max(100),
});
const snapshot = z.object({
  id,
  hotel: numeric,
  listing: numeric,
  updatedAt: z.string(),
  status: z.string(),
  checkIn: z.iso.date().nullish(),
  checkOut: z.iso.date().nullish(),
  confirmationCode: z.string().nullish(),
  name: z.string().nullish(),
  occupancy: z.number().nullish(),
  currency: z.string().nullish(),
  price: z.union([z.number(), z.string()]).nullish(),
  notes: z.string().nullish(),
});
export type Scope = Pick<z.infer<typeof feed>, "hotel" | "listing">;
export type Snapshot = z.infer<typeof snapshot>;
const success = z.object({ ok: z.literal(true) });

async function request<T extends z.ZodType>(input: object, schema: T): Promise<z.output<T>> {
  if (!configured) throw new UserError("Channel Manager ist nicht konfiguriert.");
  const response = await fetch(url!, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(45000),
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (response.status === 401) throw new UserError("Channel Manager hat das interne Zugriffstoken abgelehnt.");
  if (response.status === 409) throw new UserError("Zimmerzuordnung im Channel Manager hat sich geändert.");
  if (!response.ok)
    throw new UserError("Channel Manager konnte die Anfrage nicht verarbeiten. Hotel und Verbindung prüfen.");
  return schema.parse(await response.json());
}

export const poll = () => request({ action: "poll" }, feed);
export const refresh = (scope: Scope, sync: boolean) =>
  request({ ...scope, action: sync ? "sync" : "status" }, z.object({ ids: z.array(id), webhook: z.boolean() }));
export const acknowledge = (scope: Scope, ids: string[]) => request({ ...scope, action: "ack", ids }, success);
export const inventory = (scope: Scope, counts: Record<string, number>) =>
  request({ ...scope, action: "inventory", counts }, success);
export const reservation = (scope: Scope, remoteId: string) =>
  request({ ...scope, action: "reservation", id: remoteId }, snapshot);
