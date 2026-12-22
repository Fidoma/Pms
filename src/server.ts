import entry from "@tanstack/react-start/server-entry";
import { drain } from "./server/repull/sync.ts";

if (process.env.REPULL_API_KEY && process.env.REPULL_MODE === "live") {
  const timer = setInterval(() => void drain(), 15000);
  timer.unref();
  import.meta.hot?.dispose(() => clearInterval(timer));
}

export default entry;
