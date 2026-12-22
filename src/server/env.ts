import { z } from "zod";

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => value === "" ? undefined : value, schema.optional());

const schema = z.object({
  DATABASE_URL: z.string().url(),
  PMS_PUBLIC_URL: optional(z.string().url()),
  PMS_INTEGRATION_TOKEN: optional(z.string().min(32)),
  HABEN_API_URL: z.string().url(),
  HABEN_API_HOST: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
  HABEN_API_TOKEN: z.string().min(8),
  HABEN_WEB_URL: z.string().url(),
  ZVT_GATEWAY_URL: optional(z.string().url()),
  ZVT_GATEWAY_TOKEN: optional(z.string().min(8)),
  ZVT_GATEWAY_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(130_000),
  ZVT_STATUS_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
});

let cached: z.output<typeof schema> | undefined;

export function env() {
  cached ??= schema.parse(process.env);
  return cached;
}
