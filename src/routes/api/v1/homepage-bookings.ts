import { createFileRoute } from "@tanstack/react-router";
import { homepageBooking } from "../../../server/channel-manager/homepage-booking.ts";
import { env } from "../../../server/env.ts";

export const Route = createFileRoute("/api/v1/homepage-bookings")({
  server: {
    handlers: {
      POST: ({ request }) => homepageBooking(request, env().PMS_INTEGRATION_TOKEN),
    },
  },
});
