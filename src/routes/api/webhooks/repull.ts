import { createFileRoute } from "@tanstack/react-router";
import { receive } from "../../../server/repull/webhook.ts";

export const Route = createFileRoute("/api/webhooks/repull")({
  server: { handlers: { POST: ({ request }) => receive(request) } },
});
