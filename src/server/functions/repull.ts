import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { alertCount, manage } from "../repull/admin.ts";
import { importSandboxBatch } from "../repull/sync.ts";
import { sandboxPreview } from "../repull/sandbox.ts";

export const openRepullSandbox = createServerFn({ method: "POST" })
  .handler(() => sandboxPreview());


export const importRepullSandbox = createServerFn({ method: "POST" })
  .validator(z.object({
    workspace: z.string().regex(/^\d+$/),
    selections: z.array(z.object({
      id: z.string().min(1), version: z.string().min(1), roomId: z.uuid().optional(),
      euroCents: z.number().int().min(0).max(999999999).optional(),
    })).min(1).max(5),
  }))
  .handler(({ data }) => importSandboxBatch(data));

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
