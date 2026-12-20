import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../actor.ts";
import { db, schema } from "./database.ts";
import { UserError } from "../errors.ts";
import { hostArticles } from "./host-data.ts";
import { validBookingNumberFormat } from "../../lib/booking-number.ts";

export class PmsSettingsError extends UserError {}

export const pmsSettingsInputSchema = z.object({
  defaultArticleId: z.uuid("Bitte einen gültigen Artikel auswählen.").nullable(),
  dateFormat: z.enum(["DD.MM.YYYY", "MM/DD/YYYY", "YYYY-MM-DD"]),
  scrollDays: z.number().int("Die Scroll-Tage müssen eine ganze Zahl sein.").min(-100_000).max(100_000),
  bookingNumberFormat: z
    .string()
    .trim()
    .refine(validBookingNumberFormat, "Das Format darf Buchstaben, Zahlen, Punkt, Bindestrich, Schrägstrich und Unterstrich enthalten und muss mit einem Zähler wie 0001 oder 01 enden."),
});

export type PmsSettingsInput = z.input<typeof pmsSettingsInputSchema>;

export async function getPmsSettings(): Promise<z.output<typeof pmsSettingsInputSchema>> {
  const [settings] = await db
    .select({
      defaultArticleId: schema.pmsSettings.defaultArticleId,
      dateFormat: schema.pmsSettings.dateFormat,
      scrollDays: schema.pmsSettings.scrollDays,
      bookingNumberFormat: schema.pmsSettings.bookingNumberFormat,
    })
    .from(schema.pmsSettings)
    .where(eq(schema.pmsSettings.id, 1));
  return settings ?? { defaultArticleId: null, dateFormat: "DD.MM.YYYY", scrollDays: 0, bookingNumberFormat: "PMS-yyyy-0001" };
}

/** Speichert die installationsweit eindeutigen PMS-Einstellungen mit Audit-Akteur. */
export async function savePmsSettings(actor: string, input: PmsSettingsInput): Promise<z.output<typeof pmsSettingsInputSchema>> {
  const values = pmsSettingsInputSchema.parse(input);
  return withActor(actor, async (tx) => {
    if (values.defaultArticleId) {
      const [article] = await hostArticles([values.defaultArticleId], tx);
      if (!article) throw new PmsSettingsError("Artikel nicht gefunden.");
      if (article.archivedAt) throw new PmsSettingsError("Der Artikel ist archiviert.");
    }

    const [settings] = await tx
      .insert(schema.pmsSettings)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: schema.pmsSettings.id, set: { ...values, updatedAt: new Date() } })
      .returning({
        defaultArticleId: schema.pmsSettings.defaultArticleId,
        dateFormat: schema.pmsSettings.dateFormat,
        scrollDays: schema.pmsSettings.scrollDays,
        bookingNumberFormat: schema.pmsSettings.bookingNumberFormat,
      });
    return settings!;
  });
}
