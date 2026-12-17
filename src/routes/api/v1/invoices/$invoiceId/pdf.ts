import { createFileRoute } from "@tanstack/react-router";
import { auth } from "../../../../../server/auth.ts";
import { env } from "../../../../../server/env.ts";
import { safeMessage } from "../../../../../server/errors.ts";
import { getHabenInvoicePdf } from "../../../../../server/haben-api.ts";

async function authorized(request: Request): Promise<boolean> {
  if (!env().AUTH_ENABLED) return true;
  return Boolean(await auth().api.getSession({ headers: request.headers }));
}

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
        if (!(await authorized(request))) return new Response("Nicht angemeldet.", { status: 401 });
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
