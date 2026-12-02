/**
 * Registers slow-request diagnostics via Node diagnostics_channel HTTP events.
 *
 * Why not proxy/middleware alone: Next proxy only times session refresh, not full
 * route/RSC/API duration — insufficient for scheduler-vs-interactive attribution.
 *
 * Why not http.Server.prototype.emit: a global emit monkey-patch can interfere with
 * other listeners. Node's supported (experimental HTTP integration) channels
 * `http.server.request.start` + `http.server.response.finish` observe the same
 * duration/status without replacing Server.prototype.emit.
 *
 * Subscribers stay synchronous and non-throwing (hand off only console.info).
 */
import diagnostics_channel from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  classifyRequestTraffic,
  emitSlowRequestLog,
  sanitizeApplicationPath,
} from "./slow-request";

type HttpServerStartMessage = {
  request: IncomingMessage;
  response: ServerResponse;
};

type HttpServerFinishMessage = {
  request: IncomingMessage;
  response: ServerResponse;
};

let registered = false;
const startedAt = new WeakMap<object, number>();

export function registerSlowRequestHttpDiagnostics(): void {
  if (registered) return;
  registered = true;

  diagnostics_channel.subscribe("http.server.request.start", (message) => {
    try {
      const { request } = message as HttpServerStartMessage;
      if (!request) return;
      startedAt.set(request, Date.now());
    } catch {
      // never throw from a diagnostics subscriber
    }
  });

  diagnostics_channel.subscribe("http.server.response.finish", (message) => {
    try {
      const { request, response } = message as HttpServerFinishMessage;
      if (!request || !response) return;
      const started = startedAt.get(request);
      if (started === undefined) return;
      startedAt.delete(request);

      const path = sanitizeApplicationPath(request.url || "/");
      const authorizationHeader =
        typeof request.headers.authorization === "string" ? request.headers.authorization : null;
      const trafficClass = classifyRequestTraffic({
        path,
        authorizationHeader,
        cronSecret: process.env.CRON_SECRET,
      });
      emitSlowRequestLog({
        durationMs: Date.now() - started,
        path,
        statusCode: response.statusCode || 0,
        trafficClass,
      });
    } catch {
      // never throw from a diagnostics subscriber
    }
  });
}
