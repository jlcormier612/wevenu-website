/** What Stripe actually kept from a payment, read from the venue's Stripe account. */
import type Stripe from "stripe";

import { getStripeClient } from "@/lib/stripe/config";

export type ProcessingChargeResult =
  | { ok: true; amount: number }
  | { ok: false; error: string; retryable: boolean };

export function processingChargeFrom(intent: Pick<Stripe.PaymentIntent, "currency" | "latest_charge">): ProcessingChargeResult {
  const charge = intent.latest_charge;
  const balance = charge && typeof charge !== "string" ? charge.balance_transaction : null;
  if (!balance || typeof balance === "string") {
    return { ok: false, error: "Stripe hasn't posted its charge for this payment yet.", retryable: true };
  }
  if (balance.currency !== intent.currency) {
    return { ok: false, error: "Stripe's charge is in a different currency from the payment.", retryable: false };
  }
  return { ok: true, amount: balance.fee / 100 };
}

export async function getStripeProcessingCharge(
  stripeAccountId: string,
  paymentIntentId: string,
): Promise<ProcessingChargeResult> {
  try {
    const intent = await getStripeClient().paymentIntents.retrieve(
      paymentIntentId,
      { expand: ["latest_charge.balance_transaction"] },
      { stripeAccount: stripeAccountId },
    );
    return processingChargeFrom(intent);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "unknown error";
    return { ok: false, error: `Could not read Stripe's charge: ${detail}`, retryable: true };
  }
}
