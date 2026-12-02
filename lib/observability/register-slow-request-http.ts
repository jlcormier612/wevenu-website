/**
 * Registers a Node HTTP finish listener for slow-request diagnostics.
 */
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  classifyRequestTraffic,
  emitSlowRequestLog,
  sanitizeApplicationPath,
} from "./slow-request";

let registered = false;

export function registerSlowRequestHttpDiagnostics(): void {
  if (registered) return;
  registered = true;

  const originalEmit = http.Server.prototype.emit;

  http.Server.prototype.emit = function patchedEmit(
    this: http.Server,
    event: string | symbol,
    ...args: unknown[]
  ) {
    if (event === "request") {
      const req = args[0] as IncomingMessage;
      const res = args[1] as ServerResponse;
      const started = Date.now();
      const path = sanitizeApplicationPath(req.url || "/");
      const authorizationHeader =
        typeof req.headers.authorization === "string" ? req.headers.authorization : null;
      const trafficClass = classifyRequestTraffic({
        path,
        authorizationHeader,
        cronSecret: process.env.CRON_SECRET,
      });

      let logged = false;
      const onDone = () => {
        if (logged) return;
        logged = true;
        emitSlowRequestLog({
          durationMs: Date.now() - started,
          path,
          statusCode: res.statusCode || 0,
          trafficClass,
        });
      };
      res.once("finish", onDone);
      res.once("close", onDone);
    }
    return originalEmit.apply(this, [event, ...args] as never);
  };
}
