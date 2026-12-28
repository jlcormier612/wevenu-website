/**
 * POST /api/portal/checkout/cancel-verification
 * body: { token, itemId }
 *
 * Cancels a bank payment that is still waiting for the client to verify their
 * account, so they can pay that installment another way.
 */
import { NextResponse } from "next/server";

import { cancelPortalBankVerification } from "@/lib/stripe/checkout";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { token?: string; itemId?: string } | null;
  if (!body?.token || !body.itemId) return NextResponse.json({ error: "missing_params" }, { status: 400 });
  const result = await cancelPortalBankVerification(body.token, body.itemId);
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
