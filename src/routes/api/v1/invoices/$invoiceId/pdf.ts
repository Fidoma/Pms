import { createFileRoute } from "@tanstack/react-router";
import { safeMessage } from "../../../../../server/errors.ts";
import { getHabenInvoicePdf } from "../../../../../server/haben-api.ts";

function disposition(upstream: string | null, download: boolean): string {
  const fallback = 'attachment; filename="rechnung.pdf"';
  const value = upstream ?? fallback;
  if (download) return value.replace(/^\s*inline/i, "attachment");
  return value.replace(/^\s*attachment/i, "inline");
}

export const Route = createFileRoute("/api/v1/invoices/$invoiceId/pdf")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const upstream = await getHabenInvoicePdf(params.invoiceId);
          const download = new URL(request.url).searchParams.get("download") === "1";
          const headers = new Headers({
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Content-Disposition": disposition(upstream.headers.get("content-disposition"), download),
            "Content-Type": upstream.headers.get("content-type") ?? "application/pdf",
            "X-Content-Type-Options": "nosniff",
          });
          const length = upstream.headers.get("content-length");
          if (length) headers.set("Content-Length", length);
          return new Response(upstream.body, { status: 200, headers });
        } catch (error) {
          return new Response(safeMessage(error), { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
        }
      },
    },
  },
});
