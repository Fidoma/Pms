import { env } from "./env.ts";

export type TerminalPaymentStatus =
  | "sending"
  | "awaiting_card"
  | "processing"
  | "successful"
  | "demo_successful"
  | "cancelled"
  | "failed"
  | "unknown";

export interface TerminalResult {
  status: TerminalPaymentStatus;
  reference: string | null;
  message: string | null;
  payload: Record<string, unknown>;
  simulated: boolean;
}

export interface TerminalHealth {
  available: boolean;
  status: string;
  message: string | null;
  simulated: boolean;
}

export interface ZvtConfig {
  url: string;
  token: string;
  gatewayTimeoutMs: number;
  statusTimeoutMs: number;
}

export const terminalConfigured = () => Boolean(env().ZVT_GATEWAY_URL && env().ZVT_GATEWAY_TOKEN);

function productionConfig(): ZvtConfig {
  return {
    url: env().ZVT_GATEWAY_URL!,
    token: env().ZVT_GATEWAY_TOKEN!,
    gatewayTimeoutMs: env().ZVT_GATEWAY_TIMEOUT_MS,
    statusTimeoutMs: env().ZVT_STATUS_TIMEOUT_MS,
  };
}

async function zvtRequest(config: ZvtConfig, path: string, init: RequestInit, timeout: number): Promise<{ response: Response; payload: Record<string, unknown> }> {
  const response = await fetch(`${config.url.replace(/\/$/, "")}${path}`, {
    ...init,
    signal: AbortSignal.timeout(timeout),
    headers: { "X-API-Key": config.token, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    // Ein Proxy kann eine nicht-JSON-förmige Fehlerseite liefern.
  }
  return { response, payload };
}

export async function terminalHealth(config?: ZvtConfig): Promise<TerminalHealth> {
  if (!config && !terminalConfigured()) return { available: false, status: "NichtKonfiguriert", message: "Das Kartenterminal ist nicht konfiguriert.", simulated: false };
  const resolved = config ?? productionConfig();
  try {
    const { response, payload } = await zvtRequest(resolved, "/health/ready", { method: "GET" }, resolved.statusTimeoutMs);
    const status = String(payload.status ?? "Unbekannt");
    const simulated = payload.betriebsart === "simulator";
    const available = response.ok && ["OK", "ErreichbarNichtRegistriert"].includes(status);
    return { available, status, simulated, message: available ? null : `Kartenterminal nicht bereit (${status}).` };
  } catch {
    return { available: false, status: "NichtErreichbar", message: "Das Kartenterminal ist nicht erreichbar.", simulated: false };
  }
}

function resultFrom(payload: Record<string, unknown>, httpStatus: number): TerminalResult {
  const apiStatus = String(payload.status ?? "");
  const simulated = payload.simuliert === true || payload.betriebsart === "simulator";
  const status: TerminalPaymentStatus =
    payload.erfolg === true && simulated
      ? "demo_successful"
      : payload.erfolg === true
        ? "successful"
        : apiStatus === "Gestartet"
          ? "sending"
          : ["WartenAufKarte", "AwaitingCard"].includes(apiStatus)
            ? "awaiting_card"
            : ["Verarbeitung", "Processing"].includes(apiStatus)
              ? "processing"
              : ["ErgebnisUnbekannt", "DoppelteReferenz"].includes(apiStatus) || httpStatus === 502
                ? "unknown"
                : ["Abort", "Abgebrochen"].includes(apiStatus)
                  ? "cancelled"
                  : "failed";
  return {
    status,
    reference: payload.transaktionsId ? String(payload.transaktionsId) : payload.referenz ? String(payload.referenz) : null,
    message: payload.fehler ? String(payload.fehler) : payload.detail ? String(payload.detail) : apiStatus || null,
    payload,
    simulated,
  };
}

export async function startTerminalPayment(input: { id: string; amount: number; reference: string }, config: ZvtConfig = productionConfig()): Promise<TerminalResult> {
  try {
    const { response, payload } = await zvtRequest(
      config,
      "/zahlungen",
      { method: "POST", body: JSON.stringify({ betrag: input.amount / 100, referenz: input.reference, zahlungsId: input.id, bonDrucken: false }) },
      config.gatewayTimeoutMs,
    );
    return resultFrom(payload, response.status);
  } catch {
    return { status: "unknown", reference: input.id, message: "Verbindung während der Zahlung verloren. Status bitte erneut prüfen.", payload: {}, simulated: false };
  }
}

export async function getTerminalPaymentStatus(id: string, config: ZvtConfig = productionConfig()): Promise<TerminalResult> {
  try {
    const { response, payload } = await zvtRequest(config, `/zahlungen/${encodeURIComponent(id)}`, { method: "GET" }, config.statusTimeoutMs);
    if (response.status === 404) return { status: "unknown", reference: id, message: "Der Zahlungsstatus ist am Gateway nicht verfügbar.", payload, simulated: false };
    return resultFrom(payload, response.status);
  } catch {
    return { status: "unknown", reference: id, message: "Das Gateway ist nicht erreichbar. Status bitte erneut prüfen.", payload: {}, simulated: false };
  }
}
