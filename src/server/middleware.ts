import { createMiddleware } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

export const documentNoCacheMiddleware = createMiddleware({ type: "request" }).server(async ({ next }) => {
  setResponseHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  setResponseHeader("Pragma", "no-cache");
  return next();
});
