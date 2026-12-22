/**
 * Phase 3 optional autopay tick.
 * Charges only venues that turned autopay on and clients who opted in.
 * GET/POST — scheduler / supercronic (Bearer CRON_SECRET).
 */
import { NextResponse } from "next/server";

import { cronUnauthorizedResponse, isCronAuthorized } from "@/lib/auth/cron-auth";
import { processDueAutopay } from "@/lib/payments/autopay-service";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) return cronUnauthorizedResponse();
  try {
    const result = await processDueAutopay();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[cron] payment-autopay error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return GET(request);
}
