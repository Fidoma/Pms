import { createFileRoute } from "@tanstack/react-router";
import { homepageAdapter } from "../../../server/channel-manager/homepage.ts";
import { db } from "../../../server/db.ts";
import { env } from "../../../server/env.ts";

export const Route = createFileRoute("/api/v1/availability")({
  server: {
    handlers: {
      GET: ({ request }) => homepageAdapter(db, env().PMS_INTEGRATION_TOKEN)(request),
    },
  },
});
