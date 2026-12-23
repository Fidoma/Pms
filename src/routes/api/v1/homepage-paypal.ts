import { createFileRoute } from "@tanstack/react-router";
import { paypalRequest } from "../../../server/channel-manager/paypal.ts";
import { env } from "../../../server/env.ts";

export const Route = createFileRoute("/api/v1/homepage-paypal")({
  server: { handlers: { POST: ({ request }) => paypalRequest(request, env().PMS_INTEGRATION_TOKEN) } },
});
