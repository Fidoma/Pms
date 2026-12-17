import { createFileRoute, redirect } from "@tanstack/react-router";
import { getAuthState } from "../server/functions/auth.ts";
import { getPmsTerminalPayments } from "../server/functions/pms.ts";
import { errorMessage } from "../lib/format.ts";
import { TerminalPaymentsPage } from "../components/pms/TerminalPaymentsPage.tsx";
import styles from "../styles/pms-schedule.css?url";
import { z } from "zod";

const paymentStatuses = ["sending", "awaiting_card", "processing", "successful", "demo_successful", "cancelled", "failed", "unknown"] as const;
const searchSchema = z.object({
  q: z.string().optional(),
  status: z.enum(paymentStatuses).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export const Route = createFileRoute("/terminalzahlungen")({
  beforeLoad: async () => {
    const state = await getAuthState();
    if (!state.initialized) throw redirect({ to: "/setup" });
    if (!state.user) throw redirect({ to: "/login" });
    return { user: state.user };
  },
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    try {
      const history = await getPmsTerminalPayments({ data: deps });
      return { history, loadError: null };
    } catch (cause) {
      return { history: null, loadError: errorMessage(cause) };
    }
  },
  head: () => ({ meta: [{ title: "Terminalzahlungen · PMS" }], links: [{ rel: "stylesheet", href: styles }] }),
  pendingComponent: () => (
    <section className="terminal-payments-page" aria-labelledby="terminal-payments-title" aria-busy="true">
      <header className="terminal-payments-heading"><h1 id="terminal-payments-title">Terminalzahlungen</h1></header>
      <div className="terminal-payment-loading" role="status">Zahlungsvorgänge werden aus dem PMS geladen …</div>
    </section>
  ),
  component: TerminalPaymentsRoute,
});

function TerminalPaymentsRoute() {
  const { history, loadError } = Route.useLoaderData();
  return <TerminalPaymentsPage history={history} loadError={loadError} filters={Route.useSearch()} />;
}
