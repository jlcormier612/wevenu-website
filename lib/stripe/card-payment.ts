/**
 * Card payments on our own payment page, used when a venue charges a card fee.
 *
 * The client enters a card. Stripe's ConfirmationToken says whether it is a
 * credit card, and the client sees the installment, any fee and the total.
 * Nothing is charged until they confirm that total.
 */
import type Stripe from "stripe";

import { createAdminClient } from "@/integrations/supabase/admin";
import { normalizeCommercialBookingPrefs } from "@/lib/booking-journey/venue-prefs";
import { autopayOffered } from "@/lib/payments/autopay";
import { checkoutNotPayableMessage } from "@/lib/payments/collectible";
import { loadInvoicePercentTaxRate } from "@/lib/payments/fee-tax";
import {
  cardFeeApplies,
  cardFundingFrom,
  feeForCardFunding,
  methodFeeTaxAmount,
  type CardFunding,
} from "@/lib/payments/method-fees";
import { onlinePaymentMethods } from "@/lib/stripe/online-payment-methods";
import { checkoutSessionForItem, loadPortalCheckoutContext, type PortalCheckoutContext } from "@/lib/stripe/checkout";
import { getStripeClient } from "@/lib/stripe/config";
import { ensureStripeCustomer } from "@/lib/stripe/customer";
import {
  BANK_VERIFICATION_PENDING_MESSAGE,
  CARD_PAYMENT_PREFIX,
  closePreviousCheckout,
  readPreviousCheckout,
} from "@/lib/stripe/pending-checkout";

type Refusal = { ok: false; message: string };

export type CardPaymentQuote = {
  installment: number;
  feeAmount: number;
  feeTaxAmount: number;
  feePercent: number | null;
  total: number;
  funding: CardFunding;
  brand: string | null;
  last4: string | null;
};

export type CardPaymentStart = {
  ok: true;
  publishableKey: string;
  stripeAccount: string;
  amountCents: number;
  saveForAutopay: boolean;
};

export type CardPaymentResult =
  | { ok: true; status: "succeeded" | "processing" }
  | { ok: true; status: "requires_action"; clientSecret: string }
  | Refusal;

function cents(value: number): number {
  return Math.round(value * 100);
}

function money(value: number): number {
  return cents(value) / 100;
}

export function stripePublishableKey(): string | null {
  const key = (process.env.STRIPE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "").trim();
  return key.startsWith("pk_") ? key : null;
}

async function loadContext(token: string, itemId: string) {
  const loaded = await loadPortalCheckoutContext(token, itemId);
  if (!loaded.ok) return loaded;
  const { ctx } = loaded;
  const admin = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: venueRow } = await (admin as any).from("venues")
    .select("commercial_booking_prefs")
    .eq("id", ctx.venueId)
    .maybeSingle();
  const prefs = normalizeCommercialBookingPrefs(venueRow?.commercial_booking_prefs ?? null);
  if (!onlinePaymentMethods(ctx.acceptedPaymentMethods).includes("card")) {
    return { ok: false as const, message: "Your venue doesn't accept cards online. Refresh this page to pay." };
  }
  if (!cardFeeApplies(prefs.paymentFees)) {
    return { ok: false as const, message: "Refresh this page to pay." };
  }
  if (cents(Number(ctx.itemAmount)) < 50) {
    return { ok: false as const, message: "This payment is below the $0.50 online minimum." };
  }
  return { ok: true as const, ctx, admin, prefs };
}

type Context = Extract<Awaited<ReturnType<typeof loadContext>>, { ok: true }>;

function previousRefusal(state: string): Refusal | null {
  if (state === "verifying") return { ok: false, message: BANK_VERIFICATION_PENDING_MESSAGE };
  if (state === "processing") return { ok: false, message: checkoutNotPayableMessage({ itemStatus: "processing" }) };
  return null;
}

export async function startCardPayment(
  token: string,
  itemId: string,
  enrollAutopay: boolean,
): Promise<CardPaymentStart | Refusal> {
  const context = await loadContext(token, itemId);
  if (!context.ok) return context;
  const { ctx, admin, prefs } = context;
  const publishableKey = stripePublishableKey();
  if (!publishableKey) {
    console.error("[stripe] STRIPE_PUBLISHABLE_KEY is not set, so card payments with a fee can't start.");
    return { ok: false, message: "Card payments aren't available right now. Please contact your venue." };
  }
  try {
    const previous = await readPreviousCheckout(ctx.stripeAccountId, await checkoutSessionForItem(admin, ctx.venueId, ctx.itemId));
    const refused = previousRefusal(previous.state);
    if (refused) return refused;
  } catch (err) {
    console.error("[stripe] previous checkout check failed", ctx.itemId, err instanceof Error ? err.message : err);
    return { ok: false, message: "Could not start checkout. Please try again." };
  }
  return {
    ok: true,
    publishableKey,
    stripeAccount: ctx.stripeAccountId,
    amountCents: cents(Number(ctx.itemAmount)),
    saveForAutopay: enrollAutopay && autopayOffered(prefs.autopay),
  };
}

async function quoteFor(
  context: Context,
  confirmationTokenId: string,
): Promise<{ ok: true; quote: CardPaymentQuote; confirmation: Stripe.ConfirmationToken } | Refusal> {
  const { ctx, admin, prefs } = context;
  if (!confirmationTokenId.startsWith("ctoken_")) return { ok: false, message: "Enter your card details again." };
  let confirmation: Stripe.ConfirmationToken;
  try {
    confirmation = await getStripeClient().confirmationTokens.retrieve(
      confirmationTokenId, {}, { stripeAccount: ctx.stripeAccountId },
    );
  } catch {
    return { ok: false, message: "Enter your card details again." };
  }
  const preview = confirmation.payment_method_preview;
  if (confirmation.payment_intent || confirmation.setup_intent) {
    return { ok: false, message: "Enter your card details again." };
  }
  if (preview?.type !== "card" || !preview.card) return { ok: false, message: "Enter a card to continue." };

  const installment = money(Number(ctx.itemAmount));
  const funding = cardFundingFrom(preview.card.funding);
  const fee = feeForCardFunding(prefs.paymentFees, installment, funding);
  const taxRate = fee.feeAmount > 0 && prefs.paymentFees.feeTaxable
    ? await loadInvoicePercentTaxRate(admin, ctx.venueId, ctx.invoiceId)
    : null;
  const feeTaxAmount = methodFeeTaxAmount(fee.feeAmount, taxRate, prefs.paymentFees.feeTaxable);
  return {
    ok: true,
    confirmation,
    quote: {
      installment,
      feeAmount: fee.feeAmount,
      feeTaxAmount,
      feePercent: fee.feeAmount > 0 ? prefs.paymentFees.cardFeePercent : null,
      total: money(installment + fee.feeAmount + feeTaxAmount),
      funding,
      brand: preview.card.brand ?? null,
      last4: preview.card.last4 ?? null,
    },
  };
}

export async function quoteCardPayment(
  token: string,
  itemId: string,
  confirmationTokenId: string,
): Promise<{ ok: true; quote: CardPaymentQuote } | Refusal> {
  const context = await loadContext(token, itemId);
  if (!context.ok) return context;
  const quoted = await quoteFor(context, confirmationTokenId);
  return quoted.ok ? { ok: true, quote: quoted.quote } : quoted;
}

function paymentMetadata(ctx: PortalCheckoutContext, quote: CardPaymentQuote, saveForAutopay: boolean) {
  return {
    htc_payment_line_item_id: ctx.itemId,
    htc_venue_id: ctx.venueId,
    htc_client_id: ctx.clientId,
    htc_schedule_id: ctx.scheduleId,
    htc_invoice_id: ctx.invoiceId ?? "",
    htc_method_fee_amount: String(quote.feeAmount),
    htc_method_fee_kind: quote.feeAmount > 0 ? "card" : "",
    htc_method_fee_tax_amount: String(quote.feeTaxAmount),
    htc_installment_amount: String(quote.installment),
    htc_card_funding: quote.funding,
    htc_autopay_enroll: saveForAutopay ? "1" : "",
  };
}

export async function confirmCardPayment(input: {
  token: string;
  itemId: string;
  confirmationTokenId: string;
  expectedTotal: number;
  enrollAutopay: boolean;
}): Promise<CardPaymentResult> {
  const context = await loadContext(input.token, input.itemId);
  if (!context.ok) return context;
  const { ctx, admin, prefs } = context;
  const quoted = await quoteFor(context, input.confirmationTokenId);
  if (!quoted.ok) return quoted;
  const { quote, confirmation } = quoted;
  if (cents(Number(input.expectedTotal)) !== cents(quote.total)) {
    return { ok: false, message: "This payment's total changed. Review it again before paying." };
  }
  const saveForAutopay = input.enrollAutopay && autopayOffered(prefs.autopay);
  if ((confirmation.setup_future_usage === "off_session") !== saveForAutopay) {
    return { ok: false, message: "Your autopay choice changed. Enter your card details again." };
  }

  let previousId: string | null;
  try {
    previousId = await checkoutSessionForItem(admin, ctx.venueId, ctx.itemId);
    const refused = previousRefusal((await closePreviousCheckout(ctx.stripeAccountId, previousId)).state);
    if (refused) return refused;
  } catch (err) {
    console.error("[stripe] previous checkout check failed", ctx.itemId, err instanceof Error ? err.message : err);
    return { ok: false, message: "Could not start checkout. Please try again." };
  }

  const customerId = await ensureStripeCustomer(ctx.venueId, ctx.clientId, ctx.stripeAccountId);
  if (!customerId) return { ok: false, message: "Could not prepare checkout." };

  const stripe = getStripeClient();
  const account = { stripeAccount: ctx.stripeAccountId };
  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.create({
      amount: cents(quote.total),
      currency: "usd",
      customer: customerId,
      payment_method_types: ["card"],
      description: ctx.itemLabel,
      ...(saveForAutopay ? { setup_future_usage: "off_session" as const } : {}),
      metadata: paymentMetadata(ctx, quote, saveForAutopay),
    }, { ...account, idempotencyKey: `card-payment:${ctx.itemId}:${input.confirmationTokenId}` });
  } catch (err) {
    console.error("[stripe] card payment create failed", ctx.itemId, err instanceof Error ? err.message : err);
    return { ok: false, message: "Could not start this payment. Please try again." };
  }

  // Claim the installment before charging, so two tabs can't both pay it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let claim = (admin as any).from("payment_line_items")
    .update({
      stripe_checkout_session_id: `${CARD_PAYMENT_PREFIX}${intent.id}`,
      pending_method_fee_amount: quote.feeAmount,
      pending_method_fee_kind: quote.feeAmount > 0 ? "card" : null,
      pending_method_fee_tax_amount: quote.feeTaxAmount,
    })
    .eq("id", ctx.itemId)
    .eq("venue_id", ctx.venueId)
    .in("status", ["pending", "overdue", "partially_paid"]);
  claim = previousId == null
    ? claim.is("stripe_checkout_session_id", null)
    : claim.eq("stripe_checkout_session_id", previousId);
  const { data: claimed, error: claimError } = await claim.select("id");
  if (claimError || !claimed?.length) {
    if (previousId !== `${CARD_PAYMENT_PREFIX}${intent.id}`) {
      await stripe.paymentIntents.cancel(intent.id, {}, account).catch(() => undefined);
    }
    return { ok: false, message: "This payment was just updated. Refresh the page and try again." };
  }

  try {
    const confirmed = await stripe.paymentIntents.confirm(
      intent.id,
      { confirmation_token: input.confirmationTokenId },
      account,
    );
    if (confirmed.status === "succeeded" || confirmed.status === "processing") {
      return { ok: true, status: confirmed.status };
    }
    if (confirmed.status === "requires_action" && confirmed.client_secret) {
      return { ok: true, status: "requires_action", clientSecret: confirmed.client_secret };
    }
    return { ok: false, message: "This payment didn't go through. Try another card." };
  } catch (err) {
    const stripeError = err as { type?: string; message?: string };
    if (stripeError.type === "StripeCardError" && stripeError.message) {
      return { ok: false, message: stripeError.message };
    }
    console.error("[stripe] card payment confirm failed", ctx.itemId, stripeError.message);
    return { ok: false, message: "This payment didn't go through. Please try again." };
  }
}
