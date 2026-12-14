/**
 * /api/google-calendar/sync/process
 * GET — cron (CRON_SECRET)
 * POST — manual secret (GOOGLE_CALENDAR_SYNC_SECRET)
 */
import { NextResponse } from "next/server";

import { cronUnauthorizedResponse, isCronAuthorized, isManualSecretAuthorized } from "@/lib/auth/cron-auth";
import {
  processGoogleCalendarSyncQueue,
  type ProcessResult,
} from "@/lib/google-calendar/processor";

function summarize(result: ProcessResult): string {
  const parts = [
    `${result.succeeded} succeeded`,
    `${result.failedRetrying} retrying`,
    `${result.deadLettered} dead-lettered`,
    `${result.skipped} skipped`,
  ];
  return result.processed > 0 ? parts.join(", ") : "idle, nothing queued";
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return cronUnauthorizedResponse();
  }
  try {
    const result = await processGoogleCalendarSyncQueue();
    console.log(`[cron] google-calendar sync processed: ${summarize(result)}`);
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[cron] google-calendar sync error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isManualSecretAuthorized(request, "x-google-calendar-sync-secret", "GOOGLE_CALENDAR_SYNC_SECRET")) {
    return cronUnauthorizedResponse();
  }
  try {
    const result = await processGoogleCalendarSyncQueue();
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[google-calendar] sync process error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
