import { describe, expect, it } from "vitest";
import { terminalPaymentHistoryQuerySchema } from "./terminal-payment-history.ts";

describe("terminalPaymentHistoryQuerySchema", () => {
  it("akzeptiert Filter und Seitennummer für die lokale PMS-Historie", () => {
    expect(terminalPaymentHistoryQuerySchema.parse({ q: "  RE-2026  ", status: "unknown", from: "2026-12-01", to: "2026-12-16", page: 2 })).toEqual({
      q: "RE-2026",
      status: "unknown",
      from: "2026-12-01",
      to: "2026-12-16",
      page: 2,
    });
  });

  it("rejects an invalid status and reversed date range", () => {
    expect(terminalPaymentHistoryQuerySchema.safeParse({ status: "paid", page: 1 }).success).toBe(false);
    expect(terminalPaymentHistoryQuerySchema.safeParse({ from: "2026-12-17", to: "2026-12-16", page: 1 }).success).toBe(false);
  });
});
