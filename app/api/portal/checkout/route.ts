/**
 * POST /api/portal/checkout
 * body: { token, itemId, cardChoice? }
 *
 * Creates a Stripe Hosted Checkout Session for one payment_line_item and
 * returns the URL to redirect the couple to. Sprint 4 — Venue Payment
 * Processing. Phase 2 cardChoice selects credit (may include fee) vs
 * debit/prepaid / bank transfer (installment only).
 */
import { NextResponse } from "next/server";
import {
  createPortalCheckoutSession,
  type PortalCheckoutCardChoice,
} from "@/lib/stripe/checkout";

const CARD_CHOICES = new Set<PortalCheckoutCardChoice>([
  "credit_card",
  "debit_or_prepaid",
  "bank_transfer",
]);

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as {
    token?: string;
    itemId?: string;
    cardChoice?: string;
    enrollAutopay?: boolean;
  } | null;
  const token = body?.token ?? "";
  const itemId = body?.itemId ?? "";
  if (!token || !itemId) return NextResponse.json({ error: "missing_params" }, { status: 400 });

  const choiceProvided = typeof body?.cardChoice === "string" && CARD_CHOICES.has(body.cardChoice as PortalCheckoutCardChoice);
  const rawChoice = choiceProvided ? body!.cardChoice! : "debit_or_prepaid";
  const cardChoice: PortalCheckoutCardChoice = CARD_CHOICES.has(rawChoice as PortalCheckoutCardChoice)
    ? (rawChoice as PortalCheckoutCardChoice)
    : "debit_or_prepaid";

  const result = await createPortalCheckoutSession(
    token,
    itemId,
    cardChoice,
    body?.enrollAutopay === true,
    choiceProvided,
  );
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: 400 });
  return NextResponse.json({ checkoutUrl: result.checkoutUrl });
}
