import { deliverConfirmations, smtpSettings } from "./server/channel-manager/confirmation-mail.ts";
import { paypalSettings, reconcilePayments } from "./server/channel-manager/paypal.ts";
import entry from "@tanstack/react-start/server-entry";
import { tick } from "./server/channel-manager/service.ts";

if (process.env.CHANNEL_MANAGER_URL && process.env.CHANNEL_MANAGER_TOKEN) {
  tick();
  const timer = setInterval(tick, 30000);
  timer.unref();
  import.meta.hot?.dispose(() => clearInterval(timer));
}

function periodically(job: () => Promise<void>, delay: number) {
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      await job();
    } catch {
      console.warn("Homepage-Hintergrundauftrag wird erneut versucht.");
    } finally {
      running = false;
    }
  }
  const timer = setInterval(run, delay);
  timer.unref();
  import.meta.hot?.dispose(() => clearInterval(timer));
}
if (smtpSettings()) periodically(deliverConfirmations, 10000);
if (paypalSettings()) periodically(reconcilePayments, 300000);

export default entry;
