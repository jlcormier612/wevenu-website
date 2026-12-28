/**
 * Hosted Checkout Session creation — Sprint 4, Venue Payment Processing.
 *
 * Called from the couple portal (app/api/portal/checkout/route.ts). The
 * portal has no Supabase Auth session (it authenticates via a token
 * validated inside a security-definer RPC — see lib/portal/service.ts and
 * supabase/migrations/20261136000000_stripe_portal_checkout_context.sql),
 * so this reads its context from that RPC rather than getCurrentVenue().
 *
 * Direct Charge equivalent for Hosted Checkout: the Session (and the
 * PaymentIntent/Charge it produces) is created directly on the venue's
 * connected account via the `stripeAccount` request option — Wevenu's own
 * Stripe account is never in the money's path.
 */
import type Stripe from "stripe";

import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { normalizeCommercialBookingPrefs } from "@/lib/booking-journey/venue-prefs";
import { autopayOffered } from "@/lib/payments/autopay";
import { checkoutNotPayableMessage } from "@/lib/payments/collectible";
import { loadInvoicePercentTaxRate } from "@/lib/payments/fee-tax";
import {
  cardFeeApplies,
  feeForOnlineCardChoice,
  methodFeeLabel,
  methodFeeTaxAmount,
} from "@/lib/payments/method-fees";
import * as paymentsRepo from "@/lib/payments/repository";
import { getStripeClient, isStripeConfigured } from "@/lib/stripe/config";
import { ensureStripeCustomer } from "@/lib/stripe/customer";
import { hostedCheckoutMethods } from "@/lib/stripe/online-payment-methods";
import {
  BANK_VERIFICATION_PENDING_MESSAGE,
  cancelBankVerification,
  closePreviousCheckout,
} from "@/lib/stripe/pending-checkout";
import type { CreateCheckoutSessionResult } from "@/lib/stripe/types";

export type PortalCheckoutCardChoice = "credit_card" | "debit_or_prepaid" | "bank_transfer";

export type PortalCheckoutContext = {
  venueId: string;
  clientId: string;
  stripeAccountId: string;
  chargesEnabled: boolean;
  acceptedPaymentMethods: ("card" | "us_bank_account")[];
  itemId: string;
  itemLabel: string;
  itemAmount: number;
  scheduleId: string;
  invoiceId: string | null;
  error?: string;
};

/** The installment a portal link may pay, after the same checks every payment path uses. */
export async function loadPortalCheckoutContext(
  token: string,
  itemId: string,
): Promise<{ ok: true; ctx: PortalCheckoutContext } | { ok: false; message: string }> {
  if (!isStripeConfigured()) return { ok: false, message: "Online payments aren't configured." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_portal_checkout_context", { p_token: token, p_item_id: itemId });
  if (error) return { ok: false, message: error.message };
  const ctx = data as PortalCheckoutContext;
  if (ctx.error === "invalid_token") return { ok: false, message: "This link has expired." };
  if (ctx.error === "not_permitted") return { ok: false, message: "Payments aren't available on this link." };
  if (ctx.error === "not_found") return { ok: false, message: "Payment not found." };
  if (ctx.error === "not_payable") {
    return { ok: false, message: await checkoutRefusalForItem(token, itemId) };
  }
  if (ctx.error === "stripe_not_connected") return { ok: false, message: "Your venue hasn't connected online payments yet." };
  if (!ctx.chargesEnabled) return { ok: false, message: "Your venue's payment account isn't ready to accept charges yet." };
  if (!(Number(ctx.itemAmount) > 0)) {
    return { ok: false, message: await checkoutRefusalForItem(token, itemId) };
  }

  return { ok: true, ctx };
}

export async function createPortalCheckoutSession(
  token: string,
  itemId: string,
  cardChoice: PortalCheckoutCardChoice = "debit_or_prepaid",
  enrollAutopay = false,
  choiceProvided = true,
): Promise<CreateCheckoutSessionResult> {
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
  // Stripe's page can't check the card before charging, so with a card fee on,
  // cards are paid on our own page (lib/stripe/card-payment.ts).
  const paymentMethodTypes = hostedCheckoutMethods(
    ctx.acceptedPaymentMethods,
    cardFeeApplies(prefs.paymentFees),
    choiceProvided ? cardChoice : null,
  );
  if (!paymentMethodTypes) {
    return {
      ok: false,
      message: choiceProvided && cardChoice === "bank_transfer"
        ? "Your venue doesn't accept bank transfers online. Refresh this page to pay."
        : "Refresh this page to pay by card.",
    };
  }
  const feePlan = feeForOnlineCardChoice(
    prefs.paymentFees,
    Number(ctx.itemAmount),
    paymentMethodTypes.includes("card") ? cardChoice : "bank_transfer",
  );
  const taxRate = prefs.paymentFees.feeTaxable
    ? await loadInvoicePercentTaxRate(admin, ctx.venueId, ctx.invoiceId)
    : null;
  const feeTax = methodFeeTaxAmount(feePlan.feeAmount, taxRate, prefs.paymentFees.feeTaxable);

  // One way to pay at a time: a bank payment that can still go through at
  // Stripe blocks a second checkout for the same installment.
  try {
    const previous = await closePreviousCheckout(
      ctx.stripeAccountId,
      await checkoutSessionForItem(admin, ctx.venueId, ctx.itemId),
    );
    if (previous.state === "verifying") return { ok: false, message: BANK_VERIFICATION_PENDING_MESSAGE };
    if (previous.state === "processing") {
      return { ok: false, message: checkoutNotPayableMessage({ itemStatus: "processing" }) };
    }
  } catch (err) {
    console.error("[stripe] previous checkout check failed", ctx.itemId, err instanceof Error ? err.message : err);
    return { ok: false, message: "Could not start checkout. Please try again." };
  }

  const customerId = await ensureStripeCustomer(ctx.venueId, ctx.clientId, ctx.stripeAccountId);
  if (!customerId) return { ok: false, message: "Could not prepare checkout." };

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const stripe = getStripeClient();

  // Preserve ?item= on return URLs so success cannot rebind to a different installment.
  const itemQs = ctx.itemId ? `item=${encodeURIComponent(ctx.itemId)}&` : "";

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [{
    price_data: {
      currency: "usd",
      product_data: { name: ctx.itemLabel },
      unit_amount: Math.round(Number(ctx.itemAmount) * 100),
    },
    quantity: 1,
  }];
  if (feePlan.feeAmount > 0 && feePlan.feeKind) {
    lineItems.push({
      price_data: {
        currency: "usd",
        product_data: { name: methodFeeLabel(feePlan.feeKind) },
        unit_amount: Math.round(feePlan.feeAmount * 100),
      },
      quantity: 1,
    });
  }
  if (feeTax > 0) {
    lineItems.push({
      price_data: {
        currency: "usd",
        product_data: { name: `Tax on ${methodFeeLabel(feePlan.feeKind).toLowerCase()}` },
        unit_amount: Math.round(feeTax * 100),
      },
      quantity: 1,
    });
  }

  const saveForAutopay = enrollAutopay && autopayOffered(prefs.autopay);
  const feeMeta = {
    htc_method_fee_amount: String(feePlan.feeAmount),
    htc_method_fee_kind: feePlan.feeKind ?? "",
    htc_method_fee_tax_amount: String(feeTax),
    htc_installment_amount: String(Number(ctx.itemAmount)),
    htc_card_choice: cardChoice,
    htc_autopay_enroll: saveForAutopay ? "1" : "",
  };

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      customer: customerId,
      payment_method_types: paymentMethodTypes,
      line_items: lineItems,
      metadata: {
        htc_payment_line_item_id: ctx.itemId,
        htc_venue_id: ctx.venueId,
        htc_client_id: ctx.clientId,
        htc_schedule_id: ctx.scheduleId,
        htc_invoice_id: ctx.invoiceId ?? "",
        ...feeMeta,
      },
      // Copied onto the resulting PaymentIntent too — the webhook handler
      // keys off payment_intent.* events (card and ACH alike), not
      // checkout.session.completed, so it needs this metadata there.
      payment_intent_data: {
        setup_future_usage: saveForAutopay ? "off_session" : undefined,
        metadata: {
          htc_payment_line_item_id: ctx.itemId,
          htc_venue_id: ctx.venueId,
          htc_client_id: ctx.clientId,
          htc_schedule_id: ctx.scheduleId,
          htc_invoice_id: ctx.invoiceId ?? "",
          ...feeMeta,
        },
      },
      // Land on Payments so the confirming/confirmed notice is visible.
      // `payment=success` means Checkout finished — not that HTC has reconciled.
      success_url: `${appUrl}/p/${token}?${itemQs}payment=success#payments`,
      cancel_url: `${appUrl}/p/${token}?${itemQs}payment=cancelled#payments`,
    },
    { stripeAccount: ctx.stripeAccountId },
    );
  } catch (err) {
    const code = typeof err === "object" && err && "code" in err ? String((err as { code?: string }).code ?? "") : "";
    if (code === "amount_too_small") {
      return { ok: false, message: "This payment is below the $0.50 online minimum." };
    }
    return { ok: false, message: "Could not start checkout." };
  }

  if (!session.url) return { ok: false, message: "Stripe did not return a checkout URL." };

  // Validated ownership above via the token-scoped RPC — safe to write via
  // the admin client (the portal has no session for the regular client).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await paymentsRepo.setCheckoutSession(admin as any, ctx.venueId, ctx.itemId, session.id, {
    amount: feePlan.feeAmount,
    kind: feePlan.feeKind,
    taxAmount: feeTax,
  });

  return { ok: true, checkoutUrl: session.url };
}

export async function checkoutSessionForItem(
  admin: ReturnType<typeof createAdminClient>,
  venueId: string,
  itemId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from("payment_line_items")
    .select("stripe_checkout_session_id")
    .eq("id", itemId)
    .eq("venue_id", venueId)
    .maybeSingle<{ stripe_checkout_session_id: string | null }>();
  if (error) throw new Error(error.message);
  return data?.stripe_checkout_session_id ?? null;
}

/** Client gives up on a bank payment that is waiting for account verification. */
export async function cancelPortalBankVerification(
  token: string,
  itemId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!isStripeConfigured()) return { ok: false, message: "Online payments aren't configured." };
  const supabase = await createClient();
  // Same token, access and ownership checks as starting a checkout.
  const { data, error } = await supabase.rpc("get_portal_checkout_context", { p_token: token, p_item_id: itemId });
  const ctx = data as PortalCheckoutContext | null;
  if (error || !ctx || ctx.error) return { ok: false, message: "This bank payment can't be canceled." };
  try {
    const sessionId = await checkoutSessionForItem(createAdminClient(), ctx.venueId, ctx.itemId);
    const canceled = await cancelBankVerification(ctx.stripeAccountId, sessionId);
    return canceled ? { ok: true } : { ok: false, message: "This bank payment can no longer be canceled." };
  } catch (err) {
    console.error("[stripe] cancel bank verification failed", itemId, err instanceof Error ? err.message : err);
    return { ok: false, message: "Could not cancel this bank payment. Please try again." };
  }
}

async function checkoutRefusalForItem(token: string, itemId: string): Promise<string> {
  try {
    const admin = createAdminClient();
    const { data: session } = await admin
      .from("client_portal_sessions")
      .select("venue_id, client_id")
      .eq("access_token", token)
      .maybeSingle<{ venue_id: string; client_id: string }>();
    if (!session) return "This link has expired.";
    const { data: item } = await admin
      .from("payment_line_items")
      .select("status, schedule_id")
      .eq("id", itemId)
      .eq("venue_id", session.venue_id)
      .maybeSingle<{ status: string; schedule_id: string }>();
    if (!item) return "Payment not found.";
    const { data: schedule } = await admin
      .from("payment_schedules")
      .select("invoice_id, client_id")
      .eq("id", item.schedule_id)
      .eq("venue_id", session.venue_id)
      .maybeSingle<{ invoice_id: string | null; client_id: string | null }>();
    if (!schedule || schedule.client_id !== session.client_id) return "Payment not found.";
    let invoiceStatus: string | null = null;
    let isCoupleVisible: boolean | null = null;
    if (schedule.invoice_id) {
      const { data: invoice } = await admin
        .from("invoices")
        .select("status, is_couple_visible")
        .eq("id", schedule.invoice_id)
        .eq("venue_id", session.venue_id)
        .maybeSingle<{ status: string; is_couple_visible: boolean | null }>();
      invoiceStatus = invoice?.status ?? null;
      isCoupleVisible = invoice?.is_couple_visible ?? null;
    }
    return checkoutNotPayableMessage({
      itemStatus: item.status,
      invoiceStatus,
      isCoupleVisible,
    });
  } catch {
    return "This payment cannot be collected right now.";
  }
}

/**
 * Staff recorded this payment another way: close any checkout the client left
 * open for it and cancel a bank payment still waiting for verification, so the
 * client is not also charged online. True when a waiting bank payment was canceled.
 */
export async function closeOnlinePaymentForItem(venueId: string, sessionId: string | null): Promise<boolean> {
  if (!isStripeConfigured() || !sessionId || sessionId.startsWith("autopay:")) return false;
  const { data: venue } = await createAdminClient()
    .from("venues")
    .select("stripe_account_id")
    .eq("id", venueId)
    .maybeSingle<{ stripe_account_id: string | null }>();
  if (!venue?.stripe_account_id) return false;
  const previous = await closePreviousCheckout(venue.stripe_account_id, sessionId);
  return previous.state === "verifying" && await cancelBankVerification(venue.stripe_account_id, sessionId);
}

/**
 * Expire unpaid Checkout Sessions for an invoice that can no longer be
 * collected, and cancel bank payments still waiting for account verification.
 */
export async function expireOpenInvoiceCheckouts(venueId: string, invoiceId: string): Promise<void> {
  if (!isStripeConfigured()) return;
  const admin = createAdminClient();
  const { data: venue } = await admin
    .from("venues")
    .select("stripe_account_id")
    .eq("id", venueId)
    .maybeSingle<{ stripe_account_id: string | null }>();
  if (!venue?.stripe_account_id) return;

  const { data: schedules } = await admin
    .from("payment_schedules")
    .select("id")
    .eq("venue_id", venueId)
    .eq("invoice_id", invoiceId);
  const scheduleIds = ((schedules ?? []) as Array<{ id: string }>).map((row) => row.id);
  if (scheduleIds.length === 0) return;

  const { data: lines } = await admin
    .from("payment_line_items")
    .select("id, stripe_checkout_session_id, status")
    .eq("venue_id", venueId)
    .in("schedule_id", scheduleIds)
    .in("status", ["pending", "overdue", "partially_paid"]);

  for (const line of (lines ?? []) as Array<{ stripe_checkout_session_id: string | null }>) {
    const sessionId = line.stripe_checkout_session_id;
    if (!sessionId || sessionId.startsWith("autopay:")) continue;
    try {
      const previous = await closePreviousCheckout(venue.stripe_account_id, sessionId);
      if (previous.state === "verifying") await cancelBankVerification(venue.stripe_account_id, sessionId);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not expire checkout.";
      console.error("[stripe] expire checkout failed", sessionId, message);
    }
  }
}
