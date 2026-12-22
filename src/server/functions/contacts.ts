import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHabenContact } from "../haben-api.ts";

export const saveHabenContact = createServerFn({ method: "POST" })
  .validator(z.object({
    name: z.string().trim().min(1, "Der Name fehlt.").max(200),
    email: z.string().trim().email("Die E-Mail-Adresse ist ungültig.").or(z.literal("")),
    strasse: z.string().trim().max(200),
    plz: z.string().trim().max(20),
    ort: z.string().trim().max(100),
    land: z.string().trim().length(2).default("DE"),
  }))
  .handler(({ data }) => createHabenContact(data));
