import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { ZodError } from "zod";
import { env } from "../../../server/env.ts";
import { safeMessage, UserError } from "../../../server/errors.ts";
import { importReservation, reservationImportOptions } from "../../../server/pms/index.ts";

function authorized(request: Request): boolean {
  const provided = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const expected = env().PMS_INTEGRATION_TOKEN!;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

const jsonError = (message: string, status: number) => Response.json({ error: message }, { status });

async function handle(request: Request, action: () => Promise<Response>) {
  if (env().PMS_INTEGRATION_TOKEN && !authorized(request)) return jsonError("Nicht autorisiert.", 401);
  try {
    return await action();
  } catch (error) {
    const expected = error instanceof UserError || error instanceof ZodError;
    return jsonError(safeMessage(error), expected ? 400 : 500);
  }
}

export const Route = createFileRoute("/api/v1/reservation-imports")({
  server: {
    handlers: {
      GET: ({ request }) =>
        handle(request, async () => {
          const email = new URL(request.url).searchParams.get("email")?.trim() ?? "";
          return Response.json(await reservationImportOptions(email));
        }),
      POST: ({ request }) =>
        handle(request, async () => {
          const result = await importReservation("webmailer", await request.json());
          return Response.json(result, { status: result.created ? 201 : 200 });
        }),
    },
  },
});
