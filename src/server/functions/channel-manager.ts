import { createServerFn } from "@tanstack/react-start";
import { alertCount, status, synchronize } from "../channel-manager/service.ts";

export const channelManagerStatus = createServerFn({ method: "GET" }).handler(() => status());
export const syncChannelManager = createServerFn({ method: "POST" }).handler(() => synchronize());
export const channelManagerAlerts = createServerFn({ method: "GET" }).handler(() => alertCount());
