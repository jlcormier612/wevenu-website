/**
 * Slow-request diagnostic — structured stderr log for requests slower than threshold.
 * Path is pathname-only (no query). Never logs bodies, tokens, or Authorization values.
 */

export const SLOW_REQUEST_THRESHOLD_MS = 2_000;

const SCHEDULER_PATH_PREFIXES = [
  "/api/notifications/process",
  "/api/digest",
  "/api/communication/scheduled/process",
  "/api/automation/process",
  "/api/quickbooks/sync/process",
  "/api/facebook/sync/process",
  "/api/facebook/reconcile/process",
  "/api/saved-reports/process",
  "/api/internal/pricing/",
  "/api/texting/provision/process",
  "/api/cron/",
] as const;

export type SlowRequestClass = "scheduler" | "interactive";

export function sanitizeApplicationPath(rawUrl: string): string {
  try {
    if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
      return new URL(rawUrl).pathname || "/";
    }
  } catch {
    // fall through
  }
  const pathOnly = rawUrl.split("?")[0]?.split("#")[0] || "/";
  return pathOnly.startsWith("/") ? pathOnly : `/${pathOnly}`;
}

export function classifyRequestTraffic(opts: {
  path: string;
  authorizationHeader: string | null;
  cronSecret?: string | null;
}): SlowRequestClass {
  const path = sanitizeApplicationPath(opts.path);
  if (SCHEDULER_PATH_PREFIXES.some((p) => path === p || path.startsWith(p))) {
    return "scheduler";
  }
  const secret = opts.cronSecret?.trim();
  if (secret && opts.authorizationHeader === `Bearer ${secret}`) {
    return "scheduler";
  }
  return "interactive";
}

export function shouldLogSlowRequest(durationMs: number, thresholdMs = SLOW_REQUEST_THRESHOLD_MS): boolean {
  return Number.isFinite(durationMs) && durationMs >= thresholdMs;
}

export function formatSlowRequestLog(input: {
  durationMs: number;
  path: string;
  statusCode: number;
  trafficClass: SlowRequestClass;
}): string {
  const path = sanitizeApplicationPath(input.path);
  const ms = Math.round(input.durationMs);
  const status = Number.isFinite(input.statusCode) ? input.statusCode : 0;
  // Space-delimited tokens (no brackets) so CloudWatch Logs metric filters can match.
  return `slow_request ms=${ms} path=${path} status=${status} class=${input.trafficClass}`;
}

export function emitSlowRequestLog(input: {
  durationMs: number;
  path: string;
  statusCode: number;
  trafficClass: SlowRequestClass;
  thresholdMs?: number;
}): void {
  if (!shouldLogSlowRequest(input.durationMs, input.thresholdMs)) return;
  console.info(formatSlowRequestLog(input));
}
