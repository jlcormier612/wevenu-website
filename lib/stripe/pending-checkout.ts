/**
 * What an installment's last Checkout is still doing at Stripe.
 *
 * A client who types in bank details finishes Checkout, but the payment waits
 * at Stripe until they confirm small test deposits. Our installment stays
 * pending for that whole time, so Stripe is the only place that knows. Nothing
 * else may collect on the installment while that payment can still go through.
 */
import type Stripe from "stripe";

import { getStripeClient } from "@/lib/stripe/config";

export type BankVerification = {
  paymentIntentId: string;
  /** Stripe-hosted page where the client confirms the test deposits. */
  verifyUrl: string | null;
  /** YYYY-MM-DD the test deposits are expected. */
  arrivalDate: string | null;
};

export type PreviousCheckout =
  | { state: "clear" }
  | { state: "processing" }
  | { state: "verifying"; verification: BankVerification };

export const BANK_VERIFICATION_PENDING_MESSAGE =
  "A bank payment for this installment is waiting for you to verify your bank account. Finish verifying it, or cancel it to pay another way.";

function isCheckoutSessionId(id: string | null | undefined): id is string {
  return typeof id === "string" && id.startsWith("cs_");
}

export function bankVerificationFromIntent(
  intent: Pick<Stripe.PaymentIntent, "id" | "status" | "next_action">,
): BankVerification | null {
  if (intent.status !== "requires_action") return null;
  if (intent.next_action?.type !== "verify_with_microdeposits") return null;
  const details = intent.next_action.verify_with_microdeposits;
  return {
    paymentIntentId: intent.id,
    verifyUrl: details?.hosted_verification_url ?? null,
    arrivalDate: details?.arrival_date
      ? new Date(details.arrival_date * 1000).toISOString().slice(0, 10)
      : null,
  };
}

async function loadSession(stripeAccountId: string, sessionId: string): Promise<Stripe.Checkout.Session | null> {
  try {
    return await getStripeClient().checkout.sessions.retrieve(
      sessionId,
      { expand: ["payment_intent"] },
      // The payment page waits on this, so a slow Stripe must not hang it.
      { stripeAccount: stripeAccountId, timeout: 8000, maxNetworkRetries: 1 },
    );
  } catch (err) {
    // A session from a Stripe account the venue has since replaced.
    if (typeof err === "object" && err && (err as { code?: string }).code === "resource_missing") return null;
    throw err;
  }
}

function stateOf(session: Stripe.Checkout.Session | null): PreviousCheckout {
  const intent = session?.payment_intent;
  if (!intent || typeof intent === "string") return { state: "clear" };
  if (intent.status === "processing") return { state: "processing" };
  const verification = bankVerificationFromIntent(intent);
  return verification ? { state: "verifying", verification } : { state: "clear" };
}

/** Read only. Throws when Stripe cannot be reached. */
export async function readPreviousCheckout(
  stripeAccountId: string,
  sessionId: string | null | undefined,
): Promise<PreviousCheckout> {
  if (!isCheckoutSessionId(sessionId)) return { state: "clear" };
  return stateOf(await loadSession(stripeAccountId, sessionId));
}

/**
 * Call before collecting on an installment another way. Closes a Checkout page
 * left open in another tab, so it cannot be finished later as a second payment.
 * Throws when Stripe cannot be reached: callers must then not collect.
 */
export async function closePreviousCheckout(
  stripeAccountId: string,
  sessionId: string | null | undefined,
): Promise<PreviousCheckout> {
  if (!isCheckoutSessionId(sessionId)) return { state: "clear" };
  const session = await loadSession(stripeAccountId, sessionId);
  if (session?.status !== "open") return stateOf(session);
  try {
    await getStripeClient().checkout.sessions.expire(sessionId, {}, { stripeAccount: stripeAccountId });
    return { state: "clear" };
  } catch (err) {
    // The client finished it between the two calls.
    const latest = await loadSession(stripeAccountId, sessionId);
    if (latest?.status === "open") throw err;
    return stateOf(latest);
  }
}

/** Cancel a bank payment still waiting for verification. False when nothing was waiting. */
export async function cancelBankVerification(
  stripeAccountId: string,
  sessionId: string | null | undefined,
): Promise<boolean> {
  const previous = await readPreviousCheckout(stripeAccountId, sessionId);
  if (previous.state !== "verifying") return false;
  await getStripeClient().paymentIntents.cancel(
    previous.verification.paymentIntentId,
    {},
    { stripeAccount: stripeAccountId },
  );
  return true;
}
