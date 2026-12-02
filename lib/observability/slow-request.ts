/**
 * Slow-request diagnostic — structured stderr log for requests slower than threshold.
 * Paths are sanitized (no query; UUID/hex/token-like segments redacted).
 * Never logs bodies, Authorization values, or client PII.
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

/** Path segment looks like a bearer/order/session token or UUID. */
const SENSITIVE_SEGMENT =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[A-Za-z0-9_-]{24,}|[0-9a-f]{32,})$/i;

export type SlowRequestClass = "scheduler" | "interactive";

export function sanitizeApplicationPath(rawUrl: string): string {
  let pathname = rawUrl;
  try {
    if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
      pathname = new URL(rawUrl).pathname || "/";
    } else {
      pathname = rawUrl.split("?")[0]?.split("#")[0] || "/";
    }
  } catch {
    pathname = rawUrl.split("?")[0]?.split("#")[0] || "/";
  }
  if (!pathname.startsWith("/")) pathname = `/${pathname}`;

  const parts = pathname.split("/");
  const redacted = parts.map((seg, idx) => {
    if (idx === 0) return seg; // leading empty from split
    if (!seg) return seg;
    // Keep short stable route labels; redact token-like segments embedded in paths
    // (e.g. /order/<token>, /portal/<uuid>).
    if (SENSITIVE_SEGMENT.test(seg)) return ":redacted";
    return seg;
  });
  return redacted.join("/") || "/";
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
  // Keep console.info cheap — diagnostics subscribers must not throw or block.
  console.info(formatSlowRequestLog(input));
}
