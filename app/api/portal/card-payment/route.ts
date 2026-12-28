/**
 * POST /api/portal/card-payment
 * action: "start" | "quote" | "pay"
 *
 * Card payments when a venue charges a card fee. The card is checked before
 * anything is charged (lib/stripe/card-payment.ts).
 */
import { NextResponse } from "next/server";
import { confirmCardPayment, quoteCardPayment, startCardPayment } from "@/lib/stripe/card-payment";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as {
    action?: string;
    token?: string;
    itemId?: string;
    confirmationTokenId?: string;
    expectedTotal?: number;
    enrollAutopay?: boolean;
  } | null;
  const token = typeof body?.token === "string" ? body.token : "";
  const itemId = typeof body?.itemId === "string" ? body.itemId : "";
  if (!token || !itemId) return NextResponse.json({ error: "missing_params" }, { status: 400 });
  const confirmationTokenId = typeof body?.confirmationTokenId === "string" ? body.confirmationTokenId : "";
  const enrollAutopay = body?.enrollAutopay === true;

  const result = body?.action === "start"
    ? await startCardPayment(token, itemId, enrollAutopay)
    : body?.action === "quote"
      ? await quoteCardPayment(token, itemId, confirmationTokenId)
      : body?.action === "pay"
        ? await confirmCardPayment({
          token, itemId, confirmationTokenId, enrollAutopay, expectedTotal: Number(body.expectedTotal),
        })
        : null;
  if (!result) return NextResponse.json({ error: "missing_params" }, { status: 400 });
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: 400 });
  return NextResponse.json(result);
}
