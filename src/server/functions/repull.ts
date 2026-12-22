import { createServerFn } from "@tanstack/react-start";
import { alertCount, status, synchronize } from "../repull/admin.ts";

export const repullStatus = createServerFn({ method: "GET" }).handler(() => status());
export const syncRepull = createServerFn({ method: "POST" }).handler(() => synchronize());
export const repullAlerts = createServerFn({ method: "GET" }).handler(() => alertCount());
