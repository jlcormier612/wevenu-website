/**
 * POST /api/email/inbound
 *
 * Relationship Workspace inbound email webhook (Resend inbound routing).
 * Separate from venue `/api/messaging/inbound` — CRM / Sales board only.
 *
 * Setup:
 *   1. Resend → Inbound → verify domain + MX
 *   2. RESEND_INBOUND_ADDRESS=inbox@replies.yourdomain.com
 *   3. Create a Resend webhook for this Workspace URL and set
 *      RESEND_WEBHOOK_SECRET to that endpoint's Signing Secret (whsec_…).
 *      Comma-separate secrets during rotation. Do not reuse an unrelated
 *      endpoint's secret.
 *   4. Point the email.received webhook at https://<workspace-host>/api/email/inbound
 *      (Svix headers only — no query-string secret).
 *
 * Auth is fail-closed: missing/empty RESEND_WEBHOOK_SECRET → 401.
 * email.received is metadata only. The body is loaded with
 * GET /emails/receiving/{email_id}. A retryable retrieval failure returns 503.
 *
 * On match: append inbound communication + timeline, promote salesStage →
 * responded (never regress), stop active sequence enrollments.
 * The same Resend email id does not record a second reply.
 *
 * Dry-run (no writes): add `"dryRun": true` in JSON body, or `?dry_run=1`
 * (still requires a valid Svix signature).
 */

import { type NextRequest, NextResponse } from "next/server";

import { processCrmInboundEmail } from "@/lib/email/process-crm-inbound";

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const dryRun =
    request.nextUrl.searchParams.get("dry_run") === "1" ||
    (() => {
      try {
        const parsed = JSON.parse(rawBody) as { dryRun?: boolean };
        return parsed?.dryRun === true;
      } catch {
        return false;
      }
    })();

  const result = await processCrmInboundEmail({
    rawBody,
    headers: request.headers,
    dryRun,
  });
  return NextResponse.json(result.body, { status: result.status });
}
