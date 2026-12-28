/**
 * POST /api/portal/autopay
 * body: { token, scheduleId?, action: "off" | "accept" | "replace" | "complete_replace", sessionId? }
 */
import { NextResponse } from "next/server";

import {
  acceptRevisedAutopayAmounts,
  completeAutopayReplaceFromReturn,
  createAutopayReplaceCheckout,
  disableAutopay,
  resolvePortalPaymentSession,
} from "@/lib/payments/autopay-service";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as {
    token?: string;
    scheduleId?: string;
    action?: string;
    sessionId?: string;
  } | null;
  const token = body?.token ?? "";
  const scheduleId = body?.scheduleId ?? "";
  const action = body?.action ?? "";
  if (!token || !action || (action !== "complete_replace" && !scheduleId)) {
    return NextResponse.json({ error: "missing_params" }, { status: 400 });
  }

  const session = await resolvePortalPaymentSession(token);
  if (!session) return NextResponse.json({ error: "This link has expired." }, { status: 400 });

  if (action === "off") {
    const result = await disableAutopay({
      venueId: session.venueId,
      clientId: session.clientId,
      scheduleId,
      by: "client",
    });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  if (action === "accept") {
    const result = await acceptRevisedAutopayAmounts({
      venueId: session.venueId,
      clientId: session.clientId,
      scheduleId,
    });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  if (action === "complete_replace") {
    const sessionId = body?.sessionId ?? "";
    if (!sessionId) return NextResponse.json({ error: "missing_params" }, { status: 400 });
    const result = await completeAutopayReplaceFromReturn({ token, sessionId });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  if (action === "replace") {
    const result = await createAutopayReplaceCheckout({ token, scheduleId });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: 400 });
    return NextResponse.json({ checkoutUrl: result.checkoutUrl });
  }

  return NextResponse.json({ error: "unknown_action" }, { status: 400 });
}
