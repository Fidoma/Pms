import entry from "@tanstack/react-start/server-entry";
import { tick } from "./server/channel-manager/service.ts";

if (process.env.CHANNEL_MANAGER_URL && process.env.CHANNEL_MANAGER_TOKEN) {
  tick();
  const timer = setInterval(tick, 30000);
  timer.unref();
  import.meta.hot?.dispose(() => clearInterval(timer));
}

export default entry;
