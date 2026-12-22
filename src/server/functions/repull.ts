import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { alertCount, manage } from "../repull/admin.ts";
import { sandboxPreview } from "../repull/sandbox.ts";

export const openRepullSandbox = createServerFn({ method: "POST" })
  .handler(() => sandboxPreview());

export const command = z.object({
  token: z.string().max(512),
  action: z.enum(["read", "connect", "check", "enable", "disable", "sync", "retry"]),
  mapping: z.record(z.uuid(), z.string().regex(/^\d+$/)).default({}),
  eventId: z.uuid().optional(),
});

export const repullAdmin = createServerFn({ method: "POST" })
  .validator(command)
  .handler(({ data }) => manage(data));

export const repullAlerts = createServerFn({ method: "GET" })
  .handler(() => alertCount());
